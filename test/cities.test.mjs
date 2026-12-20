// The list of cities (web/cities.ts, #330).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCities } from '../web/cities.ts';

const AUSTIN = { id: 'austin' }, DALLAS = { id: 'dallas' }, OLD = { id: 'old' }, FILE = { regions: [{ id: 'file' }] };
const DAY = 864e5;
/** `v1`: its rows, or an error; `file` the same. `asked` says who was. */
function make({ v1 = [AUSTIN, DALLAS], file = FILE, kept = null, at = '2026-12-20T12:00:00Z', slowMs = 1000 } = {}) {
  const asked = [], saved = new Map(kept ? [['skelly.cities', typeof kept === 'string' ? kept : JSON.stringify(kept)]] : []);
  const store = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => { saved.set(k, v); } };
  const give = (x) => (typeof x === 'function' ? x() : x instanceof Error ? Promise.reject(x) : Promise.resolve(x));
  return { asked, copy: () => JSON.parse(saved.get('skelly.cities') ?? 'null'), ctx: { slowMs, store,
    v1: v1 && { whole: async (path) => { asked.push(path); return { head: { generatedAt: at }, rows: await give(v1) }; } },
    file: () => { asked.push('file'); return give(file); } } };
}
const ids = ({ regions }) => regions.map((r) => r.id);

test('from /v1, then from this device for a day: a visit a day costs one call', async () => {
  const c = make();
  assert.deepEqual(ids(await loadCities(c.ctx)), ['austin', 'dallas']);
  assert.deepEqual(ids(await loadCities(c.ctx, 'dallas')), ['austin', 'dallas']);
  assert.deepEqual(c.asked, ['cities']);
  const aged = make({ kept: { at: Date.now() - DAY - 1, regions: [OLD] } });
  assert.deepEqual([ids(await loadCities(aged.ctx)), aged.asked, ids(aged.copy())], [['austin', 'dallas'], ['cities'], ['austin', 'dallas']]);
  const ahead = make({ kept: { at: Date.now() + DAY, regions: [OLD] } });
  assert.deepEqual(ids(await loadCities(ahead.ctx)), ['austin', 'dallas'], 'a copy from a clock that was ahead would stay for long');
});

test('a link to a city the copy doesn\'t have yet asks again, so it opens that city and not the first one', async () => {
  const c = make({ kept: { at: Date.now(), regions: [AUSTIN] } });
  assert.deepEqual(ids(await loadCities(c.ctx, 'dallas')), ['austin', 'dallas']);
  assert.deepEqual(c.asked, ['cities']);
});

test('no /v1: the file, and nothing is kept', async () => {
  const c = make({ v1: null });
  assert.deepEqual([ids(await loadCities(c.ctx)), c.asked, c.copy()], [['file'], ['file'], null]);
});

test('/v1 refuses, or its cities aren\'t written yet: the file, not kept', async () => {
  for (const o of [{ v1: new Error('503') }, { at: null }]) {
    const c = make(o);
    assert.deepEqual([ids(await loadCities(c.ctx)), c.asked, c.copy()], [['file'], ['cities', 'file'], null]);
  }
});

test('/v1 is slow: whichever comes first, and its answer is kept for next time', async () => {
  let done;
  const c = make({ v1: () => new Promise((r) => { done = r; }), slowMs: 5 });
  assert.deepEqual(ids(await loadCities(c.ctx)), ['file']);
  done([AUSTIN]);
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(ids(c.copy()), ['austin']);
});

test('nothing answers: the copy however old, or why the file failed', async () => {
  const down = { v1: new Error('503'), file: new Error('index.json: HTTP 404') };
  assert.deepEqual(ids(await loadCities(make({ ...down, kept: { at: 0, regions: [OLD] } }).ctx)), ['old']);
  for (const kept of [null, 'not json', { at: Date.now(), regions: [] }]) await assert.rejects(loadCities(make({ ...down, kept }).ctx), /index\.json/);
});
