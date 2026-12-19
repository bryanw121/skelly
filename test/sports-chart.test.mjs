// What the Sports chart is given to draw (web/sports-chart.ts, moved out of app.js, #191).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSportsChart } from '../web/sports-chart.ts';
import { addDays } from '../web/dates.ts';

const SAT = '2026-12-19', WEEK = Array.from({ length: 7 }, (_, i) => addDays(SAT, i));
function chart(st = {}, { live = true, ...data } = {}) {
  let drawn; const asked = [];
  const on = (iso, opts) => { asked.push([iso, opts]); return [{ id: 'late', start: '20:00', end: '22:00', surface: 'sand' }, { id: 'any', start: null, end: null }, { id: 'early', start: '08:00', end: '10:00', surface: 'indoor' }]; };
  createSportsChart({ st: { section: 'sports', view: 'openplay', sport: 'volleyball', tab: 'all', di: 0, ...st }, week: () => WEEK, now: () => ({ minutes: 600 }), sessions: { on },
    booking: { live: () => live, facilities: () => [{ id: 'a', surface: 'indoor' }, { id: 'b', surface: 'sand' }], price: (l) => l?.price ?? 'none' }, milesTo: () => null, draw: (x) => { drawn = x; },
    data: { courts: null, courtsError: null, schedule: { venues: [{ id: 'gym', bookingLink: { price: '$40/hr' } }] }, ...data } }).render();
  return { ...drawn, asked };
}

test('open play: the day\'s timed sessions in order; now only today; each sport\'s own heading', () => {
  const c = chart();
  assert.deepEqual([c.hidden, c.booking, c.now, c.title, c.sessions.map((x) => x.id), c.facilities, c.meets], [false, false, 600, 'Open-play calendar · today', ['early', 'late'], [], []]);
  assert.deepEqual([c.color({ sport: 'volleyball', surface: 'sand' }), c.price('gym'), c.price('gone')], ['var(--sand)', '$40/hr', 'none']);
  const sun = chart({ di: 1, sport: 'ice_skating' });
  assert.deepEqual([sun.now, sun.title, sun.group, sun.asked[0][0]], [null, 'Public skate calendar · Sun, Dec 20', 'Public skate', WEEK[1]]);
  assert.equal(chart({ section: 'events' }).hidden, true);
});

test('court bookings: the courts of the picked type, with every public session on them', () => {
  const c = chart({ view: 'booking', tab: 'sand' });
  assert.deepEqual([c.live, c.title, c.facilities.map((f) => f.id), c.meets.map((x) => x.id), c.asked[1][1]], [true, 'Court bookings · today', ['b'], ['early', 'late'], { ignoreTab: true, ignoreWindow: true }]);
  assert.equal(chart({ view: 'booking', sport: 'pickleball', tab: 'beginner' }).facilities.length, 2, 'a level is not a kind of court');
  const none = chart({ view: 'booking' }, { live: false });
  assert.deepEqual([none.hidden, none.facilities, none.meets], [true, [], []]);
});

test('court calendars loading, read, failed, and one that could not be read (this sport\'s only)', () => {
  assert.deepEqual([chart().courtsState, chart().errors], ['loading', []]);
  assert.deepEqual(chart({}, { courts: { errors: [{ venue: 'Gym', calendar: 'Court 1' }, { venue: 'Rink', sport: 'ice_skating' }] } }).errors, [{ venue: 'Gym', calendar: 'Court 1' }]);
  const failed = chart({}, { courtsError: 'HTTP 500' });
  assert.deepEqual([failed.courtsState, failed.errors], ['failed', [{ venue: '', calendar: null }]]);
});
