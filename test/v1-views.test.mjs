// Gate step 2 (Dec 6 2026): the site asks /v1 for one screen at a time, so filters, search,
// nearest-first and the per-day counts run on the server. Pure rules here; the handler end to end
// against PGlite in the last test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { wrapPglite, migrate } from '../lib/db.js';
import { eventDays, viewParams, eventsView, dayCounts } from '../lib/v1-views.js';
import { createHandler } from '../api/v1.js';

const P = (q) => new URLSearchParams(q);

test('eventDays: a run inside the window, or only its listed days', () => {
  assert.deepEqual(eventDays({ startDate: '2026-12-04', endDate: '2026-12-07' }, '2026-12-05', '2026-12-06'), ['2026-12-05', '2026-12-06']);
  assert.deepEqual(eventDays({ startDate: '2026-12-01', endDate: '2026-12-31', dates: ['2026-12-03', '2026-12-17'] }, '2026-12-01', '2026-12-10'), ['2026-12-03']);
  assert.deepEqual(eventDays({ startDate: '2026-12-09' }, '2026-12-05', '2026-12-06'), []);
});

test('viewParams: checked, and a location is rounded to about a kilometre', () => {
  assert.deepEqual(viewParams(P('near=30.26715,-97.74306&q=  matcha  &category=popup')), { category: 'popup', q: 'matcha', near: { lat: 30.27, lng: -97.74 } });
  assert.match(viewParams(P('near=abc')).error, /lat,lng/);
  assert.match(viewParams(P('near=91,0')).error, /lat,lng/);
  assert.match(viewParams(P('category=Pop Up')).error, /slug/);
  assert.equal(viewParams(P(`q=${'x'.repeat(200)}`)).q.length, 80, 'search is capped');
});

test('eventsView: day, category and words, then nearest first', () => {
  const rows = [
    { id: 'far', title: 'Matcha pop-up', venue: 'North', category: 'popup', startDate: '2026-12-05', lat: 30.5, lng: -97.7 },
    { id: 'near', title: 'Matcha market', venue: 'South', category: 'popup', startDate: '2026-12-05', lat: 30.27, lng: -97.74 },
    { id: 'other', title: 'Ice skating', venue: 'Rink', category: 'seasonal', startDate: '2026-12-05' },
    { id: 'later', title: 'Matcha', venue: 'X', category: 'popup', startDate: '2026-12-09' },
  ];
  const day = { from: '2026-12-05', to: '2026-12-05' };
  assert.deepEqual(eventsView(rows, { ...day, q: 'matcha' }).map((e) => e.id), ['far', 'near'], 'as read when the location is unknown');
  assert.deepEqual(eventsView(rows, { ...day, q: 'matcha', near: { lat: 30.27, lng: -97.74 } }).map((e) => e.id), ['near', 'far']);
  assert.deepEqual(eventsView(rows, { ...day, category: 'seasonal' }).map((e) => e.id), ['other']);
  assert.deepEqual(eventsView(rows, { ...day, near: { lat: 30.27, lng: -97.74 } }).map((e) => e.id), ['near', 'far', 'other'], 'no location goes last');
  assert.deepEqual(eventsView(rows, { ...day, q: 'south matcha' }).map((e) => e.id), ['near'], 'every word must match');
});

test('dayCounts: every day of the window, events and sessions', () => {
  const c = dayCounts({
    events: [{ startDate: '2026-12-05', endDate: '2026-12-06' }],
    sessions: [{ starts_at: '2026-12-06T01:00:00Z', timezone: 'America/Chicago' }], // 7 PM on the 5th in Austin
    from: '2026-12-05', to: '2026-12-07',
  });
  assert.deepEqual(c, { '2026-12-05': { events: 1, sessions: 1 }, '2026-12-06': { events: 1, sessions: 0 }, '2026-12-07': { events: 0, sessions: 0 } });
});

async function call(handler, path, headers = {}) {
  const server = createServer((req, res) => handler(req, res));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    return await new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: server.address().port, path, headers: { 'x-real-ip': '203.0.113.5', ...headers } }, (res) => {
        let text = '';
        res.on('data', (c) => { text += c; });
        res.on('end', () => resolve({ status: res.statusCode, json: text ? JSON.parse(text) : null }));
      });
      req.on('error', reject);
      req.end();
    });
  } finally { server.close(); }
}

test('/v1 events with search and nearest-first, and /v1/days, end to end', async () => {
  const db = wrapPglite(new PGlite());
  await migrate(db, { log: () => {} });
  const ev = (id, title, d, lat, lng) => ({ id, region: 'austin', title, venue: 'V', category: 'popup', startDate: d, lat, lng, sourceUrl: 'https://example.test' });
  for (const e of [ev('a', 'Matcha far', '2026-12-05', 30.5, -97.7), ev('b', 'Matcha near', '2026-12-05', 30.27, -97.74), ev('c', 'Skate', '2026-12-06', 30.3, -97.7)]) {
    await db.query(`insert into events (id, category, title, start_date, source_url, data, first_seen_at, last_seen_at, updated_at)
      values ($1, 'popup', $2, $3::text::date, 'https://example.test', $4::text::jsonb, now(), now(), now())`, [e.id, e.title, e.startDate, JSON.stringify(e)]);
  }
  const NOW = Date.parse('2026-12-05T18:00:00Z');
  const handler = createHandler({ db, env: { GATE_SECRET: 's' }, now: () => new Date(NOW), regions: [{ id: 'austin', timezone: 'America/Chicago' }], log: () => {} });
  const tok = await call(handler, '/v1/token', { origin: 'https://skellyevents.com' });
  const v = { 'x-skelly-visitor': tok.json.token };
  const r = await call(handler, '/v1/events?city=austin&day=2026-12-05&q=matcha&near=30.27,-97.74', v);
  assert.deepEqual([r.status, r.json.total, r.json.data.map((e) => e.id)], [200, 2, ['b', 'a']]);
  const d = await call(handler, '/v1/days?city=austin&from=2026-12-05&to=2026-12-07', v);
  assert.equal(d.status, 200);
  assert.deepEqual(d.json.days['2026-12-05'], { events: 2, sessions: 0 });
  assert.deepEqual(d.json.days['2026-12-06'], { events: 1, sessions: 0 });
  assert.equal((await call(handler, '/v1/events?city=austin&near=x', v)).status, 400);
});

test('eventDays: an event with listed dates (as the feed writes them) is on those days only', async () => {
  const { tidyDates } = await import('../lib/event-sources.js');
  const popup = tidyDates({ title: 'Holiday Market', startDate: '2026-12-05', dates: ['2027-01-02', '2026-12-05'] });
  assert.deepEqual(eventDays(popup, '2026-12-01', '2027-01-31'), ['2026-12-05', '2027-01-02']);
  assert.deepEqual(eventDays(popup, '2026-12-21', '2026-12-21'), [], 'not every day between its first and last');
});
