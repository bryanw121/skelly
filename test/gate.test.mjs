// The gate (lib/gate.js) and /v1 (api/v1.js), Dec 4 2026. The rules are tested pure; the counting
// runs against PGlite (real Postgres in-process) with the real migrations, so the one statement
// each call makes is the one production runs. Nothing here reaches the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { wrapPglite, migrate } from '../lib/db.js';
import { writeParts } from '../lib/city-parts-db.js';
import { writePrograms } from '../lib/programs-db.js';
import { writeEvents } from '../lib/events.js';
import {
  LIMITS, PLANS, STRIKES, gateSecret, clientIp, networkOf, netId, issueToken, checkToken, newApiKey, keyHash,
  identify, windows, counters, decide, runGate, pruneGate, tokenCaller, allowance,
  BUDGET, BUSY_MESSAGE, budgetSpent, createLocalGate,
} from '../lib/gate.js';
import { createReserve } from '../lib/reserve.js';
import { memoryStore } from './support/memory-store.mjs';
import { createHandler, parseWindow, page, cityOf, OWN_ORIGIN } from '../api/v1.js';
import closedSessions from '../api/sessions.js';

const SECRET = gateSecret({ GATE_SECRET: 'test-secret' });
const NOW = Date.parse('2026-12-05T18:30:10Z');

test('networks: IPv4 /24 and IPv6 /48; the address never appears in ids or tokens', () => {
  assert.equal(networkOf('203.0.113.77'), '203.0.113.0/24');
  assert.equal(networkOf('::ffff:203.0.113.77'), '203.0.113.0/24');
  assert.equal(networkOf('2001:db8:abcd:12::1'), '2001:db8:abcd::/48');
  assert.equal(networkOf('2001:db8::1'), '2001:db8:0::/48');
  assert.equal(networkOf(''), 'unknown');
  assert.equal(clientIp({ 'x-real-ip': '198.51.100.9', 'x-forwarded-for': '1.1.1.1' }), '198.51.100.9');
  assert.equal(clientIp({ 'x-forwarded-for': '198.51.100.9, 10.0.0.1' }), '198.51.100.9');
  const { token } = issueToken(SECRET, '203.0.113.0/24', NOW);
  assert.doesNotMatch(token + netId(SECRET, '203.0.113.0/24'), /203|113/);
  assert.equal(gateSecret({}), null, 'no secret: the gate is off');
  assert.ok(gateSecret({ DATABASE_URL_READONLY: 'postgres://x' }), 'derived from the read-only URL');
});

test('visitor tokens: signed, expire, tied to a network', () => {
  const net = '203.0.113.0/24';
  const { token, expiresAt } = issueToken(SECRET, net, NOW);
  assert.equal(Date.parse(expiresAt) - NOW < 15 * 60000 + 1000, true);
  assert.equal(checkToken(SECRET, token, net, NOW + 60000), 'ok');
  assert.equal(checkToken(SECRET, token, net, NOW + 16 * 60000), 'expired');
  assert.equal(checkToken(SECRET, token, '198.51.100.0/24', NOW), 'other-network');
  assert.equal(checkToken(SECRET, `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`, net, NOW), 'bad');
  assert.equal(checkToken(gateSecret({ GATE_SECRET: 'other' }), token, net, NOW), 'bad', 'signed with our secret only');
  assert.equal(checkToken(SECRET, 'junk', net, NOW), 'bad');
});

test('identify: key, then visitor token, then anonymous; a stale token asks for a refresh', () => {
  const { key, hash } = newApiKey();
  assert.match(key, /^sk_[\w-]{32}$/);
  assert.equal(keyHash(key), hash);
  const h = { 'x-real-ip': '203.0.113.5' };
  assert.equal(identify({ ...h, authorization: `Bearer ${key}` }, { secret: SECRET }).kind, 'key');
  assert.equal(identify({ ...h, 'x-api-key': key }, { secret: SECRET }).subject, `key:${hash.slice(0, 16)}`);
  assert.equal(identify({ ...h, 'x-api-key': 'nope' }, { secret: SECRET }).kind, 'bad-key');
  const { token } = issueToken(SECRET, '203.0.113.0/24', NOW);
  assert.equal(identify({ ...h, 'x-skelly-visitor': token }, { secret: SECRET, now: NOW }).kind, 'visitor');
  const stale = identify({ ...h, 'x-skelly-visitor': token }, { secret: SECRET, now: NOW + 20 * 60000 });
  assert.deepEqual([stale.kind, stale.refresh], ['anonymous', true]);
  assert.equal(identify(h, { secret: SECRET }).kind, 'anonymous');
});

