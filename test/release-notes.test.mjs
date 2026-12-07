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
