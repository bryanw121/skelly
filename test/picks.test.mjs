// Picked for you (#416): what saves add up to, what fits, and the sender's run on a real schema
// (PGlite): at most 2 a week, a day apart, quiet hours, only new titles, and off deletes it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { wrapPglite, migrate } from '../lib/db.js';
import { factsOf, tasteOf, fit, hits, whyLine, traitLabel, isTrait, daysOn, canPick } from '../lib/picks.js';
import { runPicks, pickMessage, isQuiet, nextDay, MAX_A_WEEK } from '../lib/picks-job.js';
import { pushRequest, registerDevice, picksRow, forgetDevice } from '../lib/push.js';
import { createHandler } from '../api/push.js';

const CT = 'America/Chicago';
const TOKEN = 'ab'.repeat(32);
// Sat Dec 26 and Sun Dec 27 2026 are a weekend; Mon Dec 28 is not.
const ev = (o = {}) => ({ id: 'evt-1', title: 'Winter Flea Market', description: 'Vintage and thrift vendors', venue: 'Canopy, 916 Springdale Rd', city: 'Austin', region: 'austin', startDate: '2026-12-26', startTime: '10:00', price: 'Free', lat: 30.27, lng: -97.69, ...o });
const like = (o = {}, n = 1) => ({ n, venue: o.venue ?? 'Canopy', ...factsOf(ev(o), '2026-12-21') });

test('an event\'s facts: its kinds, the days it is on from today, free, where', () => {
  const f = factsOf(ev(), '2026-12-21');
  assert.deepEqual(f.topics, ['vintage']);
  assert.deepEqual(f.days, ['weekend']);
  assert.equal(f.free, true);
  assert.deepEqual(factsOf(ev({ startDate: '2026-12-26', endDate: '2027-01-30' }), '2026-12-21').days.sort(), ['weekday', 'weekend']);
  assert.equal(daysOn(ev({ startDate: '2026-11-01', endDate: '2027-03-01' }), '2026-12-21').length, 14, 'a long run: its next two weeks');
  assert.deepEqual(daysOn(ev({ dates: ['2026-12-12', '2026-12-28'] }), '2026-12-21'), ['2026-12-28']);
  assert.deepEqual(factsOf(ev({ category: 'asian-inspired', description: '' }), '2026-12-21').topics, ['vintage', 'asian-inspired']);
});

test('a trait counts from two saves, and days, price and place only when most saves share them', () => {
  assert.deepEqual(tasteOf([like()]), [], 'one save says nothing');
  const two = tasteOf([like(), like({ id: 'b', title: 'Thrift pop-up', venue: 'Hotel Vegas, 1502 E 6th St', lat: 30.262, lng: -97.727 })]);
  assert.deepEqual(two.map(traitLabel), ['Vintage', 'Weekends', 'Near Canopy', 'Free']);
  const mixed = tasteOf([like(), like({ title: 'Vintage night', startDate: '2026-12-28', price: '$5', lat: 32.8, lng: -96.8 }), like({ title: 'Ramen pop-up', description: '', startDate: '2026-12-29', price: '$12', lat: 29.7, lng: -95.4 })]);
  assert.deepEqual(mixed.map((t) => t.id), ['topic:vintage', 'when:weekday'], 'a weekend once in three, free once, and places far apart are chance');
  const nope = tasteOf([like(), like({ title: 'Thrift pop-up' }), like({ title: 'Vintage rave' }, -1)]);
  assert.ok(!nope.some((t) => t.id === 'topic:vintage'), '"Not for me" lowers what it has');
  assert.deepEqual(tasteOf([like(), like({ title: 'Thrift pop-up' })], { dropped: ['free', 'near'], added: ['topic:food', 'topic:nope'] }).map((t) => t.id), ['topic:vintage', 'when:weekend', 'topic:food'], 'by hand: dropped stays dropped, only real traits are added');
  assert.equal(canPick([{ id: 'when:weekend' }, { id: 'free' }]), false, 'days and price alone fit half a city');
});

test('an event fits when it has a kind and enough of the rest; the broad holiday kind alone never does', () => {
  const t = [{ id: 'topic:vintage' }, { id: 'topic:holiday' }, { id: 'when:weekend' }, { id: 'free' }];
  const f = (o) => fit(t, factsOf(ev(o), '2026-12-21'));
  assert.ok(f({}));
  assert.equal(f({ title: 'Holiday bazaar', description: 'Christmas gifts' }), null, 'holiday, weekend, free: none of the kinds they really save');
  assert.equal(f({ startDate: '2026-12-28', price: '$5' }), null, 'vintage alone of three');
  assert.ok(fit([{ id: 'topic:vintage' }], factsOf(ev(), '2026-12-21')), 'someone who picked one kind by hand gets that kind');
  assert.equal(whyLine(hits(t, factsOf(ev(), '2026-12-21'))), 'Fits your picks: Vintage, Weekends, Free');
  assert.equal(isTrait('near') && isTrait('topic:food') && !isTrait('topic:nope') && !isTrait(3), true);
});

