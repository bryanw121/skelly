// Events checked by hand per city (lib/event-fixes.js). Dec 16 2026 (Bryan: "it should still be in
// Skelly"): Luminations, behind a site that refuses automated readers and on no listing site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readCheckedEvents, addCheckedEvents } from '../lib/event-fixes.js';
import { timeProblems } from '../lib/event-times.js';

const ok = { title: 'Lights', venue: 'Garden, 1 Main St', sourceUrl: 'https://example.test/lights', dates: ['2026-12-20', '2026-12-21'], startTime: '17:45', endTime: '21:00', checkedAt: '2026-12-16', lat: 30.1, lng: -97.8 };
function cities(entries) {
  const dir = mkdtempSync(join(tmpdir(), 'regions-'));
  mkdirSync(join(dir, 'austin'));
  writeFileSync(join(dir, 'austin', 'checked-events.json'), JSON.stringify({ events: entries }));
  mkdirSync(join(dir, 'dallas')); // a city without the file is fine
  return dir;
}

test('Luminations is in Austin\'s checked events, on Monday Dec 21, 5:45–9 PM', () => {
  const lum = readCheckedEvents().find((e) => e.title === 'Luminations');
  assert.equal(lum.region, 'austin');
  assert.ok(lum.dates.includes('2026-12-21'));
  assert.ok(!lum.dates.includes('2026-12-24') && !lum.dates.includes('2026-12-25'), 'closed Dec 24 and 25');
  assert.deepEqual([lum.startTime, lum.endTime], ['17:45', '21:00']);
});

test('only upcoming days are added, once, as a tidy feed event', () => {
  const [c] = readCheckedEvents(cities([ok]));
  const first = addCheckedEvents([], [c], '2026-12-21');
  assert.deepEqual(first.added, ['Lights']);
  const e = first.events[0];
  assert.deepEqual([e.startDate, e.endDate, e.dates], ['2026-12-21', undefined, undefined], 'one day left: a one-day event');
  assert.deepEqual([e.region, e.located, e.sourceId], ['austin', 'source', 'checked']);
  assert.deepEqual(timeProblems(e), []);
  assert.equal(addCheckedEvents(first.events, [c], '2026-12-21').added.length, 0, 'not twice');
  assert.equal(addCheckedEvents([], [c], '2026-12-22').events.length, 0, 'gone once its days have passed');
});

test('a malformed entry fails loudly, naming the city and the event', () => {
  const bad = [
    [{ ...ok, sourceUrl: 'http://x' }, /https/],
    [{ ...ok, dates: ['2026-12-21', '2026-12-20'] }, /sorted/],
    [{ ...ok, checkedAt: undefined }, /checkedAt/],
    [{ ...ok, endTime: '14:00', startTime: '20:00' }, /endTime/],
    [{ ...ok, lat: undefined }, /lat and lng/],
  ];
  for (const [entry, msg] of bad) assert.throws(() => readCheckedEvents(cities([entry])), (e) => msg.test(e.message) && /austin\/checked-events\.json/.test(e.message));
});

test('the events job adds checked events, and puts them back if another writer drops them', async () => {
  const { runEventsJob } = await import('../lib/events-job.js');
  const { readFileSync } = await import('node:fs');
  const [c] = readCheckedEvents(cities([ok]));
  const dataDir = mkdtempSync(join(tmpdir(), 'data-'));
  const failuresDir = mkdtempSync(join(tmpdir(), 'fail-'));
  const get = async () => ({ ok: false, status: 404 });
  const base = { log: () => {}, regions: [{ id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago', center: [30.27, -97.74], radiusKm: 60 }], config: { sources: [] }, env: {}, get, fetch: get, dataDir, failuresDir, checked: [c], marketsPerRun: 0 };
  const now = Date.parse('2026-12-20T18:00:00Z');
  await runEventsJob({ ...base, now });
  const feed = JSON.parse(readFileSync(join(dataDir, 'events.json'), 'utf8'));
  assert.ok(feed.events.some((e) => e.title === 'Lights' && e.sourceId === 'checked'));
  writeFileSync(join(dataDir, 'events.json'), JSON.stringify({ ...feed, events: [] })); // another writer drops it
  await runEventsJob({ ...base, now: now + 30 * 60e3, ifDue: true });
  assert.ok(JSON.parse(readFileSync(join(dataDir, 'events.json'), 'utf8')).events.some((e) => e.title === 'Lights'));
});

test('checked events: title, venue and time formats are required', () => {
  assert.throws(() => readCheckedEvents(cities([{ ...ok, title: '' }])), /title and a venue/);
  assert.throws(() => readCheckedEvents(cities([{ ...ok, startTime: '7pm' }])), /startTime must be HH:MM/);
  const [c] = readCheckedEvents(cities([{ ...ok, dates: ['2026-12-20'], kind: 'popup', tags: ['x'], price: '$5', description: 'd', city: 'Austin', source: 'Garden' }]));
  const e = addCheckedEvents(undefined, [c], '2026-12-01').events[0];
  assert.deepEqual([e.kind, e.tags, e.price, e.source, e.city, e.endDate], ['popup', ['x'], '$5', 'Garden', 'Austin', undefined]);
  const plain = addCheckedEvents([], readCheckedEvents(cities([{ ...ok, startTime: undefined, endTime: undefined }])), '2026-12-01').events[0];
  assert.deepEqual([plain.startTime, plain.source, plain.city], [undefined, 'Garden', null]);
});
