// Instagram organizers through Meta's official API (lib/instagram.js) and their saved profile
// pictures (lib/avatars.js). The API answers here are hand-written in the documented shape
// (Business Discovery: username, name, profile_picture_url, media.data[]); no real account's posts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { captionDates, captionTimes, captionVenue, discoveryUrl, handleOf, noAnswer, noteReads, postToEvent, readInstagram, tryAccountsTable } from '../lib/instagram.js';
import { endCrawl, get as httpGet, startCrawl } from '../lib/http.js';
import { saveAvatars, stampAvatars } from '../lib/avatars.js';
import { avatarPath } from '../web/events-ui.js';

const TODAY = '2026-11-18';
const CAPTION = 'Holiday Night Market is back! ✨\nJoin us Sat, Dec 5 from 5-9pm for 40+ local makers and live music.\n📍 Example Hall, 100 Main St\n#austin #market';
const post = (o = {}) => ({ caption: CAPTION, permalink: 'https://www.instagram.com/p/abc/', timestamp: '2026-11-18T15:00:00+0000', media_type: 'IMAGE', ...o });

test('the request: numeric user id, a real username, fields only; the token is never in the URL', () => {
  const u = discoveryUrl('17841400000000000', 'moonchi.mochi');
  assert.match(u, /^https:\/\/graph\.facebook\.com\/v\d+\.\d\/17841400000000000\?fields=business_discovery\.username\(moonchi\.mochi\)/);
  assert.ok(!/access_token/.test(u));
  assert.ok(!/media/.test(discoveryUrl('1', 'x', { posts: false })));
  assert.throws(() => discoveryUrl('me', 'x'));
  assert.throws(() => discoveryUrl('1', 'bad handle){id}'));
  assert.equal(handleOf('Instagram @VistaBrewing'), 'vistabrewing');
  assert.equal(handleOf('Instagram'), null);
  assert.equal(handleOf('Visit Austin'), null);
});

test('captionDates: the first date on or after the post; ranges; never a bare weekday', () => {
  assert.deepEqual(captionDates(CAPTION, TODAY), { startDate: '2026-12-05' });
  assert.deepEqual(captionDates('Open 11/27-12/20, tickets $12.50', TODAY), { startDate: '2026-11-27', endDate: '2026-12-20' });
  assert.deepEqual(captionDates('Nov 28 – Dec 20 at the taproom', TODAY), { startDate: '2026-11-28', endDate: '2026-12-20' });
  assert.deepEqual(captionDates('November 21-23, all weekend', TODAY), { startDate: '2026-11-21', endDate: '2026-11-23' });
  assert.deepEqual(captionDates('NYE pop-up Jan 2', '2026-12-20'), { startDate: '2027-01-02' }, 'rolls into next year');
  assert.equal(captionDates('see you this Saturday', TODAY), null);
  assert.equal(captionDates('our best market yet was Oct 3', TODAY), null, 'a date 10+ months off is not an upcoming event');
  assert.equal(captionDates('1/2 off all tees, 24/7', TODAY), null);
});

test('captionTimes and captionVenue', () => {
  assert.deepEqual(captionTimes('from 5-9pm'), { startTime: '17:00', endTime: '21:00' });
  assert.deepEqual(captionTimes('11am – 3:30 PM'), { startTime: '11:00', endTime: '15:30' });
  assert.deepEqual(captionTimes('doors at 7pm'), { startTime: '19:00' });
  assert.deepEqual(captionTimes('no time here'), {});
  assert.equal(captionVenue(CAPTION), 'Example Hall, 100 Main St');
  assert.equal(captionVenue('Pop-up this Sat at The Little Shop on 34th! come by'), 'The Little Shop on 34th');
  assert.equal(captionVenue('come hang with us'), null);
});

