// The map's places and what its list and place sheet say (web/map-panels.ts, moved out of app.js, #191).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDaySessions } from '../web/day-sessions.ts';
import { createMapPanels } from '../web/map-panels.ts';
import { addDays } from '../web/dates.ts';
import { sportDays } from '../web/sport-days.js';

const FRI = '2026-11-20', SAT = '2026-11-21', SUN = '2026-11-22';
const WEEK = Array.from({ length: 7 }, (_, i) => addDays(FRI, i));
const VENUES = [{ id: 'gym', name: 'Gym', city: 'Austin', address: '1 Main St', lat: 30.1, lng: -97.1, bookingLink: { sport: 'volleyball', url: 'https://club.podplay.app/book/main', price: '$40/hr' } }, { id: 'hall', name: 'Hall', city: 'Waco', lat: 30.2, lng: -97.2 }, { id: 'lost', name: 'Lost' }];
const s = (id, extra = {}) => ({ id, title: id, sport: 'volleyball', surface: 'indoor', venue: 'Gym', venueId: 'gym', city: 'Austin', date: FRI, start: '18:00', end: '20:00', sourceId: 'gym', signup: { url: `https://gym.test/${id}` }, verifiedAt: FRI, ...extra });
function setup({ list = [], st = {}, minutes = 12 * 60, events = [], courts = [], miles = {}, plays = null, error = null } = {}) {
  const asked = [], counted = [];
  const state = { section: 'sports', view: 'openplay', sport: 'volleyball', tab: 'all', showAll: false, di: 0, to: 0, place: null, ...st };
  const now = () => ({ iso: FRI, minutes }), near = Object.keys(miles).length > 0, schedule = () => ({ sessions: list, venues: VENUES, publicCourts: { note: 'First come.' } }), region = () => ({ name: 'Austin, TX' });
  const sessions = createDaySessions({ st: state, schedule, cityName: () => 'Austin', week: () => WEEK, now, tz: () => 'America/Chicago', win: () => null, query: () => '', milesTo: () => null, calendar: () => {}, save: () => {}, isSaved: () => false });
  const p = createMapPanels({ st: state, schedule, region, week: () => WEEK, now, tz: () => 'America/Chicago', sessions, facilities: () => [], publicCourts: () => courts, price: (b) => b?.price ?? '',
    milesTo: (id) => miles[id] ?? null, placeMiles: (x) => miles[x.name] ?? null, here: () => (near ? {} : null), events: () => ({ shown: events, label: 'Coming up' }), need: async (ids) => { asked.push(...ids); }, eventsError: () => error, card: () => 'card', dataBase: 'data/', pick: () => {}, upcoming: (id) => ({ austin: 1, dallas: 3 })[id] ?? 0, plays: (...a) => { counted.push(a); return plays; } });
  return { ...p, asked, counted, state, sessions, sheet: (id) => p.place(p.places().find((x) => x.id === id)), rows: () => p.list(p.places()) };
}
const said = (hint) => hint.map((h) => h.bold + h.text).join('');
const ids = (p) => p.places().map((x) => x.id);

test('a day: each place once, ended ones last and dimmed, nearest first, and how many are only in the list', () => {
  const list = [s('late'), s('early', { start: '08:00', end: '09:00', venueId: 'hall' }), s('nowhere', { venueId: 'lost' })];
  const p = setup({ list, st: { place: 'gym' } });
  assert.equal(p.title(), 'Open play · Today');
  const l = p.rows();
  assert.equal(said(l.hint), '2 places with volleyball today. Tap one for its day and sign-ups. 1 more without a location are in the list.');
  assert.deepEqual(l.rows, [{ id: 'gym', on: true, dim: false, name: 'Gym', at: 'Austin', status: '1 session · next 6pm' }, { id: 'hall', on: false, dim: true, name: 'Hall', at: 'Waco', status: "Today's sessions have ended" }]);
  const near = setup({ list: [s('a'), s('b', { venueId: 'hall' })], miles: { gym: 12, hall: 2 } });
  assert.deepEqual(near.rows().rows.map((r) => r.at), ['Waco · 2.0 mi', 'Austin · 12 mi']);
  assert.match(said(near.rows().hint), /^2 places with volleyball today, nearest first\. /);
  const sat = setup({ list: [s('x', { date: SAT })], st: { di: 1, to: 1 } });
  assert.deepEqual([sat.title(), said(sat.rows().hint)], ['Open play · Sat, Nov 21', '1 place with volleyball on Sat, Nov 21. Tap one for its day and sign-ups.']);
});

