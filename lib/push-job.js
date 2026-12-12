// The push sender's run (#376), every 15 minutes (.github/workflows/push.yml →
// scripts/push-send.mjs): reminders that are due, and an alert for each saved item that was
// moved or cancelled since it was saved. Each is sent once (push_sent); a dead token forgets its
// phone. The rules are in lib/push.js; this reads and writes the database around them.
import { reminderFor, changeFor, openQuery, forgetDevice } from './push.js';

/** A removal must be this old before it counts: a source that misses one run brings it back. */
export const GONE_AFTER_HOURS = 6;
const iso = (d) => (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10));

/** What the database has now for each saved item, by push_saves key (missing: unknown). */
export async function currentState(db, rows, { now }) {
  const out = new Map();
  const goneBefore = new Date(now - GONE_AFTER_HOURS * 3_600_000).toISOString();
  const evIds = [...new Set(rows.filter((r) => r.kind === 'event').map((r) => r.item_id))];
  if (evIds.length) {
    const evs = await db.query('select id, start_date::text as date, start_time, venue, removed_at from events where id = any($1)', [evIds]);
    const byId = new Map(evs.map((e) => [e.id, e]));
    for (const r of rows.filter((x) => x.kind === 'event')) {
      const e = byId.get(r.item_id);
      if (e) out.set(r.key, { gone: !!e.removed_at && new Date(e.removed_at).toISOString() < goneBefore, canceled: false, date: e.date, start_time: e.start_time, venue: e.venue });
    }
  }
  const ssIds = [...new Set(rows.filter((r) => r.kind === 'session').map((r) => r.item_id))];
  if (ssIds.length) {
    const ss = await db.query('select id, canceled, removed_at, start_time, venue from sessions where id = any($1)', [ssIds]);
    const occ = await db.query('select session_id, local_date::text as date, canceled from occurrences where session_id = any($1)', [ssIds]);
    const byId = new Map(ss.map((s) => [s.id, s]));
    const occOn = new Map(occ.map((o) => [`${o.session_id}|${o.date}`, o]));
    for (const r of rows.filter((x) => x.kind === 'session')) {
      const s = byId.get(r.item_id);
      if (!s) continue;
      const o = occOn.get(`${r.item_id}|${iso(r.date)}`);
      out.set(r.key, { gone: !!s.removed_at && new Date(s.removed_at).toISOString() < goneBefore, canceled: !!s.canceled || !!o?.canceled, date: iso(r.date), start_time: s.start_time, venue: s.venue });
    }
  }
  return out;
}

/** One run. Returns counts. */
export async function runPush({ db, sender, now = Date.now(), zoneOf, log = console.log }) {
  const today = new Date(now - 86_400_000).toISOString().slice(0, 10); // a day back: every zone's today
  const rows = await db.query(
    `select s.*, s.date::text as date, d.remind, d.remind_minutes, d.changes,
            exists (select 1 from push_sent p where p.token = s.token and p.key = s.key and p.what = 'reminder') as reminded
       from push_saves s join push_devices d using (token)
      where s.date >= $1::date`, [today]);
  const sent = await db.query('select token, key, what from push_sent where token = any($1)', [[...new Set(rows.map((r) => r.token))]]);
  const already = new Set(sent.map((p) => `${p.token}|${p.key}|${p.what}`));
  const state = await currentState(db, rows.filter((r) => r.changes), { now });
  const out = { reminders: 0, changes: 0, failed: 0, forgotten: 0 };
  const dead = new Set();

  for (const r of rows) {
    if (dead.has(r.token)) continue;
    const msgs = [];
    if (r.changes) {
      const c = changeFor(r, state.get(r.key));
      if (c && !already.has(`${r.token}|${r.key}|${c.what}`)) msgs.push(c);
    }
    if (r.remind && !r.reminded && !msgs.some((m) => m.what === 'cancelled')) {
      const m = reminderFor(r, { now, timeZone: zoneOf(r.region) });
      if (m) msgs.push(m);
    }
    for (const m of msgs) {
      const res = await sender.send(r.token, { title: m.title, body: m.body, open: openQuery(r) });
      if (res.gone) { dead.add(r.token); await forgetDevice(db, r.token); out.forgotten++; break; }
      if (!res.ok) { out.failed++; log(`push: ${res.status} ${res.reason}`); continue; }
      await db.query('insert into push_sent (token, key, what) values ($1, $2, $3) on conflict do nothing', [r.token, r.key, m.what]);
      if (m.update) await db.query('update push_saves set date = $3, start_time = $4, venue = $5 where token = $1 and key = $2', [r.token, r.key, m.update.date, m.update.start_time, m.update.venue]);
      out[m.what === 'reminder' ? 'reminders' : 'changes']++;
    }
  }
  // Housekeeping: what's over, and what was sent long ago.
  await db.query("delete from push_saves where date < ($1::date - 2)", [today]);
  await db.query("delete from push_sent where sent_at < now() - interval '60 days'");
  return out;
}

/** The test alert (Run workflow → Push notifications → test): proves the key, Apple and the phone end to end. */
export const TEST_MESSAGE = { title: 'Skelly notifications work', body: 'This is a test. Reminders for what you save will come like this.', open: 'view=events' };

/**
 * Send TEST_MESSAGE to every registered phone once (Dec 12 2026: Bryan had had none and couldn't
 * tell whether push worked). A dead token forgets its phone, as in a normal run. Returns counts,
 * plus how many saved items the phones have, since a phone with none is never sent anything.
 */
export async function runTest({ db, sender, log = console.log }) {
  const devices = await db.query('select token, (select count(*)::int from push_saves s where s.token = d.token) as saves from push_devices d');
  const out = { phones: devices.length, sent: 0, failed: 0, forgotten: 0, saves: devices.reduce((n, d) => n + d.saves, 0) };
  for (const d of devices) {
    const res = await sender.send(d.token, TEST_MESSAGE);
    if (res.gone) { await forgetDevice(db, d.token); out.forgotten++; continue; }
    if (!res.ok) { out.failed++; log(`push test: ${res.status} ${res.reason}`); continue; }
    out.sent++;
  }
  return out;
}
