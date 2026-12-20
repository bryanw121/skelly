// The live map check says what went wrong, and only fails on what it sees twice (#480).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notUp, twice, untilUp, within } from '../e2e/live-map-look.mjs';

const UP = { frame: true, canvas: true, hidden: false, note: null };
/** A clock that only moves when something waits a short while (the 5 s no-answer limit stays pending). */
const clock = () => { let t = 0; return { now: () => t, wait: (ms) => (ms >= 5000 ? new Promise(() => {}) : Promise.resolve(t += ms)) }; };

test('live map check: each way a map can be missing has its own words', () => {
  assert.equal(notUp(UP), null);
  assert.match(notUp({ ...UP, hidden: true }), /hidden/);
  assert.match(notUp({ ...UP, note: 'The map could not load. Switch to List.' }), /could not load/);
  assert.match(notUp({ ...UP, canvas: false }), /never appeared/);
  assert.match(notUp({ ...UP, frame: false }), /stopped drawing/);
});

test('live map check: it waits for the map, and a map that never comes fails with the reason', async () => {
  let asked = 0;
  await untilUp(async () => ({ ...UP, canvas: ++asked > 3 }), { name: 'houston', ...clock() });
  assert.equal(asked, 4);
  await assert.rejects(untilUp(async () => ({ ...UP, canvas: false }), { name: 'houston', failed: ['view.js (404)'], ...clock() }),
    { message: 'houston: the map never appeared; failed requests: view.js (404)' });
});

test('live map check: a page that never answers fails instead of hanging', async () => {
  let t = 0;
  await assert.rejects(untilUp(() => new Promise(() => {}), { name: 'houston', now: () => t, wait: async (ms) => { t += ms; } }), /houston: the page does not answer/);
});

test('live map check: one bad look is said and tried again; two fail', async () => {
  const said = []; let n = 0;
  assert.equal(await twice(async () => { if (!n++) throw new Error('houston: the page stopped drawing'); return 'ok'; }, (s) => said.push(s)), 'ok');
  assert.equal(said.length, 1);
  assert.match(said[0], /^houston: the page stopped drawing\. Looking once more/);
  await assert.rejects(twice(async () => { throw new Error('broken'); }, () => {}), /broken/);
});

test('live map check: a look that never ends is cut off', async () => {
  assert.equal(await within(Promise.resolve('ok'), 1000, 'late'), 'ok');
  await assert.rejects(within(new Promise(() => {}), 5, 'houston: the page did not answer'), /did not answer/);
});
