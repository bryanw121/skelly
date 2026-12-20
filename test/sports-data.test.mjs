// What the Sports tab loads (web/sports-data.ts, moved out of app.js, #191).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSportsData, getJson } from '../web/sports-data.ts';

const AUSTIN = { id: 'austin' }, DALLAS = { id: 'dallas' };
/** Files by address; a function is called, a missing one fails like a 404. */
const make = (files) => {
  const asked = [];
  const data = createSportsData({ base: 'data/', maps: 'maps/', getJson: async (url) => {
    asked.push(url);
    const f = files[url];
    if (f === undefined) throw new Error(`${url}: HTTP 404`);
    return typeof f === 'function' ? f() : f;
  } });
  return { data, asked };
};
/** A file that arrives (or fails) when the test says so. */
const later = () => { let done, fail; const p = new Promise((a, b) => { done = a; fail = b; }); return { file: () => p, done, fail }; };

test('the index, the maps and the open city; an unknown city opens the first one', async () => {
  const { data, asked } = make({ 'data/index.json': { regions: [AUSTIN, DALLAS] }, 'maps/maps.json': { maps: [1] } });
  assert.deepEqual([data.index, data.maps, data.regions()], [null, null, []]);
  await data.loadIndex();
  assert.deepEqual([data.regions(), data.maps], [[AUSTIN, DALLAS], { maps: [1] }]);
  assert.equal(data.pick('nowhere'), AUSTIN);
  data.pick('dallas');
  assert.deepEqual([data.region, data.folder()], [DALLAS, 'data/regions/dallas/']);
  await settled();
  assert.deepEqual(asked, ['data/index.json', 'maps/maps.json'], 'Events needs no schedule (#330)');
});

test('the maps file is asked for with the index, not after it (#330)', async () => {
  const index = later(), { data, asked } = make({ 'data/index.json': index.file, 'maps/maps.json': { maps: [] } });
  const loading = data.loadIndex();
  assert.deepEqual(asked, ['data/index.json', 'maps/maps.json']);
  index.done({ regions: [AUSTIN] });
  await loading;
  assert.deepEqual(data.regions(), [AUSTIN]);
});

/** Every list that is on its way has arrived. */
const settled = () => new Promise((r) => setTimeout(r, 20));
const WEEK = ['2026-12-19', '2026-12-20'], NEXT = ['2026-12-20', '2026-12-21'];
/** Sports drawn: what it asks for has come (`n`: how many times it was told so). */
const draws = async (data, sport = 'volleyball', week = WEEK) => { let n = 0; data.needSchedule(sport, week, () => { n++; }); await import('../web/city-lists.ts'); await settled(); return n; };

test('without an index the combined schedule is the one city; without maps.json there are no maps', async () => {
  const { data, asked } = make({ 'data/schedule.json': { region: 'all' } });
  assert.equal(await draws(data), 0, 'a draw before a city is open: whose to read is not known yet');
  assert.deepEqual(asked, []);
  await data.loadIndex();
  assert.deepEqual([data.index, data.maps, data.pick('austin')], [null, { maps: [] }, null]);
  await draws(data);
  assert.deepEqual([data.schedule, data.folder()], [{ region: 'all', every: true }, 'data/']);
});

test('a schedule that fails says why and leaves none, not the last city\'s; opening the city again asks again', async () => {
  const files = { 'data/index.json': { regions: [AUSTIN, DALLAS] }, 'data/regions/austin/schedule.json': { region: 'austin' } }, { data } = make(files);
  await data.loadIndex();
  data.pick('austin'); await draws(data);
  data.pick('dallas');
  assert.equal(data.schedule, null, 'nothing can draw Austin\'s games under Dallas\'s name (#191)');
  assert.equal(await draws(data), 1);
  assert.deepEqual([data.schedule, data.scheduleError], [null, 'data/regions/dallas/schedule.json: HTTP 404']);
  assert.equal(await draws(data), 0, 'not at every redraw');
  files['data/regions/dallas/schedule.json'] = { region: 'dallas' };
  data.pick('dallas'); await draws(data);
  assert.deepEqual([data.schedule, data.scheduleError], [{ region: 'dallas', every: true }, null]);
});

test('the file has every sport and day: read once, whatever is picked (#330)', async () => {
  const { data, asked } = make({ 'data/index.json': { regions: [AUSTIN] }, 'data/regions/austin/schedule.json': { region: 'austin' } });
  await data.loadIndex(); data.pick('austin');
  for (const [sport, week] of [['volleyball', WEEK], ['pickleball', WEEK], ['pickleball', NEXT]]) await draws(data, sport, week);
  data.pick('austin');
  assert.deepEqual([asked.length, data.schedule], [3, { region: 'austin', every: true }]);
});

test('switching cities quickly: the open city\'s schedule stays, whichever file comes last, or fails last', async () => {
  for (const end of ['done', 'fail']) {
    const slow = later();
    const { data } = make({ 'data/index.json': { regions: [AUSTIN, DALLAS] }, 'data/regions/austin/schedule.json': slow.file, 'data/regions/dallas/schedule.json': { region: 'dallas' } });
    await data.loadIndex();
    data.pick('austin'); await draws(data);
    data.pick('dallas'); await draws(data);
    slow[end](end === 'done' ? { region: 'austin' } : new Error('offline'));
    await settled();
    assert.deepEqual([data.schedule, data.scheduleError], [{ region: 'dallas', every: true }, null]);
  }
});

