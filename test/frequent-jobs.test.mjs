// GitHub drops most cron runs when it's busy: push.yml asked for every 15 minutes and ran twice in
// 36 hours (Dec 8-9 2026), so no reminder could go out. A job that must run more often than every
// few hours is started by the scrape clock (.github/workflows/scrape-clock.yml), which keeps time
// itself; its own cron is only a backup. This fails on a frequent cron the clock doesn't start.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const dir = '.github/workflows';
const clock = readFileSync(`${dir}/scrape-clock.yml`, 'utf8');
/** Frequent crons that are only a backup for something else that starts the job. */
const BACKUP_ONLY = {
  'pages.yml': 'started by every schedule refresh (scrape.yml); the cron only covers a missed dispatch',
};

/** Runs per day a 5-field cron asks for (minute × hour fields only; enough for this check). */
export function runsPerDay(cron) {
  const [min, hour] = cron.trim().split(/\s+/);
  const count = (f, size) => {
    if (f === '*') return size;
    const step = f.match(/^\*\/(\d+)$/);
    if (step) return Math.ceil(size / Number(step[1]));
    return f.split(',').length;
  };
  return count(min, 60) * count(hour, 24);
}

test('runsPerDay', () => {
  assert.equal(runsPerDay('7,22,37,52 * * * *'), 96);
  assert.equal(runsPerDay('13 2,8,14,20 * * *'), 4);
  assert.equal(runsPerDay('41 */3 * * *'), 8);
});

test('every workflow that runs more than 8 times a day is started by the scrape clock', () => {
  const missing = [];
  for (const file of readdirSync(dir).filter((f) => /\.ya?ml$/.test(f) && f !== 'scrape-clock.yml')) {
    const text = readFileSync(`${dir}/${file}`, 'utf8');
    const live = text.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
    const crons = [...live.matchAll(/cron:\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
    if (BACKUP_ONLY[file] || !crons.some((c) => runsPerDay(c) > 8)) continue;
    if (!clock.includes(`gh workflow run ${file}`)) missing.push(file);
  }
  assert.deepEqual(missing, [], `Start these from scrape-clock.yml; GitHub's cron alone drops most runs: ${missing.join(', ')}`);
});

test('the clock wakes every 15 minutes, so a 30-minute reminder window is never missed', () => {
  assert.match(clock, /\/ 900 \+ 1 \) \* 900/);
});
