// Push notifications (#376): what a phone registers, when a reminder is due, what counts as moved
// or cancelled, the sender's run on a real schema (PGlite) and the APNs client against a fake Apple.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http2 from 'node:http2';
import { createServer, request } from 'node:http';
import { generateKeyPairSync } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { wrapPglite, migrate } from '../lib/db.js';
import { pushRequest, zonedInstant, reminderFor, changeFor, openQuery, clock, otherPlace, registerDevice } from '../lib/push.js';
import { runPush, runTest, TEST_MESSAGE } from '../lib/push-job.js';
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
  assert.match(reminderFor({ ...row, remind_minutes: 1440 }, { now: Date.parse('2026-12-11T18:10:00Z'), timeZone: CT }).body, /Tomorrow\./);
});

test('an event without a start time is reminded that morning, or the morning before', () => {
  const row = { ...pushRequest({ token: TOKEN, saved: [saved({ start: null })] }).saves[0], remind_minutes: 60 };
  const at = (iso, r = row) => reminderFor(r, { now: Date.parse(iso), timeZone: CT });
  assert.equal(at('2026-12-12T14:59:00Z'), null, 'before 9 AM');
  assert.equal(at('2026-12-12T15:05:00Z').body, 'Today at Republic Square. No start time listed, so check before you go.');
  assert.equal(at('2026-12-12T15:31:00Z'), null);
  assert.match(at('2026-12-11T15:05:00Z', { ...row, remind_minutes: 1440 }).body, /^Tomorrow at Republic Square\./);
});

/** Every reminder a saved event gets when the job runs each 15 minutes from one day to another. */
function allReminders(row, state, from, to) {
  const got = [];
  for (let now = Date.parse(from); now < Date.parse(to); now += 15 * 60_000) {
    const m = reminderFor(row, { now, timeZone: CT, state, reminded: got.map((g) => g.slice(9)) });
    if (m) got.push(m.what);
  }
  return got;
}

test('a run over several days is reminded on the first day still ahead, and on its last day', () => {
  const row = { ...pushRequest({ token: TOKEN, saved: [saved({ date: '2026-11-21' })] }).saves[0], remind_minutes: 60 };
  const run = { date: '2026-11-21', end_date: '2026-12-24', start_time: '10:00', venue: 'Palmer' };
  // Saved on Dec 12, three weeks after it opened: it used to get no reminder at all.
  assert.deepEqual(allReminders(row, run, '2026-12-12T20:00:00Z', '2026-12-30T00:00:00Z'), ['reminder:2026-12-13', 'reminder:2026-12-24']);
  const last = reminderFor(row, { now: Date.parse('2026-12-24T15:05:00Z'), timeZone: CT, state: run, reminded: ['2026-12-13'] });
  assert.equal(last.body, 'Last day. Starts at 10 AM at Palmer. 1 hour to go.');
  // Listed days only: never on a day it isn't on.
  const listed = { ...run, date: '2026-11-28', end_date: '2026-12-19', dates: ['2026-11-28', '2026-12-05', '2026-12-12', '2026-12-19'] };
  assert.deepEqual(allReminders(row, listed, '2026-12-01T00:00:00Z', '2026-12-30T00:00:00Z'), ['reminder:2026-12-05', 'reminder:2026-12-19']);
  // A weekend gets one, not one a day.
  const weekend = { ...run, date: '2026-12-11', end_date: '2026-12-13' };
  assert.deepEqual(allReminders({ ...row, date: '2026-12-11' }, weekend, '2026-12-01T00:00:00Z', '2026-12-30T00:00:00Z'), ['reminder:2026-12-11']);
});

test('a moved event is reminded at its new time, even if the old day was reminded; a called-off one never', () => {
  const row = { ...pushRequest({ token: TOKEN, saved: [saved()] }).saves[0], remind_minutes: 60 };
  const moved = { date: '2026-12-14', start_time: '18:00', venue: 'Republic Square' };
  assert.deepEqual(allReminders(row, moved, '2026-12-11T00:00:00Z', '2026-12-20T00:00:00Z'), ['reminder:2026-12-14']);
  assert.ok(reminderFor(row, { now: Date.parse('2026-12-14T23:05:00Z'), timeZone: CT, state: moved, reminded: ['2026-12-12'] }));
  assert.deepEqual(allReminders(row, { ...moved, callOff: 'cancelled' }, '2026-12-11T00:00:00Z', '2026-12-20T00:00:00Z'), []);
});