test('counters and windows: visitors count per token and per network; keys per minute and month', () => {
  const w = windows(NOW);
  assert.equal(w.minute.win, 'm2026-12-05T18:30');
  assert.equal(w.hour.win, 'h2026-12-05T18');
  assert.equal(w.month.win, 'mo2026-12');
  const v = counters({ kind: 'visitor', subject: 'tok:x', net: 'N' }, NOW);
  assert.deepEqual(v.map((c) => `${c.s} ${c.span}`), ['tok:x minute', 'tok:x hour', 'net:N minute', 'net:N hour']);
  assert.deepEqual(counters({ kind: 'key', subject: 'key:k' }, NOW).map((c) => c.span), ['minute', 'month']);
  assert.deepEqual(counters(tokenCaller({ net: 'N' }), NOW).map((c) => `${c.s} ${c.span}`), ['tokens:N hour']);
});

test('decide: the four steps (answer, wait, monthly stop, blocked) and what is counted as a strike', () => {
  const visitor = { kind: 'visitor', subject: 'tok:x', net: 'N' };
  const counts = (n) => counters(visitor, NOW).map((c) => ({ subject: c.s, win: c.w, n }));
  assert.deepEqual(decide(visitor, { counts: counts(1) }, NOW).ok, true);
  const wait = decide(visitor, { counts: counts(LIMITS.visitor.minute + 1) }, NOW);
  assert.deepEqual([wait.status, wait.retryAfter, wait.strike], [429, 50, 'net:N'], 'waits until the minute ends; the network takes the strike');
  const blocked = decide(visitor, { blocks: [{ subject: 'net:N', until: new Date(NOW + 3600e3).toISOString() }], counts: counts(1) }, NOW);
  assert.deepEqual([blocked.status, blocked.retryAfter, blocked.strike], [429, 3600, undefined]);
  const key = { kind: 'key', subject: 'key:k' };
  const kc = (minute, month) => { const [m, mo] = counters(key, NOW); return [{ subject: m.s, win: m.w, n: minute }, { subject: mo.s, win: mo.w, n: month }]; };
  assert.equal(decide(key, { key: null, counts: kc(1, 1) }, NOW).status, 401);
  const month = decide(key, { key: { plan: 'free' }, counts: kc(1, PLANS.free.month + 1) }, NOW);
  assert.match(month.message, /Monthly quota/);
  assert.equal(month.strike, null, 'over the month is not abuse');
  assert.equal(decide(key, { key: { plan: 'free', per_minute: 100 }, counts: kc(50, 2) }, NOW).ok, true, 'a key can have its own limit');
  assert.equal(decide({ kind: 'anonymous', subject: 'anon:N', net: 'N' }, { counts: [{ subject: 'anon:N', win: windows(NOW).minute.win, n: 11 }] }, NOW).status, 429);
});

