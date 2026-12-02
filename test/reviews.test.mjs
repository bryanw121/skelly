// Nov 30, 2026: the city pickleball review date passed and the source quietly published nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dueReviews, reviewsReport } from '../lib/reviews.js';
import { loadRegions } from '../lib/regions.js';

const regions = [{ info: { id: 'austin' }, sources: { sources: [
  { id: 'city', name: 'City', options: { reviewedThrough: '2026-11-30' } },
  { id: 'soon', name: 'Soon', options: { reviewedThrough: '2026-12-08' } },
  { id: 'later', name: 'Later', options: { reviewedThrough: '2027-02-01' } },
  { id: 'paused', name: 'Paused', paused: 'site blocks us', options: { reviewedThrough: '2026-11-30' } },
  { id: 'plain', name: 'Plain' },
] } }];

test('dueReviews: overdue and within 10 days, soonest first; paused and undated sources aside', () => {
  const rows = dueReviews(regions, '2026-12-02');
  assert.deepEqual(rows.map((r) => [r.id, r.daysLeft]), [['city', -2], ['soon', 6]]);
  const md = reviewsReport(rows);
  assert.match(md, /\*\*City\*\* \(`city`, austin\): review ended 2026-11-30, so it publishes \*\*nothing\*\* now/);
  assert.match(md, /\*\*Soon\*\* .*review ends 2026-12-08, in 6 days/);
  assert.equal(reviewsReport([]), '');
});

test('every reviewedThrough in config is a real date', () => {
  for (const r of loadRegions()) for (const s of r.sources?.sources ?? []) {
    const d = s.options?.reviewedThrough;
    if (d) assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)), `${s.id}: ${d}`);
  }
});

test('scripts/check-reviews.mjs runs', async () => {
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync(process.execPath, ['scripts/check-reviews.mjs', '2026-12-02'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});
