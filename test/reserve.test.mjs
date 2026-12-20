// The reserve copy (lib/reserve.js, #330): once the site reads /v1, a spent day or a database that is
// down must not leave it empty. Every route is asked twice, from the database and from the copy, and
// must say the same. Real migrations on PGlite; the store is a stand-in for Vercel's Runtime Cache.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { wrapPglite, migrate } from '../lib/db.js';
import { writeEvents } from '../lib/events.js';
import { writeParts } from '../lib/city-parts-db.js';
import { eventIndex } from '../lib/event-index.js';
import { writePrograms } from '../lib/programs-db.js';
import { createReserve, vercelStore, KEEP_HOURS, LAST_DAYS, RETRY_MINUTES } from '../lib/reserve.js';
import { BUDGET, BUSY_MESSAGE, LIMITS, createLocalGate, newApiKey } from '../lib/gate.js';
import { createHandler } from '../api/v1.js';
import { memoryStore } from './support/memory-store.mjs';

const NOW = Date.parse('2026-12-19T18:00:00Z'), HOUR = 3_600_000;
const AT = new Date(NOW).toISOString();
const regions = [{ id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago' }, { id: 'seattle', name: 'Seattle, WA', timezone: 'America/Los_Angeles' }];
const quiet = () => {};

async function seeded() {
  const db = wrapPglite(new PGlite());
  await migrate(db, { log: quiet });
  const ev = (id, region, startDate, extra = {}) => ({ id, category: 'popup', title: id, startDate, sourceUrl: `https://x.test/${id}`, region, ...extra });
  const events = [
    ev('today', 'austin', '2026-12-19'), ev('run', 'austin', '2026-12-01', { endDate: '2027-01-02', category: 'seasonal' }), ev('next-week', 'austin', '2026-12-27'),
    ev('listed', 'austin', '2026-12-18', { endDate: '2027-01-03', dates: ['2026-12-18', '2027-01-03'] }), ev('west', 'seattle', '2026-12-19'),
  ];
  await writeEvents(db, { at: new Date(NOW), events });
  await db.query("insert into scrape_runs (started_at, finished_at, generated_at, ok) values ($1::text::timestamptz, $1::text::timestamptz, $1::text::timestamptz, true)", [AT]);
  for (const [id, sport, day, at] of [['vb1', 'volleyball', '2026-12-20', '2026-12-21T01:00:00Z'], ['vb2', 'volleyball', '2026-12-28', '2026-12-29T01:00:00Z'], ['pb1', 'pickleball', '2026-12-20', '2026-12-20T15:00:00Z']]) {
    await db.query("insert into sources (id, sport, region) values ($1, $2, 'austin')", [`s-${id}`, sport]);
    await db.query(`insert into sessions (id, source_id, sport, region, timezone, title, data, first_seen_at, last_seen_at, updated_at)
      values ($1, 's-' || $1, $2, 'austin', 'America/Chicago', $1, '{}', now(), now(), now())`, [id, sport]);
    await db.query(`insert into occurrences (id, session_id, source_id, sport, region, timezone, local_date, starts_at, data, first_seen_at, updated_at)
      values ($1, $1, 's-' || $1, $2, 'austin', 'America/Chicago', $3::text::date, $4::text::timestamptz, $5::text::jsonb, now(), now())`,
    [id, sport, day, at, JSON.stringify({ id, sport, region: 'austin', timezone: 'America/Chicago', starts_at: at, title: id })]);
  }
  await writePrograms(db, { generatedAt: AT, programs: [{ id: 'p1', sport: 'volleyball', region: 'austin' }, { id: 'p2', sport: 'pickleball', state: 'TX' }, { id: 'p3', sport: 'volleyball', region: 'seattle' }] });
  const parts = { counts: { sessions: 3, venues: 1 }, venues: [{ id: 'v1' }], publicCourts: { note: 'Bring a net', courts: [{ id: 'c1' }] }, openHours: [{ id: 'h1' }], markets: [{ id: 'm1' }], sessionSources: [{ id: 's1' }], eventSources: [{ id: 's2' }], eventIndex: eventIndex(events.filter((e) => e.region === 'austin')),
    courts: { errors: [{ venue: 'x' }], venues: [{ id: 'f', facilities: [{ courts: [{ name: '1', days: { '2026-12-20': [['09:00', '10:00']], '2027-06-01': [] } }] }] }] } };
  await writeParts(db, Object.entries(parts).map(([part, data]) => ({ region: 'austin', part, data })), NOW);
  return db;
}

/** /v1 over a database that can be switched to 'down' (every query fails) or 'hung' (none answers). */
async function serve({ store = memoryStore(), db: real, ...opts } = {}) {
  real ??= await seeded();
  const s = { mode: 'up', queries: 0, at: NOW, store, db: real, pending: [] };
  const query = (...a) => {
    s.queries++;
    if (s.mode === 'down') return Promise.reject(new Error('connect ECONNREFUSED postgres://u:secret@db'));
    if (s.mode === 'hung') return new Promise(() => {});
    return real.query(...a);
  };
  const start = () => createHandler({
    db: { ...real, query }, env: { GATE_SECRET: 's' }, now: () => new Date(s.at), regions, log: quiet, dbWaitMs: 60,
    reserve: createReserve({ open: () => store, log: quiet }), background: (p) => s.pending.push(p), ...opts,
  });
  let handler = start();
  /** A new function instance: it has the store, but none of the last one's memory. */
  s.restart = () => { handler = start(); };
  const server = createServer((req, res) => { req.headers['x-real-ip'] ??= '203.0.113.5'; handler(req, res); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  s.get = async (path, headers = {}) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/v1/${path}`, { headers });
    return { status: r.status, headers: r.headers, body: await r.json() };
  };
  s.visitor = async (ip = '203.0.113.5') => ({ 'x-real-ip': ip, 'x-skelly-visitor': (await s.get('token', { origin: 'https://skellyevents.com', 'x-real-ip': ip })).body.token });
  s.saved = async () => { while (s.pending.length) await s.pending.shift(); };
  s.spend = () => real.query("insert into api_usage_daily (day, subject, calls) values ('2026-12-19', 'system:calls', $1) on conflict (day, subject) do update set calls = excluded.calls", [BUDGET.calls]);
  s.close = () => server.close();
  return s;
}

const PATHS = [
  'cities', 'cities?sport=volleyball', 'events?city=austin', 'events?city=austin&limit=1&cursor=o1', 'events?city=austin&day=2027-01-03', 'events?city=austin&category=seasonal&to=2027-01-20', 'events?city=austin&q=next&to=2027-01-20', 'events?city=seattle',
  'events?city=austin&ids=next-week,run,west', 'event-index?city=austin', 'event-index?city=austin&q=next', 'event-index?city=austin&from=2027-01-03&to=2027-01-03',
  'sessions?city=austin', 'sessions?city=austin&sport=volleyball&to=2027-02-10', 'sessions?city=austin&day=2026-12-20', 'days?city=austin&to=2027-01-10', 'days?city=austin&sport=pickleball',
  'programs?city=austin', 'programs?city=austin&sport=volleyball', 'places?city=austin', 'places?city=austin&kind=court', 'sources?city=austin', 'courts?city=austin', 'courts?city=austin&sport=pickleball',
];
const readAll = async (s, headers) => {
  const out = {};
  for (const p of PATHS) { const r = await s.get(p, headers); out[p] = { status: r.status, body: r.body, from: r.headers.get('x-skelly-answered-from') }; }
  return out;
};

test('a spent day or a database that is down or hangs: every route still gives a visitor the same answer', async (t) => {
  const s = await serve();
  t.after(s.close);
  const normal = await readAll(s, await s.visitor('198.51.100.1'));
  await s.saved();
  for (const p of PATHS) {
    assert.deepEqual([normal[p].status, normal[p].from], [200, null], p);
    if (!/pickleball$/.test(p) || /^days/.test(p)) assert.ok(Object.keys(normal[p].body.data ?? normal[p].body.days).length, `${p} has something to compare`);
  }
  assert.deepEqual([...s.store.rows.keys()].sort(), ['_cities', 'austin', 'seattle']);

  for (const trouble of ['spent', 'down', 'hung']) {
    if (trouble === 'spent') await s.spend(); else s.mode = trouble;
    s.restart();
    const me = await s.visitor('198.51.100.2'); // asks for its token in the middle of it, too
    assert.match(me['x-skelly-visitor'] ?? '', /^v1\./, `${trouble}: a token`);
    const asked = s.queries;
    const copy = await readAll(s, me);
    for (const p of PATHS) assert.deepEqual(copy[p], { ...normal[p], from: 'reserve' }, `${trouble}: ${p}`);
    assert.equal(s.queries, asked, `${trouble}: the database is left alone`);
  }
  s.mode = 'up';
});

test('only people on the site get the copy, under the same limits', async (t) => {
  const s = await serve();
  t.after(s.close);
  const { key, hash } = newApiKey();
  await s.db.query("insert into api_keys (id, hash, prefix, label, plan) values ('k', $1, 'sk_', 't', 'free')", [hash]);
  await s.get('events?city=austin', await s.visitor());
  await s.saved();
  await s.spend();
  s.restart();
  const script = { 'x-real-ip': '192.0.2.1' };
  for (let i = 0; i < 2; i++) { // the second is answered from memory
    const r = await s.get('events?city=austin', script);
    assert.deepEqual([r.status, r.body.error], [429, BUSY_MESSAGE]);
  }
  assert.equal((await s.get('events?city=austin', { 'x-api-key': key })).status, 429, 'a free key waits for tomorrow');
  const old = await s.get('events?city=austin', { 'x-skelly-visitor': `v1.1700000000.${'a'.repeat(16)}.${'b'.repeat(32)}` });
  assert.deepEqual([old.status, old.headers.get('x-skelly-visitor')], [429, 'refresh'], 'an old token: told to get a new one, which is answered');

  const me = await s.visitor('198.51.100.9');
  let r;
  for (let i = 0; i < LIMITS.visitor.minute; i++) r = await s.get('events?city=austin', me);
  assert.deepEqual([r.status, r.headers.get('ratelimit-remaining')], [200, '0']);
  r = await s.get('events?city=austin', me);
  assert.deepEqual([r.status, Number(r.headers.get('retry-after')) <= 60], [429, true], 'and no more than a normal minute');
  assert.equal((await s.get('events?city=austin', await s.visitor('198.51.100.9'))).status, 429, 'a second token on the same network changes nothing');
  let tokens = 2;
  while ((await s.get('token', { 'x-real-ip': '198.51.100.9', origin: 'https://skellyevents.com' })).status === 200) tokens++;
  assert.equal(tokens, LIMITS.tokens.hour);

  s.mode = 'down';
  s.restart();
  assert.equal((await s.get('events?city=austin', script)).status, 503);
  s.mode = 'up';
});

test('the copy steps aside when the database is back, and a read that fails after the gate uses it', async (t) => {
  const s = await serve();
  t.after(s.close);
  const me = await s.visitor();
  await s.get('events?city=austin', me);
  await s.saved();
  s.mode = 'down';
  s.at += 61_000;
  assert.equal((await s.get('events?city=austin', me)).headers.get('x-skelly-answered-from'), 'reserve');
  s.mode = 'up';
  assert.equal((await s.get('events?city=austin', me)).headers.get('x-skelly-answered-from'), 'reserve', 'not asked again for half a minute');
  s.at += 31_000;
  const back = await s.get('events?city=austin', me);
  assert.deepEqual([back.status, back.headers.get('x-skelly-answered-from'), back.headers.get('x-skelly-reserve')], [200, null, AT]);

  await s.db.query('alter table events rename to events_gone');
  const broken = await s.get('events?city=austin&to=2026-12-26', me); // a window nobody asked for yet
  assert.deepEqual([broken.status, broken.headers.get('x-skelly-answered-from'), broken.body.data.length], [200, 'reserve', back.body.data.length]);
});

test('without a copy, the answer is the old one: busy, or try again soon', async (t) => {
  const s = await serve({ store: null });
  t.after(s.close);
  const me = await s.visitor();
  assert.equal((await s.get('events?city=austin', me)).status, 200);
  await s.saved();
  await s.spend();
  s.at += 1000;
  const busy = await s.get('cities', me);
  assert.deepEqual([busy.status, busy.body.error], [429, BUSY_MESSAGE]);
  s.mode = 'down';
  s.restart();
  const down = await s.get('events?city=austin', me);
  assert.deepEqual([down.status, down.headers.get('retry-after'), down.body.error], [503, '30', 'temporarily unavailable']);
  s.mode = 'up';
});

test(`a copy is renewed after ${KEEP_HOURS} hours, by whoever calls; what it reads counts against the day`, async (t) => {
  const s = await serve();
  t.after(s.close);
  const { key, hash } = newApiKey();
  await s.db.query("insert into api_keys (id, hash, prefix, label, plan) values ('k', $1, 'sk_', 't', 'partner')", [hash]);
  const vteam = { 'x-api-key': key };
  const bytes = async () => Number((await s.db.query("select calls from api_usage_daily where subject = 'system:bytes'"))[0].calls);
  const ask = async () => { await s.get('sessions?city=austin', vteam); await s.saved(); };
  await ask();
  assert.deepEqual(s.store.writes, ['_cities', 'austin'], "vteam's import keeps a city nobody visits");
  await ask();
  assert.ok(await bytes() > s.store.rows.get('austin').length, "the copy's rows are in the day's bytes");
  s.restart();
  s.at += (KEEP_HOURS - 1) * HOUR;
  await ask();
  assert.equal(s.store.writes.length, 2, 'another instance sees it is fresh');
  s.at += HOUR;
  await ask();
  assert.deepEqual(s.store.writes.slice(2), ['_cities', 'austin']);
});

test('the store: never throws, trusts only what it can read back, forgets after a week', async () => {
  const log = [];
  const load = async () => ({ events: { rows: [1] } });
  const silent = createReserve({ open: () => ({ get: async () => null, set: async () => {} }), log: (l) => log.push(l) });
  assert.equal(await silent.keep('austin', NOW, load), false);
  assert.equal(silent.savedAt('austin'), null, 'a cache that drops writes without saying so');
  const failing = createReserve({ open: () => { throw new Error('off'); }, log: (l) => log.push(l) });
  assert.equal(await failing.read('austin', NOW), null);
  assert.equal(await failing.keep('austin', NOW, load), false);
  assert.deepEqual(log, ['reserve: austin was not saved', 'reserve: austin not read: off', 'reserve: austin not saved: off']);

  let loads = 0;
  const store = memoryStore();
  const r = createReserve({ open: () => store, log: quiet });
  const flaky = async () => { if (++loads === 1) throw new Error('timeout'); return load(); };
  assert.equal(await r.keep('austin', NOW, flaky), false);
  assert.equal(await r.keep('austin', NOW + 1000, flaky), false);
  assert.equal(loads, 1, 'not tried again on every call');
  const later = NOW + RETRY_MINUTES * 60_000;
  assert.deepEqual(await Promise.all([r.keep('austin', later, flaky), r.keep('austin', later, flaky)]), [true, false], 'one save at a time');
  assert.deepEqual((await r.read('austin', later)).parts, await load());
  assert.equal(await r.read('austin', later + (LAST_DAYS * 24 + 1) * HOUR), null);
  assert.equal(await r.read('dallas', later), null);
});

test("Vercel's cache is used only where there is one (elsewhere its package would keep the copy in this process)", () => {
  assert.equal(vercelStore({}, undefined), null);
  assert.equal(typeof vercelStore({ RUNTIME_CACHE_ENDPOINT: 'https://x.test', RUNTIME_CACHE_HEADERS: '{}' }).get, 'function');
  assert.equal(typeof vercelStore({}, { cache: {} }).set, 'function');
});

test('a network blocked for a day stays out of the copy, whatever token it asks with', () => {
  const local = createLocalGate();
  local.note({ kind: 'visitor', subject: 'tok:a', net: 'n' }, { ok: false, status: 429, retryAfter: 86400, blocked: 'net:n', message: 'blocked' }, NOW);
  assert.equal(local.check({ kind: 'visitor', subject: 'tok:b', net: 'n' }, NOW + 1000).message, 'blocked');
  assert.equal(local.check({ kind: 'visitor', subject: 'tok:b', net: 'other' }, NOW + 1000), null);
  assert.equal(local.check({ kind: 'visitor', subject: 'tok:b', net: 'n' }, NOW + 86_400_000), null);
});
