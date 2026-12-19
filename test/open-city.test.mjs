// Opening a city (web/open-city.ts) and its clock (web/city-clock.ts), moved out of app.js (#191).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCityClock } from '../web/city-clock.ts';
import { createOpenCity } from '../web/open-city.ts';
import { eventCity, eventsForRegion } from '../web/events-ui.js';

const NOW = { 'America/Chicago': { iso: '2026-12-19', minutes: 1430 }, 'Europe/London': { iso: '2026-12-20', minutes: 350 } };
test('the clock is the viewer\'s until a city is open, then the city\'s; "now" holds still between draws', () => {
  let at = NOW;
  const c = createCityClock((tz) => at[tz], 'Europe/London');
  assert.deepEqual([c.tz(), c.today(), c.week().length, c.week()[6]], ['Europe/London', '2026-12-20', 7, '2026-12-26']);
  c.set('America/Chicago');
  assert.deepEqual([c.tz(), c.today(), c.week()[0]], ['America/Chicago', '2026-12-19', '2026-12-19']);
  at = { 'America/Chicago': { iso: '2026-12-20', minutes: 1 } };
  assert.deepEqual([c.today(), c.live().iso], ['2026-12-19', '2026-12-20']);
  c.set(); // time passed, same city
  assert.deepEqual([c.today(), c.now().minutes, c.week()[6]], ['2026-12-20', 1, '2026-12-26']);
});

const CITIES = [{ id: 'one', name: 'One, TX', timezone: 'America/Chicago', sports: ['volleyball', 'pickleball'] }, { id: 'two', name: 'Two, UK', timezone: 'Europe/London', sports: ['pickleball'] }];
function setup({ st = {}, cities = CITIES, error = null, stale = false } = {}) {
  const log = [], clock = createCityClock((tz) => NOW[tz], 'America/Chicago');
  const state = { section: 'sports', region: null, sport: 'volleyball', tab: 'sand', di: 2, to: 3, ...st };
  const data = {
    region: null, schedule: null, scheduleError: null,
    pick(id) { const last = data.region; data.region = cities.find((c) => c.id === id) ?? cities[0] ?? null; if (last && last !== data.region) data.schedule = null; return data.region; },
    async loadSchedule(city) { log.push(`load ${city?.id}`); if (stale) return { stale: true }; data.schedule = error ? null : {}; data.scheduleError = error; return {}; },
  };
  const open = createOpenCity({ st: state, data, clock, loadEvents: (id) => log.push(`events ${id}`), wait: async (s) => { log.push(`wait ${s}`); }, save: () => log.push('save'), render: () => log.push(`draw ${data.schedule ? 'schedule' : 'none'}`), noMap: () => log.push('no map') });
  return { open, st: state, data, clock, log };
}

test('a city\'s events start first, then its schedule; it opens on today, and one nobody covers opens the first', async () => {
  const a = setup();
  await a.open('nowhere');
  assert.deepEqual(a.log, ['events one', 'draw none', 'wait sports', 'load one', 'save', 'draw schedule'], 'drawn before it waits: the wait is for Events to be on screen');
  assert.deepEqual([a.st.region, a.st.di, a.st.to, a.st.tab], ['one', 0, 0, 'sand']);
});

test('another city: drawn at once as loading, on its own clock, with a sport it has', async () => {
  const a = setup();
  await a.open('one');
  a.log.length = 0; a.st.di = a.st.to = 2;
  await a.open('two', { keepDay: true });
  assert.deepEqual(a.log, ['events two', 'draw none', 'wait sports', 'load two', 'save', 'draw schedule']);
  assert.deepEqual([a.st.region, a.st.sport, a.st.tab, a.st.di, a.clock.today()], ['two', 'pickleball', 'all', 2, '2026-12-20']);
});

test('a link\'s day is read in the city\'s own week', async () => {
  const a = setup();
  await a.open('two', { day: '2026-12-26' }); // the seventh day there; not yet in Chicago's week
  assert.deepEqual([a.st.di, a.st.to], [6, 6]);
});

test('a schedule that fails shows its error without the last map; a late one draws and keeps nothing', async () => {
  const bad = setup({ error: 'HTTP 503' });
  await bad.open('two');
  assert.deepEqual([bad.log.slice(-2), bad.st.sport], [['no map', 'draw none'], 'volleyball']);
  const late = setup({ stale: true });
  await late.open('one');
  assert.equal(late.log.at(-1), 'load one');
});

test('without the list of cities: the combined schedule, and the city the events are from', async () => {
  const a = setup({ cities: [], st: { region: null } });
  await a.open(null);
  assert.deepEqual([a.st.region, a.log], [null, ['events null', 'draw none', 'wait sports', 'load undefined', 'save', 'draw schedule']]);
  const feed = { events: [{ id: 'a', region: 'two' }, { id: 'b', region: 'one' }, { id: 'c', region: 'two' }] };
  assert.deepEqual(eventsForRegion(feed, eventCity(feed)).map((e) => e.id), ['a', 'c']);
  const old = { events: [{ id: 'x' }, { id: 'y' }] }; // from before cities
  assert.equal(eventsForRegion(old, eventCity(old)).length, 2);
  assert.deepEqual(eventsForRegion({ events: [] }, eventCity({ events: [] })), []);
});
