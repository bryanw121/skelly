// #231 step 4: a short answer keeps the last events; cancelled events leave and stay out; an
// unconfirmed event starting soon has its page checked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyTombstones, checkSoon, isCancelled, markShortAnswers } from '../lib/hedging.js';
import { mergeEvents } from '../lib/event-sources.js';

const TODAY = '2026-11-29';
const ev = (id, extra = {}) => ({ id, title: `Event ${id}`, venue: `Venue ${id}`, startDate: '2026-12-05', source: 'AllEvents', sourceId: 'allevents', ...extra });

test('markShortAnswers: under half of last time is a failed read, so the last events are kept', () => {
  const previous = { events: Array.from({ length: 10 }, (_, i) => ev(`e${i}`)) };
  const [short] = markShortAnswers([{ id: 'allevents', ok: true, events: [ev('e1'), ev('e2')] }], previous, TODAY);
  assert.equal(short.ok, false);
  assert.match(short.error, /short answer: 2 upcoming events, 10 last time/);
  const merged = mergeEvents(previous, [short], TODAY, ['AllEvents']);
  assert.equal(merged.length, 10, 'nothing lost');
  const [fine] = markShortAnswers([{ id: 'allevents', ok: true, events: previous.events.slice(0, 6) }], previous, TODAY);
  assert.equal(fine.ok, true);
  const [small] = markShortAnswers([{ id: 'allevents', ok: true, events: [] }], { events: previous.events.slice(0, 5) }, TODAY);
  assert.equal(small.ok, true, 'a source with few events can go to none');
});

test('applyTombstones: a cancelled event leaves, and its twin from another source stays out until its date', () => {
  assert.equal(isCancelled({ title: 'CANCELLED: Night Market' }), true);
  assert.equal(isCancelled({ title: 'Holiday Market' }), false);
  const cancelled = ev('a', { title: 'Postponed - Winter Market', venue: 'Mueller' });
  const twin = { ...ev('b', { title: 'Winter Market', venue: 'Mueller', sourceId: 'other' }) };
  const r1 = applyTombstones([cancelled, ev('c')], [], TODAY);
  assert.deepEqual(r1.events.map((e) => e.id), ['c']);
  assert.deepEqual(r1.tombstones.map((t) => t.callOff), ['postponed'], 'and how it was called off, for the alert (#376)');
  const r2 = applyTombstones([twin, ev('c')], r1.tombstones, TODAY);
  assert.deepEqual(r2.events.map((e) => e.id), ['c'], 'the same market from another source stays out');
  assert.deepEqual(applyTombstones([], r1.tombstones, '2026-12-06').tombstones, [], 'forgotten after its date');
});

test('checkSoon: an unconfirmed event within 3 days whose page is gone is dropped; others untouched', async () => {
  const events = [
    ev('gone', { unconfirmedSince: '2026-11-28', startDate: '2026-11-30', sourceUrl: 'https://x.test/gone' }),
    ev('there', { unconfirmedSince: '2026-11-28', startDate: '2026-12-01', sourceUrl: 'https://x.test/there' }),
    ev('later', { unconfirmedSince: '2026-11-28', startDate: '2026-12-20', sourceUrl: 'https://x.test/later' }),
    ev('listed', { startDate: '2026-11-30', sourceUrl: 'https://x.test/listed' }),
  ];
  const asked = [];
  const get = async (u) => { asked.push(u); return { status: u.endsWith('gone') ? 404 : 200 }; };
  const r = await checkSoon(events, { get, allowed: async () => true, today: TODAY });
  assert.deepEqual(r.events.map((e) => e.id), ['there', 'later', 'listed']);
  assert.deepEqual([r.checked, r.dropped], [2, 1]);
  assert.deepEqual(asked, ['https://x.test/gone', 'https://x.test/there']);
  const denied = await checkSoon(events, { get, allowed: async () => false, today: TODAY });
  assert.equal(denied.dropped, 0, 'robots.txt says no: not read, not dropped');
});
