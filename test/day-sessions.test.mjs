// The Sports tab's day (web/day-sessions.ts, moved out of app.js, #191): which sessions are on, how
// sure we are of each, and what the list says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDaySessions, dayHeading, freshness } from '../web/day-sessions.ts';
import { addDays, daysBetween, dowOf, fmtDate } from '../web/dates.ts';
import { hasEnded, isLive } from '../web/times.ts';
import { sportPlaces } from '../web/sport-places.ts';

const FRI = '2026-11-20', SAT = '2026-11-21';
const s = (id, extra = {}) => ({ id, title: id, sport: 'volleyball', surface: 'indoor', type: 'Open play', venue: 'Gym', venueId: 'gym', city: 'Austin', date: FRI, start: '18:00', end: '20:00', source: 'https://gym.test/list', sourceId: 'gym', signup: { url: 'https://gym.test/join' }, verifiedAt: FRI, ...extra });
function day(list, { st = {}, minutes = 12 * 60, win = null, query = '', miles = null, saved = [], schedule = {} } = {}) {
  const calls = [];
  const d = createDaySessions({
    st: { sport: 'volleyball', tab: 'all', section: 'sports', showAll: false, di: 0, ...st },
    schedule: () => ({ sessions: list, sources: [{ id: 'gym', name: 'The Gym' }], venues: [{ id: 'gym', name: 'Gym', address: '1 Main St' }], ...schedule }),
    cityName: () => 'Austin', week: () => Array.from({ length: 7 }, (_, i) => addDays(FRI, i)), now: () => ({ iso: FRI, minutes }), tz: () => 'America/Chicago',
    win: () => win, query: () => query, milesTo: () => miles, calendar: (...a) => calls.push(['cal', ...a]), save: (x, on) => calls.push(['save', x.id, on]), isSaved: (k) => saved.includes(k),
  });
  return { ...d, calls };
}
const ids = (rows) => rows.map((x) => x.id);
const titles = (rows) => rows.map((x) => x.title);

test('a listing says how sure we are of it: its season, its source, then when it was checked', () => {
  const on = (extra, iso = FRI) => { const f = freshness(s('x', extra), iso, FRI); return [f.k, f.l]; };
  const ago = (n) => ({ verifiedAt: addDays(FRI, -n) });
  assert.deepEqual(on({ validUntil: '2026-11-19' }), ['expired', 'Season ended']);
  assert.deepEqual(on({ startsOn: SAT }), ['unverified', 'Starts Sat, Nov 21']);
  assert.deepEqual(on({ startsOn: SAT }, SAT), ['fresh', 'Verified today']);
  assert.deepEqual(on({ canceled: true, checkFailed: true }), ['canceled', 'Canceled']);
  assert.deepEqual([on({ start: null }), on({ verifiedAt: undefined })], [['unverified', 'Unconfirmed'], ['unverified', 'Unconfirmed']]);
  assert.deepEqual([on({ checkFailed: true })[0], on({ sourceChanged: true })[0]], ['recheck', 'changed']);
  assert.deepEqual([on(ago(7)), on(ago(8)), on(ago(22))], [['fresh', 'Verified 7d ago'], ['aging', 'Verified 8d ago'], ['stale', 'Stale · 22d']]);
  const hours = { scheduleBasis: 'published_recurring_hours' }, dir = { scheduleBasis: 'directory_listing' };
  assert.deepEqual([on(hours), on({ ...hours, ...ago(3) }), on({ ...hours, ...ago(9) })], [['fresh', 'Hours checked today'], ['fresh', 'Hours checked 3d ago'], ['aging', 'Verified 9d ago']]);
  assert.deepEqual([on(dir), on({ ...dir, ...ago(22) })], [['fresh', 'Listed today'], ['stale', 'Listed 22d ago']]);
});

