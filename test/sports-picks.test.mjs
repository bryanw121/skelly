// What a tap on Sports' controls does (web/sports-picks.ts, moved out of app.js, #191).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSportsPicks } from '../web/sports-picks.ts';

const START = { section: 'events', sport: 'volleyball', tab: 'sand', view: 'leagues', host: 'ACES', place: 'gym', win: null, di: 2, to: 4 };
/** Do one tap: what changed, and what it set off, in order. */
function after(tap, from = {}) {
  const st = { ...START, ...from }, was = { ...st }, did = [], focused = [];
  globalThis.document = { querySelector: (sel) => ({ focus: () => focused.push(sel) }) };
  try { tap(createSportsPicks({ st, save: () => did.push('save'), render: () => did.push('render'), closeSheets: () => did.push('close') })); } finally { delete globalThis.document; }
  return { changed: Object.fromEntries(Object.entries(st).filter(([k, v]) => v !== was[k])), did: did.join(' '), focused };
}

test('a sport opens on Sports with every level; the one already open keeps its level and the open place', () => {
  assert.deepEqual(after((p) => p.sport('pickleball')), { changed: { section: 'sports', sport: 'pickleball', tab: 'all', place: null }, did: 'save render', focused: [] });
  assert.deepEqual(after((p) => p.sport('volleyball')).changed, { section: 'sports' });
});

test('the map\'s switch goes to Events or a sport, and closes the open place', () => {
  assert.deepEqual(after((p) => p.onMap('events'), { section: 'sports' }).changed, { section: 'events', place: null });
  assert.deepEqual(after((p) => p.onMap('volleyball')).changed, { section: 'sports', place: null });
  assert.deepEqual(after((p) => p.onMap('pickleball')).changed, { section: 'sports', sport: 'pickleball', tab: 'all', place: null });
});

test('a level is kept and closes its sheet before the redraw; a view starts with every host; a host is kept', () => {
  assert.deepEqual(after((p) => p.level('indoor')), { changed: { tab: 'indoor' }, did: 'save close render', focused: [] });
  assert.deepEqual(after((p) => p.view('tournaments')).changed, { section: 'sports', view: 'tournaments', host: 'all' });
  assert.deepEqual(after((p) => p.view('leagues')).changed, { section: 'sports' }, 'the view already open keeps its host');
  assert.deepEqual(after((p) => p.host('NAGVA')), { changed: { host: 'NAGVA' }, did: 'save render', focused: [] });
});

test('a control that goes away with its tap hands focus on', () => {
  assert.deepEqual(after((p) => p.day(1)), { changed: { di: 1, to: 1 }, did: 'render', focused: ['#spWhen [data-daypick]'] });
  assert.deepEqual(after((p) => p.headsUp('tournaments'), { view: 'openplay' }).focused, ['#calendarModes [data-view="leagues"]']);
});

test('What time?: a time of day, any time, or one\'s own; a From after To is ignored', () => {
  const evening = after((p) => p.time('evening')).changed;
  assert.ok(evening.win.from < evening.win.to);
  assert.equal(evening.place, null);
  assert.deepEqual(after((p) => p.time('any'), { win: { from: 1, to: 2 } }).changed, { win: null, place: null });
  assert.equal(after((p) => p.range('14:00', '')).changed.win.from, 14 * 60);
  assert.equal(after((p) => p.range('', '18:00')).changed.win.to, 18 * 60);
  assert.deepEqual(after((p) => p.range('', ''), { win: { from: 1, to: 2 } }).changed, { win: null, place: null });
  assert.deepEqual(after((p) => p.range('18:00', '14:00')), { changed: {}, did: '', focused: [] });
});
