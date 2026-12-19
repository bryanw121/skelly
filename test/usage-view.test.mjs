// Usage's page views (web/usage-view.ts, moved out of app.js, #191): one event per change, and the city only once it's known.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createUsageView } from '../web/usage-view.ts';

function setup({ region = null, st = {}, ready = true } = {}) {
  const sent = [], waits = [], w = { ready, region, ms: 100, ping: null };
  const state = { section: 'events', sport: 'volleyball', layout: 'list', view: 'openplay', evWhen: 'today', region: null, ...st };
  const view = createUsageView({ st: state, open: () => w.region, ready: () => w.ready, today: () => '2026-12-19',
    env: { track: (n, p) => sent.push([n, JSON.parse(JSON.stringify(p))]), startPings: (f) => { w.ping = f; }, sinceOpen: () => w.ms, later: (fn) => waits.push(fn) } });
  return { view, sent, waits, w, state };
}

test('the page opening, then one event per change; drawing again says nothing', () => {
  const { view, sent, w, state } = setup({ region: { id: 'dallas' } });
  view.note(); view.note();
  assert.deepEqual(sent, [['open', { tab: 'events', region: 'dallas', layout: 'list', how: 'today' }]]);
  state.section = 'sports'; view.note(); state.view = 'booking'; view.note(); view.note();
  state.section = 'saved'; view.note();
  assert.deepEqual(sent.slice(1), [['view', { tab: 'sports', sport: 'volleyball', region: 'dallas', layout: 'list', how: 'openplay' }], ['view', { tab: 'sports', sport: 'volleyball', region: 'dallas', layout: 'list', how: 'booking' }], ['view', { tab: 'saved', region: 'dallas', layout: 'list' }]]);
  assert.deepEqual(w.ping(), { tab: 'saved', region: 'dallas' });
});

test('the first event waits up to 3 s for the cities, then goes without a city rather than with a guess', () => {
  const a = setup({ ready: false });
  a.view.note();
  assert.deepEqual([a.sent.length, a.waits.length], [0, 1]);
  a.w.ready = true; a.w.region = { id: 'houston' }; a.waits[0]();
  assert.equal(a.sent[0][1].region, 'houston');
  const b = setup({ ready: false });
  b.w.ms = 3000; b.view.note();
  assert.deepEqual(b.sent, [['open', { tab: 'events', layout: 'list', how: 'today' }]], 'no city, not Austin (until Dec 19 2026 it said Austin)');
  assert.equal(setup({ st: { region: 'seattle' } }).view.region(), 'seattle', 'a saved or linked city is known before the list of cities is');
});
