// What Sports' controls offer and count (web/sports-options.ts, moved out of app.js, #191).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDaySessions } from '../web/day-sessions.ts';
import { sportDays } from '../web/sport-days.js';
import { addDays } from '../web/dates.ts';
import { createSportsOptions } from '../web/sports-options.ts';

const FRI = '2026-11-20', WEEK = Array.from({ length: 7 }, (_, i) => addDays(FRI, i));
let n = 0;
const s = (date, extra = {}) => ({ id: `s${n++}`, title: 'Open gym', sport: 'volleyball', surface: 'indoor', venue: 'Gym', sourceId: 'x', date, start: '18:00', end: '20:00', verifiedAt: FRI, ...extra });
const VOLLEY = [s(FRI), s(WEEK[1], { surface: 'sand', start: '09:00', end: '11:00' }), s(WEEK[1]), s(WEEK[2], { canceled: true }), s(null, { days: ['Fri', 'Sat', 'Sun'], surface: 'grass' })];
const PICKLE = [s(FRI, { sport: 'pickleball', level: 'Advanced' }), s(WEEK[1], { sport: 'pickleball', level: 'Beginner' }), s(WEEK[1], { sport: 'pickleball' })];
function make(st = {}, { region = null, sessions = [...VOLLEY, ...PICKLE] } = {}) {
  st = { section: 'sports', sport: 'volleyball', tab: 'all', view: 'openplay', win: null, di: 0, to: 0, showAll: false, ...st };
  const day = createDaySessions({ st, schedule: () => ({ sessions }), cityName: () => '', week: () => WEEK, now: () => ({ iso: FRI, minutes: 600 }), tz: () => 'UTC', win: () => st.win, query: () => '', milesTo: () => null, calendar: () => {}, save: () => {}, isSaved: () => false });
  const days = () => sportDays(st, WEEK);
  return { st, day, days, options: createSportsOptions({ st, schedule: () => ({ sessions }), region: () => region, today: () => FRI, days, sessions: day }) };
}
const counts = (o) => Object.fromEntries(o.levels().opts.map((x) => [x.id, x.n]));

test('every count is of the sessions the list shows, for each range of days, level and time of day', () => {
  for (const sport of ['volleyball', 'pickleball']) for (const win of [null, { from: 0, to: 720 }]) for (let di = 0; di < 7; di++) for (let to = di; to < 7; to++) {
    const base = make({ sport, win, di, to }), got = counts(base.options);
    for (const id of Object.keys(got)) {
      const { day, days, options } = make({ sport, win, di, to, tab: id });
      const listed = days().reduce((sum, iso) => { const l = day.list(iso); return sum + l.earlier.length + l.rest.length; }, 0);
      assert.deepEqual([got[id], options.time().n], [listed, listed], `${sport} ${id} days ${di}-${to} ${win ? 'morning' : ''}`);
    }
  }
  assert.deepEqual(counts(make({ di: 0, to: 2 }).options), { all: 6, indoor: 2, sand: 1, grass: 3 }, 'app.js counted the first day only');
});

test('levels: hidden (and uncounted) on Court bookings; court types stay; skating has neither', () => {
  const at = (st) => { const l = make(st).options.levels(); return l && [l.hidden, l.title, !!l.note, l.opts[0].counting, l.opts[0].n, l.opts[0].label]; };
  assert.deepEqual(at({ sport: 'pickleball' }), [false, 'Level', true, true, 1, 'All levels']);
  assert.deepEqual(at({ sport: 'pickleball', view: 'booking' }), [true, 'Level', true, false, 0, 'All levels']);
  assert.deepEqual(at({ view: 'booking' }), [false, 'Court type', false, false, 0, 'All']);
  assert.equal(at({ sport: 'ice_skating' }), null);
  assert.deepEqual(make({ tab: 'sand' }).options.levels().opts.filter((o) => o.on).map((o) => o.id), ['sand']);
});

test('the sports a city offers: the open one, its own, and any with a session coming up', () => {
  const ids = (st, o) => make(st, o).options.sports().map((x) => x.id + (x.on ? '*' : ''));
  assert.deepEqual(ids({}, { sessions: [] }), ['volleyball*']);
  assert.deepEqual(ids({}, { sessions: [s('2026-11-19', { sport: 'pickleball' }), s(FRI, { sport: 'ice_skating' })] }), ['volleyball*', 'ice_skating']);
  assert.deepEqual(ids({ sport: 'ice_skating' }, { sessions: [], region: { sports: ['pickleball'] } }), ['pickleball', 'ice_skating*']);
});

test('modes: Tournaments is under Leagues; skating has only open play', () => {
  const on = (rows) => rows.filter((m) => m.on).map((m) => m.id);
  const { modes, kinds } = make({ view: 'tournaments' }).options;
  assert.deepEqual([on(modes()), on(kinds())], [['leagues'], ['tournaments']]);
  assert.deepEqual([on(make().options.modes()), make().options.kinds()], [['openplay'], []]);
  assert.deepEqual(make({ sport: 'ice_skating' }).options.modes(), []);
});

test('What time?: a time of day by its name, else one\'s own hours; until midnight leaves To empty', () => {
  const t = (win) => { const { on, own } = make({ win }).options.time(); return [on, own]; };
  const [first] = make().options.time().presets;
  assert.deepEqual([t(null), t({ from: first.from, to: first.to })], [[null, null], [first.id, null]]);
  assert.deepEqual([t({ from: 615, to: 645 }), t({ from: 615, to: 1440 })], [[null, { from: '10:15', to: '10:45' }], [null, { from: '10:15', to: '' }]]);
});