test('from /v1, a sport and a week at a time: another sport\'s list loads, a new day keeps the last one up (#330)', async () => {
  const asked = [], held = {}, row = (path) => ({ starts_at: '2026-12-19T18:00:00Z', timezone: 'America/Chicago', title: path, attributes: {} });
  const v1 = { whole: async (path) => { if (path.startsWith('sessions')) { asked.push(path); await held[path.split('&')[2]]; } if (held.down) throw new Error('down'); return { head: { generatedAt: 'g' }, rows: path.startsWith('sessions') ? [row(path)] : [] }; } };
  const data = createSportsData({ base: 'data/', maps: 'maps/', v1: () => v1, getJson: async (url) => { if (url === 'data/index.json') return { regions: [AUSTIN] }; throw new Error('HTTP 404'); } });
  await data.loadIndex(); data.pick('austin');
  const title = () => data.schedule?.sessions[0].title;
  await draws(data);
  assert.equal(title(), 'sessions?city=austin&sport=volleyball&from=2026-12-19&to=2026-12-20');
  data.needSchedule('pickleball', WEEK, () => {});
  assert.equal(data.schedule, null, 'never volleyball\'s list as pickleball\'s, nor an empty day');
  await settled();
  assert.match(title(), /pickleball/);
  await draws(data);
  assert.deepEqual([/volleyball/.test(title()), asked.length], [true, 2], 'read once');
  const day = later(); held['from=2026-12-20'] = day.file();
  data.needSchedule('volleyball', NEXT, () => {});
  assert.match(title(), /from=2026-12-19/, 'past midnight the list stays up');
  day.done(); await settled();
  assert.match(title(), /from=2026-12-20/);
  held.down = true;
  assert.equal(await draws(data, 'volleyball', ['2026-12-21']), 1);
  assert.deepEqual([/from=2026-12-20/.test(title()), data.scheduleError], [true, null], 'and when the new day does not come');
});

test('court calendars and sign-ups are asked for when Sports first draws, once a city; another city\'s go at once (#330)', async () => {
  const { data, asked } = make({ 'data/index.json': { regions: [AUSTIN, DALLAS] }, 'data/courts.json': { fetchedAt: 'a' }, 'data/programs.json': { programs: [] } });
  await data.loadIndex();
  data.pick('austin');
  await settled();
  assert.deepEqual(asked, ['data/index.json', 'maps/maps.json'], 'Events asks for neither');
  let arrived = 0;
  for (let i = 0; i < 3; i++) data.needLists(() => { arrived++; });
  assert.deepEqual([data.courts, data.programs], [null, null]);
  await import('../web/city-lists.ts'); await settled();
  assert.deepEqual([data.courts, data.programs, data.courtsError, data.programsError, arrived], [{ fetchedAt: 'a' }, { programs: [] }, null, null, 2]);
  data.pick('dallas');
  data.needLists(() => { arrived++; });
  assert.deepEqual([data.courts, data.programs], [null, null], 'nothing can draw Austin\'s courts under Dallas\'s name');
  await settled();
  assert.deepEqual([data.courts, arrived, asked.length], [{ fetchedAt: 'a' }, 4, 4], 'the file has every city');
});

test('switching cities quickly: a list that comes late is not the open city\'s; one that fails says why', async () => {
  const slow = later(), v1 = { whole: (path) => (path === 'programs?city=austin' ? slow.file() : Promise.reject(new Error('down'))) };
  const data = createSportsData({ base: 'data/', maps: 'maps/', v1: () => v1, getJson: async (url) => { if (url === 'data/index.json') return { regions: [AUSTIN, DALLAS] }; throw new Error(`${url}: HTTP 404`); } });
  await data.loadIndex();
  let arrived = 0;
  data.pick('austin'); data.needLists(() => { arrived += 100; });
  data.pick('dallas'); data.needLists(() => { arrived++; });
  await settled();
  slow.done({ head: { generatedAt: 'x' }, rows: [{ id: 'austin-league' }] });
  await settled();
  assert.deepEqual([data.programs, data.programsError, data.courtsError, arrived], [null, 'data/programs.json: HTTP 404', 'api/courts?days=7: HTTP 404', 2]);
});

test('another city\'s dated sessions are asked for once, then say they arrived; a failure is quiet', async () => {
  const { data, asked } = make({ 'data/regions/dallas/occurrences.json': { occurrences: [] } });
  let arrived = 0;
  assert.equal(data.occurrences('dallas', () => arrived++), null);
  assert.equal(data.occurrences('dallas', () => arrived++), null);
  assert.equal(data.occurrences('waco', () => arrived++), null);
  await new Promise((r) => setTimeout(r));
  assert.deepEqual([data.occurrences('dallas', () => {}), data.occurrences('waco', () => {}), arrived], [{ occurrences: [] }, null, 1]);
  assert.equal(asked.length, 2);
});

test('getJson: the answer, or the address and its status', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => (url === 'good' ? new Response('{"a":1}') : new Response('', { status: 503 })));
  assert.deepEqual(await getJson('good'), { a: 1 });
  await assert.rejects(getJson('bad'), { message: 'bad: HTTP 503' });
});
