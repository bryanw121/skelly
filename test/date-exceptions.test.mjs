// A weekly session's other hours and closed days (#504, lib/date-exceptions.js). Dec 21 2026: the
// Dripping Springs rink was listed open 11am to 9pm on Christmas Day; only its note said it's closed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { exceptionProblems, onDate } from '../lib/date-exceptions.js';
import { toOccurrences } from '../lib/occurrences.js';
import { loadSources } from '../lib/registry.js';
import { tagSession, validateSessions } from '../lib/session.js';
import { createDaySessions } from '../web/day-sessions.ts';

const manual = loadSources().manuals.flatMap((m) => JSON.parse(readFileSync(new URL(`../${m.file}`, import.meta.url), 'utf8')).sessions.map((s) => tagSession(s, m)));
const listed = (sessions, iso, sport, win = null) => createDaySessions({
  st: { sport, tab: 'all', section: 'sports', showAll: false, di: 0 }, schedule: () => ({ sessions, sources: [], venues: [] }),
  cityName: () => 'Town', week: () => [iso], now: () => ({ iso: '2026-12-21', minutes: 720 }), tz: () => 'America/Chicago',
  win: () => win, query: () => '', milesTo: () => null, calendar: () => {}, save: () => {}, isSaved: () => false,
}).list(iso).rest.map((r) => `${r.start} ${r.end}`);

test('the rink in Dripping Springs: closed Christmas Day, early on the eves and New Year’s Day', () => {
  const rink = manual.filter((s) => s.id === 'western-wonderland-ice');
  const on = (iso) => listed(rink, iso, 'ice_skating');
  assert.deepEqual(on('2026-12-23'), ['11am to 9pm']);
  assert.deepEqual(on('2026-12-25'), []);
  for (const iso of ['2026-12-24', '2026-12-31', '2027-01-01']) assert.deepEqual(on(iso), ['11am to 6pm'], iso);
  assert.deepEqual(listed(rink, '2026-12-24', 'ice_skating', { from: 19 * 60, to: 24 * 60 }), [], 'an evening filter leaves out a rink that has closed');
});

test('the feed has the date’s own hours, and nothing on a closed date', () => {
  const s = { id: 'w', title: 'Skate', venue: 'V', sport: 'ice_skating', region: 'r', timezone: 'America/Chicago', sourceId: 'x', days: ['Thu', 'Fri'], start: '15:00', end: '21:00', exceptions: { '2026-12-24': { start: '12:00', end: '18:00' }, '2026-12-25': null } };
  const rows = toOccurrences([s], { now: new Date('2026-12-21T18:00:00Z'), horizonDays: 10 });
  assert.deepEqual(rows.map((r) => [r.id, r.starts_at, r.ends_at]), [
    ['w-2026-12-24', '2026-12-24T18:00:00.000Z', '2026-12-25T00:00:00.000Z'], ['w-2026-12-31', '2026-12-31T21:00:00.000Z', '2027-01-01T03:00:00.000Z']]);
  assert.ok(rows.every((r) => !('exceptions' in r.attributes)));
  assert.equal(onDate(s, '2026-12-31'), s);
});

test('a mistake in the exceptions is reported, not shown as the usual hours', () => {
  const season = { days: ['Fri'], startsOn: '2026-11-28', validUntil: '2027-01-04' };
  const bad = (exceptions, more = {}) => exceptionProblems({ ...season, ...more, exceptions });
  assert.deepEqual(exceptionProblems(season), []);
  assert.deepEqual(bad({ '2026-12-25': null, '2026-12-24': { start: '11:00', end: '18:00' } }), []);
  assert.equal(bad({ '2025-12-25': null }).length, 1, 'last year’s date');
  assert.equal(bad({ '2027-01-05': null }).length, 1, 'after the season');
  assert.equal(bad({ '12/25': null }).length, 1);
  assert.equal(bad({ '2026-12-32': null }).length, 1);
  for (const h of [{}, 'closed', { start: '18:00', end: '11:00' }, { start: '11:00' }]) assert.equal(bad({ '2026-12-24': h }).length, 1, JSON.stringify(h));
  assert.equal(bad(['2026-12-25']).length, 1);
  assert.equal(bad({ '2026-12-25': null }, { date: '2026-12-25' }).length, 1);
  assert.match(validateSessions([{ ...manual[0], exceptions: { '12/25': null } }]).warnings[0], /dropped .*bad exception date/);
});

test('Bee Cave on Ice: school holidays, the short days, and community prices only on their Tuesdays', () => {
  const rink = manual.filter((s) => s.id.startsWith('beecave-on-ice'));
  const on = (iso) => listed(rink, iso, 'ice_skating');
  assert.deepEqual(on('2026-12-23'), ['10am to 10pm']);
  for (const iso of ['2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01']) assert.deepEqual(on(iso), ['10am to 7pm'], iso);
  assert.deepEqual([on('2027-01-06'), on('2027-01-08'), on('2027-01-18')], [['3pm to 9pm'], ['12pm to 10pm'], ['10am to 10pm']]);
  const price = (iso) => toOccurrences(rink, { now: new Date('2026-12-21T18:00:00Z'), horizonDays: 28 }).filter((o) => o.id.endsWith(iso)).map((o) => o.price.split(' ')[0]);
  assert.deepEqual(['2026-12-22', '2026-12-29', '2027-01-05', '2027-01-12'].map(price), [['$16'], ['$16'], ['$16'], ['$11']]);
});

// The pattern, for every city: holiday hours that only the note mentions aren't in the list, the feed or a calendar.
const HOLIDAY = '(?:holidays?|christmas|thanksgiving|new year|independence day|july 4|labor day|memorial day|easter)';
const HOURS = '(?:closed|closes|closing|open|no (?:play|skating|sessions?)|\\d ?[ap]m)';
const HOLIDAY_HOURS = new RegExp(`\\b${HOLIDAY}\\b[^.;]*${HOURS}|${HOURS}[^.;]*\\b${HOLIDAY}\\b`, 'i');
// Its page says "holidays" without the dates, so there is nothing to write down. Only take names off.
const NO_DATES_GIVEN = ['long-center-ice-weekdays', 'long-center-ice-weekends'];
test('a hand-checked session whose note names holiday hours has them in `exceptions` too', () => {
  for (const note of ['Closed Christmas Day; closes at 6pm Christmas Eve', 'Thanksgiving: closed', '50 minutes on the ice; holiday hours 10am–7pm']) assert.ok(HOLIDAY_HOURS.test(note), note);
  assert.ok(!HOLIDAY_HOURS.test('Riverside Dr is closed for construction. Holiday music on Fridays.'));
  const only = manual.filter((s) => s.days && HOLIDAY_HOURS.test(s.note ?? '') && !Object.keys(s.exceptions ?? {}).length).map((s) => s.id);
  assert.deepEqual(only, NO_DATES_GIVEN);
  assert.deepEqual(manual.flatMap((s) => exceptionProblems(s).map((p) => `${s.id}: ${p}`)), []);
});
