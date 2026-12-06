// Every workflow that runs on pull requests cancels its older run when the PR gets a newer push
// (Dec 5 2026: Test and UI screenshots didn't, so a quick fix-up push ran both twice). Runs are
// free while the repo is public, but they hold runners other jobs wait for, and they would be
// billed if the repo goes private (#332).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const dir = '.github/workflows';

/** The workflow's top-level `on:` block and top-level `concurrency:` block, as text. */
function topLevel(text, key) {
  const m = text.match(new RegExp(`^${key}:[^\\n]*\\n((?:[ \\t]+[^\\n]*\\n|\\s*\\n)*)`, 'm'));
  return m ? m[0] : '';
}

test('every pull-request workflow cancels the older run of the same PR', () => {
  const bad = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).filter((f) => {
    const text = readFileSync(`${dir}/${f}`, 'utf8');
    if (!/^\s+pull_request(_target)?\s*:/m.test(topLevel(text, 'on'))) return false;
    const conc = topLevel(text, 'concurrency');
    const perPr = /pull_request\.number|github\.ref|github\.head_ref/.test(conc);
    const cancels = /cancel-in-progress:\s*(true|\$\{\{[^}]*pull_request[^}]*\}\})/.test(conc);
    return !(perPr && cancels);
  });
  assert.deepEqual(bad, [], 'add a top-level `concurrency:` keyed by the PR with `cancel-in-progress` for pull requests');
});
