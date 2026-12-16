import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitEvents, upcomingIn } from '../lib/events-split.js';
import { eventsForRegion } from '../web/events-ui.js';

const FEED = { feedVersion: 1, generatedAt: '2026-11-29T00:00:00Z', sources: [{ id: 'x' }], events: [
  { id: 'a', region: 'austin', startDate: '2026-11-28', endDate: '2026-12-02' },
  { id: 'b', region: 'dallas', startDate: '2026-11-20' },
  { id: 'c', startDate: '2026-12-05' }, // no region: Austin (the feed before regions)
], markets: [{ id: 'm', region: 'dallas' }] };

test('splitEvents: one feed per city with its events and markets, the same as filtering the whole feed', () => {
  const { files, summary } = splitEvents(FEED);
  assert.deepEqual(Object.keys(files), ['austin', 'dallas']);
  for (const id of ['austin', 'dallas']) assert.deepEqual(files[id].events, eventsForRegion(FEED, id), id);
  assert.deepEqual(files.dallas.markets, [{ id: 'm', region: 'dallas' }]);
  assert.equal(files.austin.generatedAt, FEED.generatedAt);
  assert.deepEqual(files.austin.sources, FEED.sources);
  assert.deepEqual(summary.regions.austin.ends, ['2026-12-02', '2026-12-05']);
  assert.equal(upcomingIn(summary, 'austin', '2026-11-29'), 2);
  assert.equal(upcomingIn(summary, 'dallas', '2026-11-29'), 0);
  assert.equal(upcomingIn(summary, 'houston', '2026-11-29'), 0);
  assert.equal(upcomingIn(null, 'austin', '2026-11-29'), 0);
});

test('scripts/split-events.mjs writes one file per city and the summary', async () => {
  const { mkdtempSync, writeFileSync, readFileSync, existsSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { execFileSync } = await import('node:child_process');
  const dir = mkdtempSync(join(tmpdir(), 'split-'));
  execFileSync(process.execPath, ['scripts/split-events.mjs', dir]); // no feed: nothing to do
  assert.equal(existsSync(join(dir, 'events-summary.json')), false);
  writeFileSync(join(dir, 'events.json'), JSON.stringify(FEED));
  execFileSync(process.execPath, ['scripts/split-events.mjs', dir], { env: { ...process.env, CHECKED_EVENTS_DIR: mkdtempSync(join(tmpdir(), 'no-checked-')) } });
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'regions/dallas/events.json'), 'utf8')).events.map((e) => e.id), ['b']);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'events-summary.json'), 'utf8')).regions.austin.ends, ['2026-12-02', '2026-12-05']);
});
