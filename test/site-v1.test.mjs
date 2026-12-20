// The site reading /v1 (#330): its client (web/v1.ts) against the real gate on PGlite, and the first
// thing that uses it, how many events each city has (web/city-counts.ts, web/events-data.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { wrapPglite, migrate } from '../lib/db.js';
import { persistEvents } from '../lib/events.js';
import { splitEvents } from '../lib/events-split.js';
import { loadRegions } from '../lib/regions.js';
import { BUDGET } from '../lib/gate.js';
import { createHandler } from '../api/v1.js';
import { createV1, v1Base } from '../web/v1.ts';
import { loadCityCounts } from '../web/city-counts.ts';
import { createEventsData } from '../web/events-data.ts';

const NOW = Date.parse('2026-12-19T18:00:00Z'), TODAY = '2026-12-19';
const regions = loadRegions().map((r) => r.info);
const [A, B] = regions.map((r) => r.id);
const ev = (id, region, startDate, endDate) => ({ id, category: 'popup', title: id, startDate, ...(endDate ? { endDate } : {}), sourceUrl: `https://x.test/${id}`, source: 'x', region, sourceId: 'instagram' });
const FEED = { feedVersion: 1, generatedAt: new Date(NOW).toISOString(), listingsAt: new Date(NOW).toISOString(), sources: [{ id: 'instagram', ok: true, count: 4 }], markets: [],
  events: [ev('a1', A, '2026-12-20'), ev('a2', A, '2026-12-01', '2027-01-02'), ev('b1', B, TODAY), ev('b-over', B, '2026-12-18')] };
const quiet = () => {};

/** The real /v1 over a database with FEED, as the page would reach it: `ask` is its fetch, `asked` what it asked. */
async function site({ network = '203.0.113.5' } = {}) {
  const raw = wrapPglite(new PGlite());
  await migrate(raw, { log: quiet });
  const db = { ...raw, end: async () => {} };
  assert.equal((await persistEvents({ url: 'postgres://x', feed: FEED, open: async () => db, log: quiet })).ok, true);
  const s = { at: NOW, network, asked: [], answers: [], db, kept: new Map() };
  const handler = createHandler({ db, env: { GATE_SECRET: 's' }, now: () => new Date(s.at), regions, log: quiet });
  s.ask = async (url, { headers = {} } = {}) => {
    s.asked.push(url);
    return new Promise((resolve, reject) => {
      const out = {};
      const res = { statusCode: 200, setHeader: (k, v) => { out[k] = v; }, end: (body) => { s.answers.push(res.statusCode); resolve(new Response(body, { status: res.statusCode, headers: out })); } };
      handler({ method: 'GET', url, headers: { ...headers, 'x-real-ip': s.network } }, res).catch(reject);
    });
  };
  s.store = { getItem: (k) => s.kept.get(k) ?? null, setItem: (k, v) => s.kept.set(k, v), removeItem: (k) => s.kept.delete(k) };
  s.open = () => createV1({ base: '/v1/', fetch: s.ask, store: s.store, now: () => s.at }); // a page opened on this device
  return s;
}

test('/v1 is there on the site and in the app, not on GitHub Pages or a local copy', () => {
  const at = (url) => new URL(url);
  assert.equal(v1Base(at('https://skellyevents.com/')), '/v1/');
  assert.equal(v1Base(at('https://www.skellyevents.com/')), '/v1/');
  assert.equal(v1Base(at('capacitor://localhost/sources.html')), 'https://skellyevents.com/v1/', 'in the app a relative address is the app itself, and only index.html loads native-app.js');
  assert.equal(v1Base(at('https://bryanw121.github.io/skelly/')), null);
  assert.equal(v1Base(at('http://localhost:5173/')), null);
  assert.equal(v1Base(at('http://localhost:5173/'), 'on'), '/v1/', 'tests');
});

test('one visitor token serves the visit and the next one, and is renewed before it runs out', async () => {
  const s = await site();
  const page = s.open();
  await Promise.all([page.get('cities'), page.get(`events?city=${A}`)]);
  assert.equal(s.asked.filter((u) => u === '/v1/token').length, 1, 'calls at the same time share one');
  await s.open().get('cities');
  assert.equal(s.asked.filter((u) => u === '/v1/token').length, 1, 'kept on the device');
  s.at += 14.8 * 60_000;
  await page.get('cities');
  assert.equal(s.asked.filter((u) => u === '/v1/token').length, 2);
  assert.ok(s.answers.every((x) => x === 200), s.answers.join(' '));
});