test('postToEvent: a clear caption becomes an event that links to the post; unclear ones are skipped', () => {
  const ev = postToEvent(post(), { handle: 'examplemarket', name: 'Example Market' }, { today: TODAY });
  assert.deepEqual([ev.title, ev.venue, ev.city, ev.startDate, ev.startTime, ev.endTime, ev.kind], ['Holiday Night Market is back', 'Example Hall, 100 Main St', 'Austin', '2026-12-05', '17:00', '21:00', 'seasonal']);
  assert.deepEqual([ev.sourceUrl, ev.source, ev.account], ['https://www.instagram.com/p/abc/', 'Instagram @examplemarket', 'examplemarket']);
  assert.equal(ev.description, 'Posted by Example Market on Instagram. See the post for details.', 'our own line, never the caption');
  assert.ok(!JSON.stringify(ev).includes('40+ local makers'));
  const at = (o) => postToEvent(post(o), { handle: 'x' }, { today: TODAY });
  assert.equal(at({ caption: 'New tees just dropped! Dec 5' }), null, 'not an event');
  assert.equal(at({ caption: 'Holiday market soon, stay tuned\n📍 Example Hall' }), null, 'no date');
  assert.equal(at({ caption: 'Holiday market Dec 5, 5-9pm' }), null, 'no place');
  assert.equal(postToEvent(post({ caption: 'Holiday market Dec 5, 5-9pm' }), { handle: 'x', venue: 'Our Taproom' }, { today: TODAY }).venue, 'Our Taproom', 'the account\'s own venue');
  assert.equal(at({ timestamp: '2026-10-01T00:00:00+0000', caption: 'Fall market Oct 10\n📍 Example Hall' }), null, 'already over');
  assert.equal(at({ permalink: 'https://evil.test/p/abc/' }), null);
});

const answer = (handle, media) => JSON.stringify({ business_discovery: { username: handle, name: `${handle} name`, profile_picture_url: `https://cdn.example.test/${handle}.jpg`, ...(media ? { media: { data: media } } : {}) }, id: '1' });

test('readInstagram: posts from configured accounts, pictures for credited ones, unreadable accounts skipped', async () => {
  const seen = [];
  const get = async (url, opts) => {
    seen.push([url, opts.headers.authorization]);
    const h = decodeURIComponent(url).match(/username\(([^)]+)\)/)[1];
    if (h === 'personal') return { ok: false, status: 400, text: JSON.stringify({ error: { code: 110, type: 'OAuthException' } }) };
    return { ok: true, status: 200, text: answer(h, h === 'examplemarket' ? [post(), post({ permalink: 'https://www.instagram.com/p/def/', caption: 'thanks for coming out!' })] : null) };
  };
  const r = await readInstagram({ region: 'austin', city: 'Austin', accounts: [{ handle: 'examplemarket' }, { handle: 'personal' }] }, { get, today: TODAY, igUserId: '123', token: 'T', extraHandles: ['credited', 'examplemarket'] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.events.map((e) => e.title), ['Holiday Night Market is back']);
  assert.deepEqual(Object.keys(r.profiles), ['examplemarket', 'credited']);
  assert.deepEqual(r.skipped, ['personal']);
  assert.equal(seen.length, 3, 'a configured account isn\'t looked up twice');
  assert.ok(seen.every(([u, auth]) => auth === 'Bearer T' && !u.includes('T&') && !/access_token/.test(u)));
  assert.ok(!/media/.test(decodeURIComponent(seen[2][0])), 'credited accounts: picture only');
});

test('readInstagram: an expired token fails the run with a plain reason; no account readable is a failure', async () => {
  const expired = async () => ({ ok: false, status: 400, text: JSON.stringify({ error: { code: 190, type: 'OAuthException', message: 'secret detail' } }) });
  const r = await readInstagram({ accounts: [{ handle: 'a' }, { handle: 'b' }] }, { get: expired, today: TODAY, igUserId: '1', token: 'T' });
  assert.deepEqual([r.ok, r.error, r.events.length], [false, 'Instagram API: OAuthException 190 (the token is invalid or expired)', 0]);
  const none = await readInstagram({ accounts: [{ handle: 'a' }] }, { get: async () => ({ ok: false, status: 400, text: '{"error":{"code":110}}' }), today: TODAY, igUserId: '1', token: 'T' });
  assert.equal(none.ok, false);
});

