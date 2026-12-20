// Dec 20 2026: main's Linux test job ran the unit tests, then the site e2e, in one job with a
// 10-minute limit. It grew from 7 to 8.5 minutes over the day with nothing said, then hit 10 and
// was cancelled. Every job with a limit now says on the run's page when it used over 70% of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { timeUsed } from '../scripts/job-time.mjs';

/** Each job under `jobs:` as [id, text]. */
function jobs(text) {
  const body = text.slice(text.search(/^jobs:/m));
  const parts = body.split(/^ {2}(?=[A-Za-z0-9_-]+:\s*$)/m).slice(1);
  return parts.map((p) => [p.slice(0, p.indexOf(':')), p]);
}

test('every job in Test warns when it nears its time limit, with its own limit', () => {
  const y = readFileSync('.github/workflows/test.yml', 'utf8');
  const all = jobs(y);
  assert.ok(all.length >= 2, 'found the jobs');
  for (const [id, j] of all) {
    const limit = j.match(/^ {4}timeout-minutes:\s*(\d+)/m)?.[1];
    assert.ok(limit, `${id} has a timeout-minutes`);
    const first = j.indexOf('    steps:');
    assert.match(j.slice(first, first + 200), /JOB_STARTED=\$\(date \+%s\)/, `${id}: the first step notes when it started`);
    assert.match(j, new RegExp(`node scripts/job-time\\.mjs ${limit}\\n`), `${id}: the last step says the time used against ${limit} minutes`);
  }
});

test('no job in Test runs both the unit tests with coverage and the site e2e', () => {
  const y = readFileSync('.github/workflows/test.yml', 'utf8');
  for (const [id, j] of jobs(y)) {
    assert.ok(!(/npm run coverage/.test(j) && /npm run test:e2e/.test(j)), `${id} runs both: they share one time limit`);
  }
});

test('every workflow job that records its start says the time used at the end', () => {
  for (const f of readdirSync('.github/workflows').filter((x) => x.endsWith('.yml'))) {
    for (const [id, j] of jobs(readFileSync(`.github/workflows/${f}`, 'utf8'))) {
      if (j.includes('JOB_STARTED=')) assert.match(j, /scripts\/job-time\.mjs \d+/, `${f}: ${id}`);
    }
  }
});

test('the time used warns past 70% of the limit and only then', () => {
  assert.match(timeUsed(0, 420, 10).line, /^Time used: 7\.0 of 10 minutes \(70%\)\.$/);
  assert.match(timeUsed(0, 510, 10).line, /^::warning::This job used 8\.5 of 10 minutes \(85%\)/);
  assert.match(timeUsed(100, 50, 10).line, /0\.0 of 10/);
});

test('the script prints the line for the job it runs in', () => {
  const now = Math.floor(Date.now() / 1000);
  const out = execFileSync(process.execPath, ['scripts/job-time.mjs', '10'], { env: { ...process.env, JOB_STARTED: String(now - 540) } }).toString();
  assert.match(out, /::warning::This job used 9\.0 of 10 minutes/);
  const none = execFileSync(process.execPath, ['scripts/job-time.mjs', '10'], { env: { ...process.env, JOB_STARTED: '' } }).toString();
  assert.match(none, /JOB_STARTED not set/);
});
