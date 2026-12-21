// A /v1/sessions row carries everything the Sports list says about a session (#330). Dec 19 2026: the
// rows had no word of a source that failed or changed, no link to the listing's page, and called a
// drop-in's page a sign-up, so a list built from them would have said "Verified" and "Sign up" where
// the site says "Couldn't recheck" and "Drop in".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadSources } from '../lib/registry.js';
import { loadRegions } from '../lib/regions.js';
import { tagSession } from '../lib/session.js';
import { addDays } from '../lib/time.js';
import { isOpenHours, toOccurrences } from '../lib/occurrences.js';
import { createDaySessions } from '../web/day-sessions.ts';
import { SPORTS } from '../web/sports.ts';
import { sessionFromRow } from '../web/session-from-row.ts';

const TODAY = '2026-12-19', NOW = new Date('2026-12-19T18:00:00Z'); // noon in Texas
const DAYS = Array.from({ length: 28 }, (_, i) => addDays(TODAY, i));

/** Everything the list says on each day: the rows, their buttons, the counts and what's hidden. */
function says(sessions, sport, tz) {
  const d = createDaySessions({
    st: { sport, tab: 'all', section: 'sports', showAll: false, di: 0 }, schedule: () => ({ sessions, sources: [], venues: [] }),
    cityName: () => 'Town', week: () => DAYS.slice(0, 7), now: () => ({ iso: TODAY, minutes: 720 }), tz: () => tz,
    win: () => null, query: () => '', milesTo: () => null, calendar: () => {}, save: () => {}, isSaved: () => false,
  });
  // A weekly session and its dated row have the same key on the day; functions compare as there or not.
  return DAYS.map((day) => JSON.parse(JSON.stringify(d.list(day), (k, v) => (typeof v === 'function' ? 'yes' : v ?? null))));
}
/** The sessions with a time, as the files have them and as the rows give them back. */
function bothWays(sessions, sport, tz) {
  const mine = sessions.filter((s) => s.sport === sport && !isOpenHours(s)); // all-day hours are in /v1/places
  const rows = JSON.parse(JSON.stringify(toOccurrences(mine, { now: NOW, horizonDays: 28 })));
  return { file: says(mine, sport, tz), v1: says(rows.map(sessionFromRow), sport, tz), rows };
}

const base = { title: 'Open play', sport: 'volleyball', region: 'r', sourceId: 'gym', venue: 'Gym', venueId: 'gym', city: 'Town', surface: 'indoor', type: 'Open play', source: 'https://gym.test/list', verifiedAt: TODAY, start: '18:00', end: '20:00', date: TODAY, signup: { url: 'https://gym.test/join', label: 'Join' } };
const CASES = {
  plain: {}, weekly: { date: undefined, days: ['Mon', 'Sat'] }, 'other hours today': { date: undefined, days: ['Mon', 'Sat'], exceptions: { [TODAY]: { start: '15:00', end: '17:00' }, '2026-12-21': null } }, 'no end': { end: null }, 'to midnight': { end: '24:00' }, 'past midnight': { end: '25:30' },
  "couldn't recheck": { checkFailed: TODAY, verifiedAt: '2026-12-17' }, 'source changed': { sourceChanged: '2026-12-16', verifiedAt: '2026-12-10' }, stale: { verifiedAt: '2026-11-20' },
  canceled: { canceled: true, status: 'cancelled' }, moved: { status: 'rescheduled', previousStart: '2026-12-18 19:00' },
  'drop in': { signup: { url: 'https://gym.test/list', label: 'Drop in', dropIn: true } }, 'drop in, no link': { signup: { url: null, label: 'Drop in', dropIn: true } }, 'no sign-up': { signup: undefined },
  'directory listing': { scheduleBasis: 'directory_listing' }, 'how full': { capacity: 12, spotsLeft: 3 }, full: { full: true, waitlist: 2 },
  'also elsewhere': { alsoOn: [{ sourceId: 'b', source: 'https://b.test', signup: { url: 'https://b.test/1' } }], priceSource: 'https://gym.test/prices', price: '$10', level: 'B', note: 'Ring the bell', rink: 'Court 2' },
};

// Dec 20 2026: rows left out `facility`, which puts a Reclub game on its court's lane in Court bookings.
// Nothing in the list reads it, so the comparison below couldn't see it was gone: every field has to
// come back, or be named here with why not.
const LEFT = { days: 'a row is one date', exceptions: 'a row has its own date\'s hours', startsOn: 'no row is outside its season', validUntil: 'the same', region: 'the city asked for', timezone: 'the city\'s', watchError: 'not shown' };
test('a session keeps every field in its row, or the field is one the site does without', () => {
  const full = Object.assign({}, base, ...Object.values(CASES).map((c) => Object.fromEntries(Object.entries(c).filter(([, v]) => v != null))),
    { facility: 'court-site', classId: 'c1', timezone: 'America/Chicago', date: undefined, days: ['Sat'], startsOn: '2026-12-01', validUntil: '2026-12-31', exceptions: { '2026-12-26': null }, start: '18:00', end: '20:00' });
  const [row] = toOccurrences([full], { now: NOW }), back = sessionFromRow(JSON.parse(JSON.stringify(row)));
  assert.deepEqual(Object.keys(full).filter((k) => full[k] != null && back[k] == null && !(k in LEFT)), []);
  assert.deepEqual([back.facility, back.classId, back.previousStart], ['court-site', 'c1', full.previousStart]);
});

for (const tz of ['America/Chicago', 'Europe/London']) {
  test(`a row says what the list says, whatever the session: ${tz}`, () => {
    for (const [name, extra] of Object.entries(CASES)) {
      const { file, v1 } = bothWays([{ ...base, id: name, timezone: tz, ...extra }], 'volleyball', tz);
      // The one a canceled session leaves is a hidden count; every other case must really be listed.
      assert.ok(name === 'canceled' ? file[0].empty.hidden : file[0].rest.length === 1, `${name} is on today's list`);
      assert.deepEqual(v1, file, name);
    }
  });
}

/**
 * A day's listed sessions. Not compared: the count of hidden ones, which in the files includes seasons
 * that are over; no row exists for a day outside its season.
 */
const listed = (days) => days.map((d) => [...d.earlier, ...d.rest]);

test("a row says what the list says: every city's hand-checked sessions, over 28 days", () => {
  const zone = Object.fromEntries(loadRegions().map((r) => [r.info.id, r.info.timezone]));
  let n = 0;
  for (const m of loadSources().manuals) {
    const sessions = JSON.parse(readFileSync(new URL(`../${m.file}`, import.meta.url), 'utf8')).sessions.map((s) => tagSession(s, m));
    for (const sport of Object.keys(SPORTS)) {
      const { file, v1, rows } = bothWays(sessions, sport, zone[m.region]);
      n += rows.length;
      assert.deepEqual(listed(v1), listed(file), `${m.region}: ${sport}`);
    }
  }
  assert.ok(n > 50, `expected real sessions to compare, got ${n}`);
});
