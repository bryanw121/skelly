// Push notifications (#376): what a phone registers, when a reminder is due, what counts as moved
// or cancelled, the sender's run on a real schema (PGlite) and the APNs client against a fake Apple.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http2 from 'node:http2';
import { createServer, request } from 'node:http';
import { generateKeyPairSync } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { wrapPglite, migrate } from '../lib/db.js';
import { pushRequest, zonedInstant, reminderFor, changeFor, openQuery, clock, registerDevice } from '../lib/push.js';
import { runPush, runTest, TEST_MESSAGE, GONE_AFTER_HOURS } from '../lib/push-job.js';
import { apnsSender, apnsToken } from '../lib/apns.js';
import { createHandler } from '../api/push.js';

const TOKEN = 'ab'.repeat(32);
const CT = 'America/Chicago';
const saved = (extra = {}) => ({ kind: 'event', key: 'ev:evt-1', id: 'evt-1', region: 'austin', title: 'Holiday Market', venue: 'Republic Square, Austin', date: '2026-12-12', start: '12:00', ...extra });

test('a registration keeps valid saved items once each and sane settings', () => {
  assert.deepEqual(pushRequest({ token: 'nope' }), { error: 'token' });
  const r = pushRequest({ token: TOKEN.toUpperCase(), remindMinutes: 999, changes: false, saved: [saved(), saved(), saved({ key: 'x', date: 'soon' }), { kind: 'session', key: 's:s1:2026-12-09', id: 's1', title: 'Open play', date: '2026-12-09', start: '6pm' }] });
  assert.equal(r.token, TOKEN);
  assert.equal(r.remindMinutes, 60);
  assert.equal(r.remind, true);
  assert.equal(r.changes, false);
  assert.deepEqual(r.saves.map((s) => [s.key, s.start_time]), [['ev:evt-1', '12:00'], ['s:s1:2026-12-09', null]]);
});

test('times are local to the city, and the reminder goes out in its window only', () => {
  assert.equal(new Date(zonedInstant('2026-12-12', '12:00', CT)).toISOString(), '2026-12-12T18:00:00.000Z');
  assert.equal(new Date(zonedInstant('2026-07-04', '20:30', CT)).toISOString(), '2026-07-05T01:30:00.000Z');
  assert.equal(clock('17:30'), '5:30 PM');
  assert.equal(clock('00:00'), '12 AM');
  const row = { ...pushRequest({ token: TOKEN, saved: [saved()] }).saves[0], remind_minutes: 60 };
  const at = (iso) => reminderFor(row, { now: Date.parse(iso), timeZone: CT });
  assert.equal(at('2026-12-12T16:59:00Z'), null, 'too early');
  assert.match(at('2026-12-12T17:00:00Z').body, /^Starts at 12 PM at Republic Square\. 1 hour to go\.$/);
  assert.ok(at('2026-12-12T17:29:00Z'));
  assert.equal(at('2026-12-12T17:31:00Z'), null, 'too late: past its window');
  assert.equal(reminderFor({ ...row, start_time: null }, { now: Date.parse('2026-12-12T17:00:00Z'), timeZone: CT }), null, '"Maybe today" events get no reminder');
  assert.match(reminderFor({ ...row, remind_minutes: 1440 }, { now: Date.parse('2026-12-11T18:10:00Z'), timeZone: CT }).body, /Tomorrow\./);
});

