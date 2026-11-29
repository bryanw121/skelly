import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crawlReport } from '../lib/crawl-report.js';

test('crawlReport: per-site totals for the week with what was saved, sources and gaps', () => {
  const NOW = Date.parse('2026-11-30T15:00:00Z');
  const runs = [
    { at: '2026-11-30T10:00:00Z', hosts: { 'allevents.in': { requests: 10, ok: 10, unchanged: 4, cached: 30, strikes: 0, failed: 0, skipped: 0 } } },
    { at: '2026-11-29T10:00:00Z', hosts: { 'allevents.in': { requests: 20, ok: 19, strikes: 1, failed: 0, skipped: 0 }, 'x.test': { requests: 1, ok: 0, strikes: 0, failed: 1, skipped: 0 } } },
    { at: '2026-11-01T10:00:00Z', hosts: { 'old.test': { requests: 99 } } },
  ];
  const feed = { sources: [{ id: 'allevents-austin', ok: true, count: 120 }, { id: 'visit-austin', ok: false, count: 0, error: 'HTTP 500' }], events: [{ id: 1 }, { id: 2, unconfirmedSince: '2026-11-29' }] };
  const md = crawlReport({ runs }, feed, NOW - 7 * 864e5);
  assert.match(md, /\*\*2 runs\*\* this week/);
  assert.match(md, /\| allevents\.in \| 30 \| 4 \| 30 \| 57% \| 1 \| 0 \| 0 \|/);
  assert.doesNotMatch(md, /old\.test/);
  assert.match(md, /\| visit-austin \| 0 \| \*\*HTTP 500\*\* \|/);
  assert.match(md, /Gaps:\*\* visit-austin/);
  assert.match(md, /2 events in the feed; 1 no longer listed/);
  assert.match(crawlReport({}, null), /\*\*0 runs\*\*/);
});

test('scripts/crawl-report.mjs writes crawl-report.md', async () => {
  const { mkdtempSync, writeFileSync, readFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const dir = mkdtempSync(join(tmpdir(), 'cr-'));
  writeFileSync(join(dir, 'crawl-stats.json'), JSON.stringify({ runs: [{ at: new Date().toISOString(), hosts: { 'a.test': { requests: 1, ok: 1 } } }] }));
  const r = spawnSync(process.execPath, [join(process.cwd(), 'scripts/crawl-report.mjs'), dir], { cwd: dir });
  assert.equal(r.status, 0);
  assert.match(readFileSync(join(dir, 'crawl-report.md'), 'utf8'), /\| a\.test \| 1 \|/);
});
