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
  const { data, asked } = make({ 'data/index.json': { regions: [AUSTIN, DALLAS] }, 'maps/maps.json': { maps: [1] }, 'data/regions/dallas/schedule.json': { region: 'dallas' } });
  assert.deepEqual([data.index, data.maps, data.regions()], [null, null, []]);
  await data.loadIndex();
  assert.deepEqual([data.regions(), data.maps], [[AUSTIN, DALLAS], { maps: [1] }]);
  assert.equal(data.pick('nowhere'), AUSTIN);
  assert.deepEqual(await data.loadSchedule(data.pick('dallas')), {});
  assert.deepEqual([data.region, data.schedule, data.folder()], [DALLAS, { region: 'dallas' }, 'data/regions/dallas/']);
  assert.deepEqual(asked, ['data/index.json', 'maps/maps.json', 'data/regions/dallas/schedule.json']);
});

test('the maps file is asked for with the index, not after it (#330)', async () => {
  const index = later(), { data, asked } = make({ 'data/index.json': index.file, 'maps/maps.json': { maps: [] } });
  const loading = data.loadIndex();
  assert.deepEqual(asked, ['data/index.json', 'maps/maps.json']);
  index.done({ regions: [AUSTIN] });
  await loading;
  assert.deepEqual(data.regions(), [AUSTIN]);
});

test('without an index the combined schedule is the one city; without maps.json there are no maps', async () => {
  const { data } = make({ 'data/schedule.json': { region: 'all' } });
  await data.loadIndex();
  assert.deepEqual([data.index, data.maps, data.pick('austin')], [null, { maps: [] }, null]);
  assert.deepEqual(await data.loadSchedule(null), {});
  assert.deepEqual([data.schedule, data.folder()], [{ region: 'all' }, 'data/']);
});

test('a schedule that fails says why and leaves none, not the last city\'s', async () => {
  const { data } = make({ 'data/index.json': { regions: [AUSTIN, DALLAS] }, 'data/regions/austin/schedule.json': { region: 'austin' } });
  await data.loadIndex();
  await data.loadSchedule(data.pick('austin'));
  assert.deepEqual(await data.loadSchedule(data.pick('dallas')), {});
  assert.deepEqual([data.schedule, data.scheduleError], [null, 'data/regions/dallas/schedule.json: HTTP 404']);
  await data.loadSchedule(data.pick('austin'));
  assert.deepEqual([data.schedule, data.scheduleError], [{ region: 'austin' }, null], 'and the next city that answers clears it');
});

test('picking another city drops the last one\'s schedule at once; picking the same one keeps it (#191)', async () => {
  const { data } = make({ 'data/index.json': { regions: [AUSTIN, DALLAS] }, 'data/regions/austin/schedule.json': { region: 'austin' } });
  await data.loadIndex();
  await data.loadSchedule(data.pick('austin'));
  data.pick('austin');
  assert.deepEqual(data.schedule, { region: 'austin' });
  data.pick('dallas');
  assert.equal(data.schedule, null, 'nothing can draw Austin\'s games under Dallas\'s name');
});

test('switching cities quickly: the open city\'s schedule stays, whichever file comes last, or fails last', async () => {
  for (const end of ['done', 'fail']) {
    const slow = later();
    const { data, asked } = make({ 'data/index.json': { regions: [AUSTIN, DALLAS] }, 'data/regions/austin/schedule.json': slow.file, 'data/regions/dallas/schedule.json': { region: 'dallas' } });
    await data.loadIndex();
    const austin = data.pick('austin'), first = data.loadSchedule(austin);
    await data.loadSchedule(data.pick('dallas'));
    slow[end](end === 'done' ? { region: 'austin' } : new Error('offline'));
    assert.deepEqual(await first, { stale: true });
    assert.deepEqual(data.schedule, { region: 'dallas' });
    const n = asked.length;
    assert.deepEqual(await data.loadSchedule(austin), { stale: true }, 'a city already left is not asked for');
    assert.equal(asked.length, n);
  }
});

test('court calendars: the pre-built file, else the live API, else an error', async () => {
  const built = make({ 'data/courts.json': { fetchedAt: 'a' } }), live = make({ 'api/courts?days=7': { fetchedAt: 'b' } }), none = make({});
  for (const x of [built, live, none]) await x.data.loadCourts();
  assert.deepEqual([built.data.courts, built.asked], [{ fetchedAt: 'a' }, ['data/courts.json']]);
  assert.deepEqual([live.data.courts, live.data.courtsError], [{ fetchedAt: 'b' }, null]);
  assert.deepEqual([none.data.courts, none.data.courtsError], [null, 'api/courts?days=7: HTTP 404']);
});

test('leagues and tournaments, or why they are missing', async () => {
  const ok = make({ 'data/programs.json': { programs: [] } }), bad = make({});
  await ok.data.loadPrograms(); await bad.data.loadPrograms();
  assert.deepEqual([ok.data.programs, ok.data.programsError], [{ programs: [] }, null]);
  assert.deepEqual([bad.data.programs, bad.data.programsError], [null, 'data/programs.json: HTTP 404']);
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
