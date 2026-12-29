// Been to (Dec 28 2026): what someone saved joins it once it's over, "Did you go?", and what is back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { again, answer, been, byMonth, collect, EMPTY, nearby, readBeen, toAsk, writeBeen } from '../web/been.ts';

const T = '2026-12-28';
const saved = (id, date, o = {}) => ({ kind: 'event', key: `ev:${id}`, id, title: 'Makers Market', venue: 'Canopy', city: 'Austin', region: 'austin', date, endDate: date, start: null, end: null, url: '', ...o });

test('a saved event is asked about from the day after its last day, once, and only events', () => {
  const list = [saved('today', T), saved('run', '2026-12-20', { endDate: '2026-12-31' }), saved('over', '2026-12-27'), saved('old', '2026-10-01'), saved('s', '2026-12-26', { kind: 'session' })];
  const s = collect(EMPTY, list, T);
  assert.deepEqual(toAsk(s, T).map((x) => x.id), ['over']);
  assert.equal(collect(s, list, T), s, 'nothing new: the same list, so nothing is written or redrawn');
  assert.deepEqual(been(s), [], 'not there until they say so');
});

test('Yes keeps it for good; No is never asked again; no answer in a month drops it', () => {
  const list = [saved('a', '2026-12-27'), saved('b', '2026-12-26'), saved('c', '2026-12-25')];
  let s = answer(answer(collect(EMPTY, list, T), 'a', true), 'b', false);
  assert.deepEqual([been(s).map((x) => x.id), toAsk(s, T).map((x) => x.id)], [['a'], ['c']]);
  assert.deepEqual(toAsk(collect(s, list, T), T).map((x) => x.id), ['c'], 'b stays answered');
  s = collect(s, [], '2027-03-01');
  assert.deepEqual(s.items.map((x) => x.id), ['a']);
  assert.deepEqual(been(answer(s, 'a', false)), [], '"I didn\'t go" later');
  assert.deepEqual(toAsk(collect(EMPTY, [saved('w', '2026-12-10')], T), T, 7), [], 'Events asks for a week only');
});

test('by month, the latest first', () => {
  const s = collect(EMPTY, [saved('a', '2026-12-27'), saved('b', '2026-11-29'), saved('c', '2026-12-02')], T);
  assert.deepEqual(byMonth(s.items).map((m) => [m.month, m.items.map((x) => x.id)]), [['December 2026', ['a', 'c']], ['November 2026', ['b']]]);
});

test('"Back": the same name in the same city, whatever the year; not a lookalike or itself', () => {
  const [x] = collect(EMPTY, [saved('a', '2026-12-27', { title: 'Makers Market 2026!', lat: 30.27, lng: -97.7 })], T).items;
  assert.equal(again(x, { id: 'n', title: 'makers market', region: 'austin' }), true);
  assert.equal(again(x, { id: 'n', title: 'Makers Market', region: 'dallas' }), false);
  assert.equal(again(x, { id: 'n', title: 'Night Makers Market' }), false);
  assert.equal(again(x, { id: 'a', title: 'Makers Market' }), false);
  assert.equal(again({ ...x, title: '2026' }, { id: 'n', title: '2027' }), false, 'no words, no match');
  assert.deepEqual([nearby(x, { lat: 30.272, lng: -97.7 }), nearby(x, { lat: 30.4, lng: -97.7 }), nearby(x, {})], [true, false, false]);
});

test('it stays on the device; a broken or missing store reads as empty', () => {
  const m = new Map(), st = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  const s = answer(collect(EMPTY, [saved('a', '2026-12-27')], T), 'a', true);
  writeBeen(s, st);
  assert.deepEqual(readBeen(st), s);
  m.set('skelly.been', '{bad'); assert.deepEqual(readBeen(st), EMPTY);
  m.set('skelly.been', '{"items":[{"id":"x"},null],"no":[1]}'); assert.deepEqual(readBeen(st), EMPTY);
  writeBeen(s, { setItem() { throw new Error('full'); } });
});