test('readInstagram: a rate limit partway keeps what was read and stops asking; at the start it fails', async () => {
  let calls = 0;
  const limitAfter = (n) => async (url) => {
    calls++;
    const h = decodeURIComponent(url).match(/username\(([^)]+)\)/)[1];
    if (calls > n) return { ok: false, status: 403, text: JSON.stringify({ error: { code: 4, type: 'OAuthException', message: 'Application request limit reached' } }) };
    return { ok: true, status: 200, text: answer(h, [post({ permalink: `https://www.instagram.com/p/${h}/` })]) };
  };
  const cfg = { accounts: [{ handle: 'a' }, { handle: 'b' }, { handle: 'c' }] };
  const r = await readInstagram(cfg, { get: limitAfter(1), today: TODAY, igUserId: '1', token: 'T' });
  assert.deepEqual([r.ok, r.limited, r.read, r.events.length, calls], [true, true, ['a'], 1, 2], 'stops at the first limit');
  assert.match(r.error, /rate limit: stopped after 1/);
  calls = 0;
  const none = await readInstagram(cfg, { get: limitAfter(0), today: TODAY, igUserId: '1', token: 'T' });
  assert.deepEqual([none.ok, none.limited, none.error, calls], [false, true, 'Instagram API: OAuthException 4 (rate limit)', 1]);
});

test('readInstagram: no answer from Meta (timeout, backoff, 5xx) stops the run; it never makes accounts unreadable (#533)', async () => {
  const handleIn = (url) => decodeURIComponent(url).match(/username\(([^)]+)\)/)[1];
  const cfg = { accounts: ['a', 'b', 'c', 'd'].map((handle) => ({ handle })) };
  // Each way of not answering, after one account was read.
  for (const fail of [
    async () => { throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }); },
    async () => ({ ok: false, status: 502, text: '<html>Bad gateway</html>' }),
    async () => ({ ok: false, status: 500, text: JSON.stringify({ error: { code: 2, type: 'OAuthException', message: 'Service temporarily unavailable' } }) }),
    async () => ({ ok: false, status: 400, text: JSON.stringify({ error: { code: 2, type: 'OAuthException' } }) }),
  ]) {
    let calls = 0;
    const get = async (url, o) => (++calls === 1 ? { ok: true, status: 200, text: answer(handleIn(url), [post({ permalink: 'https://www.instagram.com/p/a/' })]) } : fail(url, o));
    const r = await readInstagram(cfg, { get, today: TODAY, igUserId: '1', token: 'T' });
    assert.deepEqual([r.ok, r.limited, r.read, r.skipped, r.events.length, calls], [true, true, ['a'], [], 1, 2], `stops at the first non-answer: ${fail}`);
    assert.match(r.error, /didn't answer.*stopped after 1 account/);
    const first = await readInstagram(cfg, { get: fail, today: TODAY, igUserId: '1', token: 'T' });
    assert.deepEqual([first.ok, first.limited, first.skipped], [false, true, []], 'none answered: a failed read (the last events are kept), still nobody unreadable');
  }

  // The real thing (Dec 24, 2026): through lib/http.js in a crawl session, one timeout puts
  // graph.facebook.com in backoff and every later request is refused before it's sent.
  startCrawl({ clock: () => Date.parse('2026-12-24T14:23:00Z') });
  let sent = 0;
  const fetch = async (url) => {
    sent++;
    if (sent === 2) throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
    return new Response(answer(handleIn(url), null), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const r = await readInstagram(cfg, { get: (u, o) => httpGet(u, { ...o, fetch }), today: TODAY, igUserId: '1', token: 'T' });
    assert.deepEqual([r.ok, r.limited, r.read, r.skipped, sent], [true, true, ['a'], [], 2]);
    // Only accounts asked and answered are stamped (lib/events-job.js stamps read + skipped).
    const reads = noteReads({}, ['a', 'b', 'c', 'd'].filter((h) => r.read.includes(h) || r.skipped.includes(h)), r.skipped, Date.parse('2026-12-24T14:25:00Z'));
    assert.deepEqual(Object.keys(reads), ['a'], 'b, c and d stay first in line, with no failure counted');
  } finally { endCrawl(); }

  // An account Meta can't find is an answer: skipped, and the run goes on.
  assert.equal(noAnswer({ status: 400 }, { error: { code: 110 } }), false);
  assert.equal(noAnswer({ status: 'fetch failed' }, null), true);
  assert.equal(noAnswer({ status: 200 }, { business_discovery: {} }), false);
});

