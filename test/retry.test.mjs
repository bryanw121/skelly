// web/retry.ts: a failed download is tried again by itself (the map's code and files, Dec 21 2026).
import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createImport, createRetry } from '../web/retry.ts';

let online;
beforeEach(() => { mock.timers.enable({ apis: ['setTimeout'] }); online = []; globalThis.addEventListener = (n, f) => { if (n === 'online') online.push(f); }; });
afterEach(() => { mock.timers.reset(); delete globalThis.addEventListener; });

/** Time passes a second at a time (one long tick skips timers set by timers). */
const pass = (seconds) => { for (let i = 0; i < seconds; i++) mock.timers.tick(1000); };

/** Something that fails until `up`, counting its tries. */
function flaky(o) {
  const x = { runs: 0, up: false };
  x.retry = createRetry(() => { x.runs++; x.up ? x.retry.worked() : x.retry.failed(); }, o);
  return x;
}

test('retry: soon, then half as often each time, at most once a minute, until it works', () => {
  const x = flaky();
  x.retry.failed();
  const at = [];
  for (let s = 1; s <= 200; s++) { const n = x.runs; mock.timers.tick(1000); if (x.runs > n) at.push(s); }
  assert.deepEqual(at, [2, 6, 14, 30, 62, 122, 182]);
  x.up = true; pass(60);
  const n = x.runs; pass(600);
  assert.equal(x.runs, n, 'it worked: no more tries');
  x.up = false; x.retry.failed(); mock.timers.tick(2000);
  assert.equal(x.runs, n + 1, 'the next failure starts over, soon');
});

test('retry: many failures during one wait are one try', () => {
  const x = flaky();
  for (let i = 0; i < 20; i++) x.retry.failed();
  mock.timers.tick(2000);
  assert.equal(x.runs, 1);
});

test('retry: the connection coming back tries at once, only when something is down, even after the last try', () => {
  const x = flaky({ tries: 2 });
  online.forEach((f) => f());
  assert.equal(x.runs, 0, 'nothing failed');
  x.retry.failed(); pass(600);
  assert.equal(x.runs, 2, 'two tries, then it rests');
  x.up = true; online.forEach((f) => f());
  assert.equal(x.runs, 3);
  pass(600);
  assert.equal(x.runs, 3);
});

test('a part of the site that failed to download is asked for at a new address, since some browsers refuse the old one for good', async () => {
  const asked = [], refuse = (a) => { asked.push(a); return Promise.reject(new TypeError(`Failed to fetch dynamically imported module: https://x.test/assets/view-Ab_1.js${a.startsWith('?') ? a : ''}`)); };
  let up = false;
  const get = createImport(() => refuse('first'), (a) => (up ? (asked.push(a), Promise.resolve('here')) : refuse(a)));
  await assert.rejects(get()); await assert.rejects(get());
  up = true;
  assert.equal(await get(), 'here');
  assert.equal(await get(), 'here');
  assert.deepEqual(asked, ['first', 'https://x.test/assets/view-Ab_1.js?again=1', 'https://x.test/assets/view-Ab_1.js?again=2'], 'once here it is kept: another address would be another copy');
});

test('a browser that doesn\'t name the address is asked the plain way again', async () => {
  let n = 0;
  const get = createImport(() => (n++ ? Promise.resolve('here') : Promise.reject(new TypeError('Importing a module script failed.'))), () => assert.fail('no address'));
  await assert.rejects(get());
  assert.equal(await get(), 'here');
});

test('every way a map download fails leads to another try', () => {
  const read = (f) => readFileSync(new URL(`../web/${f}`, import.meta.url), 'utf8');
  assert.match(read('map-tab.ts'), /if \(ok\) again\.worked\(\); else again\.failed\(\);/, 'its code');
  assert.match(read('map-tab.ts'), /createImport\(\(\) => import\('\.\/map\/view'\)\)/, 'at a new address');
  assert.match(read('map/view.ts'), /view\.on\('error', .*fileFailed\(e\?\.sourceId\)/, 'its files');
  assert.match(read('components/MapPanel.tsx'), /could not load\. Trying again…/, 'and the note says so');
});

test('every part loaded when needed can be asked for again after its download failed (Dec 21 2026)', () => {
  // Asked for once as the page opens, with nothing to tap again; push and live-update are inside the iPhone app.
  const ONCE = ['./location-on-open.ts', './push.ts', './live-update.js', '@capgo/capacitor-updater'];
  const web = new URL('../web/', import.meta.url), bare = [], styles = [];
  let parts = 0;
  for (const f of readdirSync(web, { recursive: true }).filter((n) => /\.(tsx?|js)$/.test(n))) {
    for (const line of readFileSync(new URL(f, web), 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*)/.test(l))) {
      const again = [...line.matchAll(/createImport\(\(\) => import\('[^']+'\)\)/g)].length;
      parts += again;
      const all = [...line.matchAll(/\bimport\('([^']+)'\)/g)].filter((m) => !ONCE.includes(m[1])).length;
      if (all > again) bare.push(`${f}: ${line.trim()}`);
      // A stylesheet of its own that failed isn't asked for again (Vite notes it as seen): the part would open without its looks.
      if (/^import .*\.css'/.test(line) && f !== 'push.ts') styles.push(`${f}: ${line.trim()}`);
    }
  }
  assert.deepEqual(bare, [], 'use createImport (web/retry.ts)');
  assert.deepEqual(styles, [], "import css from './X.css?inline'");
  assert.ok(parts >= 7, `${parts} parts found`);
});
