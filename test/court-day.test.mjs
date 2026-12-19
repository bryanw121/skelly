// The Sports chart's day (web/court-day.ts, web/times.ts, moved out of app.js, #191).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { axisTicks, blocksOf, bookings, courtFree, freeStretches, freeWindows, hoursOn, meetFor, ownTitle, pct, zoomTo } from '../web/court-day.ts';
import { endMins, fmtMin, fmtRange, fmtT, shortMin } from '../web/times.ts';

const H = 60, SUN = '2026-10-25', MON = '2026-10-26';

test('times: full, short and ranges; midnight is the end of a day', () => {
  assert.deepEqual([fmtT('19:30'), fmtT('00:00'), fmtT('12:00'), fmtT(null), fmtMin(24 * H)], ['7:30pm', '12am', '12pm', 'TBD', '12am']);
  assert.deepEqual([shortMin(9 * H), shortMin(20 * H + 30)], ['9a', '8:30p']);
  assert.deepEqual([fmtRange(20 * H, 22 * H), fmtRange(10 * H + 30, 13 * H + 30), fmtRange(22 * H, 24 * H)], ['8–10p', '10:30a–1:30p', '10p–12a']);
  assert.deepEqual([endMins('00:00'), endMins('24:00'), endMins('21:00')], [1440, 1440, 1260]);
});

test('the chart zooms to the day in whole hours, at least six of them, inside the day', () => {
  assert.deepEqual(zoomTo([]), [6 * H, 24 * H]);
  assert.deepEqual(zoomTo([[9 * H + 15, 11 * H], [18 * H, 20 * H + 30]]), [9 * H, 21 * H]);
  assert.deepEqual(zoomTo([[9 * H, 10 * H]]), [9 * H, 15 * H]);
  assert.deepEqual(zoomTo([[22 * H, 24 * H]]), [18 * H, 24 * H]);
  assert.deepEqual([pct([6 * H, 12 * H], 9 * H), pct([6 * H, 12 * H], 0), pct([6 * H, 12 * H], 20 * H)], [50, 0, 100]);
});

test('the axis labels every hour on a phone, as many as fit elsewhere, ends never crowded', () => {
  const hours = (z, phone) => axisTicks(z, phone).map((m) => m / H);
  assert.deepEqual(hours([6 * H, 23 * H], true), Array.from({ length: 18 }, (_, i) => 6 + i));
  assert.deepEqual(hours([6 * H, 23 * H], false), [6, 9, 12, 15, 18, 21, 23]);
  assert.deepEqual(hours([8 * H, 22 * H], false), [8, 12, 15, 18, 22], '9 and 21 are too close to the ends');
});

test('overlapping sessions merge into one block; back to back ones do not', () => {
  const s = (start, end) => ({ start, end });
  const b = blocksOf([s('11:00', '12:00'), s('09:00', '11:00'), s('09:30', '10:00'), s('22:00', '00:00')]);
  assert.deepEqual(b.map((x) => [x.s / H, x.e / H, x.items.length]), [[9, 11, 2], [11, 12, 1], [22, 24, 1]]);
});

const court = (...days) => ({ name: 'Court', days: { [SUN]: days } });
const gym = { id: 'gym', name: 'Gym', city: 'Town', venueId: 'gym', venue: { id: 'gym', hours: [['08:00', '22:00'], null, null, null, null, null, null] }, courts: [court(['08:00', '10:00'], ['19:00', '22:00']), court(['09:00', '12:00'])] };

test('courts free per stretch of the day, and when at least one is', () => {
  const busy = bookings(gym, SUN);
  assert.deepEqual(hoursOn(gym.venue, SUN), [8 * H, 22 * H]);
  assert.deepEqual(freeStretches(busy, 8 * H, 22 * H).map((x) => [x.a / H, x.b / H, x.free]), [[8, 9, 1], [9, 10, 0], [10, 12, 1], [12, 19, 2], [19, 22, 1]]);
  assert.deepEqual(freeWindows(busy, 8 * H, 22 * H), [[8 * H, 9 * H], [10 * H, 22 * H]]);
  assert.deepEqual(freeWindows([[[8 * H, 9 * H], [9 * H + 20, 22 * H]]], 8 * H, 22 * H), [], 'twenty minutes is no court time');
  assert.deepEqual(freeWindows([[[8 * H, 9 * H], [9 * H + 20, 22 * H]]], 8 * H, 22 * H, 1), [[540, 560]]);
});

test('a venue today: from now on, and how many are free this minute; closed days say so', () => {
  assert.deepEqual(courtFree(gym, SUN, 11 * H), { closed: false, windows: [[11 * H, 22 * H]], nowFree: 1 });
  assert.deepEqual(courtFree(gym, SUN, null).nowFree, 0, 'another day has no "now"');
  assert.deepEqual(courtFree(gym, SUN, 7 * H), { closed: false, windows: [[8 * H, 9 * H], [10 * H, 22 * H]], nowFree: 0 }, 'not open yet');
  assert.deepEqual(courtFree(gym, SUN, 23 * H).windows, [], 'already closed');
  assert.equal(courtFree(gym, MON, null).closed, true);
});

test('a booking is a public session when their hours match within 15 minutes', () => {
  const meets = [{ start: '19:00', end: '22:00' }];
  assert.equal(meetFor(meets, [19 * H + 10, 22 * H]), meets[0]);
  assert.equal(meetFor(meets, [19 * H, 21 * H]), undefined);
});

test('a title drops a leading repeat of its venue', () => {
  assert.equal(ownTitle({ title: 'Rec (North) · Open play', venue: 'Rec (North)' }), 'Open play');
  assert.equal(ownTitle({ title: 'Open play', venue: 'Rec' }), 'Open play');
  assert.equal(ownTitle({ title: 'Open play' }), 'Open play');
});