test('what a phone may send as picks: known traits once each, a place with real coordinates, its cities', () => {
  assert.equal(picksRow(null), null);
  assert.equal(picksRow({ on: false, traits: [{ id: 'free' }] }), null, 'off: nothing kept');
  assert.deepEqual(picksRow({ on: true, quiet: false, regions: ['austin', 'Bad City', 'austin'], traits: [{ id: 'free' }, { id: 'free' }, { id: 'x' }, { id: 'near', label: 'Canopy', lat: 30, lng: -97, extra: 1 }, { id: 'near', lat: 'x' }] }),
    { traits: [{ id: 'free' }, { id: 'near', label: 'Canopy', lat: 30, lng: -97 }], regions: ['austin'], quiet: false });
  assert.equal(pushRequest({ token: TOKEN }).picks, null);
});

test('alerts: when, quiet hours in the city\'s time, and what one says', () => {
  assert.equal(isQuiet(Date.parse('2026-12-22T03:30:00Z'), CT), true, '9:30 PM');
  assert.equal(isQuiet(Date.parse('2026-12-22T14:00:00Z'), CT), false, '8 AM');
  assert.equal(nextDay(ev({ startDate: '2026-12-21', startTime: '13:00' }), Date.parse('2026-12-21T18:30:00Z'), CT), null, 'starts in half an hour: too late');
  assert.equal(nextDay(ev({ startDate: '2026-12-21', startTime: null }), Date.parse('2026-12-21T15:00:00Z'), CT), null, 'no time: today may already be over');
  assert.equal(nextDay(ev({ startDate: '2026-12-21', endDate: '2026-12-22', startTime: null }), Date.parse('2026-12-21T15:00:00Z'), CT), '2026-12-22');
  const m = pickMessage(ev(), [{ id: 'topic:vintage' }, { id: 'free' }], '2026-12-26');
  assert.deepEqual(m, { title: 'New: Winter Flea Market', body: 'Sat, Dec 26, 10 AM · Canopy · Free. Fits your picks: Vintage, Free.', open: 'region=austin&view=events&event=evt-1&pick=1' });
  assert.match(m.open, /^[\w=&%.:-]+$/, 'a tap opens a plain Skelly page (web/push-rules.ts tapTarget)');
});

const freshDb = async () => { const db = wrapPglite(new PGlite()); await migrate(db, { log: () => {} }); return db; };
async function event(db, id, { title = 'Winter Flea Market', region = 'austin', first, start = '2026-12-26', removed = null, callOff = null } = {}) {
  const data = { ...ev({ id, title, region, startDate: start }) };
  await db.query(
    `insert into events (id, category, title, start_date, source_url, attributes, data, first_seen_at, last_seen_at, updated_at, removed_at)
     values ($1, 'popup', $2, $3::text::date, $4, $5::text::jsonb, $6::text::jsonb, $7::text::timestamptz, $7::text::timestamptz, $7::text::timestamptz, $8::text::timestamptz)`,
    [id, title, start, `https://example.com/${id}`, JSON.stringify(callOff ? { callOff } : {}), JSON.stringify(data), first, removed]);
}
const PICKS = { on: true, quiet: true, regions: ['austin'], traits: [{ id: 'topic:vintage' }, { id: 'when:weekend' }, { id: 'free' }] };

test('the sender: new titles only, the best one, at most 2 a week a day apart, never in quiet hours', async () => {
  const db = await freshDb();
  await registerDevice(db, pushRequest({ token: TOKEN, remind: false, changes: false, picks: PICKS }));
  await db.query("update push_picks set since = '2026-12-01'");
  const now = Date.parse('2026-12-21T18:00:00Z'); // noon in Austin
  const ago = (h) => new Date(now - h * 3_600_000).toISOString();
  await event(db, 'evt-old', { title: 'Vintage Social', first: ago(400) });
  await event(db, 'evt-again', { title: 'Vintage Social', first: ago(2), start: '2027-01-02' }); // the same title under a new id: not new
  await event(db, 'evt-a', { first: ago(5) });
  await event(db, 'evt-b', { title: 'Thrift Sunday', first: ago(5), start: '2026-12-27' }); // fits as well, a day later
  await event(db, 'evt-f', { title: 'Thrift Monday', first: ago(5), start: '2026-12-28' }); // a Monday: 2 of 3, no fit
  await event(db, 'evt-c', { title: 'Vintage in Dallas', region: 'dallas', first: ago(1) });
  await event(db, 'evt-d', { title: 'Called off thrift', first: ago(1), removed: ago(1), callOff: 'cancelled' });
  const got = [];
  const sender = { send: async (t, m) => { got.push(m); return { ok: true }; } };
  const run = (at) => runPicks({ db, sender, now: at, zoneOf: () => CT, log: () => {} });
  assert.deepEqual(await run(now), { phones: 1, sent: 1, failed: 0, forgotten: 0, waiting: false });
  assert.deepEqual(got.map((m) => m.title), ['New: Winter Flea Market']);
  await run(now + 3_600_000);
  assert.equal(got.length, 1, 'not two within a day');
  await run(now + 9 * 3_600_000); // 9 PM the same day
  await run(Date.parse('2026-12-22T04:00:00Z')); // 10 PM: quiet
  assert.equal(got.length, 1);
  await run(Date.parse('2026-12-22T16:00:00Z'));
  assert.deepEqual(got.map((m) => m.title), ['New: Winter Flea Market', 'New: Thrift Sunday'], 'the next best, the next day; never the same title twice');
  await event(db, 'evt-e', { title: 'Vintage Sunday', first: '2026-12-22T17:00:00Z', start: '2026-12-27' });
  await run(Date.parse('2026-12-23T17:00:00Z'));
  assert.equal(got.length, MAX_A_WEEK, 'two in seven days is the most');
  await run(Date.parse('2026-12-28T19:00:00Z'));
  assert.equal(got.length, MAX_A_WEEK, 'a week after the first, but Vintage Sunday is over by now');
});

