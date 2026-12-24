// "Add a source" by name for Events: the Instagram lookup, the organizer's own schedule feed behind
// its website, what gets written, and the site's wait for the answer (Dec 10 2026: Mori Matcha's
// pop-ups were on its own calendar at morimatchabar.com/api/schedule, and typing "mori matcha"
// answered "Skelly can't look an event organizer up by name yet").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyPlan, checkSource } from '../lib/add-source.js';
import { loadAddConfig, planFiles } from '../lib/add-source-config.js';
import { handleGuesses, inRegion, lookupAccount, matchesName, MAX_GUESSES } from '../lib/ig-lookup.js';
import { apiPaths, findScheduleFeeds, icalLinks, jsonRecords, readScheduleFeed, recordsToEvents, timesOf } from '../lib/schedule-feeds.js';
import { readEventSources } from '../lib/event-sources.js';
import { createHandler, resultFromComments } from '../api/add-source.js';

// The config as it is, minus Mori Matcha itself: once added (through this very flow), the
// lookup would rightly answer 'have', and these tests are about finding it.
const live = loadAddConfig();
const config = {
  ...live,
  events: { ...live.events, sources: live.events.sources.filter((s) => !(s.feeds ?? []).some((f) => f.url.includes('morimatchabar.com'))) },
  instagram: { ...live.instagram, accounts: live.instagram.accounts.filter((a) => !/^morimatcha/.test(a.handle)) },
};
const austin = config.regions.find((r) => r.info.id === 'austin').info;
const NOW = new Date('2026-12-10T19:00:00Z');
const SITE = 'https://morimatchabar.com/';
const FEED = 'https://morimatchabar.com/api/schedule';
const SCHEDULE = { months: [{ month: 'december 2026', events: [
  { id: 'a1', title: 'solidcore domain', rawDate: '2026-12-10', date: 'thursday, december 10', time: '9:00 am – 2:00 pm', location: 'solidcore domain', description: '' },
  { id: 'a0', title: 'old one', rawDate: '2026-12-01', time: '9:00 am – 2:00 pm', location: 'somewhere', description: '' },
  { id: 'b1_20261214T143000Z', title: '1 hotel x mori', rawDate: '2026-12-14', time: '8:30 am – 1:30 pm', location: '96 red river st, austin, tx 78701', description: '' },
  { id: 'c1', title: 'naya pilates - founder’s birthday!', rawDate: '2026-12-17', time: '7:00 am – 10:00 am', location: 'naya pilates studio, 7601 s congress ave suite 310, austin, tx 78745, usa', description: 'MUST book class directly with NAYA, not open to the public' },
  { id: 'd1', title: 'tomi x cori + sage x mori', rawDate: '2027-02-20', time: '', location: 'cori and sage, 709 w 14th st, austin, tx 78701, usa', description: '' },
] }] };
const SPA = '<!doctype html><html><head><title>mori matcha</title><script type="module" src="/assets/index-abc.js"></script></head><body><div id="root"></div></body></html>';
const BUNDLE = 'const a=()=>fetch("/api/schedule").then(r=>r.json());const b="/api/contact";';
const profile = (username, name, biography, website = null) => JSON.stringify({ business_discovery: { username, name, biography, website, followers_count: 6842, media: { data: [] } } });
const notFound = JSON.stringify({ error: { code: 110, message: 'Invalid user id' } });
/** A `get` from a map of URL (or, for Instagram, username) -> text; records what was asked. */
const web = (pages, ig = {}) => {
  const asked = [];
  const get = async (url) => {
    asked.push(url);
    const handle = /business_discovery\.username\(([^)]+)\)/.exec(decodeURIComponent(url))?.[1];
    if (handle) return ig[handle] ? { ok: true, status: 200, text: ig[handle] } : { ok: false, status: 400, text: notFound };
    const p = pages[url];
    return p == null ? { ok: false, status: 404, text: '' } : { ok: true, status: 200, text: typeof p === 'string' ? p : JSON.stringify(p) };
  };
  get.asked = asked;
  return get;
};
const MORI_WEB = { [SITE]: SPA, 'https://morimatchabar.com/assets/index-abc.js': BUNDLE, [FEED]: SCHEDULE };
const MORI_IG = {
  morimatcha: profile('morimatcha', 'Mōri Matcha', 'Amor y matcha. Abierto todos los días Tijuana, México.'),
  morimatcha_: profile('morimatcha_', 'mori matcha bar', 'mori; forest | aapi owned 📍austin pop up only 🗓 calendar linked', 'https://morimatchabar.com/'),
};
const ig = { igUserId: '17841416933094467', token: 'test-token' };
const check = (input, get, opts = {}) => checkSource({ input, target: 'events', region: 'austin' }, { get, config, now: NOW, ig, ...opts });

