// The Sports map's places and what their pins say (web/sport-places.ts, moved out of app.js, #191).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { courtId, courtPinName, pinName, sportPlaces } from '../web/sport-places.ts';

const DAY = '2026-10-25', at = { lat: 1, lng: 2 };
const base = { iso: DAY, today: DAY, now: 17 * 60, booking: false, sport: 'volleyball', cityName: 'Springfield', sessions: [], facilities: [], publicCourts: [], price: (b) => b?.price ?? '', monthYear: () => 'Mar 2027',
  venues: [{ id: 'gym', name: 'Gym', city: 'Town', ...at, bookingLink: { sport: 'volleyball', price: '$40/hr' } }, { id: 'far', name: 'Far', ...at }, { id: 'lost', name: 'No coordinates' }] };
const s = (id, venueId, start, end) => ({ id, venueId, title: id, venue: venueId, start, end, f: { k: 'fresh' } });
const says = (over) => sportPlaces({ ...base, ...over }).map((p) => [p.id, p.detail, p.status, p.done || p.full]);

test('pin names: short first, without any city\'s own name in front, plain words', () => {
  assert.equal(pinName({ name: 'Long Name', short: 'LN' }, 'Springfield'), 'LN');
  assert.equal(pinName({ name: 'Springfield Sports Center' }, 'Springfield'), 'Sports Center');
  assert.equal(pinName({ name: 'Shelbyville Recreation Center (North)' }, 'Springfield'), 'Shelbyville Rec Center North');
  assert.equal(courtPinName('Bailey Neighborhood Park'), 'Bailey Park');
  assert.equal(courtId({ park: "O'Neil Park – East" }), 'court:o-neil-park-east');
});

test('open play: a pin names the next session today, or says the day is over', () => {
  const sessions = [s('b', 'gym', '20:00', '22:00'), s('a', 'gym', '09:00', '11:00'), s('c', 'gym', '18:00', '24:00'), s('d', 'far', '08:00', '10:00'), s('e', 'lost', '20:00', '21:00')];
  assert.deepEqual(says({ sessions }), [['gym', '6p +1', '2 sessions still to come · next 6pm', false], ['far', 'ended', "Today's sessions have ended", true]]);
  assert.deepEqual(says({ sessions, iso: '2026-10-26' })[0], ['gym', '9a +2', '3 sessions · next 9am', false], 'another day: nothing has ended');
  assert.deepEqual(says({ sessions: [s('x', 'far', null, null)] }), [['far', '1 session', '1 session', false]]);
});

const live = (bookings, hours = Array(7).fill(['08:00', '22:00'])) => [{ id: 'f', name: 'Gym', city: 'Town', venueId: 'gym', venue: { id: 'v', hours }, courts: [{ name: '1', days: { [DAY]: bookings } }] }];
test('booking: what is free now or next, else the price; sessions add no place of their own', () => {
  assert.deepEqual(says({ booking: true, sessions: [s('d', 'far', '18:00', '20:00')] }), [['gym', '$40/hr', "$40/hr · open times on the venue's site", false]]);
  assert.deepEqual(says({ booking: true, facilities: live([]) }), [['gym', '1 free now', 'Courts free now–10pm · $40/hr', false]]);
  assert.deepEqual(says({ booking: true, facilities: live([['16:00', '19:00']]) }), [['gym', 'free 7p', 'Courts free 7pm–10pm · $40/hr', false]]);
  assert.deepEqual(says({ booking: true, facilities: live([['08:00', '22:00']]) }), [['gym', 'full', 'All courts booked for the rest of today', true]]);
  assert.deepEqual(says({ booking: true, facilities: live([], Array(7).fill(null)) }), [['gym', 'closed', 'Closed this day', true]]);
});

test('free public courts are pinned when booking, closed ones dimmed', () => {
  const publicCourts = [{ park: 'Lake Park', surface: 'sand', courts: 2, lights: true, ...at }, { park: 'Shut Park', surface: 'grass', courts: 1, closedUntil: '2027-03-01', ...at }, { park: 'Nowhere', surface: 'sand', courts: 1 }];
  assert.deepEqual(says({ booking: true, venues: [], publicCourts }), [
    ['court:lake-park', 'free · 2 sand', 'Free, first come · 2 sand courts, lit', false], ['court:shut-park', 'closed', 'Closed until Mar 2027', true]]);
  assert.deepEqual(says({ publicCourts }), [], 'open play leaves them out');
});
