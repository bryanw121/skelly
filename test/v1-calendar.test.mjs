// A sport's calendar to subscribe to comes from /v1 (#330), not from a published file. Calendars people
// already subscribed to keep their events (same UIDs, so nothing doubles), and apps asking all day don't
// keep the database awake. Real migrations on PGlite.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { wrapPglite, migrate, writeRun } from '../lib/db.js';
import { toOccurrences } from '../lib/occurrences.js';
import { calendarName, toIcs } from '../lib/ics.js';
import { createReserve, KEEP_HOURS } from '../lib/reserve.js';
import { LIMITS, newApiKey } from '../lib/gate.js';
import { createHandler } from '../api/v1.js';
import { SPORTS } from '../web/sports.ts';
import { memoryStore } from './support/memory-store.mjs';

const NOW = Date.parse('2026-12-20T18:00:00Z'), HOUR = 3_600_000;
const regions = [{ id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago' }, { id: 'seattle', name: 'Seattle, WA', timezone: 'America/Los_Angeles' }];
const s = (id, over = {}) => ({ id, sourceId: 'gym', sport: 'volleyball', region: 'austin', timezone: 'America/Chicago', title: id, venue: 'Gym', city: 'Town', date: '2026-12-21', start: '19:00', end: '21:00', verifiedAt: '2026-12-20', signup: { url: 'https://gym.test/join', label: 'Join' }, ...over });
const SESSIONS = [
  s('Open play; all levels, welcome', { id: 'plain', price: '$10' }), s('weekly', { date: undefined, days: ['Mon', 'Sat'] }), s('today', { date: '2026-12-20', start: '08:00', end: '10:00' }),
  s('off', { canceled: true, status: 'cancelled' }), s('moved', { status: 'rescheduled', previousStart: '2026-12-20 19:00' }),
  s('rink', { sport: 'ice_skating' }), s('west', { region: 'seattle', timezone: 'America/Los_Angeles', start: '22:30', end: '24:00' }),
];
const generatedAt = new Date(NOW - HOUR).toISOString(), feed = toOccurrences(SESSIONS, { now: new Date(NOW) });

async function serve({ store = memoryStore() } = {}) {
  const real = wrapPglite(new PGlite());
  await migrate(real, { log: () => {} });
  await writeRun(real, { schedule: { generatedAt, sources: [{ id: 'gym', name: 'Gym', sport: 'volleyball', region: 'austin', ok: true }], sessions: SESSIONS }, occurrences: feed, health: [], startedAt: generatedAt, finishedAt: generatedAt });
  const at = { now: NOW, queries: 0, down: false }, pending = [];
  const handler = createHandler({
    db: { ...real, query: (...a) => { at.queries++; return at.down ? Promise.reject(new Error('down')) : real.query(...a); } },
    env: { GATE_SECRET: 's' }, now: () => new Date(at.now), regions, log: () => {}, reserve: createReserve({ open: () => store, log: () => {} }), background: (p) => pending.push(p),
  });
  const server = createServer((req, res) => { req.headers['x-real-ip'] ??= '203.0.113.5'; handler(req, res); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const get = async (path, init) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/v1/${path}`, init); return { status: r.status, headers: r.headers, text: await r.text() }; };
  return { at, db: real, get, saved: async () => { while (pending.length) await pending.shift(); }, close: () => server.close() };
}

test('a calendar from /v1 is the published file, word for word, from the database and from the copy', async (t) => {
  const v = await serve();
  t.after(v.close);
  for (const from of [null, 'reserve']) {
    for (const [city, sport] of [['austin', 'volleyball'], ['austin', 'ice_skating'], ['seattle', 'volleyball'], ['austin', 'pickleball']]) {
      const { name, timezone } = regions.find((r) => r.id === city), r = await v.get(`calendar/${city}/${sport}.ics`);
      assert.equal(r.text, toIcs(feed.filter((o) => o.region === city), { sport, name: calendarName(sport, name), generatedAt, timezone }), `${city} ${sport}`);
      if (sport !== 'pickleball') assert.match(r.text, /BEGIN:VEVENT/, 'something to compare');
      if (city === 'austin' || from) assert.equal(r.headers.get('x-skelly-answered-from'), sport === 'volleyball' && !from ? null : 'reserve');
      assert.deepEqual([r.status, r.headers.get('content-type'), r.headers.get('cache-control')], [200, 'text/calendar; charset=utf-8', 'private, no-store']);
      await v.saved();
    }
  }
  const head = await v.get('calendar/austin/volleyball.ics', { method: 'HEAD' });
  assert.deepEqual([head.status, head.text], [200, ''], 'some calendar apps look before they read');
});

test('calendar apps asking all day leave the database asleep while the copy is fresh, at the rate of any caller without a token', async (t) => {
  const v = await serve();
  t.after(v.close);
  await v.get('calendar/austin/volleyball.ics');
  await v.saved();
  const asked = v.at.queries;
  for (let h = 1; h < KEEP_HOURS; h++) { v.at.now += HOUR; assert.equal((await v.get('calendar/austin/volleyball.ics')).status, 200); }
  assert.equal(v.at.queries, asked);
  v.at.now += HOUR;
  assert.equal((await v.get('calendar/austin/volleyball.ics')).headers.get('x-skelly-answered-from'), null, 'then it is read again, and the copy with it');
  await v.saved();
  assert.ok(v.at.queries > asked);

  v.at.now += HOUR;
  const statuses = [];
  for (let i = 0; i <= LIMITS.anonymous.minute; i++) statuses.push((await v.get('calendar/austin/volleyball.ics')).status);
  assert.deepEqual(statuses, [...Array(LIMITS.anonymous.minute).fill(200), 429]);

  const { key, hash } = newApiKey();
  await v.db.query("insert into api_keys (id, hash, prefix, label, plan) values ('k', $1, 'sk_', 't', 'free')", [hash]);
  const mine = await v.get('calendar/austin/volleyball.ics', { headers: { 'x-api-key': key } });
  assert.deepEqual([mine.status, mine.headers.get('x-skelly-answered-from')], [200, null], "a key's call counts against the key");

  v.at.now += KEEP_HOURS * HOUR;
  v.at.down = true;
  assert.equal((await v.get('calendar/austin/volleyball.ics')).headers.get('x-skelly-answered-from'), 'reserve', 'an old copy rather than nothing when the database is down');
});

test('no calendar for a city or a name that is not one', async (t) => {
  const v = await serve({ store: null });
  t.after(v.close);
  for (const p of ['calendar/nowhere/volleyball.ics', 'calendar/austin/VOLLEY!.ics', 'calendar/austin', 'calendar', 'calendar/austin/volleyball.ics/x']) assert.equal((await v.get(p)).status, 404, p);
  assert.equal(v.at.queries, 0);
  assert.equal((await v.get('cities', { method: 'HEAD' })).status, 405);
});

// Dec 20 2026: /v1 took no underscore in a sport, so every ice skating call was refused and the site
// quietly read the published files for it. The e2e's stand-in for /v1 takes any sport, so it couldn't see it.
test('/v1 takes every sport the site has', async (t) => {
  const v = await serve();
  t.after(v.close);
  const { token } = JSON.parse((await v.get('token', { headers: { origin: 'https://skellyevents.com' } })).text);
  for (const sport of Object.keys(SPORTS)) for (const path of ['sessions?city=austin&', 'cities?', 'programs?city=austin&', 'courts?city=austin&', 'days?city=austin&'])
    assert.equal((await v.get(`${path}sport=${sport}`, { headers: { 'x-skelly-visitor': token } })).status, 200, `${path}sport=${sport}`);
  const skating = JSON.parse((await v.get('sessions?city=austin&sport=ice_skating', { headers: { 'x-skelly-visitor': token } })).text);
  assert.deepEqual(skating.data.map((o) => o.id), ['rink']);
});
