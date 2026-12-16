// The Events Calendar reader (lib/schedule-feeds.js). Dec 16 2026: Luminations at the Wildflower
// Center was only on the venue's own calendar (this plugin), on no listing site Skelly read. That
// site blocks automated readers, so Luminations is hand-checked (config/regions/austin/
// checked-events.json); this reader is for the many venues that allow it, through Add a source
// and organizer-site discovery. Shaped like the Wildflower Center's answer; no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tribeFeed, tribeEvents, readScheduleFeed, findScheduleFeeds } from '../lib/schedule-feeds.js';

const fx = JSON.parse(readFileSync(new URL('./fixtures/events/tribe-wildflower.json', import.meta.url), 'utf8'));
const region = { id: 'austin', city: 'Austin', timezone: 'America/Chicago' };
const FEED = 'https://www.wildflower.org/wp-json/tribe/events/v1/events';

test('a site running The Events Calendar is found from any of its pages', async () => {
  const html = '<link rel="https://api.w.org/" href="https://www.wildflower.org/wp-json/"><div class="tribe-events-calendar">';
  assert.deepEqual(tribeFeed('https://www.wildflower.org/events/', html), { url: FEED, reader: 'tribe' });
  assert.deepEqual(tribeFeed('https://www.wildflower.org/events/category/luminations/list/', html), { url: `${FEED}?categories=luminations`, reader: 'tribe' });
  assert.equal(tribeFeed('https://example.test/', '<div class="events">'), null);
  assert.deepEqual(await findScheduleFeeds('https://www.wildflower.org/events/', html, { get: async () => ({ ok: false }) }), [{ url: FEED, reader: 'tribe' }]);
});

test('nightly entries become one event on its nights, with its hours; unwanted and past ones stay out', () => {
  const evs = tribeEvents([...fx.page1.events, ...fx.page2.events], { source: 'Wildflower Center', region, today: '2026-12-16', feedUrl: FEED });
  const lum = evs.find((e) => e.title === 'Luminations');
  assert.deepEqual(lum.dates, ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23'], 'Monday Dec 21 included; Dec 3 is past');
  assert.equal(lum.startDate, '2026-12-20'); assert.equal(lum.endDate, '2026-12-23');
  assert.equal(lum.startTime, '17:45'); assert.equal(lum.endTime, '21:00');
  assert.equal(lum.venue, 'Wildflower Center, 4801 La Crosse Ave');
  assert.equal(lum.sourceUrl, 'https://www.wildflower.org/event/luminations-2026-12-20', 'links to the next night');
  assert.deepEqual([lum.lat, lum.lng, lum.located, lum.region], [30.18545, -97.87321, 'source', 'austin']);
  assert.match(lum.description, /winter’s natural beauty/, 'entities decoded');
  assert.ok(!evs.some((e) => /Gardening Class/.test(e.title)), 'only what Skelly keeps');
  assert.ok(!evs.some((e) => /Workshop/.test(e.title)), 'classes and workshops stay out, as on listing sites');
  assert.ok(!evs.some((e) => e.title === 'Holiday Plant Market'), 'no venue, no pin: not kept');
  const again = tribeEvents([...fx.page1.events, ...fx.page2.events], { source: 'Wildflower Center', region, today: '2026-12-22', feedUrl: FEED }).find((e) => e.title === 'Luminations');
  assert.equal(again.id, lum.id, 'same id as nights pass');
});

test('reads every page of the site, never another site', async () => {
  const asked = [];
  const get = async (url) => {
    asked.push(url);
    if (url.startsWith(FEED) && !url.includes('page=2')) return { ok: true, text: JSON.stringify(fx.page1) };
    if (url.includes('page=2')) return { ok: true, text: JSON.stringify(fx.page2) };
    return { ok: false, status: 404 };
  };
  const r = await readScheduleFeed({ url: FEED, reader: 'tribe', organizer: 'Wildflower Center' }, { get, region, today: '2026-12-16' });
  assert.equal(r.ok, true);
  assert.equal(asked.length, 2, 'stops at a next page on another site');
  assert.match(asked[0], /start_date=2026-12-16/);
  assert.deepEqual(r.events.find((e) => e.title === 'Luminations').dates.length, 4);
  const down = await readScheduleFeed({ url: FEED, reader: 'tribe', organizer: 'X' }, { get: async () => ({ ok: false, status: 503 }), region, today: '2026-12-16' });
  assert.equal(down.ok, false);
});


test('edge cases: drafts, all-day, no venue, odd times, nights with different hours, entities', () => {
  const base = fx.page1.events[1];
  const at = (o) => ({ ...base, ...o });
  const run = (list) => tribeEvents(list, { source: 'X', region, today: '2026-12-16', feedUrl: FEED });
  assert.equal(run([at({ status: 'draft' })]).length, 0, 'drafts stay out');
  assert.equal(run([at({ url: 'http://insecure.test/x' })]).length, 0);
  assert.equal(run([at({ start_date: 'soon' })]).length, 0);
  assert.equal(run([at({ title: '' })]).length, 0);
  assert.equal(run([at({ venue: [] })]).length, 0, 'no venue');
  const allDay = run([at({ all_day: true })])[0];
  assert.equal(allDay.startTime, undefined);
  const backwards = run([at({ end_date: '2026-12-20 10:00:00' })])[0];
  assert.deepEqual([backwards.startTime, backwards.endTime], ['17:45', undefined]);
  const mixed = run([at({}), at({ start_date: '2026-12-21 18:00:00', end_date: '2026-12-21 21:00:00', url: 'https://www.wildflower.org/event/b' })])[0];
  assert.deepEqual([mixed.dates.length, mixed.startTime], [2, undefined], 'nights with different hours keep their days, not one time');
  const named = run([at({ title: 'Holiday Market &amp; Lights &#x2013; &bogus; Night', cost: '$5', venue: { venue: 'Hall', address: '', geo_lat: 0, geo_lng: 0 } })])[0];
  assert.equal(named.title, 'Holiday Market & Lights – &bogus; Night');
  assert.deepEqual([named.price, named.venue, named.lat], ['$5', 'Hall', undefined]);
  assert.equal(tribeFeed('not a url', 'tribe-events'), null);
});

test('a feed that answers with something other than JSON is a failed read, not a crash', async () => {
  const r = await readScheduleFeed({ url: FEED, reader: 'tribe', organizer: 'X' }, { get: async () => ({ ok: true, text: '<html>blocked</html>' }), region, today: '2026-12-16' });
  assert.equal(r.ok, false);
  const second = await readScheduleFeed({ url: FEED, reader: 'tribe', organizer: 'X' }, { get: async (u) => (u.includes('page=2') ? { ok: false, status: 403 } : { ok: true, text: JSON.stringify(fx.page1) }), region, today: '2026-12-16' });
  assert.equal(second.ok, true, 'a later page failing keeps the first');
});
