// Dec 21 2026: main's Test turned red although Linux, Windows and the site e2e passed: its macOS
// leg waited for a GitHub Mac runner that never came and was cancelled, and a cancelled job fails
// its whole run even with continue-on-error. Mac runners are scarce, so a job on one lives in a
// workflow of Mac jobs only, where waiting or a cancel turns only that workflow red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const dir = new URL('../.github/workflows/', import.meta.url);
const MAC = /^(macos|xcode)/;

/** Each job under `jobs:` as [id, text]. */
function jobs(text) {
  const body = text.slice(text.search(/^jobs:/m));
  return body.split(/^ {2}(?=[A-Za-z0-9_-]+:\s*$)/m).slice(1).map((p) => [p.slice(0, p.indexOf(':')), p]);
}

/** The runner labels a job may run on: its runs-on, or its matrix's os list when runs-on names it. */
function runners(job) {
  const on = job.match(/^ {4}runs-on:\s*(.+)$/m)?.[1].trim() ?? '';
  if (!on.includes('matrix.')) return [on];
  return [...(job.match(/^ {8}os:\s*(.+)$/m)?.[1] ?? '').matchAll(/[\w.-]*(?:ubuntu|windows|macos|xcode)[\w.-]*/g)].map((m) => m[0]);
}

const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));

test('a job on a Mac runner is never in a workflow with jobs on other runners', () => {
  for (const f of files) {
    const all = jobs(readFileSync(new URL(f, dir), 'utf8')).flatMap(([id, j]) => runners(j).map((r) => [id, r]));
    const mac = all.filter(([, r]) => MAC.test(r));
    if (!mac.length) continue;
    const other = all.filter(([, r]) => !MAC.test(r));
    assert.deepEqual(other, [], `${f}: runs ${mac.map(([id, r]) => `${id} on ${r}`).join(', ')} beside other runners; give the Mac job its own workflow`);
  }
});

test('continue-on-error is not used to excuse a Mac runner (a cancel fails the run anyway)', () => {
  for (const f of files) {
    const y = readFileSync(new URL(f, dir), 'utf8');
    assert.doesNotMatch(y, /continue-on-error:.*(macos|xcode)/, f);
  }
});

test('Test, which pull requests and main are judged by, runs no Mac; test-macos.yml does, on main only', () => {
  const t = readFileSync(new URL('test.yml', dir), 'utf8');
  for (const [id, j] of jobs(t)) for (const r of runners(j)) assert.ok(!MAC.test(r), `test.yml: ${id} on ${r}`);
  assert.ok(jobs(t).some(([, j]) => runners(j).includes('windows-latest')), 'the runner parser still sees the matrix');
  const m = readFileSync(new URL('test-macos.yml', dir), 'utf8');
  assert.deepEqual(jobs(m).flatMap(([, j]) => runners(j)), ['macos-latest']);
  assert.doesNotMatch(m, /pull_request/, 'not on pull requests: waiting Macs held PRs for hours (Dec 3 2026)');
  assert.match(m, /npm test/);
});
