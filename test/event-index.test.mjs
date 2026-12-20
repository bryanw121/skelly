// The Events tab from /v1/event-index says what it says from the events themselves (#330): the same
// events in the same order, counts, tiles and 📅 dots, for every day, filter, search and hour, with and
// without a location. Through the real load, migrations (PGlite) and gate; no network. A rule in
// web/home.js that starts reading something the index lacks fails here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { wrapPglite, migrate } from '../lib/db.js';
import { persistEvents } from '../lib/events.js';
import { eventParts } from '../lib/city-parts.js';
import { eventIndex } from '../lib/event-index.js';
import { splitEvents } from '../lib/events-split.js';
import { createHandler, INDEX_ROWS, MAX_IDS } from '../api/v1.js';
import { milesBetween } from '../lib/near.js';
import { WHATS, countFor, homeView, narrow, stillOn } from '../web/home.js';
import { eventPlaces, isOnDay, placeGroups } from '../web/events-ui.js';
import { SEARCH_TAGS } from '../web/search.js';

const NOW = new Date('2026-12-19T18:00:00Z'), TODAY = '2026-12-19';
const regions = [{ id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago' }, { id: 'seattle', name: 'Seattle, WA', timezone: 'America/Los_Angeles' }];
const HERE = { lat: 30.27, lng: -97.74 };
const pick = (list, i) => list[i % list.length];
const day = (n) => new Date(Date.UTC(2026, 11, 19 + n)).toISOString().slice(0, 10);

/** Events that differ in everything a rule reads; many share a title, a start and a place, so every tie-break is used. */
const EVENTS = Array.from({ length: 220 }, (_, i) => {
  const start = pick([0, -5, 1, 0, 2, 9, -20, 30, 6, 0], i), run = pick([0, 0, 6, 30, 0, 1, 45], i);
  const words = pick(SEARCH_TAGS, i).words[0];
  return {
    id: `evt-${String(i).padStart(4, '0')}`, region: i % 11 ? 'austin' : 'seattle', source: 'x', sourceUrl: `https://x.test/${i}`, sourceId: 'x',
    title: pick(['Éclair pop-up', 'Winter Market', 'apple night', 'Zine Fair', 'Banana Social'], i) + (i % 3 ? '' : ` ${words}`), ...(i % 4 ? { description: `Come for ${words} and more` } : {}),
    category: pick(['popup', 'seasonal', 'asian-inspired'], i), ...(i % 13 ? {} : { kind: 'weekly' }), ...(i % 7 ? {} : { tags: ['asian-inspired'] }),
    venue: `Hall ${i % 9}, ${i} Main St`, city: 'Town', ...(i % 8 ? {} : { account: 'zoe.bakes' }),
    startDate: day(start), ...(run ? { endDate: day(start + run) } : {}), ...(run === 30 && i % 2 ? { dates: [day(start), day(start + 12), day(start + 30)] } : {}),
    ...(i % 5 ? { startTime: pick(['09:00', '12:30', '20:00', '18:00'], i), ...(i % 3 ? { endTime: pick(['14:00', '23:00', '02:00'], i) } : {}) } : {}),
    ...(i % 6 ? { lat: 30.2 + (i % 10) / 50, lng: -97.7 - (i % 4) / 50 } : {}), ...(i % 9 ? {} : { price: 'Free' }),
  };
}).filter((e) => (e.endDate ?? e.startDate) >= TODAY);
const FEED = { feedVersion: 1, generatedAt: NOW.toISOString(), events: EVENTS, sources: [], markets: [] };
const FILE = splitEvents(FEED).files.austin.events; // what the site reads today

async function serve(t) {
  const real = wrapPglite(new PGlite());
  await migrate(real, { log: () => {} });
  const db = { ...real, end: async () => {} };
  assert.equal((await persistEvents({ url: 'postgres://x', open: async () => db, log: () => {}, feed: FEED, parts: eventParts(FEED, { config: { sources: [] }, regions }) })).ok, true);
  let at = NOW.getTime();
  const handler = createHandler({ db, env: { GATE_SECRET: 's' }, now: () => new Date(at += 2000), regions, log: () => {} });
  const server = createServer((req, res) => { req.headers['x-real-ip'] ??= '203.0.113.5'; handler(req, res); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const ask = async (path, headers) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/v1/${path}`, { headers }); return { status: r.status, ...(await r.json()) }; };
  const { token } = await ask('token', { origin: 'https://skellyevents.com' });
  return (path) => ask(path, { 'x-skelly-visitor': token });
}

const milesOf = (e) => (Number.isFinite(e.lat) ? milesBetween([HERE.lat, HERE.lng], [e.lat, e.lng]) : null);
const WHENS = ['today', 'tomorrow', 'weekend', 'now', 'all', day(9), `${day(1)}..${day(4)}`];
/** Everything the Events tab works out from a city's whole list, as ids. */
function tab(list, { nowMin, opts = {}, near }) {
  const mi = near ? milesOf : () => null;
  const on = narrow(list.filter((e) => stillOn(e, TODAY, nowMin)), opts, mi);
  return {
    header: list.filter((e) => stillOn(e, TODAY, nowMin)).length,
    days: Array.from({ length: 40 }, (_, i) => on.filter((e) => isOnDay(e, day(i))).length),
    whens: WHENS.map((when) => {
      const v = homeView(on, { when, today: TODAY, nowMin, milesOf: mi });
      return { when, rolled: v.rolled, rail: v.rail.events.map((e) => e.id), total: v.rail.total, count: countFor(on, { when, today: TODAY, nowMin, milesOf: mi }), sections: v.sections.map((s) => [s.label, s.events.map((e) => e.id)]) };
    }),
  };
}

test('every day, filter and hour of the Events tab: the index says what the events say', async (t) => {
  const get = await serve(t);
  const r = await get('event-index?city=austin');
  assert.deepEqual([r.status, r.next, r.from, r.to, r.generatedAt], [200, null, TODAY, '2027-04-17', FEED.generatedAt]);
  const file = FILE;
  assert.equal(r.total, file.length);
  const FILTERS = [{}, { free: true }, { far: 5 }, { window: { from: 1020, to: 1440 } }, { whats: ['markets', 'asian'], free: true }, ...WHATS.map((w) => ({ whats: [w.id] })), ...SEARCH_TAGS.map((x) => ({ topic: x.id }))];
  for (const nowMin of [0, 615, 1140, 1290]) for (const near of [true, false]) for (const opts of FILTERS) {
    assert.deepEqual(tab(r.data, { nowMin, opts, near }), tab(file, { nowMin, opts, near }), JSON.stringify({ nowMin, near, opts }));
  }
  // The comparison has something in it.
  const evening = tab(file, { nowMin: 1140, near: true });
  assert.ok(evening.whens.every((w) => w.count > 3) && evening.whens[0].rail.length > 3, JSON.stringify(evening.whens.map((w) => [w.when, w.count, w.rail.length])));
});

test('the map: the same pins, in the same order under the same headings, before any name is here', () => {
  // Two listings of one address a few steps apart share a pin, which takes the address; one far away doesn't.
  const at = (id, venue, lat, lng, i) => ({ ...EVENTS[i], id, venue, lat, lng, startDate: day(0), endDate: day(6), dates: undefined });
  const all = [...FILE, at('a', 'Lounge, 6100 Airport Blvd', 30.3101, -97.7101, 3), at('b', '6100 Airport Blvd, Austin', 30.3106, -97.7104, 5), at('c', '6100 N Airport Blvd', 30.5, -97.5, 7), at('d', 'Alone, 77 Elm St', 30.6, -97.4, 9)].map((e) => ({ ...e, title: `${e.title} ${e.id}` })); // two events of one name may come in either order
  const index = eventIndex(all), title = new Map(all.map((e) => [e.id, e.title]));
  assert.deepEqual(index.filter((r) => r.street).map((r) => [r.id, r.street]).sort(), [['a', '6100 airport'], ['b', '6100 airport'], ['c', '6100 airport']], 'only where a pin depends on it');
  const rows = index.map((r, rank) => ({ ...r, rank })), events = index.map((r) => all.find((e) => e.id === r.id));
  const said = (list) => {
    const places = eventPlaces(list, TODAY);
    return { pins: places.map((p) => [p.id, p.more, p.status, p.naming, p.events.map((e) => e.id)]), headings: placeGroups(places, TODAY).map((g) => [g.label, g.sub, g.places.map((p) => p.id)]) };
  };
  assert.deepEqual(said(rows), said(events));
  const some = rows.map((r, i) => (i % 3 ? r : { ...events[i], rank: r.rank })); // some names are here
  assert.deepEqual(said(some), said(events));
  const places = eventPlaces(some, TODAY);
  assert.ok(places.some((p) => p.wait) && places.some((p) => !p.wait), 'some of each');
  for (const p of places) {
    assert.ok(!/undefined/.test(p.aria), p.aria);
    assert.equal(p.title, p.wait ? p.title : title.get(p.lead.id));
  }
});

test("search: the site's own rule, answered from words the index doesn't carry", async (t) => {
  const get = await serve(t);
  const file = FILE;
  for (const q of ['eclair', 'zine fair', 'hall 3', 'zoe', 'night market', 'nothing like it']) {
    const r = await get(`event-index?city=austin&q=${encodeURIComponent(q)}`);
    assert.deepEqual(tab(r.data, { nowMin: 615, near: true }).whens, tab(file, { nowMin: 615, near: true, opts: { q } }).whens, q);
  }
});

test('the events on screen come by id, and only those; a shared link to one a month out too', async (t) => {
  const get = await serve(t);
  const index = (await get('event-index?city=austin')).data;
  const screen = homeView(index, { when: 'all', today: TODAY, nowMin: 615 }).sections.flatMap((s) => s.events).slice(0, 30).map((e) => e.id);
  const r = await get(`events?city=austin&ids=${screen.join(',')}`);
  assert.deepEqual([r.status, r.next, r.data.map((e) => e.id).sort()], [200, null, [...screen].sort()]);
  for (const e of r.data) assert.equal(e.title, EVENTS.find((x) => x.id === e.id).title);
  const later = EVENTS.find((e) => e.region === 'austin' && e.startDate === day(30));
  assert.deepEqual((await get(`events?city=austin&ids=${later.id}`)).data.map((e) => e.id), [later.id], 'past the week a call without dates covers');
  const other = EVENTS.find((e) => e.region === 'seattle');
  assert.deepEqual((await get(`events?city=austin&ids=${other.id},evt-gone`)).data, [], "another city's, or one that is gone");
  for (const bad of ['', 'a,,b', "x'--", Array.from({ length: MAX_IDS + 1 }, (_, i) => `e${i}`).join(',')]) assert.equal((await get(`events?city=austin&ids=${encodeURIComponent(bad)}`)).status, 400, bad.slice(0, 20));
});

test('a row has when, where and what kind, and none of the words: those leave with the events, 50 at a time', () => {
  const MAY = ['dates', 'endDate', 'endTime', 'id', 'kind', 'lat', 'lng', 'startDate', 'startTime', 'tags', 'topics'];
  assert.deepEqual([...new Set(eventIndex(EVENTS).flatMap(Object.keys))].sort(), MAY);
  assert.ok(JSON.stringify(eventIndex(EVENTS)).length / EVENTS.length < 260, 'short enough to send a whole city');
  assert.ok(INDEX_ROWS >= 1000, 'a whole city in one answer');
});
