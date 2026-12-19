// The push sender's run (#376), every 15 minutes (.github/workflows/push.yml →
// scripts/push-send.mjs): reminders that are due, and an alert for each saved item that was
// moved or called off since it was saved. Each is sent once (push_sent); a dead token forgets its
// phone. The rules are in lib/push.js; this reads and writes the database around them.
import { reminderFor, changeFor, openQuery, forgetDevice } from './push.js';

/** A removal must be this old before it counts: a source that misses one run brings it back. */
export const GONE_AFTER_HOURS = 6;
const iso = (d) => (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10));
const json = (v) => JSON.stringify([...new Set(v)]);
const IN = (n) => `in (select jsonb_array_elements_text($${n}::text::jsonb))`; // lists travel as one JSON text (lib/db.js)

const EVENT = `id, title, source_url, start_date::text as date, end_date::text as end_date, start_time, venue, removed_at,
  attributes->>'callOff' as call_off, data->'dates' as dates, first_seen_at,
  least(last_seen_at, coalesce((data->>'unconfirmedSince')::timestamptz, last_seen_at)) as confirmed_at`;
const eventState = (e) => ({ id: e.id, callOff: e.call_off, date: e.date, end_date: e.end_date, dates: e.dates, start_time: e.start_time, venue: e.venue });

/**
 * What the database has now for each saved item, by push_saves key (missing: unknown).
 *
 * An event that left the feed is NOT reported as taken down: most events come from ranked listing
 * pages that show what's popular, and in ten days of December 2026 243 events dropped off before
 * their day with nothing wrong. Only the organizer's or source's own word counts (attributes.callOff, from
 * the tombstones: lib/hedging.js, lib/events.js). A source that changes an event's date gives it a
 * new id, so a dropped event is looked up again: the same page and title, listed since it went.
 */
export async function currentState(db, rows, { now }) {
  const out = new Map();
  const events = rows.filter((r) => r.kind === 'event'), sessions = rows.filter((r) => r.kind === 'session');
  if (events.length) {
    const evs = await db.query(`select ${EVENT} from events where id ${IN(1)}`, [json(events.map((r) => r.item_id))]);
    const byId = new Map(evs.map((e) => [e.id, e]));
    const dropped = evs.filter((e) => e.removed_at && !e.call_off);
    const live = dropped.length ? await db.query(`select ${EVENT} from events where removed_at is null and source_url ${IN(1)}`, [json(dropped.map((e) => e.source_url))]) : [];
    for (const r of events) {
      const e = byId.get(r.item_id);
      if (!e) continue;
      const again = e.removed_at && !e.call_off ? live.filter((x) => x.source_url === e.source_url && x.title.trim().toLowerCase() === e.title.trim().toLowerCase() && new Date(x.first_seen_at) >= new Date(e.confirmed_at)) : [];
      out.set(r.key, eventState(again.length === 1 ? again[0] : e)); // several: a show with many dates, not a move
    }
  }
  if (sessions.length) {
    const goneBefore = new Date(now - GONE_AFTER_HOURS * 3_600_000).toISOString();
    const ids = json(sessions.map((r) => r.item_id));
    const ss = await db.query(`select id, canceled, removed_at, start_time, venue from sessions where id ${IN(1)}`, [ids]);
    const occ = await db.query(`select session_id, local_date::text as date, canceled from occurrences where session_id ${IN(1)}`, [ids]);
    const byId = new Map(ss.map((s) => [s.id, s]));
    const occOn = new Map(occ.map((o) => [`${o.session_id}|${o.date}`, o]));
    for (const r of sessions) {
      const s = byId.get(r.item_id);
      if (!s) continue;
      const o = occOn.get(`${r.item_id}|${iso(r.date)}`);
      out.set(r.key, { id: s.id, gone: !!s.removed_at && new Date(s.removed_at).toISOString() < goneBefore, callOff: s.canceled || o?.canceled ? 'cancelled' : null, date: iso(r.date), start_time: s.start_time, venue: s.venue });
    }
  }
  return out;
}

// A saved item still counts while its event runs, not only on the day it was saved for.
const RUNNING = `exists (select 1 from events e where s.kind = 'event' and e.id = s.item_id and coalesce(e.end_date, e.start_date) >= $1::text::date)`;

/** One run. Returns counts. */
export async function runPush({ db, sender, now = Date.now(), zoneOf, log = console.log }) {
  const since = new Date(now - 86_400_000).toISOString().slice(0, 10); // a day back: every zone's today
  const rows = await db.query(
    `select s.*, s.date::text as date, d.remind, d.remind_minutes, d.changes
       from push_saves s join push_devices d using (token)
      where s.date >= $1::text::date or ${RUNNING}`, [since]);
  const sent = await db.query(`select token, key, what from push_sent where token ${IN(1)}`, [json(rows.map((r) => r.token))]);
  const sentFor = new Map();
  for (const p of sent) { const k = `${p.token}|${p.key}`; sentFor.set(k, [...(sentFor.get(k) ?? []), p.what]); }
  const states = await currentState(db, rows, { now });
  const out = { reminders: 0, changes: 0, failed: 0, forgotten: 0 };
  const dead = new Set();

  for (const r of rows) {
    if (dead.has(r.token)) continue;
    const state = states.get(r.key) ?? null;
    const already = sentFor.get(`${r.token}|${r.key}`) ?? [];
    const at = { now, timeZone: zoneOf(r.region) };
    const msgs = [];
    const c = r.changes ? changeFor(r, state, at) : null;
    if (c && !already.includes(c.what)) msgs.push(c);
    if (r.remind && !state?.gone) {
      const m = reminderFor(r, { ...at, state, reminded: already.filter((w) => w.startsWith('reminder:')).map((w) => w.slice(9)) });
      if (m) msgs.push(m);
    }
    for (const m of msgs) {
      const res = await sender.send(r.token, { title: m.title, body: m.body, open: openQuery({ ...r, ...m.update }, state?.id) });
      if (res.gone) { dead.add(r.token); await forgetDevice(db, r.token); out.forgotten++; break; }
      if (!res.ok) { out.failed++; log(`push: ${res.status} ${res.reason}`); continue; }
      await db.query('insert into push_sent (token, key, what) values ($1, $2, $3) on conflict do nothing', [r.token, r.key, m.what]);
      if (m.update) await db.query('update push_saves set date = $3::text::date, start_time = $4, venue = $5 where token = $1 and key = $2', [r.token, r.key, m.update.date, m.update.start_time, m.update.venue]);
      out[m.what.startsWith('reminder:') ? 'reminders' : 'changes']++;
    }
  }
  // Housekeeping: what's over, and what was sent long ago.
  await db.query(`delete from push_saves s where s.date < $1::text::date - 1 and not ${RUNNING}`, [since]);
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