test('schedule feeds: a JSON schedule becomes the organizer\'s events; past and private entries are dropped', () => {
  assert.deepEqual(timesOf('9:00 am – 2:00 pm'), { start: '09:00', end: '14:00' });
  assert.deepEqual(timesOf('7pm-10:30PM'), { start: '19:00', end: '22:30' });
  assert.deepEqual(apiPaths(BUNDLE), ['/api/schedule']);
  const records = jsonRecords(SCHEDULE);
  assert.equal(records.length, 5);
  const events = recordsToEvents(records, { organizer: 'Mori Matcha', pageUrl: SITE, feedUrl: FEED, region: { id: 'austin', city: 'Austin' }, today: '2026-12-10' });
  assert.deepEqual(events.map((e) => [e.title, e.venue, e.startDate, e.startTime ?? null, e.endTime ?? null]), [
    ['Mori Matcha at Solidcore Domain', 'Solidcore Domain', '2026-12-10', '09:00', '14:00'],
    ['Mori Matcha at 1 Hotel', '1 Hotel, 96 Red River St', '2026-12-14', '08:30', '13:30'],
    ['Mori Matcha at Tomi x Cori + Sage', 'Cori and Sage, 709 W 14th St', '2027-02-20', null, null],
  ]);
  for (const e of events) {
    assert.equal(e.kind, 'popup');
    assert.deepEqual(e.tags, ['asian-inspired'], 'matcha is Asian-inspired');
    assert.equal(e.sourceUrl, SITE, 'links to the organizer\'s own page');
    assert.match(e.id, /^evt-[0-9a-f]{16}$/);
  }
});

test('schedule feeds: calendars a page embeds are found (Google Calendar, .ics, webcal)', () => {
  const html = '<iframe src="https://calendar.google.com/calendar/embed?src=popups%40example.com&amp;ctz=America%2FChicago"></iframe><a href="webcal://x.example/cal.ics">Subscribe</a><a href="/files/pdf">x</a>';
  assert.deepEqual(icalLinks(html, 'https://x.example/'), ['https://calendar.google.com/calendar/ical/popups%40example.com/public/basic.ics', 'https://x.example/cal.ics']);
});

test('schedule feeds: found behind a page through its own scripts, and read by the events job', async () => {
  const get = web(MORI_WEB);
  assert.deepEqual(await findScheduleFeeds(SITE, SPA, { get }), [{ url: FEED, reader: 'json' }]);
  const r = await readScheduleFeed({ url: FEED, reader: 'json', page: SITE, organizer: 'Mori Matcha' }, { get, region: { id: 'austin', city: 'Austin' }, today: '2026-12-10' });
  assert.equal(r.ok, true);
  assert.equal(r.events.length, 3);
  const results = await readEventSources({ sources: [{ id: 'added-morimatchabar-com-austin', name: 'Mori Matcha', region: 'austin', added: true, feeds: [{ url: FEED, reader: 'json', page: SITE }] }] }, { get, today: '2026-12-10', regions: [austin] });
  assert.equal(results[0].ok, true);
  assert.equal(results[0].events.length, 3);
  const broken = await readEventSources({ sources: [{ id: 'x', name: 'X', region: 'austin', feeds: [{ url: 'https://gone.example/api/schedule', reader: 'json' }] }] }, { get, today: '2026-12-10', regions: [austin] });
  assert.equal(broken[0].ok, false, 'a feed that stops answering is a failed read, so the quiet-source check sees it');
});

