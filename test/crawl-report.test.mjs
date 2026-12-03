import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditSportsHealth, crawlReport } from '../lib/crawl-report.js';

test('crawlReport: per-site totals, events read vs in-feed, consecutive empty runs, and skipped IG handles', () => {
  const NOW = Date.parse('2026-11-30T15:00:00Z');
  const runs = [
    { at: '2026-11-30T10:00:00Z', hosts: { 'allevents.in': { requests: 10, ok: 10, unchanged: 4, cached: 30, strikes: 0, failed: 0, skipped: 0 } } },
    { at: '2026-11-29T10:00:00Z', hosts: { 'allevents.in': { requests: 20, ok: 19, strikes: 1, failed: 0, skipped: 0 }, 'x.test': { requests: 1, ok: 0, strikes: 0, failed: 1, skipped: 0 } } },
    { at: '2026-11-01T10:00:00Z', hosts: { 'old.test': { requests: 99 } } },
  ];
  const feed = {
    sources: [
      { id: 'allevents-austin', ok: true, count: 120, emptyRuns: 0 },
      { id: 'visit-austin', ok: false, count: 0, error: 'HTTP 500' },
      { id: 'tiny-source', ok: true, count: 0, emptyRuns: 3 },
      { id: 'instagram', ok: true, count: 5, skipped: ['renamed_market'] },
    ],
    events: [
      { id: 1, sourceId: 'allevents-austin' },
      { id: 2, sourceId: 'allevents-austin', unconfirmedSince: '2026-11-29' },
      { id: 3, sourceId: 'instagram' },
    ],
  };
  const md = crawlReport({ runs }, feed, NOW - 7 * 864e5, {
    instagramReads: { private_cafe: { skipped: true }, healthy_org: { lastReadAt: '2026-11-30T00:00:00Z' } },
  });
  assert.match(md, /\*\*2 runs\*\* this week/);
  assert.match(md, /\| allevents\.in \| 30 \| 4 \| 30 \| 57% \| 1 \| 0 \| 0 \|/);
  assert.doesNotMatch(md, /old\.test/);
  assert.match(md, /\| allevents-austin \| 120 \| 2 \| ok \|/);
  assert.match(md, /\| visit-austin \| 0 \| 0 \| \*\*HTTP 500\*\* \|/);
  assert.match(md, /\| tiny-source \| 0 \| 0 \| \*\*empty 3 runs\*\* \|/);
  assert.match(md, /Gaps:\*\* visit-austin, tiny-source/);
  assert.match(md, /Consecutive empty sources \(≥3 runs\):\*\* tiny-source \(3 runs\)/);
  assert.match(md, /Skipped Instagram accounts/);
  assert.match(md, /@private_cafe, @renamed_market/);
  assert.match(md, /3 events in the feed; 1 no longer listed/);
  assert.match(crawlReport({}, null), /\*\*0 runs\*\*/);
});

test('auditSportsHealth and crawlReport: sports source gaps, venue link coverage, and review deadlines', () => {
  const sports = {
    today: '2026-12-03',
    schedules: {
      austin: {
        sources: [
          { id: 'georgetown-pickleball', sport: 'pickleball', ok: false, count: 0, error: 'fetch failed' },
          { id: 'empty-pb', sport: 'pickleball', ok: true, count: 0 },
          { id: 'volleyworld', sport: 'volleyball', ok: true, count: 14 },
        ],
      },
    },
    sourcesByRegion: {
      austin: {
        sources: [
          { id: 'leander-pickleball', options: { reviewedThrough: '2026-11-30' } },
          { id: 'austin-club-openplay', options: { venues: [{ slug: 'pickle-pit-stop', openPlayRate: { reviewBy: '2026-12-10' } }] } },
          { id: 'paused-src', paused: 'temporarily off', options: { reviewedThrough: '2025-01-01' } },
        ],
      },
    },
    venuesByRegion: {
      austin: {
        venues: [
          {
            id: 'austin-holy-pickle', name: 'Holy Pickle',
            bookingLink: { sport: 'pickleball', url: 'https://example.test/book', reviewBy: '2027-01-31' },
            calendarLink: { sport: 'pickleball', url: 'https://example.test/events', reviewBy: '2026-11-30' },
          },
          {
            id: 'austin-atc', name: 'Austin Tennis & Pickleball Center',
            bookingLink: { sport: 'pickleball', url: 'https://example.test/atc', reviewBy: '2026-12-12' },
          },
        ],
      },
    },
    courtsByRegion: {
      austin: { venues: [{ id: 'holy-pickle', facilities: [{ id: 'holy-pickle', venueId: 'austin-holy-pickle' }] }] },
    },
  };

  const res = auditSportsHealth(sports);
  assert.equal(res.failing.length, 1);
  assert.equal(res.empty.length, 1);
  assert.equal(res.expired.length, 2); // leander-pickleball + Holy Pickle calendarLink (paused-src skipped)
  assert.equal(res.expiring.length, 2); // pickle-pit-stop openPlayRate + ATC bookingLink
  assert.deepEqual(res.coverage, [{ region: 'austin', sport: 'pickleball', venues: 2, liveCourts: 1, bookingLinks: 2, openPlayLinks: 1 }]);

  const md = crawlReport({}, null, 0, { sports });
  assert.match(md, /\| austin \| pickleball \| 2 \| 1 \| 2 \| 1 \|/);
  assert.match(md, /Failing sports sources:\*\* austin\/georgetown-pickleball/);
  assert.match(md, /Empty sports sources \(0 sessions\):\*\* austin\/empty-pb/);
  assert.match(md, /Expired review deadlines:\*\*.*leander-pickleball.*Holy Pickle/);
  assert.match(md, /Review deadlines expiring within 14d:\*\*.*pickle-pit-stop.*Austin Tennis & Pickleball Center/);
});

test('scripts/crawl-report.mjs writes crawl-report.md including sports coverage', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, readFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const dir = mkdtempSync(join(tmpdir(), 'cr-'));
  mkdirSync(join(dir, 'regions', 'austin'), { recursive: true });
  writeFileSync(join(dir, 'crawl-stats.json'), JSON.stringify({ runs: [{ at: new Date().toISOString(), hosts: { 'a.test': { requests: 1, ok: 1 } } }] }));
  writeFileSync(join(dir, 'regions', 'austin', 'schedule.json'), JSON.stringify({ sources: [{ id: 'vw', sport: 'volleyball', ok: true, count: 5 }] }));
  const r = spawnSync(process.execPath, [join(process.cwd(), 'scripts/crawl-report.mjs'), dir], { cwd: dir });
  assert.equal(r.status, 0);
  const md = readFileSync(join(dir, 'crawl-report.md'), 'utf8');
  assert.match(md, /\| a\.test \| 1 \|/);
  assert.match(md, /Sports venues & booking coverage/);
});
