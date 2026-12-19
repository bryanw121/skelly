// The Sports tab's meta line (web/meta-line.ts, moved out of app.js, #191).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventsLine, metaLine, listWords, sourceRows } from '../web/meta-line.ts';
import { stillOn } from '../web/home.js';
import { agoText, clockTime } from '../web/clock.ts';

const base = {
  schedule: { generatedAt: '2026-12-06T18:00:00Z', sources: [{ id: 'a', name: 'Gym A', ok: true }, { id: 'b-src', name: 'Gym B', ok: false }, { id: 'p', sport: 'pickleball', ok: true }], sessions: [{ sourceId: 'manual' }] },
  courts: { fetchedAt: '2026-12-06T17:00:00Z' }, sport: 'volleyball', sportLabel: 'Volleyball', sportFooter: 'Check before you go.',
  regionId: 'dallas', regionCourts: [{ facilities: [{ name: 'Court 1' }], note: 'Note.' }],
  sourcesPage: 'sources.html', ago: (iso) => `ago(${iso.slice(11, 16)})`, clock: (iso) => iso.slice(11, 16),
};

test('the older refresh, the sources link, failures, hand-checked pages', () => {
  const m = metaLine(base);
  assert.equal(m.asof, 'Last updated ago(17:00)', 'the older of sessions and courts');
  assert.deepEqual(m.sourcesLink, { href: 'sources.html?region=dallas', text: '2 sources' });
  assert.match(m.sourceStatus, /couldn't read: Gym B\./);
  assert.equal(m.footer, 'Sources: Gym A, Gym B and hand-checked pages. Check before you go.');
  assert.match(m.calNote, /^Blue is a public session.* Note\. Checked ago\(17:00\)\.$/);
});

test('a sport with no sources; no courts', () => {
  const m = metaLine({ ...base, sport: 'ice_skating', courts: null, regionCourts: [], schedule: { ...base.schedule, sessions: [] } });
  assert.equal(m.sourcesLink, null);
  assert.match(m.sourceStatus, /hand-checked/);
  assert.equal(m.calNote, '');
  assert.equal(m.footer, 'Check before you go.');
  assert.deepEqual([listWords([]), listWords(['a']), listWords(['a', 'b', 'c'])], ['', 'a', 'a, b and c']);
});

test("each source's row: only this sport's, its last check, and no stray dots when a check has no time", () => {
  const ago = (iso) => `ago(${iso.slice(11, 16)})`, at = '2026-12-06T17:00:00Z';
  assert.deepEqual(sourceRows([{ id: 'a', name: 'Gym A', ok: true, checkedAt: at, count: 1 }, { id: 'b', ok: false, checkedAt: at, warnings: ['Odd page'] }, { id: 'c', ok: true, count: 3 }, { id: 'p', sport: 'pickleball', ok: true }], 'volleyball', ago), [
    { key: 'a', ok: true, name: 'Gym A', warnings: [], line: '✓ checked ago(17:00) · 1 session' },
    { key: 'b', ok: false, name: 'b', warnings: ['Odd page'], line: "⚠ checked ago(17:00) · couldn't read, showing last good copy" },
    { key: 'c', ok: true, name: 'c', warnings: [], line: '✓ 3 sessions' },
  ]);
});

test('how long ago, and the time of day, on the city\'s clock', () => {
  const now = Date.parse('2026-12-06T18:00:00Z'), ago = (min, tz = 'America/Chicago') => agoText(new Date(now - min * 60000).toISOString(), tz, now);
  assert.deepEqual([-5, 0, 1, 59, 60, 1439].map((m) => ago(m)), ['just now', 'just now', '1 min ago', '59 min ago', '1 hr ago', '23 hr ago']);
  assert.deepEqual([ago(24 * 60 + 13 * 60), ago(24 * 60 + 13 * 60, 'America/Los_Angeles')], ['on Dec 4', 'on Dec 4']);
  assert.deepEqual([agoText('2026-12-04T07:00:00Z', 'America/Chicago', now), agoText('2026-12-04T07:00:00Z', 'America/Los_Angeles', now)], ['on Dec 4', 'on Dec 3']);
  assert.match(clockTime('2026-12-06T22:13:00Z', 'America/Chicago'), /^4:13\sPM$/);
});

test("the Events line counts what's left, all day long: never an event the lists have dropped", () => {
  const day = '2026-12-19', events = [{ startDate: day, startTime: '10:00', endTime: '12:00' }, { startDate: day, startTime: '18:00', endTime: '21:00' }, { startDate: '2026-12-20' }, { startDate: '2026-12-01', endDate: '2026-12-18' }];
  const line = (minutes, extra = {}) => eventsLine({ events, generatedAt: '2026-12-19T15:00:00Z', failed: false, now: { iso: day, minutes }, tz: 'America/Chicago', ...extra });
  for (let m = 0; m < 1440; m += 5) assert.equal(line(m).split(' ')[0], String(events.filter((e) => stillOn(e, day, m)).length), `at minute ${m}`);
  assert.deepEqual([line(9 * 60), line(13 * 60), line(23 * 60)], ['3 events · checked Sat, Dec 19', '2 events · checked Sat, Dec 19', '1 event · checked Sat, Dec 19']);
  assert.deepEqual([line(0, { generatedAt: null }), line(0, { generatedAt: null, failed: true }), line(0, { generatedAt: 'soon' })], ['Loading…', '', '3 events']);
});
