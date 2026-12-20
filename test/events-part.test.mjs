// A city's events for the list and the map (#330): rows from /v1's index, words only for what is on
// screen, what a word search finds, the published file when /v1 is slow or silent, and the copy
// on the device (web/events-part.ts, web/events-data.ts). No network, no clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventIndex, searchIds } from '../lib/event-index.js';
import { createEventsData } from '../web/events-data.ts';
import { narrow } from '../web/home.js';

const event = (i, region = 'one') => ({ id: `e${i}`, region, title: `Event ${i}`, category: 'popup', venue: 'Hall', city: 'Town', startDate: '2026-12-20', sourceUrl: `https://x.test/${i}`, source: 'x' });
const EVENTS = Array.from({ length: 130 }, (_, i) => event(i));
const MARKETS = [{ id: 'm1', region: 'one', name: 'Corner Market' }, { id: 'm2', region: 'one', name: 'Barn Market' }];
const FILE = (events = EVENTS) => ({ feedVersion: 1, generatedAt: 'g1', region: 'one', events, markets: MARKETS });
const soon = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const until = async (ok, what) => { for (let i = 0; i < 400; i++) { if (ok()) return; await soon(5); } assert.fail(`never: ${what}`); };

/** A page on a device (`kept`) whose /v1 and files answer as `net` says. */
function page({ kept = new Map(), net = {}, slowMs = 10_000 } = {}) {
  const s = { events: EVENTS, generatedAt: 'g1', v1: true, files: true, q: '', hold: null, ...net };
  const log = [], draws = [];
  const down = () => { throw new Error('no connection'); };
  const data = createEventsData({
    base: '', slowMs, loaded: () => draws.push([data?.feed?.events.length ?? null, data?.error ?? null]),
    getJson: async (u) => { log.push(u); if (!s.files) down(); if (u.startsWith('regions/')) return u.includes('/one/') ? FILE(s.events) : { ...FILE([event(1, 'two')]), region: 'two' }; return { ...FILE(), region: undefined }; },
    cityCounts: async () => ({}), query: () => s.q,
    v1: () => ({ list: async (path) => { log.push(path); await s.hold; if (!s.v1) down(); return MARKETS.map((m) => ({ ...m, kind: 'market' })); }, get: async (path) => {
      log.push(path);
      await s.hold;
      if (!s.v1) down();
      if (path.startsWith('event-index')) return { generatedAt: s.generatedAt, next: null, data: eventIndex(s.events).filter((r) => !path.includes('&q=') || searchIds(s.events, new URLSearchParams(path.split('?')[1]).get('q')).has(r.id)) };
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

/** Type `q`, as a page drawn after each letter would see it. */
const type = (p, q) => { for (let i = 1; i <= q.length; i++) { p.s.q = q.slice(0, i); p.data.search(); } };
const shown = (p) => { const s = p.data.search(); return narrow(p.data.feed.events, { q: s ? '' : p.s.q, found: s?.ids ?? null }).map((e) => e.id).sort(); };
const searches = (p) => p.log.filter((u) => u.includes('&q='));

test('a word search asks /v1 once, when typing pauses; the last list stays up until the answer, which is the one the file gives', async () => {
  const p = page();
  await p.data.load('one');
  p.data.search(); // the list, drawn
  type(p, 'event 12');
  assert.deepEqual([p.data.search().looking, p.data.waiting(), shown(p).length], [true, false, 130], 'on its way: what was there stays');
  await until(() => !p.data.search().looking, 'the answer');
  const same = narrow(EVENTS, { q: 'event 12' }).map((e) => e.id).sort();
  assert.equal(same.length, 11);
  assert.deepEqual(shown(p), same);
  assert.deepEqual(searches(p), ['event-index?city=one&q=event%2012'], 'not a call a letter');
  p.s.q = ' Event-12 '; assert.equal(p.data.search().looking, false, 'the same words');
  p.s.q = '!'; assert.equal(shown(p).length, 130, 'no words: every event');
  p.s.q = ''; assert.equal(shown(p).length, 130);
  p.s.q = 'event 12'; assert.deepEqual(shown(p), same);
  await soon(450);
  assert.equal(searches(p).length, 1, 'an answer is kept');
  assert.ok(!p.log.some((u) => u.endsWith('.json')), p.log.join(' '));
  const link = page({ net: { q: 'event 7' } }); // a link to a search: nothing is drawn until its answer
  await link.data.load('one');
  assert.equal(link.data.waiting(), true);
  await until(() => !link.data.waiting(), 'its answer');
  assert.equal(shown(link).length, 11);
});

test('a search given up on changes nothing when its answer comes', async () => {
  let go; const p = page();
  await p.data.load('one');
  p.data.search();
  p.s.hold = new Promise((r) => { go = r; });
  type(p, 'event 12');
  await until(() => searches(p).length, 'the call');
  p.s.q = ''; p.data.search(); // ✕
  const draws = p.draws.length;
  go(); await soon(20);
  assert.deepEqual([p.draws.length, shown(p).length, p.data.search().looking], [draws, 130, false]);
});

test("a search /v1 doesn't answer, or answers slowly, is made in the published file; with neither it says why, and doesn't ask in a loop", async () => {
  for (const net of [{ v1: false }, { hold: new Promise(() => {}) }]) {
    const p = page({ slowMs: net.hold ? 30 : 10_000 });
    await p.data.load('one');
    p.data.search();
    Object.assign(p.s, net);
    type(p, 'event 12');
    await until(() => p.data.search() === null, 'the file');
    assert.deepEqual([shown(p).length, p.data.waiting(), p.data.error], [11, false, null]);
  }
  const p = page();
  await p.data.load('one');
  p.data.search();
  p.s.v1 = p.s.files = false;
  type(p, 'event 12');
  await until(() => p.data.waiting(), 'the error');
  assert.equal(p.data.error, 'no connection');
  const asked = p.log.length;
  for (let i = 0; i < 5; i++) { p.data.search(); await soon(100); } // every draw asks
  assert.equal(p.log.length, asked);
  p.s.v1 = true; // back online, another search
  type(p, 'event 7');
  await until(() => !p.data.waiting() && !p.data.search().looking, 'the next search');
  assert.deepEqual([shown(p).length, p.data.error], [11, null]);
});

test('Markets picked: the weekly markets without hours are asked for once; the file has them when /v1 does not', async () => {
  const p = page();
  await p.data.load('one');
  assert.deepEqual(p.data.markets(), []);
  await until(() => p.data.markets().length, 'the markets');
  assert.deepEqual(p.data.markets().map((m) => m.name), ['Corner Market', 'Barn Market']);
  assert.deepEqual(p.log, ['event-index?city=one', 'places?city=one&kind=market']);
  const q = page();
  await q.data.load('one');
  q.s.v1 = false;
  q.data.markets();
  await until(() => q.data.markets().length === 2, 'the file');
  assert.equal(q.log.at(-1), 'regions/one/events.json');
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
