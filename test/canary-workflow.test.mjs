// A canary run on a branch must never merge that branch's code to main with its recordings (it did
// until Dec 28 2026: #233, #306, #311): it commits them to the branch, for the branch's own checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('canary.yml: a run on a branch leaves its recordings there and stops before any pull request', () => {
  const step = readFileSync(new URL('../.github/workflows/canary.yml', import.meta.url), 'utf8').split('- name: Propose the recordings')[1];
  const branch = step.match(/if \[ "\$GITHUB_REF_NAME" != "main" \]; then([\s\S]*?)\n {10}fi/);
  assert.ok(branch, 'the branch case is there');
  assert.match(branch[1], /git push origin "HEAD:refs\/heads\/\$GITHUB_REF_NAME"\s+exit 0/);
  assert.doesNotMatch(branch[1], /gh pr/);
  assert.ok(step.indexOf(branch[0]) < step.indexOf('gh pr create'), 'and comes before the pull request');
});