test('moved, cancelled and taken down; an unknown lookup or no change says nothing', () => {
  const row = { kind: 'event', item_id: 'evt-1', region: 'austin', title: 'Peppermint', venue: 'COTALAND', date: '2026-12-12', start_time: '17:00' };
  const at = { now: Date.parse('2026-12-11T18:00:00Z'), timeZone: CT };
  const same = { date: '2026-12-12', start_time: '17:00', venue: 'COTALAND' };
  const change = (extra, when = at) => changeFor(row, extra && { ...same, ...extra }, when);
  assert.equal(change(null), null);
  assert.equal(change({ venue: 'Cotaland, Del Valle' }), null);
  const moved = change({ date: '2026-12-13' });
  assert.equal(moved.title, 'Moved: Peppermint');
  assert.equal(moved.body, 'Now Sun, Dec 13. Same place.');
  assert.equal(change({ start_time: '18:30', venue: 'Zilker Park' }).body, 'Now 6:30 PM at Zilker Park.');
  assert.equal(change({ venue: 'Zilker Park' }).body, 'Now at Zilker Park.');
  assert.match(change({ callOff: 'cancelled' }).title, /^Cancelled/);
  assert.equal(change({ callOff: 'postponed' }).title, 'Postponed: Peppermint');
  assert.match(change({ gone: true }).body, /may be cancelled/);
  assert.equal(openQuery(row), 'region=austin&view=events&event=evt-1');
  assert.equal(openQuery(row, 'evt-9'), 'region=austin&view=events&event=evt-9');
  assert.equal(openQuery({ ...row, kind: 'session' }), 'region=austin&view=openplay&day=2026-12-12');
});

test('nothing is called moved or taken down once the saved day has begun, or when its days only grew', () => {
  const row = { kind: 'event', item_id: 'evt-1', region: 'austin', title: 'Night Market', venue: 'Mueller', date: '2026-12-12', start_time: '17:00' };
  const same = { date: '2026-12-12', start_time: '17:00', venue: 'Mueller' };
  for (const iso of ['2026-12-12T23:05:00Z', '2026-12-13T15:00:00Z']) {
    const at = { now: Date.parse(iso), timeZone: CT };
    assert.equal(changeFor(row, { ...same, gone: true }, at), null, 'a feed drops what is over');
    assert.equal(changeFor(row, { ...same, date: '2026-12-19' }, at), null, 'a weekly market shows its next week');
    assert.equal(changeFor(row, { ...same, callOff: 'cancelled' }, at), null);
  }
  const before = { now: Date.parse('2026-12-10T18:00:00Z'), timeZone: CT };
  assert.equal(changeFor(row, { ...same, date: '2026-12-05', end_date: '2026-12-19', dates: ['2026-12-05', '2026-12-12', '2026-12-19'] }, before), null, 'still on that day');
  assert.equal(changeFor(row, { ...same, date: '2026-12-05' }, before), null, 'a date already over is a misread');
  const run = { ...same, date: '2026-12-12', end_date: '2026-12-30', callOff: 'cancelled' };
  assert.match(changeFor(row, run, { now: Date.parse('2026-12-20T18:00:00Z'), timeZone: CT }).title, /^Cancelled/, 'the rest of a run can still be called off');
});

test('a place written another way is not a move (pairs from the December 2026 feeds)', () => {
  for (const [a, b] of [
    ['Whisper Valley Discovery Center, 9400 Petrichor Blvd, Manor', 'Whisper Valley: 9400 Petrichor Blvd'],
    ['The Market Theater, 1428 Post Alley', 'Unexpected Productions Market Theater, 1428 Post Alley'],
    ['Pegasus Lawn at Omni Dallas Hotel', 'Omni Dallas Hotel, 555 S Lamar St'],
    ['North Star Amenities Center', '1900 S Ewing Ave'], ['Burnett Park', null], [null, 'Burnett Park'],
  ]) assert.equal(otherPlace(a, b), false, `${a} / ${b}`);
  assert.equal(otherPlace('Oak Point Park and Nature Preserve, 5901 Los Rios Boulevard', 'Red Tail Pavilion, 2801 East Spring Creek Parkway'), true);
  assert.equal(otherPlace('Harwood Park, 408 S Harwood St', 'Main Street Garden Park, 1902 Main St'), true);
});

async function freshDb() {
  const db = wrapPglite(new PGlite());
  await migrate(db, { log: () => {} });
  return db;
}
const event = (db, id, { title = id, date = '2026-12-12', end = null, dates = null, start = '12:00', venue = 'Republic Square', url = `https://example.com/${id}`, removed = null, seen = '2026-12-01T00:00:00Z', first = seen, callOff = null } = {}) => db.query(
  `insert into events (id, category, title, venue, start_date, end_date, start_time, source_url, data, attributes, first_seen_at, last_seen_at, updated_at, removed_at)
   values ($1, 'popup', $2, $3, $4, $5, $6, $7, $8::text::jsonb, $9::text::jsonb, $10, $11, now(), $12)`,
  [id, title, venue, date, end, start, url, JSON.stringify(dates ? { dates } : {}), JSON.stringify(callOff ? { callOff } : {}), first, seen, removed]);