test('ig lookup: tries likely usernames, keeps the one in the city, never more than MAX_GUESSES calls', async () => {
  assert.deepEqual(handleGuesses('Mori Matcha').slice(0, 6), ['morimatcha', 'morimatcha_', 'matchamori', 'matchamori_', 'mori_matcha', 'mori.matcha']);
  assert.ok(handleGuesses('A Very Long Organizer Name For A Market').length <= MAX_GUESSES);
  assert.equal(inRegion({ biography: '📍austin pop up only' }, austin), true);
  assert.equal(inRegion({ biography: 'Tijuana, México' }, austin), false);
  assert.equal(inRegion({ biography: 'ATX matcha' }, austin), true);
  const get = web({}, MORI_IG);
  const found = await lookupAccount('mori matcha', { region: austin, get, ...ig });
  assert.equal(found.account.handle, 'morimatcha_', 'not the Tijuana account with the closer name');
  assert.equal(found.account.website, SITE);
  const none = await lookupAccount('nobody here at all', { region: austin, get: web({}), ...ig });
  assert.equal(none.reason, 'none');
  assert.ok(none.tried.length <= MAX_GUESSES);
  const elsewhere = await lookupAccount('mori matcha', { region: austin, get: web({}, { morimatcha: MORI_IG.morimatcha }), ...ig });
  assert.deepEqual([elsewhere.reason, elsewhere.elsewhere], ['elsewhere', 'morimatcha']);
  // Meta not answering (a timeout, its host backing off) is not "no such account" (#533).
  const silent = await lookupAccount('mori matcha', { region: austin, get: async () => { throw new Error('graph.facebook.com asked us to slow down'); }, ...ig });
  assert.deepEqual([silent.reason, silent.tried.length], ['instagram-limit', 0]);
});

test('checkSource: "mori matcha" for Events finds the account, its website and the schedule behind it', async () => {
  const get = web(MORI_WEB, MORI_IG);
  const r = await check('mori matcha', get);
  assert.equal(r.status, 'ok');
  assert.equal(r.title, 'Added mori matcha bar. 3 coming up.');
  assert.match(r.detail, /its own calendar on morimatchabar\.com, plus @morimatcha_ on Instagram/);
  assert.deepEqual(r.upcoming.map((u) => [u.date, u.venue]), [['2026-12-10', 'Solidcore Domain'], ['2026-12-14', '1 Hotel, 96 Red River St'], ['2027-02-20', 'Cori and Sage, 709 W 14th St']]);
  assert.deepEqual(r.plans, [
    { type: 'events-feed', region: 'austin', organizer: 'mori matcha bar', page: SITE, feed: { url: FEED, reader: 'json' } },
    { type: 'instagram', region: 'austin', handle: 'morimatcha_', city: 'Austin' },
  ]);
  // The same account typed as @handle, or its website pasted, gets there too.
  assert.deepEqual((await check('@morimatcha_', web(MORI_WEB, MORI_IG))).plans, r.plans);
  const bySite = await check(SITE, web({ ...MORI_WEB, 'https://morimatchabar.com/robots.txt': '' }));
  assert.equal(bySite.status, 'ok');
  assert.deepEqual(bySite.plan, { type: 'events-feed', region: 'austin', organizer: 'Mori Matcha', page: SITE, feed: { url: FEED, reader: 'json' } });
});