test('every caller gets the same data: plans and visitors differ only in window and page size', () => {
  for (const p of Object.values(PLANS)) assert.deepEqual(Object.keys(p).sort(), ['days', 'minute', 'month', 'rows']);
  assert.deepEqual(Object.keys(allowance({ kind: 'key' }, PLANS.free)).sort(), ['days', 'rows']);
  // The handler has one read per route and no branch on caller or plan when building rows.
  const src = readFileSync(new URL('../api/v1.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src.slice(src.indexOf('let rows, generatedAt')), /caller\.kind|gate\.plan|\.plan\b/, 'answers must not depend on who asks');
});


test('parseWindow and page: one city, a bounded window, pages of rows', () => {
  const params = (o) => new URLSearchParams(o);
  const at = { timeZone: 'America/Chicago', days: 7, now: new Date(NOW) };
  assert.deepEqual(parseWindow(params({}), at), { from: '2026-12-05', to: '2026-12-11' });
  assert.deepEqual(parseWindow(params({ day: '2026-12-06' }), at), { from: '2026-12-06', to: '2026-12-06' });
  assert.deepEqual(parseWindow(params({ from: '2026-12-05', to: '2027-02-01' }), at), { from: '2026-12-05', to: '2026-12-11' }, 'clipped to the allowance');
  assert.match(parseWindow(params({ from: '2026-12-20' }), at).error, /7 days ahead/);
  assert.match(parseWindow(params({ from: '2026-11-01' }), at).error, /yesterday/);
  assert.match(parseWindow(params({ day: '2026-02-30' }), at).error, /YYYY-MM-DD/);
  assert.deepEqual(page([1, 2, 3], null, 2), { data: [1, 2], next: 'o2' });
  assert.deepEqual(page([1, 2, 3], 'o2', 2), { data: [3], next: null });
  assert.equal(page([1], 'x', 2).error, 'bad cursor');
  assert.equal(cityOf('../etc', [{ id: 'austin' }]), null);
  assert.ok(OWN_ORIGIN.test('https://skellyevents.com') && OWN_ORIGIN.test('https://skelly-git-x.vercel.app') && !OWN_ORIGIN.test('https://evil.com'));
});

// --- against a real database --------------------------------------------------------------

async function freshDb() {
  const db = wrapPglite(new PGlite());
  await migrate(db, { log: () => {} });
  return db;
}

test('the statement: counts add up, keys are found by hash, strikes become a day-long block, prune clears', async () => {
  const db = await freshDb();
  const { key, hash } = newApiKey();
  await db.query("insert into api_keys (id, hash, prefix, label, plan) values ('key_t', $1, $2, 'test', 'free')", [hash, key.slice(0, 7)]);
  const caller = identify({ 'x-real-ip': '203.0.113.5', authorization: `Bearer ${key}` }, { secret: SECRET });
  for (let i = 0; i < PLANS.free.minute; i++) assert.equal((await runGate(db, caller, NOW)).ok, true);
  const over = await runGate(db, caller, NOW);
  assert.deepEqual([over.ok, over.status], [false, 429]);
  const [u] = await db.query('select calls from api_usage_daily where subject = $1', [caller.subject]);
  assert.equal(u.calls, PLANS.free.minute + 1, 'every call is in usage, refused ones too');
  for (let i = 0; i < STRIKES.refusals; i++) await runGate(db, caller, NOW);
  const [b] = await db.query('select subject, reason from gate_blocks');
  assert.equal(b.subject, caller.subject);
  const later = await runGate(db, caller, NOW + 3 * 60000);
  assert.match(later.message, /blocked/, 'still blocked after the minute passes');
  const unknown = identify({ 'x-real-ip': '203.0.113.5', authorization: `Bearer ${newApiKey().key}` }, { secret: SECRET });
  assert.equal((await runGate(db, unknown, NOW)).status, 401);
  await db.query("update gate_counters set expires_at = now() - interval '1 second'");
  await pruneGate(db);
  assert.equal((await db.query('select count(*)::int n from gate_counters'))[0].n, 0);
});

async function call(handler, path, headers = {}) {
  const server = createServer((req, res) => handler(req, res));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    return await new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: server.address().port, path, headers: { 'x-real-ip': '203.0.113.5', ...headers } }, (res) => {
        let text = '';
        res.on('data', (c) => { text += c; });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, json: text ? JSON.parse(text) : null }));
      });
      req.on('error', reject);
      req.end();
    });
  } finally { server.close(); }
}

