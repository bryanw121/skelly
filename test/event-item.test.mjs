// What Add to calendar gets for an event (web/event-item.ts, moved out of app.js, #191).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventCalItem } from '../web/event-item.ts';

const TODAY = '2026-12-19';
const item = (extra) => eventCalItem({ id: 'e', title: 'Market', venue: 'Hall', sourceUrl: 'https://e.test', startDate: '2026-12-12', startTime: '10:00', endTime: '18:00', ...extra }, TODAY, 'America/Los_Angeles');

test('one day: its hours; a run: its days, with each day\'s hours; a listed-days pop-up: its next day', () => {
  assert.deepEqual(item({ price: 'Free' }), { title: 'Market', date: '2026-12-12', endDate: undefined, start: '10:00', end: '18:00', tz: 'America/Los_Angeles', location: 'Hall', url: 'https://e.test', details: 'Free' });
  const run = item({ endDate: '2026-12-24', price: '$5' });
  assert.deepEqual([run.date, run.endDate, run.details], ['2026-12-12', '2026-12-24', '10am–6pm each day · $5']);
  assert.equal(item({ endDate: '2026-12-12' }).details, '', 'an end on the same day is one day');
  const dates = ['2026-12-12', '2026-12-26', '2027-01-09'], listed = item({ dates, endDate: '2027-01-09' });
  assert.deepEqual([listed.date, listed.endDate, listed.details], ['2026-12-26', undefined, '']);
  assert.equal(item({ dates: ['2026-12-12'] }).date, '2026-12-12', 'all past: its first day');
});
