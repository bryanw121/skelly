// TestFlight builds came with no notes, so nobody knew what changed (Dec 7 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { releaseNotes, MAX_NOTES } from '../lib/release-notes.js';

test('plain lines from PR titles; behind-the-scenes ones left out', () => {
  const n = releaseNotes([
    '"Maybe today" instead of "On now" when hours aren\'t listed (#370)',
    'app.js → modules: distance from the viewer (#191) (#368)',
    'Canary recordings 2026-12-06 18:59Z (#353)',
    'Simulator check: no grep (#347)',
    'iOS app: no bounce past the top (#361)',
    'iOS app: no bounce past the top (#361)',
  ]);
  assert.equal(n, 'New in this build:\n• "Maybe today" instead of "On now" when hours aren\'t listed\n• iOS app: no bounce past the top');
  assert.match(releaseNotes(['CI: faster (#1)']), /nothing new to test/);
  assert.ok(releaseNotes(Array.from({ length: 300 }, (_, i) => `A change number ${i} with words`)).length <= MAX_NOTES);
});

test('every TestFlight upload sets its notes, and only native changes upload', () => {
  const wf = readFileSync(new URL('../.github/workflows/testflight.yml', import.meta.url), 'utf8');
  assert.match(wf, /node scripts\/testflight-notes\.mjs/);
  assert.doesNotMatch(wf, /paths:[^\n]*web\/\*\*/, 'web changes reach the app over the air; a new TestFlight build is for native changes');
});

test('the notes script prints them and sends nothing without a key', async () => {
  const { execFileSync } = await import('node:child_process');
  const out = execFileSync(process.execPath, ['scripts/testflight-notes.mjs', '--since', 'HEAD~3'], { encoding: 'utf8', env: { ...process.env, ASC_KEY: '' } });
  assert.match(out, /New in this build|nothing new to test/);
  assert.match(out, /notes not sent/);
});

test('sets "What to Test" on the build once Apple lists it', async () => {
  const { generateKeyPairSync } = await import('node:crypto');
  const { setWhatToTest, ascToken } = await import('../lib/asc-notes.js');
  const key = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  assert.equal(ascToken({ key, keyId: 'K', issuer: 'I' }).split('.').length, 3);
  const run = async (existing, listedAfter, waitMs = 60_000) => {
    const calls = []; let polls = 0;
    const fetch = async (url, init) => {
      calls.push(`${init.method ?? 'GET'} ${new URL(url).pathname}`);
      const ok = (data) => ({ ok: true, status: 200, json: async () => ({ data }) });
      if (url.includes('/v1/apps')) return ok([{ id: 'app1' }]);
      if (url.includes('/v1/builds?')) return ok(++polls > listedAfter ? [{ id: 'b1' }] : []);
      if (url.includes('betaBuildLocalizations') && !init.method) return ok(existing ? [{ id: 'l1', attributes: { locale: 'en-US' } }] : []);
      return { ok: true, status: 204, json: async () => null };
    };
    const r = await setWhatToTest({ notes: 'x', build: '9', bundle: 'b', key, keyId: 'K', issuer: 'I', fetch, sleep: async () => {}, waitMs });
    return { r, calls };
  };
  assert.equal((await run(true, 1)).r, 'updated');
  const created = await run(false, 0);
  assert.equal(created.r, 'created');
  assert.ok(created.calls.includes('POST /v1/betaBuildLocalizations'));
  assert.equal((await run(false, Infinity, 0)).r, 'not-listed');
  await assert.rejects(setWhatToTest({ notes: 'x', build: '9', bundle: 'b', key, keyId: 'K', issuer: 'I', fetch: async () => ({ ok: false, status: 401, json: async () => ({ errors: [{ detail: 'bad key' }] }) }) }), /HTTP 401/);
});