test("several days: a place has every picked day's sessions, each with its day, and the words say the range", () => {
  const list = [s('sun', { date: SUN, start: '09:00', end: '11:00' }), s('fri', { start: '08:00', end: '09:00' }), s('sat', { date: SAT }), s('mon', { date: '2026-11-23' }), s('hall', { date: SUN, venueId: 'hall' }), s('lost', { date: SUN, venueId: 'lost' })];
  const p = setup({ list, st: { di: 0, to: 2 } });
  assert.equal(p.title(), 'Open play · Today – Sun, Nov 22');
  assert.equal(said(p.rows().hint), '2 places with volleyball from today to Sun, Nov 22. Tap one for its days and sign-ups. 1 more without a location are in the list.');
  assert.deepEqual(p.sheet('gym').sessions.map((x) => [x.title, x.day, x.time, x.past]), [['fri', 'Today', '8am–9am', true], ['sat', 'Sat, Nov 21', '6pm–8pm', false], ['sun', 'Sun, Nov 22', '9am–11am', false]]);
  assert.deepEqual(p.rows().rows.map((r) => [r.id, r.dim, r.status]), [['gym', false, '2 sessions still to come · next Sat 6pm'], ['hall', false, '1 session · next Sun 6pm']], "today's having ended doesn't end the place");
});

test('whatever days are picked, the map holds exactly the sessions the list shows', () => {
  const list = WEEK.flatMap((date, i) => [s(`d${i}`, { date, venueId: i % 2 ? 'hall' : 'gym' }), s(`g${i}`, { date, start: '07:00', end: '08:00' })]).concat(s('weekly', { date: null, days: ['Fri', 'Sun'] }));
  for (let di = 0; di < 7; di++) for (let to = di; to < 7; to++) {
    const p = setup({ list, st: { di, to } });
    const shown = sportDays(p.state, WEEK).flatMap((iso) => p.sessions.on(iso).map((x) => `${x.id}|${x.date || x.on}`));
    assert.deepEqual(ids(p).flatMap((id) => p.sheet(id).sessions.map((x) => x.key)).sort(), shown.sort(), `${di}..${to}`);
  }
});

test('♡ on the map: every session that offers Calendar can be saved, as in the list; ended ones offer neither', () => {
  const p = setup({ list: [s('ended', { start: '08:00', end: '09:00' }), s('later'), s('off', { canceled: true })], st: { showAll: true } });
  const rows = p.sheet('gym').sessions;
  assert.deepEqual(rows.map((x) => [x.title, !!x.calendar, !!x.save]).sort(), [['ended', false, false], ['later', true, true], ['off', false, false]]);
});

test('a place sheet: its sessions, sign-ups, Book on the day and where it is', () => {
  const v = setup({ list: [s('Gym: Open gym', { level: 'B', price: '$5' }), s('tbd', { start: null, end: null })], st: { showAll: true } }).sheet('gym');
  assert.deepEqual([v.kind, v.status, v.sub, v.price, v.book.url, v.place], ['venue', null, 'Austin', null, `https://club.podplay.app/book/main/${FRI}`, { name: 'Gym', address: '1 Main St' }]);
  assert.deepEqual(v.sessions.map((x) => [x.time, x.day, x.what, x.price, x.signup.kind, !!x.calendar]), [['6pm–8pm', undefined, 'Open gym · B', '$5', 'link', true], ['Any time', undefined, 'tbd', '', 'link', true]]);
});

test('court booking is for one day: places to book, free courts, their prices and directions', () => {
  const courts = [{ park: 'Lake Park', address: '2 Lake Rd', surface: 'sand', courts: 2, lat: 30.3, lng: -97.3 }, { park: 'Nowhere', surface: 'sand', courts: 1 }];
  const p = setup({ courts, st: { view: 'booking', di: 1, to: 2 } });
  assert.equal(p.title(), 'Court booking · Sat, Nov 21');
  assert.equal(said(p.rows().hint), '1 place to book a court and 1 free public court on Sat, Nov 21. Tap one for its day, Book or directions. 1 public court without a location is in the list.');
  const gym = p.sheet('gym'), park = p.sheet('court:lake-park');
  assert.deepEqual([gym.status, gym.price.text, gym.sessions, gym.emptyNote], ["$40/hr · open times on the venue's site", '$40/hr', [], "No public sessions here on this day; book a court on the venue's site."]);
  assert.deepEqual([park.kind, park.sub, park.note, park.place], ['court', 'Free public court', 'First come.', { name: 'Lake Park', address: '2 Lake Rd', dest: 'Lake Park, 2 Lake Rd, Austin, TX' }]);
  assert.equal(said(setup({ courts: courts.slice(0, 1), list: [], st: { view: 'booking' } }).rows().hint).split('.')[0], '1 place to book a court and 1 free public court today');
});

