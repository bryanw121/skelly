// Court bookings and the venue cards on Sports (web/booking.ts, moved out of app.js, #191).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createBooking } from '../web/booking.ts';
import { loadRegions } from '../lib/regions.js';

const FRI = '2026-11-20', SAT = '2026-11-21';
const make = ({ sport = 'pickleball', tab = 'all', view = 'booking', venues = [], publicCourts = null, courts = null, region = { id: 'austin', name: 'Austin, TX' }, miles = null } = {}) => createBooking({
  st: { sport, tab, view }, schedule: () => ({ venues, publicCourts }), courts: () => courts && { venues: courts }, region: () => region, today: () => FRI, day: () => SAT,
  near: () => !!miles, milesTo: (id) => miles?.[id] ?? null, placeOf: (id) => ({ name: id, address: '1 Main St' }),
});
const bookable = (id, link = {}) => ({ id, name: id, city: 'Austin', bookingLink: { sport: 'pickleball', url: `https://${id}.test/book`, ...link } });
const names = (b) => b.links().rows.map((r) => r.key);

test('booking links: this sport, a web address, the court type picked; a level is not a court type', () => {
  const venues = [bookable('any'), bookable('sand', { surface: 'sand' }), bookable('indoor', { surface: 'indoor' }), bookable('mixed', { surface: 'mixed' }), bookable('script', { url: 'javascript:alert(1)' }), bookable('other', { sport: 'volleyball' }), { id: 'none', name: 'none', city: 'Austin' }];
  assert.deepEqual(names(make({ venues })), ['any', 'sand', 'indoor', 'mixed']);
  assert.deepEqual(names(make({ venues, tab: 'advanced' })), ['any', 'sand', 'indoor', 'mixed']);
  const volley = venues.map((v) => (v.bookingLink ? { ...v, bookingLink: { ...v.bookingLink, sport: 'volleyball' } } : v));
  assert.deepEqual(names(make({ venues: volley, sport: 'volleyball', tab: 'sand' })), ['any', 'sand', 'mixed', 'other']);
});

test('a venue with live court lanes is booked from the chart, not the list; another city\'s or sport\'s calendar changes nothing', () => {
  const venues = [bookable('gym'), bookable('club')], cal = (x) => ({ id: 'c', sport: 'pickleball', region: 'austin', facilities: [{ id: 'f', venueId: 'gym' }], ...x });
  const here = make({ venues, courts: [cal()] });
  assert.deepEqual([names(here), here.live(), here.facilities()[0].venue.id], [['club'], true, 'c']);
  for (const x of [{ region: 'dallas' }, { sport: 'volleyball' }, { sport: undefined }]) {
    const b = make({ venues, courts: [cal(x)] });
    assert.deepEqual([names(b), b.live()], [['gym', 'club'], false]);
  }
  assert.equal(make({ sport: 'volleyball' }).live(), true, 'volleyball waits for its calendars to load');
});

test('a row: distance, price, the picked day; a shared note is said once, above the list', () => {
  const shared = 'Courts by the hour.';
  const b = make({ miles: { far: 12, near: 2.04 }, venues: [bookable('unknown', { note: shared }), bookable('far', { note: shared, price: '$30/hr', source: 'https://far.test/prices' }), bookable('near', { note: 'Two courts.', url: 'https://near.podplay.app/book/main', source: 'http://near.test' })] }).links();
  assert.equal(b.intro, shared);
  assert.deepEqual(b.rows.map((r) => [r.key, r.miles, r.price, r.note, r.priceSource]), [['near', ' · 2.0 mi', null, 'Two courts.', null], ['far', ' · 12 mi', '$30/hr', '', 'https://far.test/prices'], ['unknown', '', null, '', null]]);
  assert.equal(b.rows[0].url, `https://near.podplay.app/book/main/${SAT}`);
  assert.match(make({ venues: [bookable('a', { note: 'Mine.' })] }).links().intro, /^Reserve a court for your own group/);
});

