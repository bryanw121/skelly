// /api/check (api/check.js) reading published sessions from Schelagg's database, and the closed
// /api/sessions (api/sessions.js). Handlers are mounted on node:http on a
// loopback port, as in api.test.mjs, and get a PGlite-backed database (real Postgres in WASM,
// in-process) seeded through writeRun.
// Nothing here reaches the internet.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { loadSources } from '../lib/registry.js';
import { toOccurrences, FEED_VERSION } from '../lib/occurrences.js';
import { wrapPglite, migrate, writeRun } from '../lib/db.js';
import closedHandler, { GONE } from '../api/sessions.js';
import { createHandler as checkHandler } from '../api/check.js';

const NOW = new Date('2026-10-25T20:00:00Z'); // Sunday 3pm in Austin
const realFetch = globalThis.fetch;
before(() => { globalThis.fetch = () => { throw new Error('no network in tests: inject a fetch'); }; });
after(() => { globalThis.fetch = realFetch; });

async function withServer(handler, fn) {
  const server = createServer((req, res) => handler(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    return await fn((path, method = 'GET') => new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path, method }, (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { text += c; });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text, json: text ? JSON.parse(text) : null }));
      });
      req.on('error', reject);
      req.end();
    }));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function stubFetch(fn) {
  const calls = [];
  const f = async (url, init = {}) => {
    calls.push(String(url));
    const { status = 200, body = '' } = await fn(new URL(String(url)), init);
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };
  f.calls = calls;
  return f;
}

// Synthetic sessions: Austin volleyball, an Austin pickleball one and a Denver volleyball one
// (another time zone), so the filters have something to tell apart.
const base = { sport: 'volleyball', region: 'austin', timezone: 'America/Chicago', verifiedAt: '2026-10-25' };
const SESSIONS = [
  { ...base, id: 'reclub-AAA111', sourceId: 'reclub', date: '2026-10-26', start: '19:00', end: '22:00', title: 'Monday Coed', venue: 'Treehouse', surface: 'indoor', type: 'Open play' },
  { ...base, id: 'manual-sand-sun', sourceId: 'manual', days: ['Sun'], start: '19:00', end: '22:00', title: 'Sunday Sand Social', venue: 'ATX Beach', surface: 'sand', type: 'Open play', price: '$10' },
  { ...base, id: 'manual-late-sat', sourceId: 'manual', days: ['Sat'], start: '22:30', end: '24:00', title: 'Late Saturday', venue: 'Gym', surface: 'indoor', type: 'Open play' },
  { ...base, id: 'pickle-1', sourceId: 'manual', sport: 'pickleball', date: '2026-10-27', start: '09:00', end: '11:00', title: 'Morning Pickleball', venue: 'Courts' },
  { ...base, id: 'denver-1', sourceId: 'manual', region: 'denver', timezone: 'America/Denver', date: '2026-10-31', start: '23:00', end: '23:59', title: 'Denver Night', venue: 'Mile High', surface: 'indoor', type: 'Open play' },
];
const GENERATED = NOW.toISOString();
const SCHEDULE = {
  schemaVersion: 2, generatedAt: GENERATED, sessions: SESSIONS,
  sources: [{ id: 'reclub', sport: 'volleyball', region: 'austin', ok: true, checkedAt: GENERATED, count: 1 }],
};
const FEED = { feedVersion: FEED_VERSION, generatedAt: GENERATED, horizonDays: 28, occurrences: toOccurrences(SESSIONS, { now: NOW, horizonDays: 28 }) };

let db;
before(async () => {
  db = wrapPglite(new PGlite());
  await migrate(db, { log: () => {} });
  await writeRun(db, { schedule: SCHEDULE, occurrences: FEED });
});
after(() => db.end());