test('a phone that changes networks gets a new token by itself', async () => {
  const s = await site();
  const page = s.open();
  await page.get('cities');
  s.network = '198.51.100.7';
  await page.get('cities'); // answered, and told to renew
  await page.get('cities');
  assert.deepEqual(s.asked, ['/v1/token', '/v1/cities', '/v1/cities', '/v1/token', '/v1/cities']);
  // Refused for the old token: a new one, and the call once more; a second refusal is an error, not a loop.
  let calls = 0;
  const refuse = (times) => async (url) => (url === '/v1/token'
    ? Response.json({ token: `t${++calls}`, expiresAt: new Date(s.at + 900_000).toISOString() })
    : ++calls && times-- > 0 ? new Response('{}', { status: 429, headers: { 'x-skelly-visitor': 'refresh' } }) : Response.json({ ok: 1 }));
  assert.deepEqual(await createV1({ base: '/v1/', fetch: refuse(1), now: () => s.at }).get('cities'), { ok: 1 });
  calls = 0;
  await assert.rejects(createV1({ base: '/v1/', fetch: refuse(9), now: () => s.at }).get('cities'), /cities: HTTP 429/);
  assert.equal(calls, 4, 'two tokens, two calls');
});

test('a list is every page of it, or an error; with storage off too', async () => {
  const s = await site();
  const off = () => { throw new Error('storage is off'); };
  const v1 = createV1({ base: '/v1/', fetch: s.ask, store: { getItem: off, setItem: off, removeItem: off }, now: () => s.at });
  assert.deepEqual((await v1.list(`events?city=${A}&limit=1&from=${TODAY}`)).map((e) => e.id).sort(), ['a1', 'a2']);
  assert.deepEqual(s.asked.slice(-2).map((u) => /cursor=(\w+)/.exec(u)?.[1]), [undefined, 'o1']);
  // A refresh between two pages: an error, never a list with a row missing or twice.
  await assert.rejects(createV1({ base: '/v1/', now: () => s.at, fetch: async (u) => Response.json(u === '/v1/token' ? { token: 't', expiresAt: new Date(s.at + 900_000).toISOString() } : /cursor/.test(u) ? { data: [], next: null, total: 1 } : { data: [1], next: 'o1', total: 2 }) }).list('cities'), /changed while it was read/);
  await assert.rejects(createV1({ base: '/v1/', now: () => s.at, fetch: async (u) => Response.json(u === '/v1/token' ? { token: 't', expiresAt: new Date(s.at + 900_000).toISOString() } : { data: [1], next: 'o1', total: 41 }) }).list('cities'), /more than 40 pages/);
});

test('every city counts the same from /v1 as from the published file, which still answers when /v1 turns visitors away', async () => {
  const s = await site();
  let files = 0;
  const file = async () => { files++; return splitEvents(FEED).summary; };
  const none = await loadCityCounts({ v1: null, file, today: TODAY });
  assert.deepEqual(none, { [A]: 2, [B]: 1 });
  assert.equal(files, 1);
  const counts = await loadCityCounts({ v1: s.open(), file, today: TODAY });
  for (const { id } of regions) assert.equal(counts[id], none[id] ?? 0, id);
  assert.equal(files, 1, 'the file is not read when /v1 answers');
  // The day's budget is spent: no page goes without.
  await s.db.query("update api_usage_daily set calls = $1 where subject = 'system:calls'", [BUDGET.calls + 1]);
  s.at += 120_000;
  assert.deepEqual(await loadCityCounts({ v1: s.open(), file, today: TODAY }), none);
  assert.equal(s.answers.at(-1), 429);
  assert.equal(files, 2);
});

test('the other cities are counted only once something asks, once a day, and again after a failure when another city opens', async () => {
  const asks = [];
  let drawn = 0, answer = async () => ({ [A]: 2, [B]: 1 });
  const data = createEventsData({ base: 'data/', loaded: () => { drawn++; }, cityCounts: (today) => { asks.push(today); return answer(); },
    getJson: async (url) => { const id = url.match(/regions\/(.+)\/events/)?.[1]; if (!id) throw new Error(`unexpected ${url}`); return splitEvents(FEED).files[id]; } });
  const settle = () => new Promise((r) => setImmediate(r));
  await data.load(A);
  assert.deepEqual(asks, [], 'a list alone asks for nothing');
  assert.equal(data.upcoming(A, TODAY), 2, 'the open city, from its own events');
  assert.deepEqual(asks, []);
  const before = drawn;
  assert.equal(data.upcoming(B, TODAY), 0);
  data.upcoming(B, TODAY);
  await settle();
  assert.deepEqual([asks, drawn - before, data.upcoming(B, TODAY)], [[TODAY], 1, 1]);
  answer = async () => { throw new Error('offline'); };
  data.upcoming(B, '2026-12-20'); // the page stayed open past midnight
  await settle();
  assert.equal(data.upcoming(B, '2026-12-20'), 1, 'the last count stays');
  assert.deepEqual(asks, [TODAY, '2026-12-20'], 'a failure is not asked again at every redraw');
  await data.load(B);
  data.upcoming(A, '2026-12-20');
  assert.equal(asks.length, 3);
});
