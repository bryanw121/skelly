// A city's court calendars and sign-ups (web/city-lists.ts, #330): /v1 says what the published files
// say, and the files, then the copy on the device, stand in when it doesn't.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { wrapPglite, migrate, persistRun } from '../lib/db.js';
import { courtParts, programParts, scheduleParts } from '../lib/city-parts.js';
import { persistParts } from '../lib/city-parts-db.js';
import { persistPrograms } from '../lib/programs-db.js';
import { buildFeed } from '../lib/programs/feed.js';
import { loadRegions } from '../lib/regions.js';
import { toOccurrences } from '../lib/occurrences.js';
import { createHandler } from '../api/v1.js';
import { createV1 } from '../web/v1.ts';
import { createBooking } from '../web/booking.ts';
import { createCityLists } from '../web/city-lists.ts';
import { createDaySessions } from '../web/day-sessions.ts';
import { sourceRows } from '../web/meta-line.ts';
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
const play = (id, o = {}) => ({ id, title: id, sport: 'volleyball', region: A, timezone: regions[0].timezone, sourceId: 'gym', venue: 'Gym', venueId: 'gym', city: 'Town', surface: 'indoor', type: 'Open play', source: 'https://gym.test/list', verifiedAt: TODAY, start: '18:00', end: '20:00', date: TODAY, signup: { url: 'https://gym.test/join', label: 'Join' }, ...o });
const WEEK = Array.from({ length: 7 }, (_, i) => `2026-12-${19 + i}`);
const SCHEDULE = { schemaVersion: 2, generatedAt: AT, region: { id: A }, sources: [{ id: 'gym', name: 'The Gym', sport: 'volleyball', region: A, ok: false, checkedAt: AT, count: 3, warnings: ['odd row'] }],
  sessions: [play('weekly', { date: undefined, days: ['Sat', 'Wed'] }), play('late', { date: WEEK[6], start: '22:00', end: '24:30' }), play('after the week', { date: '2026-12-26' }), play('all day', { start: '08:00', end: '22:00' }), play('no time yet', { start: null, end: null }),
    ...Array.from({ length: 130 }, (_, i) => play(`Pickle ${i}`, { sport: 'pickleball', sourceId: 'manual', date: WEEK[i % 7], start: `${String(7 + (i % 12)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`, end: '20:00' }))], // three pages
  publicCourts: { note: 'First come', courts: [{ park: 'Lake Park', address: '1 Lake Rd', lat: 30, lng: -97, surface: 'sand', courts: 2, region: A }] },
  venues: [{ id: 'gym', name: 'The Gym', address: '1 Gym Rd', city: 'Town', lat: 30.1, lng: -97.1, region: A, bookingLink: { sport: 'volleyball', url: 'https://gym.test/book', price: '$40/hr' } }] };
const FILES = { [`data/regions/${A}/schedule.json`]: SCHEDULE, 'data/courts.json': COURTS, 'data/programs.json': PROGRAMS };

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
    const cities = regions.map((region) => (region.id === A ? { ...SCHEDULE, region } : { generatedAt: AT, region, sources: [], sessions: [], venues: [] }));
    assert.equal((await persistRun({ ...job, result: { out: SCHEDULE, feed: toOccurrences(SCHEDULE.sessions, { now: new Date(NOW) }), findings: [] }, parts: scheduleParts(cities, { regions: [] }), startedAt: NOW, finishedAt: NOW })).ok, true);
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

/** Everything Sports says from a schedule: each day's list, its places and sources, and the free courts. */
function plays(schedule, sport) {
  const st = { sport, tab: 'all', section: 'sports', view: 'openplay', showAll: false, di: 0 };
  const d = createDaySessions({ st, schedule: () => schedule, cityName: () => 'Town', week: () => WEEK, now: () => ({ iso: TODAY, minutes: 720 }), tz: () => regions[0].timezone, win: () => null, query: () => '', milesTo: () => null, calendar: () => {}, save: () => {}, isSaved: () => false });
  const b = createBooking({ st, schedule: () => schedule, courts: () => null, region: () => regions[0], today: () => TODAY, day: () => TODAY, near: () => false, milesTo: () => null, placeOf: d.placeOf });
  return JSON.parse(JSON.stringify({ days: WEEK.map((day) => d.list(day)), counts: WEEK.map((day) => d.on(day).length), free: b.freeCourts(), links: b.links(), at: schedule.generatedAt, sources: sourceRows(schedule.sources, sport, (iso) => iso) }, (k, v) => (typeof v === 'function' ? 'yes' : v ?? null)));
}

