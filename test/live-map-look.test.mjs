// The live map check says what went wrong, and only fails on what it sees twice (#480).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getJson, notUp, twice, untilUp, within } from '../e2e/live-map-look.mjs';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const UP = { frame: true, canvas: true, hidden: false, note: null };
/** A clock that only moves when something waits a short while (the 5 s no-answer limit stays pending). */
const clock = () => { let t = 0; return { now: () => t, wait: (ms) => (ms >= 5000 ? new Promise(() => {}) : Promise.resolve(t += ms)) }; };

test('live map check: each way a map can be missing has its own words', () => {
  assert.equal(notUp(UP), null);
  assert.match(notUp({ ...UP, hidden: true }), /hidden/);
  assert.match(notUp({ ...UP, note: 'The map could not load. Trying again…' }), /could not load/);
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

// Dec 22 2026 (#522): GitHub Pages answered 503 for data/index.json seven seconds after a deploy,
// and the check failed on that one answer and opened an issue.
const answer = (status, body = {}) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
test('live map check: a server error right after a deploy is asked again and said; a 404 fails at once', async () => {
  const said = [], waits = []; let n = 0;
  const got = await getJson('https://x/data/index.json', { say: (s) => said.push(s), wait: async (ms) => waits.push(ms),
    get: async () => (++n < 3 ? answer(503) : answer(200, { regions: [] })) });
  assert.deepEqual(got, { regions: [] });
  assert.deepEqual(waits, [2000, 4000]);
  assert.deepEqual(said, ['https://x/data/index.json: HTTP 503. Asking again.', 'https://x/data/index.json: HTTP 503. Asking again.']);

  n = 0;
  await assert.rejects(getJson('https://x/a.json', { wait: async () => {}, get: async () => { n++; return answer(404); } }), { message: 'https://x/a.json: HTTP 404' });
  assert.equal(n, 1);
  await assert.rejects(getJson('https://x/a.json', { wait: async () => {}, get: async () => { throw new Error('fetch failed'); } }), { message: 'https://x/a.json: fetch failed (5 tries)' });
});

test('live map check: every live check reads files through getJson, so none fails on one server error', () => {
  const live = readdirSync(new URL('../e2e/', import.meta.url)).filter((f) => /^live-.*\.e2e\.mjs$/.test(f));
  assert.ok(live.length > 0);
  for (const f of live) {
    const src = readFileSync(new URL(`../e2e/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /\bfetch\(/, `${f} calls fetch() itself: use getJson from live-map-look.mjs (#522)`);
  }
});

// Dec 22 2026 (#524): #523 called `say` from `before()` ahead of its `const`, so the live check
// threw "Cannot access 'say' before initialization" on its first deploy. The check itself now runs
// here, against a stand-in site on this machine with no regions, whose first answer is a 503.
test('live map check: the check itself starts, and gets past a 503, against a site with no regions', async () => {
  const { createServer } = await import('node:http');
  const { execFile } = await import('node:child_process');
  let first = true;
  const server = createServer((req, res) => {
    if (req.url.startsWith('/data/index.json') && first) { first = false; res.writeHead(503); return res.end(); }
    const body = req.url.startsWith('/data/index.json') ? { regions: [] } : req.url.startsWith('/maps/maps.json') ? { maps: [] } : null;
    res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' });
    res.end(body ? JSON.stringify(body) : '');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const site = `http://127.0.0.1:${server.address().port}/`;
    const file = fileURLToPath(new URL('../e2e/live-map.e2e.mjs', import.meta.url)); // .pathname breaks on Windows
    const env = { ...process.env, SITE_URL: site, GITHUB_STEP_SUMMARY: '' };
    delete env.NODE_TEST_CONTEXT; // or the child thinks it is part of this run and skips its tests
    const { code, out } = await new Promise((done) => execFile(process.execPath, [file], { env },
      (e, stdout, stderr) => done({ code: e ? e.code : 0, out: stdout + stderr })));
    assert.equal(code, 0, out);
    assert.match(out, /data\/index\.json: HTTP 503\. Asking again\./);
  } finally { server.close(); }
});
