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
function setup({ st = {}, cities = CITIES } = {}) {
  const log = [], clock = createCityClock((tz) => NOW[tz], 'America/Chicago');
  const state = { section: 'sports', region: null, sport: 'volleyball', tab: 'sand', di: 2, to: 3, ...st };
  const data = { pick: (id) => cities.find((c) => c.id === id) ?? cities[0] ?? null };
  const open = createOpenCity({ st: state, data, clock, loadEvents: (id) => log.push(`events ${id}`), save: () => log.push('save'), render: () => log.push(`draw ${state.region} ${state.sport} ${clock.today()}`) });
  return { open, st: state, clock, log };
}

test('a city\'s events start first, then it is drawn; it opens on today, and one nobody covers opens the first', () => {
  const a = setup();
  a.open('nowhere');
  assert.deepEqual(a.log, ['events one', 'save', 'draw one volleyball 2026-12-19']);
  assert.deepEqual([a.st.di, a.st.to, a.st.tab], [0, 0, 'sand']);
});

test('another city: drawn once, on its own clock, with a sport it has', () => {
  const a = setup();
  a.open('one');
  a.log.length = 0; a.st.di = a.st.to = 2;
  a.open('two', { keepDay: true });
  assert.deepEqual(a.log, ['events two', 'save', 'draw two pickleball 2026-12-20'], 'a sport it has before the draw, which asks for that sport\'s schedule (#330)');
  assert.deepEqual([a.st.tab, a.st.di], ['all', 2]);
});

test('a link\'s day is read in the city\'s own week', () => {
  const a = setup();
  a.open('two', { day: '2026-12-26' }); // the seventh day there; not yet in Chicago's week
  assert.deepEqual([a.st.di, a.st.to], [6, 6]);
});

test('without the list of cities: no city, and the one the events are from', () => {
  const a = setup({ cities: [], st: { region: null } });
  a.open(null);
  assert.deepEqual([a.st.region, a.log], [null, ['events null', 'save', 'draw null volleyball 2026-12-19']]);
  const feed = { events: [{ id: 'a', region: 'two' }, { id: 'b', region: 'one' }, { id: 'c', region: 'two' }] };
  assert.deepEqual(eventsForRegion(feed, eventCity(feed)).map((e) => e.id), ['a', 'c']);
  const old = { events: [{ id: 'x' }, { id: 'y' }] }; // from before cities
  assert.equal(eventsForRegion(old, eventCity(old)).length, 2);
  assert.deepEqual(eventsForRegion({ events: [] }, eventCity({ events: [] })), []);
});