test('/api/sessions is closed: every call gets 410 and the way to /v1, never a row (#330)', async () => {
  await withServer(closedHandler, async (get) => {
    for (const [path, method] of [['/api/sessions', 'GET'], ['/api/sessions?sport=volleyball&region=austin&from=2026-10-25&to=2026-12-23', 'GET'], ['/api/sessions', 'POST']]) {
      const r = await get(path, method);
      assert.deepEqual([r.status, r.json, r.headers['access-control-allow-origin']], [410, GONE, '*']);
      assert.match(r.json.error, /\/v1\/sessions/);
    }
    const head = await get('/api/sessions', 'HEAD');
    assert.deepEqual([head.status, head.text], [410, '']);
  });
});

// --- /api/check with the database -----------------------------------------------------------

const { sources: SOURCES } = loadSources();

test('/api/check: published sessions come from the database when it is configured', async () => {
  const fetch = stubFetch((u) => { throw new Error(`unexpected fetch ${u}`); });
  await withServer(checkHandler({ sources: SOURCES, db, fetch, now: () => NOW, log: () => {} }), async (get) => {
    // A hand-checked session only the database knows: published, its sourceId from the stored row.
    const manual = await get('/api/check?session=manual-sand-sun');
    assert.deepEqual([manual.status, manual.json.published, manual.json.sourceId, manual.json.status], [200, true, 'manual', 'unknown']);
    const unknown = await get('/api/check?session=aces-2026-10-26-19:30');
    assert.deepEqual([unknown.status, unknown.json.published, unknown.json.sourceId], [200, false, 'aces']);
  });
  assert.deepEqual(fetch.calls, [], 'neither Pages nor a source was asked');
});

const MEET = readFileSync(new URL('./fixtures/sources/reclub-meet-VONMM8.html', import.meta.url), 'utf8');

test('/api/check: without the database the source is asked alone, and no published file is (#330)', async () => {
  const never = { query: () => new Promise(() => {}) }; // a database that hangs
  const broken = { query: async () => { throw new Error('too many connections'); } };
  for (const [d, why] of [[broken, /database read failed.*too many connections/], [never, /database read failed.*no answer in 20 ms/], [null, null]]) {
    const logs = [];
    let asked = 0;
    const counted = d && { query: (...a) => { asked++; return d.query(...a); } };
    const fetch = stubFetch((u) => { assert.equal(u.hostname, 'reclub.co'); return { body: MEET }; });
    await withServer(checkHandler({ sources: SOURCES, db: counted, dbWaitMs: 20, fetch, now: () => NOW, log: (l) => logs.push(l) }), async (get) => {
      const live = await get('/api/check?session=reclub-VONMM8');
      assert.deepEqual([live.status, live.json.status, live.json.published], [200, 'scheduled', null]);
      // Only the database knows whose it is: unknown for now, not "no such session", and asked again soon.
      const manual = await get('/api/check?session=manual-sand-sun');
      assert.deepEqual([manual.status, manual.json.status, manual.json.published, manual.json.error], [200, 'unknown', null, 'published session unavailable']);
      assert.equal(manual.headers['cache-control'], 'public, s-maxage=5');
      assert.equal((await get('/api/check?session=../x')).status, 400);
    });
    assert.equal(fetch.calls.length, 1);
    assert.equal(asked, d ? 1 : 0, 'a failed database is left alone for a while');
    if (why) assert.match(logs.join('\n'), why);
  }
});

test('/api/check: a database that answers says which ids are not published', async () => {
  const empty = wrapPglite(new PGlite());
  await migrate(empty, { log: () => {} });
  const fetch = stubFetch((u) => { throw new Error(`unexpected fetch ${u}`); });
  try {
    await withServer(checkHandler({ sources: SOURCES, db: empty, fetch, now: () => NOW, log: () => {} }), async (get) => {
      assert.equal((await get('/api/check?session=manual-sand-sun')).status, 400);
      assert.equal((await get('/api/check?session=aces-2026-10-26-19:30')).json.published, false);
    });
  } finally {
    await empty.end();
  }
});