test('checkSource: a name with no account in the city says so and asks for a link; Instagram trouble says so', async () => {
  const none = await check('sunny pop shop', web({}));
  assert.equal(none.status, 'no');
  assert.equal(none.needsLink, true);
  assert.equal(none.searchable, true, 'the workflow then searches the web for it');
  assert.match(none.detail, /Couldn't find sunny pop shop on Instagram or the web around Austin\. Paste its Instagram or website/);
  const far = await check('mori matcha', web({}, { morimatcha: MORI_IG.morimatcha }));
  assert.match(far.detail, /Found @morimatcha on Instagram, but it doesn't post about Austin or any other city Skelly covers \(Austin, .*Houston.*\)\. Skelly can't add places outside those yet\./);
  const expired = await check('mori matcha', async () => ({ ok: false, status: 400, text: JSON.stringify({ error: { code: 190 } }) }));
  assert.match(expired.detail, /Instagram isn't answering Skelly right now/);
  // An account with no site, or a site with nothing readable, is still added: its posts are read.
  const igOnly = await check('mori matcha', web({}, { morimatcha_: profile('morimatcha_', 'mori matcha bar', 'austin pop up only') }));
  assert.equal(igOnly.status, 'ok');
  assert.deepEqual(igOnly.plans, [{ type: 'instagram', region: 'austin', handle: 'morimatcha_', city: 'Austin' }]);
});

test('applyPlan: an organizer\'s feed and its Instagram account are written once, and read back as known', async () => {
  const raw = planFiles('austin').files;
  // The real files' text (their layout matters: instagram.json is one account per line), minus Mori Matcha.
  const files = { ...raw, events: `${JSON.stringify(config.events, null, 2)}\n`, instagram: raw.instagram.split('\n').filter((l) => !/"handle":\s*"morimatcha/.test(l)).join('\n').replace(/,(\s*\]\s*\}\s*)$/, '$1') };
  const f = applyPlan({ type: 'events-feed', region: 'austin', organizer: 'mori matcha bar', page: SITE, feed: { url: FEED, reader: 'json' } }, files);
  assert.equal(f.file, 'events');
  assert.deepEqual(JSON.parse(f.text).sources.at(-1), { id: 'added-morimatchabar-com-austin', name: 'mori matcha bar', region: 'austin', added: true, feeds: [{ url: FEED, reader: 'json', page: SITE }] });
  assert.equal(applyPlan({ type: 'events-feed', region: 'austin', organizer: 'x', page: SITE, feed: { url: FEED, reader: 'json' } }, { ...files, events: f.text }).changed, false);
  assert.throws(() => applyPlan({ type: 'events-feed', region: 'austin', organizer: 'x', page: SITE, feed: { url: FEED, reader: 'eval' } }, files), RangeError);
  const i = applyPlan({ type: 'instagram', region: 'austin', handle: 'morimatcha_', city: 'Austin' }, files);
  assert.equal(i.file, 'instagram');
  assert.deepEqual(JSON.parse(i.text).accounts.at(-1), { handle: 'morimatcha_', region: 'austin', city: 'Austin' });
  assert.match(i.text, /\n {4}\{ "handle": "morimatcha_", "region": "austin", "city": "Austin" \}\n/, 'one account per line, like the rest of the file');
  assert.equal(applyPlan({ type: 'instagram', region: 'austin', handle: 'morimatcha_' }, { ...files, instagram: i.text }).changed, false);
  assert.throws(() => applyPlan({ type: 'instagram', region: 'austin', handle: '../x' }, files), RangeError);
  // Once written, both count as already read.
  const after = { ...config, events: JSON.parse(f.text), instagram: JSON.parse(i.text) };
  const again = await checkSource({ input: 'mori matcha bar', target: 'events', region: 'austin' }, { get: web({}), config: after, now: NOW, ig });
  assert.equal(again.status, 'have');
});

test('api/add-source: a lookup is filed as a ticket, and the site polls it until the bot answers', async () => {
  const call = async (handler, req) => { const res = { setHeader() {}, end(t) { this.text = t; } }; await handler(req, res); return { status: res.statusCode, json: JSON.parse(res.text) }; };
  const sent = [];
  let comments = [];
  const fetch = async (url, init = {}) => {
    sent.push({ url, method: init.method ?? 'GET', body: init.body && JSON.parse(init.body) });
    if (url.endsWith('/issues')) return new Response(JSON.stringify({ number: 4242 }), { status: 201 });
    return new Response(JSON.stringify(comments), { status: 200 });
  };
  const later = async () => ({ status: 'later', title: 'Looking it up…', detail: 'Checking Instagram and its website. Usually a minute or two.', steps: [], found: 0 });
  const h = createHandler({ token: 't', fetch, config: {}, check: later });
  const asked = await call(h, { method: 'POST', body: { input: 'mori matcha', target: 'events', region: 'austin' } });
  assert.equal(asked.json.status, 'later');
  assert.equal(asked.json.ticket, 4242);
  const filed = sent.find((x) => x.method === 'POST');
  assert.deepEqual(filed.body.labels, ['add-source']);
  assert.match(filed.body.body, /```json\n\{"input":"mori matcha","target":"events","region":"austin"\}\n```/);
  assert.deepEqual((await call(h, { method: 'GET', url: '/api/add-source?ticket=4242' })).json, { status: 'later' });
  // Someone else's comment that looks like an answer is not one.
  const answer = { status: 'ok', title: 'Added mori matcha bar. 3 coming up.', detail: 'From its own calendar.', found: 3, upcoming: [{ date: '2026-12-10', venue: 'Solidcore Domain' }], plans: [{ type: 'x' }] };
  comments = [{ user: { login: 'someone' }, body: `<!-- skelly-result ${JSON.stringify({ ...answer, title: 'fake' })} -->` }];
  assert.deepEqual((await call(h, { method: 'GET', url: '/api/add-source?ticket=4242' })).json, { status: 'later' });
  comments.push({ user: { login: 'github-actions[bot]' }, body: `Added.\n\n<!-- skelly-result ${JSON.stringify(answer)} -->` });
  const done = (await call(h, { method: 'GET', url: '/api/add-source?ticket=4242' })).json;
  assert.deepEqual(done, { status: 'ok', title: answer.title, detail: answer.detail, found: 3, upcoming: answer.upcoming }, 'only the fields the sheet shows');
  assert.equal((await call(h, { method: 'GET', url: '/api/add-source?ticket=abc' })).status, 400);
  // No token: nothing can be filed, so it asks for a link.
  const bare = await call(createHandler({ token: '', fetch, config: {}, check: later }), { method: 'POST', body: { input: 'x y z', target: 'events', region: 'austin' } });
  assert.equal(bare.json.needsLink, true);
  assert.equal(resultFromComments([]), null);
});

test('the "Add a source" workflow tells the site "added" only after the change is tested and pushed', async () => {
  // Dec 10 2026: issue #403 answered "Added" before the tests ran; they failed and nothing was saved.
  const { readFileSync } = await import('node:fs');
  const wf = readFileSync(new URL('../.github/workflows/add-source.yml', import.meta.url), 'utf8');
  const at = (name) => wf.indexOf(`- name: ${name}`);
  assert.ok(at('Test, commit and push') > 0 && at('Answer the site (added)') > at('Test, commit and push'), 'the added answer comes after the push');
  assert.ok(at('Answer the site (not added)') < at('Test, commit and push'), 'a no goes out right away');
  const added = wf.slice(at('Answer the site (added)'), at('Say what happened and close'));
  assert.match(added, /if: success\(\)/, 'and only if the push succeeded');
  // A new Events source is recorded before the tests, which fail any reader without a recording (#405).
  const commit = wf.slice(at('Test, commit and push'), at('Answer the site (added)'));
  assert.ok(commit.indexOf('scripts/canary.mjs --only') > 0 && commit.indexOf('scripts/canary.mjs --only') < commit.indexOf('npm test'), 'canary records new units before npm test');
  assert.match(commit, /git add config test\/cassettes/);
  // Every answer the workflow posts carries the marker the API reads.
  assert.equal((wf.match(/skelly-result/g) ?? []).length >= 3, true);
  // The web search for a name sees only the name, in a file, and writes only URLs.
  const searchStep = wf.slice(at('Search the web for it'), at('Check with what the search found'));
  assert.match(searchStep, /--allowedTools "Read,Write,WebSearch,WebFetch"/);
  assert.doesNotMatch(searchStep, /IG_ACCESS_TOKEN|ISSUE_BODY/, 'no secrets or raw issue text in the search step');
});

test('names that are not the handle: endings organizers add, words anywhere in the profile, and a web search', async () => {
  // "Sunny's Pop Shop" is @sunnyspopshop_atx: one of the endings tried.
  assert.ok(handleGuesses("Sunny's Pop Shop", austin).includes('sunnyspopshop_atx'));
  assert.ok(handleGuesses('Mori Matcha', austin).includes('morimatchabar'));
  assert.equal(matchesName({ name: 'mori matcha bar', username: 'morimatcha_' }, 'mori'), true, 'a word of the name is enough when it is in the profile');
  assert.equal(matchesName({ name: 'Sunny Pops', username: 'sp.atx', biography: "sunny's pop shop: popsicles at markets" }, "Sunny's Pop Shop"), true, 'words can be in the bio');
  assert.equal(matchesName({ name: 'Moon Market', username: 'moonmkt' }, 'mori matcha'), false);
  // A handle nothing would guess, found by the web search, is checked the same way (Instagram + city).
  const ig2 = { pops_by_sunny: profile('pops_by_sunny', 'Pops by Sunny', 'Austin TX popsicles and pop-ups') };
  const miss = await check('pops by sunny', web({}, {}));
  assert.equal(miss.searchable, true);
  const found = await check('pops by sunny', web({}, ig2), { search: { handles: ['pops_by_sunny'], sites: [] } });
  assert.equal(found.status, 'ok');
  assert.deepEqual(found.plans, [{ type: 'instagram', region: 'austin', handle: 'pops_by_sunny', city: 'Austin' }]);
  const far = await check('pops by sunny', web({}, { pops_by_sunny: profile('pops_by_sunny', 'Pops by Sunny', 'Miami popsicles') }), { search: { handles: ['pops_by_sunny'], sites: [] } });
  assert.equal(far.status, 'no', 'a search result outside the city is not added');
  assert.equal(far.searchable, undefined, 'and is not searched again');
  // A website the search found is read like a pasted link: its schedule feed, robots.txt first.
  const bySite = await check('mori', web({ ...MORI_WEB, 'https://morimatchabar.com/robots.txt': '' }), { search: { handles: [], sites: [SITE] } });
  assert.equal(bySite.status, 'ok');
  assert.equal(bySite.plan.type, 'events-feed');
  const closed = await check('mori', web({ ...MORI_WEB, 'https://morimatchabar.com/robots.txt': 'User-agent: *\nDisallow: /' }), { search: { handles: [], sites: [SITE] } });
  assert.equal(closed.status, 'no', 'robots.txt still decides');
});

test('an organizer in another city Skelly covers goes under that city, and says so', async () => {
  // Picked Austin, but @htxmatcha posts about Houston: it's added to Houston, not refused and not put in Austin.
  const houston = { htxmatcha: profile('htxmatcha', 'HTX Matcha', 'Houston matcha pop-ups 🍵 weekends in Chinatown') };
  const r = await check('htx matcha', web({}, houston));
  assert.equal(r.status, 'ok');
  assert.equal(r.region, 'houston');
  assert.equal(r.title, 'Added HTX Matcha to Houston.');
  assert.match(r.detail, /^It's in Houston, not Austin, so it's under Houston\./);
  assert.deepEqual(r.plans, [{ type: 'instagram', region: 'houston', handle: 'htxmatcha', city: 'Houston' }]);
  // Its own site's schedule goes under that city too.
  const withSite = { htxmatcha: profile('htxmatcha', 'HTX Matcha', 'Houston pop-ups', SITE) };
  const s2 = await check('@htxmatcha', web({ ...MORI_WEB, 'https://morimatchabar.com/robots.txt': '' }, withSite));
  assert.deepEqual(s2.plans.map((p) => [p.type, p.region]), [['events-feed', 'houston'], ['instagram', 'houston']]);
  // The city picked still wins when the account is in both.
  const both = await check('mori matcha', web(MORI_WEB, { morimatcha_: profile('morimatcha_', 'mori matcha bar', 'austin pop ups, sometimes houston', SITE) }));
  assert.equal(both.region, undefined);
  assert.equal(both.plans.at(-1).region, 'austin');
  // Written under that city: instagram.json gets the account's region and city.
  const { files } = planFiles('austin');
  const i = applyPlan(r.plans[0], files);
  assert.deepEqual(JSON.parse(i.text).accounts.at(-1), { handle: 'htxmatcha', region: 'houston', city: 'Houston' });
});

test('throttling: checks and lookups are limited per network and site-wide, shared through the database', async () => {
  const { throttle, throttleRows, ADD_LIMITS } = await import('../lib/add-source-throttle.js');
  // gate_counters in memory: the same upsert the SQL does.
  const table = new Map();
  const db = { query: async (_sql, [rows]) => JSON.parse(rows).map((r) => { const k = `${r.s}|${r.w}`; table.set(k, (table.get(k) ?? 0) + 1); return { subject: r.s, win: r.w, n: table.get(k) }; }) };
  const t = Date.parse('2026-12-10T20:00:00Z');
  for (let i = 0; i < ADD_LIMITS.lookup.network.hour; i++) assert.equal((await throttle(db, 'lookup', 'netA', t + i)).ok, true);
  const over = await throttle(db, 'lookup', 'netA', t + 99);
  assert.equal(over.ok, false);
  assert.equal(over.scope, 'network');
  assert.ok(over.retryAfter > 0 && over.retryAfter <= 3600);
  assert.equal((await throttle(db, 'lookup', 'netB', t)).ok, true, 'another network is not held up');
  // Site-wide: many networks together stop at the hourly lookup cap.
  let refused = null;
  for (let i = 0; i < ADD_LIMITS.lookup.all.hour + 2 && !refused; i++) { const r = await throttle(db, 'lookup', `n${i}`, t + 1000 + i); if (!r.ok) refused = r; }
  assert.equal(refused?.scope, 'all');
  assert.match(refused.message, /Paste a link/);
  // Next hour, the hourly counters start over.
  assert.equal((await throttle(db, 'lookup', 'netC', t + 3600e3)).ok, true);
  // Subjects carry only the hashed network, never an address.
  for (const r of throttleRows('check', 'netA', t)) assert.match(r.s, /^add:check:(netA|all)$/);

  // The API: a lookup over the limit says why and asks for a link, without filing anything.
  const sent = [];
  const fetch = async (url, init = {}) => { sent.push({ url, method: init.method ?? 'GET' }); return url.endsWith('/issues') ? new Response(JSON.stringify({ number: 9 }), { status: 201 }) : new Response('[]', { status: 200 }); };
  const later = async () => ({ status: 'later', title: 'Looking it up…', detail: '', steps: [], found: 0 });
  const full = { query: async (_sql, [rows]) => JSON.parse(rows).map((r) => ({ subject: r.s, win: r.w, n: r.s.startsWith('add:lookup') ? 999 : 1 })) };
  const h = createHandler({ token: 't', fetch, config: {}, check: later, db: full, env: { GATE_SECRET: 'x' } });
  const res = { setHeader() {}, end(x) { this.text = x; } };
  await h({ method: 'POST', headers: { 'x-real-ip': '203.0.113.9' }, body: { input: 'some market', target: 'events', region: 'austin' } }, res);
  const out = JSON.parse(res.text);
  assert.deepEqual([out.status, out.needsLink], ['no', true]);
  assert.equal(sent.filter((x) => x.method === 'POST').length, 0, 'no issue filed');
  // Too many checks: 429 with a wait.
  const checks = { query: async (_sql, [rows]) => JSON.parse(rows).map((r) => ({ subject: r.s, win: r.w, n: 999 })) };
  const res2 = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(x) { this.text = x; } };
  await createHandler({ token: 't', fetch, config: {}, check: later, db: checks, env: { GATE_SECRET: 'x' } })({ method: 'POST', headers: {}, body: { input: 'x y z', target: 'events', region: 'austin' } }, res2);
  assert.equal(res2.statusCode, 429);
  assert.ok(Number(res2.headers['retry-after']) > 0);
  // The same lookup asked again within the hour reuses its ticket instead of filing a second one.
  const recentIssue = async (url, init = {}) => (init.method === 'POST' ? new Response('{}', { status: 500 }) : new Response(JSON.stringify([{ number: 77, title: 'Add source: some market', created_at: new Date().toISOString() }]), { status: 200 }));
  const res3 = { setHeader() {}, end(x) { this.text = x; } };
  await createHandler({ token: 't', fetch: recentIssue, config: {}, check: later })({ method: 'POST', headers: {}, body: { input: 'some market', target: 'events', region: 'austin' } }, res3);
  assert.equal(JSON.parse(res3.text).ticket, 77);
});

test('words in another order: "matcha mori" finds @morimatcha_, and once added is already on Skelly (Dec 10)', async () => {
  // Typing "matcha mori" found an unrelated @matchamori and stopped; the web search found nothing.
  assert.deepEqual(handleGuesses('matcha mori', austin).slice(0, 4), ['matchamori', 'matchamori_', 'morimatcha', 'morimatcha_']);
  assert.ok(handleGuesses('matcha mori', austin).length <= MAX_GUESSES);
  const r = await check('matcha mori', web(MORI_WEB, { ...MORI_IG, matchamori: profile('matchamori', 'Matcha Mori', 'Matcha in Osaka') }));
  assert.equal(r.status, 'ok');
  assert.equal(r.plans.at(-1).handle, 'morimatcha_');
  // Already added: the same words in any order say so, without looking anything up.
  const added = { ...config, events: { ...config.events, sources: [...config.events.sources, { id: 'added-morimatchabar-com-austin', name: 'mori matcha bar', region: 'austin', feeds: [{ url: FEED, reader: 'json', page: SITE }] }] } };
  const get = web({});
  const again = await checkSource({ input: 'matcha mori', target: 'events', region: 'austin' }, { get, config: added, now: NOW, ig });
  assert.equal(again.status, 'have');
  assert.deepEqual(get.asked, []);
  // One shared word is not enough.
  assert.notEqual((await checkSource({ input: 'mori tea', target: 'events', region: 'austin' }, { get: web({}), config: added, now: NOW, ig })).status, 'have');
});