test('/v1 end to end: token, events by city and day in pages, sessions, limits, no CDN caching', async () => {
  const db = await freshDb();
  const ev = (id, region, start_date) => ({ id, region, title: id, startDate: start_date, sourceUrl: `https://example.test/${id}` });
  for (const [id, region, d] of [['a1', 'austin', '2026-12-05'], ['a2', 'austin', '2026-12-05'], ['a3', 'austin', '2026-12-06'], ['s1', 'seattle', '2026-12-05'], ['far', 'austin', '2027-03-01']]) {
    await db.query(`insert into events (id, category, title, start_date, source_url, data, first_seen_at, last_seen_at, updated_at)
      values ($1, 'popup', $1, $2::text::date, 'https://example.test', $3::text::jsonb, now(), now(), now())`, [id, d, JSON.stringify(ev(id, region, d))]);
  }
  const regions = [{ id: 'austin', timezone: 'America/Chicago' }, { id: 'seattle', timezone: 'America/Los_Angeles' }];
  const handler = createHandler({ db, env: { GATE_SECRET: 'test-secret' }, now: () => new Date(NOW), regions, log: () => {} });

  const index = await call(handler, '/v1');
  assert.deepEqual(index.json.cities, ['austin', 'seattle']);
  const tok = await call(handler, '/v1/token', { origin: 'https://skellyevents.com' });
  assert.equal(tok.status, 200);
  assert.equal(tok.headers['access-control-allow-origin'], 'https://skellyevents.com');
  assert.equal((await call(handler, '/v1/token', { origin: 'https://copycat.example' })).status, 403, 'other sites cannot mint visitor tokens');

  const v = { 'x-skelly-visitor': tok.json.token };
  const p1 = await call(handler, '/v1/events?city=austin&limit=2', v);
  assert.equal(p1.status, 200);
  assert.equal(p1.headers['cache-control'], 'private, no-store');
  assert.deepEqual([p1.json.total, p1.json.data.map((e) => e.id), p1.json.next], [3, ['a1', 'a2'], 'o2'], 'Austin only, the next 7 days');
  const p2 = await call(handler, `/v1/events?city=austin&limit=2&cursor=${p1.json.next}`, v);
  assert.deepEqual([p2.json.data.map((e) => e.id), p2.json.next], [['a3'], null]);
  assert.deepEqual((await call(handler, '/v1/events?city=austin&day=2026-12-06', v)).json.data.map((e) => e.id), ['a3']);
  assert.equal((await call(handler, '/v1/events', v)).status, 400, 'a city is required');
  const s = await call(handler, '/v1/sessions?city=austin&sport=volleyball', v);
  assert.deepEqual([s.status, s.json.data], [200, []]);

  // A script with no token: 10 a minute, then told to wait, pointed at keys.
  const anonHeaders = { 'x-real-ip': '198.51.100.7' };
  let last;
  for (let i = 0; i <= LIMITS.anonymous.minute; i++) last = await call(handler, '/v1/events?city=austin', anonHeaders);
  assert.equal(last.status, 429);
  assert.ok(Number(last.headers['retry-after']) > 0);
  assert.match(last.json.error, /API key/);

  const noDb = createHandler({ db: null, env: { GATE_SECRET: 'x' }, regions, log: () => {} });
  assert.equal((await call(noDb, '/v1/events?city=austin')).status, 503, 'no database: closed, not open');
  assert.equal((await call(handler, '/v1/nope')).status, 404);
  assert.equal((await call(handler, '/v1/events?city=austin', { authorization: 'Bearer junk' })).status, 401);
});