test('a price stands through its review date; after it, the row says rates need rechecking', () => {
  const row = (reviewBy) => make({ venues: [bookable('a', { price: '$30/hr', note: 'Two courts.', reviewBy })] }).links().rows[0];
  assert.deepEqual([row(FRI).price, row(FRI).note], ['$30/hr', 'Two courts.']);
  assert.deepEqual([row('2026-11-19').price, row('2026-11-19').note], [null, 'Published rates need rechecking; consult the venue for current prices.']);
  assert.deepEqual([make().price(undefined), make().price({})], ['', '']);
});

test('free public courts: for the court type picked, closed until their day, on Court bookings only', () => {
  const publicCourts = { note: 'Free.', courts: [{ park: 'Zilker', surface: 'sand', courts: 9, lights: true }, { park: 'Krieg', surface: 'sand', courts: 4, closedUntil: SAT }, { park: 'Open', surface: 'grass', courts: 1, closedUntil: FRI }] };
  const b = (o) => make({ sport: 'volleyball', publicCourts, ...o }), card = b().freeCourts();
  assert.deepEqual([card.hidden, card.title, card.note], [false, 'Free public courts · 3', 'Free. 💡 = lit.']);
  assert.deepEqual(card.courts.map((c) => [c.park, c.what, c.closed]), [['Zilker', '9 sand · 💡', null], ['Krieg', '4 sand', 'closed to Nov 2026'], ['Open', '1 grass', null]]);
  assert.deepEqual(b({ tab: 'grass' }).freeCourts().courts.map((c) => c.park), ['Open']);
  assert.deepEqual([b({ view: 'openplay' }), b({ tab: 'indoor' }), b({ sport: 'pickleball' }), b({ publicCourts: null })].map((x) => x.freeCourts().hidden), [true, true, true, true]);
  assert.deepEqual([b().courtById('court:krieg')?.park, b().courtById('court:gone')], ['Krieg', null]);
});

test('a venue\'s own calendar: its details, when they were read, and the clock of the city it is in', () => {
  const v = (link) => [{ id: 'club', name: 'Club', city: 'Plano', calendarLink: { sport: 'pickleball', url: 'https://club.test', note: 'Check levels.', reviewedOn: '2026-11-03', reviewBy: FRI, details: [{ label: 'Hours', text: '7am', url: 'https://club.test/h' }, { label: 'Price', text: '$5', url: 'javascript:1' }], ...link } }];
  const one = (o, link) => make({ view: 'openplay', venues: v(link), ...o }).venueCalendars()[0];
  const dallas = one({ region: { id: 'dallas', name: 'Dallas–Fort Worth, TX' } });
  assert.deepEqual([dallas.checked, dallas.stale, dallas.details.map((d) => d.url)], ['Details checked Tue, Nov 3 · Dallas–Fort Worth local time', false, ['https://club.test/h', null]]);
  assert.equal(one({}, { reviewedOn: undefined }).checked, 'Austin local time');
  assert.deepEqual([one({}, { reviewBy: '2026-11-19' }).stale, one({ view: 'booking' }), one({ sport: 'volleyball' }), one({}, { url: 'ftp://x' })], [true, undefined, undefined, undefined]);
});

/** Text outside comments and quoted ids: what a person could read on the page. */
const code = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
test('no component has a covered city\'s name written into it: the name comes from the city\'s data', () => {
  const dir = new URL('../web/components/', import.meta.url);
  const cities = loadRegions().map((r) => r.info.name.split(/[,–-]/)[0].trim());
  assert.ok(cities.includes('Austin') && cities.length >= 4);
  const named = new RegExp(`\\b(${cities.join('|')})\\b`);
  assert.ok(named.test(code('<p>Austin local time</p>')));
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.tsx'))) assert.doesNotMatch(code(readFileSync(new URL(f, dir), 'utf8')), named, f);
});
