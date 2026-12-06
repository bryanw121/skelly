// #53 got the same failure posted every day for a month: the report's date made each one "new".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { sameReport } from '../lib/same-report.js';

const day = (d, src = 'georgetown-pickleball') => `Sources that failed on ${d}:\n\n- ❌ **${src}** fetch failed\n\nTheir last good sessions are still shown, flagged "Couldn't recheck".`;

test('the same failure on another day is the same report', () => {
  assert.equal(sameReport(day('2026-12-05'), day('2026-12-06')), true);
  assert.equal(sameReport(day('2026-12-05'), day('2026-12-06', 'foro')), false, 'a different source is new');
  assert.equal(sameReport('Checked 2026-12-06 10:16Z', 'Checked 2026-12-07T04:00:00Z'), true);
});

test('the scrape compares reports without dates', () => {
  const r = spawnSync(process.execPath, ['scripts/same-report.mjs', '/dev/stdin'], { input: '' });
  assert.equal(typeof r.status, 'number');
  const wf = readFileSync(new URL('../.github/workflows/scrape.yml', import.meta.url), 'utf8');
  assert.match(wf, /node scripts\/same-report\.mjs/);
  for (const f of readdirSync(new URL('../.github/workflows/', import.meta.url))) {
    const text = readFileSync(new URL(`../.github/workflows/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /\[ "\$last" = /, `${f}: compares a report as text; use scripts/same-report.mjs`);
  }
});
