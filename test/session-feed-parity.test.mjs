// Guard for Dec 7 2026: one Houston session whose end came before its start passed the per-session
// check, then failed the feed check, and that froze every city's schedules for hours. The pattern:
// whatever the feed check rejects in a single occurrence must already be caught (dropped or
// repaired) one session at a time, so a bad row from one source can never block a publish.
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSessions } from '../lib/session.js';
import { toOccurrences } from '../lib/occurrences.js';
import { occurrenceProblems } from '../lib/feed-check.js';

const base = { id: 's1', title: 'Open play', sport: 'volleyball', region: 'austin', timezone: 'America/Chicago', sourceId: 'src', venue: 'Gym', surface: 'indoor', start: '18:00', end: '20:00', days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], signup: { url: 'https://x.test' } };

// Each is a way one source can get a session wrong.
const bad = {
  'end before start': { end: '12:00' },
  'end before start, dated': { days: undefined, date: '2026-12-10', end: '06:00' },
  'malformed start': { start: '6pm' },
  'malformed end': { end: '8 PM' },
  'malformed date': { days: undefined, date: '12/10/2026' },
  'no date or days': { days: [] },
  'http link': { signup: { url: 'http://x.test' } },
  'no title': { title: '' },
  'no id': { id: undefined },
};

test('a bad session never reaches the feed check: it is dropped or repaired on its own', () => {
  const now = new Date('2026-12-07T12:00:00Z');
  for (const [name, over] of Object.entries(bad)) {
    const { ok } = validateSessions([{ ...base, ...over }]);
    const feed = { feedVersion: 1, occurrences: toOccurrences(ok, { now }) };
    assert.deepEqual(occurrenceProblems(feed, 'occurrences.json', new Set(['austin'])), [], name);
  }
});

test('end before start keeps the session and drops only the end', () => {
  const { ok, warnings } = validateSessions([{ ...base, end: '12:00' }]);
  assert.equal(ok.length, 1);
  assert.equal(ok[0].end, null);
  assert.equal(ok[0].start, '18:00');
  assert.ok(warnings.some((w) => /end 12:00 before start 18:00/.test(w)));
});