test('moved, cancelled and taken down; an unknown lookup or no change says nothing', () => {
  const row = { kind: 'event', item_id: 'evt-1', region: 'austin', title: 'Peppermint', venue: 'COTALAND', date: '2026-12-12', start_time: '17:00' };
  assert.equal(changeFor(row, null), null);
  assert.equal(changeFor(row, { date: '2026-12-12', start_time: '17:00', venue: 'Cotaland, Del Valle' }), null);
  const moved = changeFor(row, { date: '2026-12-13', start_time: '17:00', venue: 'COTALAND' });
  assert.equal(moved.title, 'Moved: Peppermint');
  assert.equal(moved.body, 'Now Sun, Dec 13. Same place.');
  assert.equal(changeFor(row, { date: '2026-12-12', start_time: '18:30', venue: 'Zilker Park' }).body, 'Now 6:30 PM at Zilker Park.');
  assert.equal(changeFor(row, { date: '2026-12-12', start_time: '17:00', venue: 'Zilker Park' }).body, 'Now at Zilker Park.');
  assert.match(changeFor(row, { canceled: true }).title, /^Cancelled/);
  assert.match(changeFor(row, { gone: true }).body, /may be cancelled/);
  assert.equal(openQuery(row), 'region=austin&view=events&event=evt-1');
  assert.equal(openQuery({ ...row, kind: 'session' }), 'region=austin&view=openplay&day=2026-12-12');
});

async function freshDb() {
  const db = wrapPglite(new PGlite());
  await migrate(db, { log: () => {} });
  return db;
}
const event = (db, id, { date = '2026-12-12', start = '12:00', venue = 'Republic Square', removed = null } = {}) => db.query(
  `insert into events (id, category, title, venue, start_date, start_time, source_url, data, first_seen_at, last_seen_at, updated_at, removed_at)
   values ($1, 'popup', $1, $2, $3, $4, 'https://example.com', '{}', now(), now(), now(), $5)`, [id, venue, date, start, removed]);

test('a run sends each due thing once, follows a move, and forgets a dead phone', async () => {
  const db = await freshDb();
  const now = Date.parse('2026-12-12T17:05:00Z');
  await event(db, 'evt-1');
  await event(db, 'evt-2', { date: '2026-12-14', venue: 'Zilker Park' });
  await event(db, 'evt-3', { date: '2026-12-15', removed: new Date(now - (GONE_AFTER_HOURS + 1) * 3_600_000).toISOString() });
  await event(db, 'evt-4', { date: '2026-12-16', removed: new Date(now - 3_600_000).toISOString() });
  const dead = 'cd'.repeat(32);
  await registerDevice(db, pushRequest({ token: TOKEN, saved: [
    saved(), saved({ key: 'ev:evt-2', id: 'evt-2', title: 'Sand doubles', date: '2026-12-13', venue: 'ATX Beach' }),
    saved({ key: 'ev:evt-3', id: 'evt-3', title: 'Bazaar', date: '2026-12-15' }), saved({ key: 'ev:evt-4', id: 'evt-4', title: 'Lights', date: '2026-12-16' }),
  ] }));
  await registerDevice(db, pushRequest({ token: dead, saved: [saved()] }));
  const got = [];
  const sender = { send: async (t, m) => { got.push([t, m.title]); return t === dead ? { ok: false, gone: true, status: 410, reason: 'Unregistered' } : { ok: true }; } };
  const out = await runPush({ db, sender, now, zoneOf: () => CT, log: () => {} });
  assert.deepEqual(got.filter(([t]) => t === TOKEN).map(([, m]) => m).sort(), ['Holiday Market', 'Moved: Sand doubles', 'Taken down: Bazaar']);
  assert.equal(out.forgotten, 1);
  assert.equal((await db.query('select count(*)::int as n from push_devices where token = $1', [dead]))[0].n, 0, 'the dead phone is gone');
  assert.deepEqual((await db.query("select date::text as d, venue from push_saves where key = 'ev:evt-2'"))[0], { d: '2026-12-14', venue: 'Zilker Park' }, 'the move is remembered');
  got.length = 0;
  await runPush({ db, sender, now: now + 15 * 60_000, zoneOf: () => CT, log: () => {} });
  assert.deepEqual(got, [], 'nothing twice');
});

