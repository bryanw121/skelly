// A city's events for the list on a phone (#330): rows from /v1's index, words only for what is on
// screen, the published file when /v1 is slow or silent or something needs every event, and the copy
// on the device (web/events-part.ts, web/events-data.ts). No network, no clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventIndex } from '../lib/event-index.js';
import { createEventsData } from '../web/events-data.ts';

const event = (i, region = 'one') => ({ id: `e${i}`, region, title: `Event ${i}`, category: 'popup', venue: 'Hall', city: 'Town', startDate: '2026-12-20', sourceUrl: `https://x.test/${i}`, source: 'x' });
const EVENTS = Array.from({ length: 130 }, (_, i) => event(i));
const FILE = (events = EVENTS) => ({ feedVersion: 1, generatedAt: 'g1', region: 'one', events, markets: [] });
const soon = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const until = async (ok, what) => { for (let i = 0; i < 400; i++) { if (ok()) return; await soon(5); } assert.fail(`never: ${what}`); };

/** A page on a device (`kept`) whose /v1 and files answer as `net` says. */
function page({ kept = new Map(), net = {}, slowMs = 10_000 } = {}) {
  const s = { events: EVENTS, generatedAt: 'g1', v1: true, files: true, everything: false, hold: null, ...net };
  const log = [], draws = [];
  const down = () => { throw new Error('no connection'); };
  const data = createEventsData({
    base: '', slowMs, loaded: () => draws.push([data?.feed?.events.length ?? null, data?.error ?? null]),
    getJson: async (u) => { log.push(u); if (!s.files) down(); if (u.startsWith('regions/')) return u.includes('/one/') ? FILE(s.events) : { ...FILE([event(1, 'two')]), region: 'two' }; return { ...FILE(), region: undefined }; },
    cityCounts: async () => ({}), everything: () => s.everything,
    v1: () => ({ get: async (path) => {
      log.push(path);
      await s.hold;
      if (!s.v1) down();
      if (path.startsWith('event-index')) return { generatedAt: s.generatedAt, next: null, data: eventIndex(s.events) };
      const ids = new URLSearchParams(path.split('?')[1]).get('ids').split(',');
      assert.ok(ids.length <= 50, `${ids.length} ids in one call`);
      return { data: s.events.filter((e) => ids.includes(e.id)) };
    } }),
    store: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) },
  });
  return { s, data, log, draws, kept, words: (id) => data.full(data.feed.events.find((e) => e.id === id))?.title ?? null };
}
const ids = (from, to) => EVENTS.slice(from, to).map((e) => e.id);

test('a list reads the index and only the words on screen: never the whole file, nothing twice, 50 at a time', async () => {
  const p = page();
  await p.data.load('one');
  assert.deepEqual([p.data.feed.events.length, p.words('e3'), p.data.error, p.data.waiting()], [130, null, null, false]);
  await Promise.all([p.data.need(ids(0, 40)), p.data.need(ids(30, 45))]); // the first draw, and a row scrolling in
  assert.deepEqual([p.words('e3'), p.words('e44'), p.words('e60')], ['Event 3', 'Event 44', null]);
  assert.equal(p.log.length, 2, 'asked together, in one call');
  await p.data.need(ids(0, 45));
  assert.equal(p.log.length, 2, 'already here');
  await p.data.need(ids(0, 130));
  assert.equal(p.log.length, 4);
  assert.ok(!p.log.some((u) => u.endsWith('.json')), p.log.join(' '));
});

test('what needs every event loads the file once, and the list is drawn from it from then on', async () => {
  const p = page();
  await p.data.load('one');
  p.s.everything = true; // the map opened
  assert.equal(p.data.waiting(), true);
  p.data.waiting();
  await until(() => !p.data.waiting(), 'the file');
  assert.deepEqual([p.words('e99'), p.log.filter((u) => u.endsWith('.json'))], ['Event 99', ['regions/one/events.json']]);
  const straight = page({ net: { everything: true } }); // a computer, or a link to the map
  await straight.data.load('one');
  assert.deepEqual(straight.log, ['regions/one/events.json']);
});