test('the live check: passes on a working gate, names what fails', async () => {
  const { checkGate } = await import('../lib/gate-check.js');
  // A gate whose events were loaded this many hours ago, checked over HTTP as the workflow does.
  const check = async (hoursAgo, { parts = ['counts', 'eventIndex', 'venues', 'sessionSources', 'courts'], store = memoryStore(), old = closedSessions, programs = true, ...opts } = {}) => {
    const db = await freshDb();
    await writeEvents(db, { events: [{ id: 'evt-live', category: 'popup', title: 'Pop-up', startDate: '2026-12-05', sourceUrl: 'https://x.test/1', region: 'austin' }], at: new Date(NOW - hoursAgo * 3_600_000) });
    await writeParts(db, parts.map((part) => ({ region: 'austin', part, data: part === 'courts' ? { venues: [] } : [] })), NOW - hoursAgo * 3_600_000);
    if (programs) await writePrograms(db, { generatedAt: NOW - hoursAgo * 3_600_000, programs: [] });
    const handler = createHandler({ db, env: { GATE_SECRET: 'test-secret' }, now: () => new Date(NOW), regions: [{ id: 'austin', timezone: 'America/Chicago' }], log: () => {}, reserve: createReserve({ open: () => store, log: () => {} }) });
    const server = createServer((req, res) => { req.headers['x-real-ip'] ??= '192.0.2.10'; req.url = req.url.replace(/^\/data\/regions\//, '/v1/calendar/').replace(/^\/data\/widget\//, '/v1/widget/'); (req.url === '/api/sessions' ? old : handler)(req, res); });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try { return (await checkGate(`http://127.0.0.1:${server.address().port}`, { now: NOW, pause: () => new Promise((r) => setTimeout(r, 50)), ...opts })).filter((r) => !r.ok).map((r) => r.name); } finally { server.close(); }
  };
  assert.deepEqual(await check(12.5), [], 'the night between two refreshes is fine');
  const stale = ['the events', 'the cities', 'the index of events', 'the places', 'the sources', 'the court calendars'].map((n) => `${n} are as fresh as the site's`);
  assert.deepEqual(await check(20), stale, 'a refresh whose load was missed (#330)');
  assert.deepEqual(await check(1, { parts: ['counts', 'eventIndex', 'venues', 'sessionSources'] }), [stale.at(-1)], 'calendars nobody ever wrote');
  assert.deepEqual(await check(31), [...stale, "the leagues and tournaments are as fresh as the site's"], 'read twice a day, so a day old is fine (#330)');
  assert.deepEqual(await check(1, { programs: false }), ["the leagues and tournaments are as fresh as the site's"]);
  assert.deepEqual(await check(1, { parts: [], justDeployed: true }), [], 'right after the deploy that adds them');
  const open = (req, res) => res.end(JSON.stringify({ occurrences: [{ id: 'a' }] }));
  assert.deepEqual(await check(1, { old: open }), ['the old /api/sessions gives no data'], 'the door without a limit is open again (#330)');
  assert.deepEqual(await check(1, { store: null }), ['a copy is kept for a spent day or an outage'], 'the store is off or drops what it is given');
  const broken = await checkGate('https://x.test', { fetch: async () => new Response('nope', { status: 500 }), burst: 2, pause: async () => {} });
  assert.ok(broken.every((r) => !r.ok));
  assert.match(broken.at(-1).detail, /no 429 in 2 calls/);
});


// The whole site's daily budget (Dec 5 2026): Neon's free plan stops the database for the month once
// its compute hours or transfer run out, so the gate counts the site as a whole and turns free
// callers away for the day before that can happen, without waking the database to do it.
test('budget: windows give the UTC day and 5-minute slot; spent when any part passes', () => {
  const d = windows(NOW).day;
  assert.deepEqual([d.date, d.slot], ['2026-12-05', Math.floor((18 * 60 + 30) / 5)]);
  assert.equal(d.end, Date.parse('2026-12-06T00:00:00Z'));
  assert.equal(budgetSpent({ calls: BUDGET.calls, bytes: BUDGET.bytes, awake: BUDGET.awakeSlots }), null, 'at the line is still fine');
  assert.equal(budgetSpent({ calls: BUDGET.calls + 1, bytes: 0, awake: 0 }), 'calls');
  assert.equal(budgetSpent({ calls: 0, bytes: BUDGET.bytes + 1, awake: 0 }), 'bytes');
  assert.equal(budgetSpent({ calls: 0, bytes: 0, awake: BUDGET.awakeSlots + 1 }), 'awake');
  const visitor = { kind: 'visitor', subject: 'tok:x', net: 'n' };
  const busy = decide(visitor, { blocks: [], counts: [], system: { calls: BUDGET.calls + 1, bytes: 0, awake: 0 } }, NOW);
  assert.deepEqual([busy.ok, busy.status, busy.system, busy.message], [false, 429, 'calls', BUSY_MESSAGE]);
  assert.equal(busy.retryAfter, Math.ceil((Date.parse('2026-12-06T00:00:00Z') - NOW) / 1000), 'until the UTC day ends');
  assert.equal(busy.strike, undefined, "a spent day isn't the caller's fault: no strike");
  const partner = { kind: 'key', subject: 'key:p', net: 'n' };
  assert.equal(decide(partner, { key: { plan: 'partner' }, blocks: [], counts: [], system: { calls: BUDGET.calls + 1, bytes: 0, awake: 0 } }, NOW).ok, true, 'vteam (partner) still gets through');
  assert.equal(decide({ ...partner, subject: 'key:f' }, { key: { plan: 'free' }, blocks: [], counts: [], system: { calls: 0, bytes: 0, awake: BUDGET.awakeSlots + 1 } }, NOW).system, 'awake');
});

test('budget: the statement counts calls, adds bytes, and counts each awake slot once', async () => {
  const db = await freshDb();
  const v = identify({ 'x-real-ip': '203.0.113.5', 'x-skelly-visitor': issueToken(SECRET, networkOf('203.0.113.5'), NOW).token }, { secret: SECRET, now: NOW });
  await runGate(db, v, NOW, { bytes: 1000 });
  await runGate(db, v, NOW + 60_000, { bytes: 500 });                // same 5-minute slot
  await runGate(db, v, NOW + 10 * 60_000);                           // a later slot
  const rows = Object.fromEntries((await db.query("select subject, calls from api_usage_daily where subject like 'system:%'")).map((r) => [r.subject, r.calls]));
  assert.deepEqual(rows, { 'system:calls': 3, 'system:bytes': 1500 });
  assert.equal((await db.query('select count(*)::int n from gate_awake'))[0].n, 2);
  await db.query("update api_usage_daily set calls = $1 where subject = 'system:calls'", [BUDGET.calls]);
  const over = await runGate(db, v, NOW + 11 * 60_000);
  assert.deepEqual([over.ok, over.system], [false, 'calls']);
  await db.query("insert into gate_awake (day, slot) values ('2025-01-01', 1)");
  await pruneGate(db);
  assert.equal((await db.query("select count(*)::int n from gate_awake where day = '2025-01-01'"))[0].n, 0, 'old days are pruned');
});

test('budget: refused callers and a spent day are answered without the database', async () => {
  const local = createLocalGate();
  const visitor = { kind: 'visitor', subject: 'tok:a', net: 'n' };
  const other = { kind: 'visitor', subject: 'tok:b', net: 'n' };
  assert.equal(local.check(visitor, NOW), null);
  local.note(visitor, { ok: false, status: 429, retryAfter: 30, message: 'Too many requests. Wait and try again.' }, NOW);
  assert.equal(local.check(visitor, NOW + 1000).status, 429);
  assert.equal(local.check(other, NOW + 1000), null, 'only the caller that was refused');
  assert.equal(local.check(visitor, NOW + 31_000), null, 'the wait ends');
  local.note(other, { ok: false, status: 429, retryAfter: 100, system: 'awake', message: BUSY_MESSAGE }, NOW);
  assert.equal(local.check({ kind: 'anonymous', subject: 'anon:z' }, NOW + 1000).message, BUSY_MESSAGE, 'a spent day turns every free caller away');
  assert.equal(local.check({ kind: 'key', subject: 'key:p' }, NOW + 1000), null, 'keys still reach the gate (partner keys pass)');

  // End to end: once the day is spent, the second call never touches the database.
  const db = await freshDb();
  let queries = 0;
  const counted = { ...db, query: (...a) => { queries++; return db.query(...a); }, exec: (...a) => db.exec(...a), begin: (...a) => db.begin(...a) };
  await db.query("insert into api_usage_daily (day, subject, calls) values ('2026-12-05', 'system:calls', $1)", [BUDGET.calls]);
  const regions = [{ id: 'austin', timezone: 'America/Chicago' }];
  const handler = createHandler({ db: counted, env: { GATE_SECRET: 'test-secret' }, now: () => new Date(NOW), regions, log: () => {} });
  const first = await call(handler, '/v1/events?city=austin', { 'x-real-ip': '198.51.100.9' });
  assert.deepEqual([first.status, first.json.error], [429, BUSY_MESSAGE]);
  const before = queries;
  const second = await call(handler, '/v1/events?city=austin', { 'x-real-ip': '192.0.2.44' });
  assert.equal(second.status, 429);
  assert.equal(queries, before, 'answered from the instance, the database untouched');
});

test('budget: bytes read from the database are added to the day on the next call', async () => {
  const db = await freshDb();
  await db.query(`insert into events (id, category, title, start_date, source_url, data, first_seen_at, last_seen_at, updated_at)
    values ('a1', 'popup', 'a1', '2026-12-05', 'https://example.test', $1::text::jsonb, now(), now(), now()),
           ('s1', 'popup', 's1', '2026-12-05', 'https://example.test', $2::text::jsonb, now(), now(), now())`,
  [JSON.stringify({ id: 'a1', region: 'austin', title: 'a1' }), JSON.stringify({ id: 's1', region: 'seattle', title: 's1'.repeat(500) })]);
  const regions = [{ id: 'austin', timezone: 'America/Chicago' }];
  const handler = createHandler({ db, env: { GATE_SECRET: 'test-secret' }, now: () => new Date(NOW), regions, log: () => {} });
  const tok = await call(handler, '/v1/token', { origin: 'https://skellyevents.com' });
  const v = { 'x-skelly-visitor': tok.json.token };
  assert.deepEqual((await call(handler, '/v1/events?city=austin&day=2026-12-05', v)).json.data.map((e) => e.id), ['a1']);
  await call(handler, '/v1/events?city=austin&day=2026-12-05', v);
  const [b] = await db.query("select calls from api_usage_daily where subject = 'system:bytes'");
  assert.ok(b.calls > 0 && b.calls < 500, `only Austin's rows were read (${b.calls} bytes): the city is filtered in the query`);
});

test('budget alert: fails at half of the day or the month, says what and how much', async () => {
  const { judgeBudget, MONTH_BUDGET } = await import('../lib/gate-budget.js');
  const quiet = judgeBudget({ days: [{ day: '2026-12-05', calls: 60, bytes: 3e6, awake: 10 }], month: { bytes: 2e7, awake: 50 } });
  assert.deepEqual(quiet.problems, []);
  assert.equal(quiet.rows.length, 5, 'three parts for the day, two for the month');
  const busyDay = judgeBudget({ days: [{ day: '2026-12-05', calls: BUDGET.calls / 2, bytes: 0, awake: 0 }], month: { bytes: 0, awake: 0 } });
  assert.match(busyDay.problems[0], /calls at 50%/);
  const over = judgeBudget({ days: [{ day: '2026-12-05', calls: 0, bytes: 0, awake: BUDGET.awakeSlots + 1 }], month: { bytes: 0, awake: 0 } });
  assert.match(over.problems[0], /turned away/);
  const month = judgeBudget({ days: [], month: { bytes: MONTH_BUDGET.bytes * 0.6, awake: 0 } });
  assert.match(month.problems[0], /this month: bytes read at 60%.*free plan/);
  assert.ok(MONTH_BUDGET.bytes <= 3.5e9 && MONTH_BUDGET.awakeHours * 0.25 <= 70, "the month's budget fits Neon's free plan (5 GB, 100 CU-hours) with room for the scrapers");
});

test('budget alert: a finished day that stayed inside its budget is no problem the day after', async () => {
  const { judgeBudget } = await import('../lib/gate-budget.js');
  const month = { bytes: 0, awake: 0 }, day = (date, awake) => ({ day: date, calls: 0, bytes: 0, awake });
  const most = BUDGET.awakeSlots, half = most / 2;
  assert.match(judgeBudget({ days: [day('2026-12-19', 5), day('2026-12-20', half)], month }).problems[0], /^2026-12-20: awake/, 'at half while the day runs');
  const after = judgeBudget({ days: [day('2026-12-20', most), day('2026-12-21', 3)], month });
  assert.deepEqual(after.problems, [], 'not again the day after');
  assert.ok(after.rows.some((r) => r.period === '2026-12-20' && r.share === '100%'), 'the table still shows it');
  const over = judgeBudget({ days: [day('2026-12-20', most + 1), day('2026-12-21', 3)], month });
  assert.match(over.problems.join(), /^2026-12-20: awake.*were turned away$/, 'a day that ran out is still told');
});

test('budget alert: reads today, yesterday and the month from the gate tables', async () => {
  const { readBudget } = await import('../lib/gate-budget.js');
  const db = await freshDb();
  await db.query(`insert into api_usage_daily (day, subject, calls) values
    ('2026-12-05', 'system:calls', 40), ('2026-12-05', 'system:bytes', 9000), ('2026-12-04', 'system:bytes', 1000),
    ('2026-11-30', 'system:bytes', 777777), ('2026-12-05', 'visitor', 40)`);
  await db.query("insert into gate_awake (day, slot) values ('2026-12-05', 1), ('2026-12-05', 2), ('2026-12-01', 9), ('2026-11-30', 3)");
  const r = await readBudget(db, new Date(NOW));
  assert.deepEqual(r.days, [
    { day: '2026-12-04', calls: 0, bytes: 1000, awake: 0 },
    { day: '2026-12-05', calls: 40, bytes: 9000, awake: 2 },
  ]);
  assert.deepEqual(r.month, { bytes: 10000, awake: 3 }, 'November is left out of the month');
});