test('a run sends each due thing once, follows a move, and forgets a dead phone', async () => {
  const db = await freshDb();
  const now = Date.parse('2026-12-12T17:05:00Z');
  const ago = (h) => new Date(now - h * 3_600_000).toISOString();
  await event(db, 'evt-1');
  await event(db, 'evt-2', { date: '2026-12-14', venue: 'Zilker Park' });
  await event(db, 'evt-3', { date: '2026-12-15', removed: ago(30), callOff: 'cancelled' });
  await event(db, 'evt-4', { date: '2026-12-16', removed: ago(30) }); // off the listing page: says nothing
  await event(db, 'evt-5', { title: 'Cirque', date: '2026-12-21', removed: ago(30), seen: ago(54), url: 'https://example.com/cirque' });
  await event(db, 'evt-5b', { title: 'Cirque', date: '2026-12-23', first: ago(30), url: 'https://example.com/cirque' });
  await event(db, 'evt-6', { title: 'Carol', date: '2026-12-22', removed: ago(30), seen: ago(54), url: 'https://example.com/carol' });
  await event(db, 'evt-6b', { title: 'Carol', date: '2026-12-23', url: 'https://example.com/carol' }); // another night, there all along
  await event(db, 'evt-7', { date: '2026-11-20', end: '2026-12-12' });
  const dead = 'cd'.repeat(32);
  await registerDevice(db, pushRequest({ token: TOKEN, saved: [
    saved(), saved({ key: 'ev:evt-2', id: 'evt-2', title: 'Sand doubles', date: '2026-12-13', venue: 'ATX Beach' }),
    saved({ key: 'ev:evt-3', id: 'evt-3', title: 'Bazaar', date: '2026-12-15' }), saved({ key: 'ev:evt-4', id: 'evt-4', title: 'Lights', date: '2026-12-16' }),
    saved({ key: 'ev:evt-5', id: 'evt-5', title: 'Cirque', date: '2026-12-21' }), saved({ key: 'ev:evt-6', id: 'evt-6', title: 'Carol', date: '2026-12-22' }),
    saved({ key: 'ev:evt-7', id: 'evt-7', title: 'Long run', date: '2026-11-20' }),
  ] }));
  await registerDevice(db, pushRequest({ token: dead, saved: [saved()] }));
  const got = [];
  const sender = { send: async (t, m) => { got.push([t, m.title, m.open]); return t === dead ? { ok: false, gone: true, status: 410, reason: 'Unregistered' } : { ok: true }; } };
  const run = (at) => runPush({ db, sender, now: at, zoneOf: () => CT, log: () => {} });
  const out = await run(now);
  const mine = got.filter(([t]) => t === TOKEN);
  assert.deepEqual(mine.map(([, m]) => m).sort(), ['Cancelled: Bazaar', 'Holiday Market', 'Long run', 'Moved: Cirque', 'Moved: Sand doubles']);
  assert.match(mine.find(([, m]) => m === 'Moved: Cirque')[2], /event=evt-5b$/, 'a tap opens the event under its new id');
  assert.deepEqual([out.reminders, out.changes, out.forgotten], [2, 3, 1]);
  assert.equal((await db.query('select count(*)::int as n from push_devices where token = $1', [dead]))[0].n, 0, 'the dead phone is gone');
  assert.deepEqual((await db.query("select date::text as d, venue from push_saves where key = 'ev:evt-2'"))[0], { d: '2026-12-14', venue: 'Zilker Park' }, 'the move is remembered');
  got.length = 0;
  await run(now + 15 * 60_000);
  assert.deepEqual(got, [], 'nothing twice');
  // The phone sends its list again, still with the old day: no second alert, and the reminder is for the new day.
  await registerDevice(db, pushRequest({ token: TOKEN, saved: [saved({ key: 'ev:evt-2', id: 'evt-2', title: 'Sand doubles', date: '2026-12-13', venue: 'ATX Beach' })] }));
  await run(Date.parse('2026-12-13T17:05:00Z'));
  assert.deepEqual(got, [], 'no reminder for the day it moved from');
  await run(Date.parse('2026-12-14T17:05:00Z'));
  assert.deepEqual(got.map(([, m]) => m), ['Sand doubles']);
});

test('the morning after, nobody hears that what they went to was taken down', async () => {
  const db = await freshDb();
  await event(db, 'evt-1', { removed: '2026-12-13T06:30:00Z' }); // the feed drops past events each night
  await registerDevice(db, pushRequest({ token: TOKEN, saved: [saved()] }));
  const got = [];
  const sender = { send: async (t, m) => { got.push(m.title); return { ok: true }; } };
  for (let h = 0; h < 24; h++) await runPush({ db, sender, now: Date.parse('2026-12-13T06:45:00Z') + h * 3_600_000, zoneOf: () => CT, log: () => {} });
  assert.deepEqual(got, []);
});

test('a registration that fails halfway keeps the last saved list', async () => {
  const db = await freshDb();
  await registerDevice(db, pushRequest({ token: TOKEN, saved: [saved()] }));
  await assert.rejects(registerDevice(db, { ...pushRequest({ token: TOKEN, saved: [] }), saves: [{ key: 'x', kind: 'event', item_id: 'x', title: 'x', date: '2026-02-31' }] }));
  assert.deepEqual(await db.query('select key from push_saves'), [{ key: 'ev:evt-1' }]);
  assert.deepEqual(pushRequest({ token: TOKEN, saved: [saved({ date: '2026-02-31' }), saved({ date: '2026-13-01' })] }).saves, [], 'an impossible day never reaches the database');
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