test('avatars: a small copy per account, an index, and the path stamped on credited events', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'avatars-'));
  const img = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const fetch = async (url) => (url.includes('big') ? { ok: true, headers: new Map([['content-type', 'image/jpeg']]), arrayBuffer: async () => new ArrayBuffer(500 * 1024) }
    : url.includes('html') ? { ok: true, headers: new Map([['content-type', 'text/html']]), arrayBuffer: async () => img }
      : { ok: true, headers: new Map([['content-type', 'image/jpeg; charset=binary']]), arrayBuffer: async () => img });
  const n = await saveAvatars({ examplemarket: { name: 'Example Market', picture: 'https://cdn.example.test/a.jpg' }, toobig: { picture: 'https://cdn.example.test/big.jpg' }, notimage: { picture: 'https://cdn.example.test/html' }, '../evil': { picture: 'https://cdn.example.test/a.jpg' }, plain: { picture: 'http://cdn.example.test/a.jpg' } }, dir, { now: Date.parse('2026-11-18T12:00:00Z'), fetch });
  assert.equal(n, 1);
  assert.deepEqual(readFileSync(join(dir, 'examplemarket.jpg')), img);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')), { examplemarket: { file: 'examplemarket.jpg', name: 'Example Market', fetchedAt: '2026-11-18T12:00:00.000Z' } });
  assert.ok(!existsSync(join(dir, 'toobig.jpg')) && !existsSync(join(dir, 'notimage.jpg')));
  const events = stampAvatars([{ source: 'Instagram @ExampleMarket' }, { source: 'Instagram @other', avatar: 'avatars/old.jpg' }, { source: 'Visit Austin' }, { source: 'Instagram @examplemarket', account: 'examplemarket' }], dir);
  assert.deepEqual(events.map((e) => [e.account, e.avatar]), [['examplemarket', 'avatars/examplemarket.jpg'], [undefined, undefined], [undefined, undefined], ['examplemarket', 'avatars/examplemarket.jpg']]);
  // The site only ever loads a path of that exact shape.
  assert.equal(avatarPath(events[0]), 'avatars/examplemarket.jpg');
  for (const bad of ['https://evil.test/x.jpg', 'avatars/../x.jpg', 'avatars/x.svg', '/etc/passwd', '']) assert.equal(avatarPath({ avatar: bad }), null);
});

test('accountHomes places each account where most of its events are', async () => {
  const { accountHomes } = await import('../lib/instagram.js');
  const ev = (h, region, city) => ({ source: `Instagram @${h}`, region, city });
  assert.deepEqual(accountHomes([ev('a', 'dallas', 'Fort Worth'), ev('a', 'dallas', 'Fort Worth'), ev('a', 'austin', 'Austin'), ev('b', 'houston'), { source: 'AllEvents', region: 'austin' }]),
    { a: { region: 'dallas', city: 'Fort Worth' }, b: { region: 'houston' } });
});

