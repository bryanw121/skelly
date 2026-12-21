// Picked for you (#416): after the reminders, every 15 minutes (scripts/push-send.mjs). For each
// phone that asked, the best new event that fits what it saves, at most MAX_A_WEEK in any seven days
// and never two within a day. The rules for what fits are in lib/picks.js.
import { factsOf, fit, daysOn, whyLine, isTopic } from './picks.js';
import { clock, dayIn, forgetDevice, openQuery, zonedInstant } from './push.js';

export const MAX_A_WEEK = 2; // Bryan, Dec 21 2026
export const APART_HOURS = 20;
/** Quiet hours, local time in the event's city. */
export const QUIET = { from: 21, to: 8 };
/** New: first seen within this many days, so a pick that waits for the morning or the week still counts. */
export const NEW_DAYS = 3;
/** Too late to go: an event starting sooner than this isn't sent. */
export const NOTICE_HOURS = 2;

const HOUR = 3_600_000, WEEK = 7 * 24 * HOUR;
const json = (v) => JSON.stringify([...new Set(v)]);
const IN = (n) => `in (select jsonb_array_elements_text($${n}::text::jsonb))`;
const same = (t) => (t ?? '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 120);
const dayWord = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

export function isQuiet(now, timeZone) {
  const h = Number(new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(now));
  return h >= QUIET.from || h < QUIET.to;
}

/** The first day someone could still go, or null. Without a start time, today may already be over. */
export function nextDay(ev, now, timeZone) {
  const today = dayIn(now, timeZone);
  return daysOn(ev, today).find((d) => d > today || (ev.startTime && zonedInstant(d, ev.startTime, timeZone) >= now + NOTICE_HOURS * HOUR)) ?? null;
}

/** The alert for a pick. `got`: the traits it fits. */
export function pickMessage(ev, got, day) {
  const free = got.some((t) => t.id === 'free');
  const when = `${dayWord(day)}${ev.startTime ? `, ${clock(ev.startTime)}` : ''}`;
  return {
    title: `New: ${ev.title}`,
    body: `${[when, ev.venue?.split(',')[0].trim(), free ? 'Free' : ''].filter(Boolean).join(' · ')}. ${whyLine(got)}.`,
    open: `${openQuery({ kind: 'event', item_id: ev.id, region: ev.region })}&pick=1`,
  };
}

/** The best of the new events for one phone, or null. skip: titles it saved or was sent. */
export function bestPick(phone, events, { now, zoneOf, skip = new Set() }) {
  let best = null;
  for (const { ev, seen } of events) {
    if (!phone.regions.includes(ev.region) || seen < phone.since || skip.has(same(ev.title))) continue;
    const zone = zoneOf(ev.region);
    if (phone.quiet && isQuiet(now, zone)) continue;
    const day = nextDay(ev, now, zone);
    const f = day && fit(phone.traits, factsOf(ev, day));
    if (f && (!best || f.score > best.score || (f.score === best.score && day < best.day))) best = { ev, day, ...f };
  }
  return best;
}

/** One run. Returns counts; `waiting` when the table isn't there yet (the refresh runs migrations). */
export async function runPicks({ db, sender, now = Date.now(), zoneOf, log = console.log }) {
  const out = { phones: 0, sent: 0, failed: 0, forgotten: 0, waiting: false };
  const [{ ready }] = await db.query("select to_regclass('push_picks') is not null as ready");
  if (!ready) return { ...out, waiting: true };
  // Off or "Forget my picks": what it was sent goes too, once it no longer counts for the week.
  await db.query("delete from push_sent s where what like 'pick:%' and sent_at < $1::text::timestamptz and not exists (select 1 from push_picks p where p.token = s.token)", [new Date(now - WEEK).toISOString()]);
  const phones = (await db.query('select token, traits, regions, quiet, since from push_picks')).map((p) => ({ ...p, since: new Date(p.since).getTime() }));
  out.phones = phones.length;
  if (!phones.length) return out;
  const tokens = json(phones.map((p) => p.token));
  const sent = await db.query(`select token, what, sent_at from push_sent where what like 'pick:%' and token ${IN(1)}`, [tokens]);
  const due = phones.filter((p) => {
    const ages = sent.filter((s) => s.token === p.token).map((s) => now - new Date(s.sent_at).getTime());
    return p.traits.some((t) => isTopic(t.id)) && ages.filter((a) => a < WEEK).length < MAX_A_WEEK && ages.every((a) => a >= APART_HOURS * HOUR)
      && p.regions.some((r) => !p.quiet || !isQuiet(now, zoneOf(r)));
  });
  if (!due.length) return out;
  // New means its title is new to its city: a source that changes an event's date, or lists each
  // date of a show, gives it a new id every time (about 180 new ids a day in December 2026).
  const rows = await db.query(
    `select e.id, e.data, e.first_seen_at from events e
      where e.removed_at is null and e.attributes->>'callOff' is null and e.first_seen_at >= $1::text::timestamptz
        and e.data->>'region' ${IN(2)}
        and not exists (select 1 from events o where lower(o.title) = lower(e.title) and o.data->>'region' = e.data->>'region' and o.first_seen_at < e.first_seen_at and o.first_seen_at > e.first_seen_at - interval '90 days')
      order by e.id`,
    [new Date(now - NEW_DAYS * 24 * HOUR).toISOString(), json(due.flatMap((p) => p.regions))]);
  const events = rows.map((r) => ({ ev: { ...r.data, id: r.id }, seen: new Date(r.first_seen_at).getTime() }));
  const saves = await db.query(`select token, title from push_saves where token ${IN(1)}`, [tokens]);
  for (const p of due) {
    const skip = new Set([...saves.filter((s) => s.token === p.token).map((s) => same(s.title)), ...sent.filter((s) => s.token === p.token).map((s) => s.what.slice(5))]);
    const best = bestPick(p, events, { now, zoneOf, skip });
    if (!best) continue;
    const res = await sender.send(p.token, pickMessage(best.ev, best.traits, best.day));
    if (res.gone) { await forgetDevice(db, p.token); out.forgotten++; continue; }
    if (!res.ok) { out.failed++; log(`picks: ${res.status} ${res.reason}`); continue; }
    await db.query('insert into push_sent (token, key, what, sent_at) values ($1, $2, $3, $4::text::timestamptz) on conflict do nothing', [p.token, `ev:${best.ev.id}`, `pick:${same(best.ev.title)}`, new Date(now).toISOString()]);
    out.sent++;
  }
  return out;
}
