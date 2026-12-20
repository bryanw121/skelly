// Which parts of the page each tab shows (web/page.ts, moved out of app.js, #191). Every part hides or
// shows only its own box, so moving between tabs is where one tab's box could stay on another.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createPage } from '../web/page.ts';

const IDS = ['glance', 'bookingCalendarsCard', 'venueCalendarsCard', 'courtsCard', 'sessionFreshness', 'sourcesLink', 'eventsPanel', 'sessionsPanel', 'signupsPanel', 'mapCard', 'searchWrap', 'asof', 'footer', 'filters', 'sportHead', 'savedPanel'];
afterEach(() => { delete globalThis.document; });
function setup(st = {}, data = {}) {
  const els = Object.fromEntries(IDS.map((id) => [id, { id, hidden: false, textContent: `${id} of the last tab` }])), classes = new Set(['layout-map', 'split', 'view-booking']), log = [], lists = { n: 0, schedule: [], noMap: 0 };
  globalThis.document = { getElementById: (id) => els[id], body: { classList: { remove: (...c) => c.forEach((x) => classes.delete(x)), contains: (c) => classes.has(c) } } };
  const part = (name, more = {}) => ({ render: () => log.push(name), ...more });
  const state = { section: 'sports', sport: 'volleyball', view: 'openplay', ...st };
  const render = createPage({ st: state, data: { schedule: {}, scheduleError: null, programs: null, programsError: null, region: { name: 'One, TX' }, ...data },
    needSchedule: () => lists.schedule.push(`${state.sport} ${state.view}`), noMap: () => { lists.noMap++; }, needLists: () => { lists.n++; }, syncUrl: () => log.push('url'), shell: part('shell'), panels: part('panels', { sports: () => log.push('sports'), modes: () => log.push('modes') }), headFold: part('fold', { fit: () => log.push('fit') }),
    events: part('events'), map: part('map'), search: part('search'), when: part('when'), chart: part('chart'), meta: part('meta'), programs: part('programs'), dayList: part('list', { without: (p) => log.push(p) }),
    saved: () => log.push('saved'), footer: (t) => { els.footer.textContent = t; }, note: () => log.push('note') });
  render();
  return { log, lists, classes, st: state, els, shown: () => IDS.filter((id) => !els[id].hidden) };
}
const START = ['url', 'shell', 'sports', 'fold'];

test('Saved steps in front of everything, and nothing of the last tab stays', () => {
  const p = setup({ section: 'saved' });
  assert.deepEqual(p.log, [...START, 'saved', 'fit']);
  assert.deepEqual(p.shown(), ['asof', 'footer', 'filters', 'savedPanel']); // #filters is inside #sportHead
  assert.deepEqual([p.els.asof.textContent, p.els.footer.textContent, [...p.classes]], ['', '', []]);
});

test('Events needs no schedule; the map draws after the list', () => {
  const p = setup({ section: 'events' }, { schedule: null });
  assert.deepEqual(p.log, [...START, 'events', 'map', 'fit']);
  assert.deepEqual([p.els.savedPanel.hidden, p.els.sportHead.hidden], [true, true]);
});

test('Sports draws each part once, the map after the lists it stands in for and sign-ups last', () => {
  const p = setup();
  assert.deepEqual(p.log, [...START, 'panels', 'search', 'when', 'chart', 'list', 'meta', 'map', 'programs', 'fit']);
  assert.deepEqual([p.els.eventsPanel.hidden, p.els.sportHead.hidden, p.els.filters.hidden], [true, false, false]);
  assert.equal(setup({ sport: 'ice_skating', view: 'booking' }).st.view, 'openplay', 'no courts to book');
});

test('without a schedule: why, in the list, with none of the last city\'s cards', () => {
  const load = setup({}, { schedule: null });
  assert.deepEqual(load.log.slice(4), [{ status: 'loading', city: 'One' }, 'fit']);
  assert.deepEqual([load.els.asof.textContent, load.els.footer.textContent, load.els.sessionsPanel.hidden], ['', '', true], 'the map is in front');
  for (const id of IDS.slice(0, 6)) assert.equal(load.els[id].hidden, true, id);
  const bad = setup({}, { schedule: null, scheduleError: 'HTTP 503', region: null });
  assert.deepEqual(bad.log.at(-2), { status: 'error', message: 'HTTP 503' });
  assert.deepEqual([load.lists.noMap, bad.lists.noMap], [0, 1], 'no map of the last city behind the error');
  assert.deepEqual(setup({}, { schedule: null, region: null }).log.at(-2), { status: 'loading', city: 'schedules' });
});

test('Leagues and Tournaments have their own file: they show without a schedule, and keep their lines', () => {
  const p = setup({ view: 'leagues' }, { schedule: null, programs: {} });
  assert.deepEqual(p.log.slice(4, 6), ['modes', 'programs']);
  assert.deepEqual([p.els.sessionsPanel.hidden, p.els.asof.textContent], [true, 'asof of the last tab']);
});

test('court calendars and sign-ups are asked for by Sports alone, after the schedule unless the screen needs none (#330)', () => {
  const asks = (st, data) => setup(st, data).lists.n;
  assert.deepEqual([asks({ section: 'events' }), asks({ section: 'saved' }), asks({}, { schedule: null })], [0, 0, 0]);
  assert.deepEqual([asks(), asks({}, { schedule: null, scheduleError: 'HTTP 503' }), asks({ view: 'leagues' }, { schedule: null })], [1, 1, 1]);
});

test('the schedule is asked for by Sports alone, for the sport and view it can show (#330)', () => {
  const asks = (st, data) => setup(st, data).lists.schedule;
  assert.deepEqual([asks({ section: 'events' }), asks({ section: 'saved' })], [[], []]);
  assert.deepEqual([asks(), asks({ sport: 'ice_skating', view: 'leagues' }, { schedule: null })], [['volleyball openplay'], ['ice_skating openplay']]);
});

test('what is open is counted after the draw, once', async () => {
  const p = setup({ section: 'events' });
  await Promise.resolve();
  assert.deepEqual(p.log.filter((x) => x === 'note').length, 1);
  assert.equal(p.log.at(-1), 'note');
});
