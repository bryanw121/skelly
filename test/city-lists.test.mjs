// A city's court calendars and sign-ups (web/city-lists.ts, #330): /v1 says what the published files
// say, and the files, then the copy on the device, stand in when it doesn't.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { wrapPglite, migrate } from '../lib/db.js';
import { courtParts, programParts } from '../lib/city-parts.js';
import { persistParts } from '../lib/city-parts-db.js';
import { persistPrograms } from '../lib/programs-db.js';
import { buildFeed } from '../lib/programs/feed.js';
import { loadRegions } from '../lib/regions.js';
import { createHandler } from '../api/v1.js';
import { createV1 } from '../web/v1.ts';
import { createBooking } from '../web/booking.ts';
import { createCityLists } from '../web/city-lists.ts';
import { createPrograms } from '../web/programs.ts';

const NOW = Date.parse('2026-12-19T18:00:00Z'), TODAY = '2026-12-19', AT = new Date(NOW).toISOString();
const regions = loadRegions().map((r) => r.info);
const [A, B] = regions.map((r) => r.id);
const quiet = () => {};
const prog = (id, o = {}) => ({ id, kind: 'league', sport: 'volleyball', surface: 'indoor', region: A, state: 'TX', series: null, org: 'Org', source_id: 's', title: id, venue: 'Gym', city: 'Town', address: null, format: null,
  divisions: [], starts_on: '2027-01-10', ends_on: '2027-03-01', weekdays: ['Sunday'], registration_opens: null, registration_deadline: null, waitlist_on: null, team_price: '$600', individual_price: null, price_note: null, price_changes_on: null,
  status: 'open', signup_url: `https://x.test/${id}`, source_url: `https://x.test/${id}`, ...o });
const CONFIG = { sources: [{ id: 'good', name: 'Good League', region: A }, { id: 'down', name: 'Down League', region: A }, { id: 'far', name: 'Far League', region: B }] };
const PROGRAMS = buildFeed({ now: NOW, config: CONFIG, results: [
  { id: 'good', programs: [
    // No deadline, one deadline and two on the same day: the order on the page is the file's.
    prog('Z no deadline', { starts_on: '2026-12-20' }), prog('Late', { registration_deadline: '2027-02-01' }), prog('b same day', { registration_deadline: '2026-12-30' }), prog('A same day', { registration_deadline: '2026-12-30' }),
    prog('Cup', { kind: 'tournament' }), prog('Statewide Cup', { kind: 'tournament', region: null, org: 'NAGVA' }), prog('Elsewhere Cup', { kind: 'tournament', region: null, state: 'WA' }), prog('Pickle', { sport: 'pickleball' }),
    ...Array.from({ length: 60 }, (_, i) => prog(`Many ${i}`, { registration_deadline: '2027-01-05' })), // more than one page
  ] },
  { id: 'down', error: 'HTTP 503' }, { id: 'far', programs: [prog('Far', { region: B })] }] });
const hall = (id, region, o = {}) => ({ id, region, calendar: `https://${id}.test`, hours: Array(7).fill(['06:00', '23:00']), facilities: [{ id, name: id, city: 'Town', venueId: id, courts: [{ name: '1', days: { [TODAY]: [['09:00', '10:00']] } }] }], ...o });
const COURTS = { fetchedAt: AT, from: TODAY, days: 14, venues: [hall('c1', A, { note: 'Ring the bell' }), hall('c2', A, { sport: 'pickleball', stale: true }), hall('far', B)], errors: [{ venue: 'c2', sport: 'pickleball', calendar: 'https://c2.test', message: 'HTTP 503' }] };
const FILES = { 'data/courts.json': COURTS, 'data/programs.json': PROGRAMS };

/** A device's lists: `files` by address, the real /v1 over `db` (null: none on this page), `asked` what was read. */
function device({ v1 = null, files = FILES, store = new Map(), slowMs = 1500 } = {}) {
  const asked = [];
  const lists = createCityLists({ base: 'data/', slowMs, v1: () => v1, store: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
    getJson: async (url) => { asked.push(url); if (!files[url]) throw new Error(`${url}: HTTP 404`); return JSON.parse(JSON.stringify(files[url])); } });
  return { lists, asked, store };
}
/** /v1 as the page reaches it, over a database the jobs wrote (or an empty one). */
async function gate({ written = true } = {}) {
  const raw = wrapPglite(new PGlite());
  await migrate(raw, { log: quiet });
  const db = { ...raw, end: async () => {} }, job = { url: 'postgres://x', open: async () => db, log: quiet };
  if (written) {
    assert.equal((await persistPrograms({ ...job, feed: PROGRAMS, parts: programParts(PROGRAMS, { regions }) })).ok, true);
    assert.equal((await persistParts({ ...job, at: AT, rows: courtParts(COURTS, { regions, calendars: COURTS.venues }) })).ok, true);
  }
  const handler = createHandler({ db, env: { GATE_SECRET: 's' }, now: () => new Date(NOW), regions, log: quiet });
  return createV1({ base: '/v1/', now: () => NOW, fetch: (url, { headers = {} } = {}) => new Promise((resolve, reject) => {
    const out = {}, res = { statusCode: 200, setHeader: (k, v) => { out[k] = v; }, end: (body) => resolve(new Response(body, { status: res.statusCode, headers: out })) };
    handler({ method: 'GET', url, headers: { ...headers, 'x-real-ip': '203.0.113.5' } }, res).catch(reject);
  }) });
}
const refuses = { whole: async () => { throw new Error('/v1/x: HTTP 503'); } };

