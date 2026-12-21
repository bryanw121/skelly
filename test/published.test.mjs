import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The old data branch: Vercel must never deploy it.
test('vercel never deploys the data branch', () => {
  const cfg = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.equal(cfg.git?.deploymentEnabled?.data, false);
  assert.equal(cfg.ignoreCommand, undefined, 'skipped builds still count against the deployment limit');
});

// Dec 4, 2026: branch previews used up Vercel's daily deployment limit ("Deployment rate limited,
// retry in 24 hours"), so the gate merged to main never went live. Only main deploys; a rule that
// turns another branch on (Vercel deploys when any matching rule is true) needs a reason here.
test('vercel deploys main only: no branch previews eat the daily limit', () => {
  const rules = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')).git?.deploymentEnabled;
  assert.equal(rules?.['**'], false, 'every branch off by default');
  assert.deepEqual(Object.entries(rules).filter(([, on]) => on).map(([b]) => b), ['main']);
});