test('a day has its dated and weekly sessions of the sport, narrowed by the court type, the time and the search', () => {
  const list = [s('dated'), s('weekly', { date: null, days: ['Fri'], surface: 'sand', start: '09:00', end: '11:00' }), s('sat', { date: SAT }), s('pickle', { sport: 'pickleball' }), s('off', { canceled: true })];
  assert.deepEqual(ids(day(list).on(FRI)), ['weekly', 'dated']);
  assert.deepEqual(ids(day(list).all(FRI)), ['weekly', 'dated', 'off'], 'the ones left out are still counted');
  assert.deepEqual(ids(day(list, { st: { showAll: true } }).on(FRI)), ['weekly', 'dated', 'off']);
  assert.deepEqual(ids(day(list).on(SAT)), ['sat']);
  const sand = day(list, { st: { tab: 'sand' } });
  assert.deepEqual([ids(sand.on(FRI)), ids(sand.on(FRI, { ignoreTab: true }))], [['weekly'], ['weekly', 'dated']]);
  assert.deepEqual(ids(day(list, { win: { from: 1020, to: 1440 } }).on(FRI)), ['dated']);
  assert.deepEqual(ids(day(list, { query: 'sand' }).on(FRI)), ['weekly'], 'a court type can be searched');
  assert.deepEqual(ids(day(list, { query: 'sand', win: { from: 1020, to: 1440 } }).on(FRI, { ignoreWindow: true })), ['weekly', 'dated']);
  assert.deepEqual(ids(day(list, { query: 'sand', st: { section: 'events' } }).on(FRI)), ['weekly', 'dated'], "Events' search is not for sessions");
  assert.deepEqual(ids(day([s('a', { sport: 'pickleball', level: 'Beginner' }), s('b', { sport: 'pickleball', level: '4.0+' })], { st: { sport: 'pickleball', tab: 'beginner' } }).on(FRI)), ['a']);
});

test('today folds what has ended and says what time it is; other days just list', () => {
  const list = [s('late', { start: '20:00', end: '22:00' }), s('early', { start: '08:00', end: '10:00' }), s('now', { start: '18:30', end: '20:30' }), s('off', { canceled: true })];
  const d = day(list, { minutes: 19 * 60 }).list(FRI);
  assert.deepEqual([titles(d.earlier), titles(d.rest), d.now, d.nothingElse, d.empty], [['early'], ['now', 'late'], 'Now · 7pm', false, null]);
  assert.deepEqual([d.day, d.hiddenNote, d.rest[0].live, d.rest[0].pill], ['Fri, Nov 20', '1 ended, canceled or unconfirmed session hidden.', true, { cls: 'fresh', label: 'Happening now' }]);
  const over = day(list, { minutes: 23 * 60 }).list(FRI);
  assert.deepEqual([over.earlier.length, over.now, over.nothingElse], [3, null, true]);
  const sat = day([s('sat', { date: SAT, start: '08:00', end: '10:00' })], { minutes: 23 * 60 }).list(SAT);
  assert.deepEqual([titles(sat.rest), sat.now, sat.earlier.length], [['sat'], null, 0]);
});

test('an empty day says what is missing and where to look', () => {
  const of = (list, st) => Object.values(day(list, { st }).list(FRI).empty);
  assert.deepEqual(of([s('off', { canceled: true })], {}), ['No confirmed sessions today.', '1 ended, canceled or unconfirmed hidden. ', 'Choose Court booking to see rental availability and free public courts.']);
  assert.deepEqual(of([], { tab: 'grass' }), ['No confirmed grass sessions today.', '', 'Grass has no scheduled play in Austin. Choose Court booking to find public courts.']);
  assert.match(of([], { sport: 'ice_skating' }).join(), /^No confirmed public skate sessions today\.,,Rinks post/);
});