/** Everything Sports says from these lists in a city: the cards, the court lanes and what couldn't be read. */
function says(city, courts, programs) {
  const out = {};
  for (const sport of ['volleyball', 'pickleball']) {
    const p = createPrograms({ st: { sport }, feed: () => programs, region: () => city, today: () => TODAY, ago: (iso) => iso });
    const b = createBooking({ st: { sport, tab: 'all', view: 'booking' }, schedule: () => ({}), courts: () => courts, region: () => city, today: () => TODAY, day: () => TODAY, near: () => false, milesTo: () => null, placeOf: () => null });
    out[sport] = { leagues: p.sections('league', p.list('league')), cups: p.sections('tournament', p.list('tournament')), hosts: p.hosts(p.list('league')), facilities: b.facilities() };
  }
  return JSON.parse(JSON.stringify({ ...out, at: [courts.fetchedAt, programs.generatedAt] }));
}

test('every city: the cards, their order and the court lanes are the same from /v1 as from the published files', async () => {
  const v1 = await gate();
  for (const city of regions.slice(0, 3)) {
    const file = device(), live = device({ v1 });
    const said = says(city, await live.lists.courts(city.id), await live.lists.programs(city.id));
    assert.deepEqual(said, says(city, await file.lists.courts(city.id), await file.lists.programs(city.id)), city.id);
    assert.deepEqual(live.asked, [], 'no published file');
    if (city.id === A) assert.deepEqual([said.volleyball.leagues[1].cards.length + said.volleyball.leagues[0].cards.length, said.volleyball.facilities.length, said.pickleball.facilities.length], [64, 1, 1], 'there was something to compare');
  }
});

test('what the last check could not read is named for the open city only', async () => {
  const { lists } = device({ v1: await gate() });
  assert.deepEqual((await lists.programs(A)).sources, [{ id: 'down', name: 'Down League', ok: false }]);
  assert.deepEqual((await lists.courts(A)).errors, COURTS.errors);
  assert.deepEqual([(await lists.programs(B)).sources, (await lists.courts(B)).errors], [[], []], "not another city's");
});

test('the file answers without /v1, when it refuses, when nothing was written yet, and is read once for every city', async () => {
  for (const v1 of [null, refuses, await gate({ written: false })]) {
    const d = device({ v1 });
    assert.deepEqual([await d.lists.courts(A), await d.lists.programs(A)], [COURTS, JSON.parse(JSON.stringify(PROGRAMS))]);
    await d.lists.courts(B);
    assert.deepEqual(d.asked, ['data/courts.json', 'data/programs.json']);
  }
  const noCities = device({ v1: refuses });
  assert.equal((await noCities.lists.courts('')).fetchedAt, AT, 'data from before cities');
});

test('a slow /v1: the file is asked too, and whichever comes first is shown', async () => {
  let go;
  const held = { whole: () => new Promise((r) => { go = () => r({ head: { generatedAt: 'v1' }, rows: [] }); }) };
  const d = device({ v1: held, slowMs: 5 });
  assert.equal((await d.lists.courts(A)).fetchedAt, AT);
  const noFile = device({ v1: held, slowMs: 5, files: {} }), late = noFile.lists.programs(A);
  await new Promise((r) => setTimeout(r, 30));
  go();
  assert.equal((await late).generatedAt, 'v1');
});

test('court calendars without a pre-built file come from the live API', async () => {
  const d = device({ files: { 'api/courts?days=7': COURTS } });
  assert.equal((await d.lists.courts(A)).fetchedAt, AT);
  assert.deepEqual(d.asked, ['data/courts.json', 'api/courts?days=7']);
});

test('with no connection the last copy of this city draws; without one, why', async () => {
  const store = new Map(), before = device({ v1: await gate(), store });
  const courts = await before.lists.courts(A), programs = await before.lists.programs(A);
  const off = device({ v1: refuses, files: {}, store });
  assert.deepEqual([await off.lists.courts(A), await off.lists.programs(A)], [courts, programs]);
  await assert.rejects(off.lists.programs(B), { message: 'data/programs.json: HTTP 404' });
  store.set('skelly.programs', '{');
  await assert.rejects(off.lists.programs(A), { message: 'data/programs.json: HTTP 404' });
  const n = off.asked.length;
  await assert.rejects(off.lists.programs(A));
  assert.equal(off.asked.length, n + 1, 'a file that failed is asked for again');
});