test('a sport\'s week says what the published schedule says, every page of it, and the city\'s places are read once', async () => {
  const v1 = await gate(), asked = [], live = device({ v1: { whole: (path) => { asked.push(path); return v1.whole(path); } } }), file = device();
  for (const sport of ['volleyball', 'pickleball']) {
    const said = plays(await live.lists.schedule(A, sport, WEEK[0], WEEK[6]), sport);
    assert.deepEqual(said, plays(await file.lists.schedule(A, sport, WEEK[0], WEEK[6]), sport), sport);
    assert.deepEqual(said.counts, sport === 'volleyball' ? [2, 0, 0, 0, 1, 0, 1] : [19, 19, 19, 19, 18, 18, 18], 'there was something to compare');
  }
  await live.lists.schedule(A, 'volleyball', WEEK[0], WEEK[6]);
  assert.deepEqual([live.asked, asked.sort()], [[], [`places?city=${A}`, `sessions?city=${A}&sport=pickleball&from=${WEEK[0]}&to=${WEEK[6]}`, `sessions?city=${A}&sport=volleyball&from=${WEEK[0]}&to=${WEEK[6]}`, `sources?city=${A}`]]);
  assert.equal((await live.lists.schedule(B, 'volleyball', WEEK[0], WEEK[6])).sessions.length, 0, 'a city with nothing on says so');
});

test('the schedule\'s file stands in, and says it has everything; offline, the last copy of this sport', async () => {
  for (const v1 of [refuses, await gate({ written: false })]) {
    const d = device({ v1 });
    for (const sport of ['volleyball', 'pickleball']) assert.deepEqual(await d.lists.schedule(A, sport, WEEK[0], WEEK[6]), JSON.parse(JSON.stringify({ ...SCHEDULE, every: true, calendars: v1.base ? `/v1/calendar/${A}/` : `data/regions/${A}/` })));
    assert.deepEqual(d.asked, [`data/regions/${A}/schedule.json`], 'read once');
  }
  const store = new Map(), had = await device({ v1: await gate(), store }).lists.schedule(A, 'volleyball', WEEK[0], WEEK[6]);
  const off = device({ v1: { ...refuses, base: '/v1/' }, files: {}, store });
  assert.deepEqual(JSON.parse(JSON.stringify(await off.lists.schedule(A, 'volleyball', WEEK[1], WEEK[6]))), JSON.parse(JSON.stringify(had)));
  await assert.rejects(off.lists.schedule(A, 'pickleball', WEEK[0], WEEK[6]), /schedule\.json: HTTP 404/, 'never one sport\'s as another\'s');
});

test("the calendar to subscribe to is /v1's wherever there is one, even when the list came from a file: a calendar app keeps that address (#330)", async () => {
  const before = async (v1) => (await device({ v1 }).lists.schedule(A, 'volleyball', WEEK[0], WEEK[6])).calendars;
  assert.deepEqual([await before(await gate()), await before({ ...refuses, base: 'https://skellyevents.com/v1/' }), await before(null)], [`/v1/calendar/${A}/`, `https://skellyevents.com/v1/calendar/${A}/`, `data/regions/${A}/`]);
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
  const off = device({ v1: { ...refuses, base: '/v1/' }, files: {}, store });
  assert.deepEqual([await off.lists.courts(A), await off.lists.programs(A)], [courts, programs]);
  await assert.rejects(off.lists.programs(B), { message: 'data/programs.json: HTTP 404' });
  store.set('skelly.programs', '{');
  await assert.rejects(off.lists.programs(A), { message: 'data/programs.json: HTTP 404' });
  const n = off.asked.length;
  await assert.rejects(off.lists.programs(A));
  assert.equal(off.asked.length, n + 1, 'a file that failed is asked for again');
});