test('/v1 silent, slow or without the city: the published file, and the answer that comes late changes nothing', async () => {
  const silent = page({ net: { v1: false } });
  await silent.data.load('one');
  assert.deepEqual([silent.words('e99'), silent.log], ['Event 99', ['event-index?city=one', 'regions/one/events.json']]);
  const empty = page({ net: { generatedAt: null } });
  await empty.data.load('one');
  assert.equal(empty.words('e99'), 'Event 99', 'an index nobody has written yet is not a city without events');
  let go; const slow = page({ slowMs: 5, net: { hold: new Promise((r) => { go = r; }) } });
  await slow.data.load('one');
  assert.equal(slow.words('e99'), 'Event 99');
  go(); await soon(20);
  assert.equal(slow.words('e99'), 'Event 99', 'still the file');
  const words = page(); // the index came, the words don't
  await words.data.load('one');
  words.s.v1 = false;
  await words.data.need(ids(0, 5));
  assert.equal(words.words('e99'), 'Event 99');
});

test('nothing answers: says why, asks again later and not in a loop', async () => {
  const p = page({ net: { v1: false, files: false } });
  await p.data.load('one');
  assert.deepEqual([p.data.feed, p.data.error], [null, 'no connection']);
  const q = page();
  await q.data.load('one');
  q.s.v1 = q.s.files = false;
  await q.data.need(ids(0, 5));
  assert.deepEqual([q.data.feed.events.length, q.data.error], [130, 'no connection']);
  const asked = q.log.length;
  for (let i = 0; i < 5; i++) await q.data.need(ids(0, 5)); // every draw asks
  assert.equal(q.log.length, asked);
});

test('a return visit draws from the device at once, then the new list; without a connection it still draws', async (t) => {
  const first = page();
  await first.data.load('one');
  await first.data.need(ids(0, 5));
  await until(() => JSON.parse(first.kept.get('skelly.events') ?? '{"events":[]}').events.length === 5, 'the copy');
  let go; const again = page({ kept: first.kept, net: { hold: new Promise((r) => { go = r; }), generatedAt: 'g2', events: [{ ...EVENTS[0], title: 'New name' }, ...EVENTS.slice(2)] } });
  const loading = again.data.load('one');
  assert.deepEqual([again.words('e0'), again.data.older], ['Event 0', true], 'before anything answered');
  go(); await loading;
  assert.deepEqual([again.data.older, again.data.feed.events.length, again.words('e0')], [false, 129, 'Event 0'], 'the last words stay until the new ones are here');
  await again.data.need(['e0']);
  assert.equal(again.words('e0'), 'New name');
  const offline = page({ kept: first.kept, net: { v1: false, files: false } });
  await offline.data.load('one');
  assert.ok(offline.data.feed.events.length >= 129 && offline.words('e0'));
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 3 * 864e5 }); // three days later, offline
  const old = page({ kept: first.kept, net: { v1: false, files: false } });
  const drawn = old.data.load('one');
  assert.equal(old.data.feed, null, 'an old copy is not drawn first');
  await drawn;
  assert.ok(old.words('e0'), 'but better than nothing');
  const other = page({ kept: first.kept, net: { v1: false, files: false } });
  await other.data.load('two');
  assert.equal(other.data.feed, null, "never another city's");
});

test('an event taken down since the index was made leaves the list; another city drops the last one\'s', async () => {
  const p = page();
  await p.data.load('one');
  p.s.events = EVENTS.slice(1);
  await p.data.need(ids(0, 3));
  assert.deepEqual([p.data.feed.events.length, p.data.feed.events.some((e) => e.id === 'e0')], [129, false]);
  const late = p.data.need(ids(50, 60));
  await p.data.load('two');
  await late;
  assert.deepEqual([p.data.feed.region, p.words('e1')], ['two', null]);
  assert.ok(p.draws.some(([n]) => n === null), 'the last city\'s list went first');
});