test('a session that ends at midnight or later is on until then, in the list and on the map (Dec 19 2026)', () => {
  const at = (h) => h * 60, night = { start: '22:00', end: '00:00' }, past = { start: '21:00', end: '01:00' };
  for (const x of [night, past]) {
    assert.deepEqual([hasEnded(x, at(12)), hasEnded(x, at(23)), isLive(x, at(12)), isLive(x, at(23))], [false, false, false, true], JSON.stringify(x));
    const list = [s('late', x)];
    assert.deepEqual([titles(day(list, { minutes: at(12) }).list(FRI).rest), day(list, { minutes: at(23) }).list(FRI).rest[0].live], [['late'], true]);
    const pin = sportPlaces({ iso: FRI, today: FRI, now: at(12), booking: false, sport: 'volleyball', cityName: 'Austin', venues: [{ id: 'gym', name: 'Gym', lat: 30, lng: -97 }], sessions: list, facilities: [], publicCourts: [], price: () => '', monthYear: String })[0];
    assert.equal(pin.done, false);
  }
  assert.deepEqual([hasEnded({ start: '18:00', end: '20:00' }, at(20)), hasEnded({ start: '18:00' }, at(23)), isLive({ start: '18:00', end: '20:00' }, at(20))], [true, false, false]);
});

test('a row and its sheet: where it was, how full, its sources, its address, the calendar and ♡', () => {
  const x = s('Open gym', { date: null, days: ['Fri'], level: 'B+', price: '$10', rink: 'Court 2', note: 'Bring a ball', spotsLeft: 3, capacity: 12, priceSource: 'https://gym.test/price', alsoOn: [{ sourceId: 'other', source: 'https://other.test' }] });
  const d = day([x], { miles: 2.34, query: 'gym', saved: [`s:Open gym:${FRI}`] }), [v] = d.list(FRI).rest;
  assert.deepEqual([v.start, v.end, v.query, v.miles, v.surface.label, v.chips, v.extras], ['6pm', 'to 8pm', 'gym', '2.3 mi', 'Indoor', ['Open play'], ['Court 2', 'B+', '· $10']]);
  assert.deepEqual(v.capacity, { cls: 'cap', text: '· 3 of 12 spots left', title: 'from The Gym at the last check' });
  assert.deepEqual(v.links.map((l) => l.label), ['Source', 'Price source', 'Also on other']);
  assert.deepEqual([v.place, v.saved], [{ name: 'Gym', address: '1 Main St' }, true]);
  v.save(); v.calendar('button');
  assert.deepEqual(d.calls[0], ['save', 'Open gym', FRI], 'a weekly session is saved with its day');
  assert.deepEqual([d.calls[1][1], d.calls[1][2].date, d.calls[1][2].details, d.calls[1][3]], [`s:Open gym:${FRI}`, FRI, 'B+ · $10', 'button']);

  const one = (extra) => day([s('x', extra)], { st: { showAll: true } }).list(FRI).rest[0];
  assert.equal(one({ full: true, waitlist: 4 }).capacity.text, '· Full · 4 on waitlist');
  assert.equal(one({ capacity: 20 }).capacity.text, '· up to 20');
  assert.equal(one({ status: 'rescheduled', previousStart: `${FRI} 17:00` }).moved, '5pm');
  assert.equal(one({ status: 'rescheduled', previousStart: '2026-11-19 17:00' }).moved, 'Thu, Nov 19, 5pm');
  assert.deepEqual([one({ checkFailed: true }).recheck, one({ checkFailed: true, verifiedAt: '2026-11-18' }).recheck.last], [{ last: 'earlier today', source: 'https://gym.test/list' }, 'Wed, Nov 18']);
  const off = one({ canceled: true });
  assert.deepEqual([off.calendar, off.save, off.saved, off.dim, off.signup.kind], [null, null, false, true, 'none'], 'a canceled session can be neither added nor saved');
});

test('days: headings, the day of the week, counting across a clock change', () => {
  assert.deepEqual([dayHeading(FRI, FRI), dayHeading(SAT, FRI), dayHeading('2026-11-22', FRI)], ['Today · Friday, Nov 20', 'Tomorrow · Saturday, Nov 21', 'Sunday, Nov 22']);
  assert.deepEqual([fmtDate(FRI), fmtDate(FRI, { month: 'short', year: 'numeric' }), dowOf(FRI)], ['Fri, Nov 20', 'Nov 2026', 5]);
  assert.deepEqual([daysBetween('2026-10-31', '2026-11-02'), daysBetween(SAT, FRI), addDays('2026-12-31', 1)], [2, -1, '2027-01-01']);
});
