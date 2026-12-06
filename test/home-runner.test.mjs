// Jobs on Bryan's Windows laptop (the schelagg-home runner) run their steps in cmd: the laptop's
// PowerShell refuses GitHub's step scripts (execution policy), which failed the Live API check on
// Dec 5 2026 before it ran. Every workflow that uses that runner must say shell: cmd.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

test('every job on the home runner runs its steps in cmd', () => {
  const dir = '.github/workflows';
  const bad = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).filter((f) => {
    const text = readFileSync(`${dir}/${f}`, 'utf8');
    if (!/schelagg-home/.test(text)) return false;
    const runs = (text.match(/^\s*-?\s*run:/gm) ?? []).length;
    const cmd = /^\s+shell:\s*cmd\s*$/m.test(text);
    return runs > 0 && !cmd;
  });
  assert.deepEqual(bad, [], 'add `defaults: run: shell: cmd` to the job');
});