test('off deletes the picks (and what was sent, after a week); a dead phone is forgotten; no table yet is no failure', async () => {
  // A fixed clock (Dec 24 2026): with today's, the Dec 26 event below was over by Dec 24 and the test went red.
  const at = Date.parse('2026-12-23T14:00:00Z');
  const iso = (days) => new Date(at + days * 86_400_000).toISOString();
  const empty = wrapPglite(new PGlite());
  await empty.query('create table push_sent (token text)');
  assert.equal((await runPicks({ db: empty, sender: null, now: at, zoneOf: () => CT })).waiting, true);
  const db = await freshDb();
  await db.query('drop table push_picks');
  await registerDevice(db, pushRequest({ token: TOKEN, picks: PICKS }));
  assert.equal((await db.query('select count(*)::int as n from push_saves'))[0].n, 0, 'reminders register without the table');
  await migrate(db, { log: () => {} }).catch(() => {});
  await db.query("delete from schema_migrations where version = '0011_push_picks'");
  await migrate(db, { log: () => {} });
  await registerDevice(db, pushRequest({ token: TOKEN, picks: PICKS }));
  assert.equal((await db.query('select count(*)::int as n from push_picks'))[0].n, 1);
  await db.query("insert into push_sent (token, key, what, sent_at) values ($1, 'ev:x', 'pick:x', $2::text::timestamptz), ($1, 'ev:y', 'pick:y', $3::text::timestamptz)", [TOKEN, iso(-8), iso(0)]);
  await registerDevice(db, pushRequest({ token: TOKEN, picks: { ...PICKS, on: false } }));
  assert.equal((await db.query('select count(*)::int as n from push_picks'))[0].n, 0, 'off deletes the traits');
  await runPicks({ db, sender: null, now: at, zoneOf: () => CT });
  assert.deepEqual((await db.query('select what from push_sent')).map((r) => r.what), ['pick:y'], 'what was sent stays a week, so off and on again is no new two');
  await registerDevice(db, pushRequest({ token: TOKEN, picks: PICKS }));
  await event(db, 'evt-a', { first: iso(0) }); // Sat Dec 26
  await db.query('update push_picks set since = $1::text::timestamptz', [iso(-1)]);
  const now = at + 2 * 86_400_000; // Fri Dec 25, 14:00 UTC: not quiet
  assert.equal(isQuiet(now, 'UTC'), false);
  const out = await runPicks({ db, sender: { send: async () => ({ ok: false, gone: true }) }, now, zoneOf: () => 'UTC' });
  assert.equal(out.forgotten, 1, 'a dead phone is forgotten');
  await forgetDevice(db, TOKEN);
  assert.equal((await db.query('select count(*)::int as n from push_picks'))[0].n, 0, 'forgetting the phone deletes its picks');
});

test('POST /api/push keeps picks only while they are on', async () => {
  const db = await freshDb();
  const handler = createHandler({ db, log: () => {} });
  const call = (body) => new Promise((resolve) => { const res = { statusCode: 0, setHeader() {}, end() { resolve(res.statusCode); } }; handler({ method: 'POST', body }, res); });
  assert.equal(await call({ token: TOKEN, picks: PICKS }), 204);
  assert.deepEqual((await db.query('select traits, regions, quiet from push_picks'))[0], { traits: PICKS.traits, regions: ['austin'], quiet: true });
  assert.equal(await call({ token: TOKEN }), 204);
  assert.equal((await db.query('select count(*)::int as n from push_picks'))[0].n, 0, 'an app without picks, or with them off, has none kept');
});
