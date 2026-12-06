// Shell traps in the workflows. `cmd | grep -q x` under `set -o pipefail` fails when grep finds x:
// grep exits at the first match, cmd dies of SIGPIPE, and pipefail reports exit 141. The iPhone
// simulator check failed this way exactly when the app was running (Dec 6 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

test('no `| grep -q` in a workflow that sets pipefail', () => {
  const bad = [];
  for (const f of readdirSync('.github/workflows').filter((n) => /\.ya?ml$/.test(n))) {
    const y = readFileSync(`.github/workflows/${f}`, 'utf8');
    // GitHub's bash default for run steps is `bash -e -o pipefail`, so every step counts.
    y.split('\n').forEach((line, i) => { if (!/^\s*#/.test(line) && /\|\s*grep\s+(-[a-zA-Z]*q|--quiet)/.test(line)) bad.push(`${f}:${i + 1}: ${line.trim()}`); });
  }
  assert.deepEqual(bad, [], 'read the output into a file or a variable, then grep it');
});