test('a test run sends one alert to every phone, forgets a dead one, and counts their saves', async () => {
  const db = await freshDb();
  const dead = 'cd'.repeat(32);
  await registerDevice(db, pushRequest({ token: TOKEN, saved: [saved()] }));
  await registerDevice(db, pushRequest({ token: dead, saved: [] }));
  const got = [];
  const sender = { send: async (t, m) => { got.push([t, m]); return t === dead ? { ok: false, gone: true, status: 410, reason: 'Unregistered' } : { ok: true }; } };
  const out = await runTest({ db, sender, log: () => {} });
  assert.deepEqual(out, { phones: 2, sent: 1, failed: 0, forgotten: 1, saves: 1 });
  assert.deepEqual(got.map(([, m]) => m), [TEST_MESSAGE, TEST_MESSAGE]);
  assert.match(TEST_MESSAGE.open, /^[\w=&%.:-]+$/, 'a tap opens a plain Skelly page (tapTarget)');
  assert.equal((await db.query('select count(*)::int as n from push_devices'))[0].n, 1);
});

test('/api/push stores a phone, replaces its saved list, and forgets it on DELETE', async () => {
  const db = await freshDb();
  const handler = createHandler({ db });
  const call = (method, body) => new Promise((resolve, reject) => {
    const server = createServer((req, res) => handler(req, res));
    server.listen(0, '127.0.0.1', () => {
      const data = typeof body === 'string' ? body : JSON.stringify(body);
      const req = request({ host: '127.0.0.1', port: server.address().port, path: '/api/push', method, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } }, (res) => { res.resume(); res.on('end', () => { server.close(); resolve(res.statusCode); }); });
      req.on('error', reject); req.end(data);
    });
  });
  assert.equal(await call('GET', ''), 405);
  assert.equal(await call('POST', '{bad'), 400);
  assert.equal(await call('POST', { token: 'x' }), 400);
  assert.equal(await call('POST', { token: TOKEN, saved: [saved(), saved({ key: 'ev:evt-2', id: 'evt-2' })] }), 204);
  assert.equal(await call('POST', { token: TOKEN, remindMinutes: 120, saved: [saved()] }), 204);
  assert.deepEqual(await db.query('select key from push_saves'), [{ key: 'ev:evt-1' }]);
  assert.equal((await db.query('select remind_minutes from push_devices'))[0].remind_minutes, 120);
  assert.equal(await call('DELETE', { token: 'x' }), 400);
  assert.equal(await call('DELETE', { token: TOKEN }), 204);
  assert.equal((await db.query('select count(*)::int as n from push_saves'))[0].n, 0);
  assert.equal(await createHandler({ db: null })({ method: 'POST', body: { token: TOKEN }, headers: {} }, { setHeader() {}, end() {}, set statusCode(v) { this.s = v; } }), undefined);
});

test('the APNs client signs, sends the payload, and reports a dead token', async () => {
  const key = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  assert.equal(apnsToken({ key, keyId: 'K', teamId: 'T' }).split('.').length, 3);
  const seen = [];
  const server = http2.createServer();
  server.on('stream', (stream, headers) => {
    let body = ''; stream.on('data', (c) => { body += c; });
    stream.on('end', () => {
      seen.push({ path: headers[':path'], topic: headers['apns-topic'], auth: headers.authorization, body: JSON.parse(body) });
      if (headers[':path'].endsWith('dead')) { stream.respond({ ':status': 410 }); stream.end(JSON.stringify({ reason: 'Unregistered' })); }
      else { stream.respond({ ':status': 200 }); stream.end(); }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const sender = apnsSender({ key, keyId: 'K', teamId: 'T', host: `http://127.0.0.1:${server.address().port}` });
  assert.deepEqual(await sender.send('live', { title: 'Hi', body: 'There', open: 'region=austin' }), { ok: true });
  const r = await sender.send('dead', { title: 'Hi', body: 'There', open: '' });
  assert.equal(r.gone, true);
  sender.close(); server.close();
  assert.equal(seen[0].topic, 'com.skellyevents.skelly');
  assert.match(seen[0].auth, /^bearer /);
  assert.deepEqual(seen[0].body, { aps: { alert: { title: 'Hi', body: 'There' }, sound: 'default' }, open: 'region=austin' });
});
