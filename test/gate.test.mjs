// The gate (lib/gate.js) and /v1 (api/v1.js), Dec 4 2026. The rules are tested pure; the counting
// runs against PGlite (real Postgres in-process) with the real migrations, so the one statement
// each call makes is the one production runs. Nothing here reaches the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { wrapPglite, migrate } from '../lib/db.js';
import {
  LIMITS, PLANS, STRIKES, gateSecret, clientIp, networkOf, netId, issueToken, checkToken, newApiKey, keyHash,
  identify, windows, counters, decide, runGate, pruneGate, tokenCaller, allowance,
} from '../lib/gate.js';
import { createHandler, parseWindow, page, cityOf, OWN_ORIGIN } from '../api/v1.js';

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
  const db = await freshDb();
  const handler = createHandler({ db, env: { GATE_SECRET: 'test-secret' }, now: () => new Date(NOW), regions: [{ id: 'austin', timezone: 'America/Chicago' }], log: () => {} });
  const server = createServer((req, res) => { req.headers['x-real-ip'] ??= '192.0.2.10'; handler(req, res); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const ok = await checkGate(base);
    assert.deepEqual(ok.filter((r) => !r.ok), [], JSON.stringify(ok));
  } finally { server.close(); }
  const broken = await checkGate('https://x.test', { fetch: async () => new Response('nope', { status: 500 }), burst: 2 });
  assert.ok(broken.every((r) => !r.ok));
  assert.match(broken.at(-1).detail, /no 429 in 2 calls/);
});