test('pickAccounts: configured first, then the longest unread; accounts failing 3 runs wait a week', async () => {
  const { pickAccounts, noteReads } = await import('../lib/instagram.js');
  const now = Date.parse('2026-11-25T00:00:00Z');
  const reads = { a: { at: '2026-11-24T00:00:00Z', fails: 0 }, b: { at: '2026-11-20T00:00:00Z', fails: 0 }, dead: { at: '2026-11-24T00:00:00Z', fails: 3 }, old: { at: '2026-11-10T00:00:00Z', fails: 3 } };
  const r = pickAccounts([{ handle: 'cfg' }], ['cfg', 'a', 'b', 'c', 'dead', 'old'], reads, { now, max: 3 });
  assert.deepEqual(r, { read: ['c', 'old', 'b'], waiting: 1 });
  const next = noteReads(reads, ['c', 'b'], ['b'], now);
  assert.deepEqual([next.c, next.b], [{ at: '2026-11-25T00:00:00.000Z', fails: 0 }, { at: '2026-11-25T00:00:00.000Z', fails: 1 }]);
  assert.equal(noteReads(next, ['b'], [], now).b.fails, 0);
});

test('postToEvent: an account placed elsewhere keeps its own region and city', async () => {
  const { postToEvent } = await import('../lib/instagram.js');
  const post = { caption: 'Holiday Market\nDec 6 at Legacy Hall', permalink: 'https://www.instagram.com/p/x/', timestamp: '2026-11-24T00:00:00+0000' };
  const e = postToEvent(post, { handle: 'x', region: 'dallas', city: 'Plano' }, { today: '2026-11-25', region: 'austin', city: 'Austin' });
  assert.deepEqual([e.region, e.city], ['dallas', 'Plano']);
  const f = postToEvent(post, { handle: 'x', region: 'dallas' }, { today: '2026-11-25', region: 'austin', city: 'Austin' });
  assert.equal(f.city, null, 'no Austin city on a Dallas event');
});

test('tryAccountsTable: readable with events, unreadable, and not asked after a stop', () => {
  const r = { events: [{ source: 'Instagram @good', startDate: '2026-12-05', title: 'Holiday | Market' }], read: ['good', 'quiet'], skipped: ['personal'], profiles: { good: { name: 'Good Market' } }, error: 'Instagram API: OAuthException 4 (rate limit: stopped after 2 account(s))' };
  const md = tryAccountsTable(['good', 'quiet', 'personal', 'later'], r);
  assert.match(md, /\| @good \| readable \| Good Market \| 1 \| 2026-12-05 Holiday \/ Market \|/);
  assert.match(md, /\| @quiet \| readable \|  \| 0 \|/);
  assert.match(md, /@personal \| not readable/);
  assert.match(md, /@later \| not asked/);
  assert.match(md, /Stopped: Instagram API/);
});

test('usagePct: Meta\'s usage headers (#231)', async () => {
  const { usagePct } = await import('../lib/instagram.js');
  assert.equal(usagePct({ 'x-app-usage': '{"call_count":12,"total_cputime":3,"total_time":40}' }), 40);
  assert.equal(usagePct({ 'x-business-use-case-usage': '{"123":[{"type":"instagram","call_count":75,"total_time":5}]}' }), 75);
  assert.equal(usagePct({ 'x-app-usage': 'nonsense' }), null);
  assert.equal(usagePct({}), null);
  assert.equal(usagePct(undefined), null);
});

test('readInstagram stops once Meta says 95% of the hour is used, keeping what it read', async () => {
  const calls = [];
  const get = async (url) => {
    calls.push(url);
    const h = decodeURIComponent(url).match(/username\(([^)]+)\)/)[1];
    return { ok: true, status: 200, text: answer(h, [post({ permalink: `https://www.instagram.com/p/${h}/` })]), headers: { 'x-app-usage': JSON.stringify({ call_count: calls.length === 2 ? 96 : 70 }) } };
  };
  const r = await readInstagram({ accounts: [{ handle: 'a' }, { handle: 'b' }, { handle: 'c' }] }, { get, today: TODAY, igUserId: '1', token: 'T' });
  assert.deepEqual([r.ok, r.limited, r.usage, r.read, r.events.length, calls.length], [true, true, 96, ['a', 'b'], 2, 2]);
  assert.match(r.error, /96% used: stopped after 2 account/);
});