test('events: one row per place under the list\'s headings; the sheet names the place once', () => {
  const ev = (id, extra) => ({ id, title: id, category: 'x', venue: 'Zilker Park, 2100 Barton Springs Rd', city: 'Austin', startDate: FRI, startTime: '17:00', endTime: '22:00', sourceUrl: 'https://e.test', source: 'E', lat: 30.26, lng: -97.77, ...extra });
  const p = setup({ st: { section: 'events' }, events: [ev('a'), ev('b', { startDate: '2026-12-20' }), ev('c', { venue: 'Far Hall', lat: 30.5, startDate: '2026-12-25' })], miles: { 'Far Hall': 1 } });
  assert.equal(p.title(), 'Events · Coming up');
  const l = p.rows(), rows = l.groups.flatMap((g) => g.rows);
  assert.deepEqual([l.count, rows.map((r) => [r.title, r.more, r.hours, r.at])], [2, [['a', 1, '', 'Zilker Park · Austin'], ['c', 0, '5pm–10pm', 'Far Hall · Austin · 1.0 mi']]]);
  const z = p.sheet(rows[0].id);
  assert.deepEqual([z.kind, z.name, z.sub, z.events.length, z.ctx], ['event-place', 'Zilker Park', '2100 Barton Springs Rd · Austin · 2 events', 2, 'card']);
});

test("events whose names are on their way (#330): the map draws without them and asks only for what is seen", () => {
  const row = (id, extra) => ({ id, startDate: FRI, startTime: '17:00', endTime: '22:00', kind: 'popup', topics: ['food'], lat: 30.26, lng: -97.77, ...extra });
  const events = [row('a'), row('b', { startDate: '2026-12-20' }), row('c', { startDate: '2026-12-19' }), row('far', { lat: 30.5 })];
  const p = setup({ st: { section: 'events' }, events }), [zilker, far] = p.places();
  assert.deepEqual(p.asked, [], 'drawing the pins asks for nothing');
  const rows = p.rows().groups.flatMap((g) => g.rows);
  assert.ok(!/undefined/.test(JSON.stringify(p.rows())));
  assert.deepEqual([rows.map((r) => [r.id, r.more, !!r.need]), p.asked], [[[zilker.id, 2, true], [far.id, 0, true]], []]);
  rows[1].need();
  p.inSight([zilker, far]);
  assert.deepEqual(p.asked, ['far', 'a', 'far'], 'a pin asks for the event it is named for, not all it holds');
  assert.deepEqual(p.place(zilker), { kind: 'event-place-wait', text: 'Loading 3 events…' });
  assert.deepEqual(p.asked.slice(3), ['a', 'c', 'b'], 'its sheet asks for all of them');
  assert.match(setup({ st: { section: 'events' }, events, error: 'down' }).sheet(zilker.id).text, /^Couldn't load/);
  const sport = setup({ list: [s('x')] });
  sport.inSight(sport.places());
  assert.deepEqual(sport.asked, []);
});

test("another city's bubble counts what is on there over the days picked", () => {
  const plays = { '2026-11-19': 5, '2026-11-20': 2, '2026-11-21': 1 };
  const dallas = { id: 'dallas', name: 'Dallas, TX', timezone: 'America/Chicago' };
  assert.deepEqual(setup({ plays }).cityCount(dallas), { n: 2, label: '2 open plays today' });
  assert.deepEqual(setup({ plays, st: { di: 1, to: 1 } }).cityCount(dallas), { n: 1, label: '1 open play Sat' });
  assert.deepEqual(setup({ plays, st: { to: 2 } }).cityCount(dallas), { n: 3, label: '3 open plays today–Sun' });
  assert.deepEqual(setup({ st: { section: 'events' } }).cityCount(dallas), { n: 3, label: '3 events' });
  const p = setup();
  p.cityCount({ id: 'x', name: 'X' });
  assert.deepEqual(p.counted, [[{ id: 'x', name: 'X', timezone: 'America/Chicago' }, 'volleyball', FRI]], 'a city without a time zone uses the open one');
  assert.deepEqual([setup().cityCount(dallas), setup({ plays, st: { view: 'booking' } }).cityCount(dallas)], [null, null]);
});
