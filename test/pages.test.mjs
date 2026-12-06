// Where the data is published: the first GitHub Pages address that answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstUp } from '../web/pages.js';

test('firstUp: the first base whose index answers; a renamed repository falls through to the other name', async () => {
  const asked = [];
  const web = (up) => async (url, init) => { asked.push([url, init.method]); if (!up.some((b) => url.startsWith(b))) throw new TypeError('Failed to fetch'); return { ok: true }; };
  const A = 'https://x.test/a/', B = 'https://x.test/b/';
  assert.equal(await firstUp([A, B], { fetch: web([A, B]) }), A);
  assert.deepEqual(asked, [[`${A}data/index.json`, 'HEAD']]);
  assert.equal(await firstUp([A, B], { fetch: web([B]) }), B);
  assert.equal(await firstUp([A, B], { fetch: async () => ({ ok: false }) }), A, 'none answers: the first, and its error shows as usual');
});

test('dataBase: the site\'s own addresses read data/ from themselves (vercel.json forwards it); elsewhere GitHub Pages or local', async () => {
  const { dataBase } = await import('../web/pages.js');
  const P = 'https://bryanw121.github.io/skelly/';
  assert.equal(dataBase(P, 'www.skellyevents.com'), '');
  assert.equal(dataBase(P, 'skellyevents.com'), '');
  assert.equal(dataBase(P, 'skelly-git-x.vercel.app'), '');
  assert.equal(dataBase(P, 'example.github.io'), P);
  assert.equal(dataBase('', 'localhost'), '');
});

test('vercel.json forwards /data/* to the GitHub Pages address the site reads, and ships no stale copy of it', async () => {
  const { readFileSync } = await import('node:fs');
  const v = JSON.parse(readFileSync('vercel.json', 'utf8'));
  assert.deepEqual(v.rewrites.find((r) => r.source === '/data/:path*')?.destination, 'https://bryanw121.github.io/skelly/data/:path*');
  assert.match(v.buildCommand, /rm -rf dist\/data/, 'a static dist/data would win over the rewrite and serve the seed copy');
  const pages = readFileSync('web/pages.js', 'utf8');
  assert.match(pages, /'https:\/\/bryanw121\.github\.io\/skelly\/'/, 'the same address as the rewrite');
});

test('inside the iOS app, data and maps come from GitHub Pages, not the app (Dec 6 2026)', async () => {
  const { offPages } = await import('../web/pages.js');
  assert.equal(offPages(new URL('capacitor://localhost/index.html')), true, 'the app holds code only: no map, no pictures');
  assert.equal(offPages(new URL('http://localhost:5173/')), false);
  assert.equal(offPages(new URL('https://bryanw121.github.io/skelly/')), false);
  assert.equal(offPages(new URL('https://skellyevents.com/')), true);
});

test('every address the app sends to skellyevents.com is served there (vercel.json or api/)', async () => {
  const { readFileSync, existsSync } = await import('node:fs');
  const { remoteUrl } = await import('../web/native-app.js');
  const v = JSON.parse(readFileSync('vercel.json', 'utf8'));
  const loc = new URL('capacitor://localhost/index.html');
  for (const prefix of ['api', 'data', 'maps', 'v1']) {
    const sent = remoteUrl(`/${prefix}/x`, loc);
    assert.ok(sent, `the app no longer sends /${prefix}: update this list`);
    const rewritten = v.rewrites.some((r) => r.source === `/${prefix}/:path*` || r.source === `/${prefix}/:route*`);
    const fn = prefix === 'api' && existsSync('api');
    assert.ok(rewritten || fn, `skellyevents.com doesn't serve /${prefix}/ (the map was missing in the app for this)`);
  }
});
