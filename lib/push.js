// Push notifications (#376): what a phone registers (POST /api/push) and what the sender
// (scripts/push-send.mjs) decides to send. The rules are pure and tested in test/push.test.mjs;
// the database calls are small and come last.

import { isTrait } from './picks.js';

export const MAX_SAVES = 200; // web/saved.js keeps at most 200
export const REMIND_CHOICES = [30, 60, 120, 1440]; // minutes, as the Saved → Notifications picker offers
/** How long after its time a reminder may still go out (the job runs every 15 minutes). */
export const REMIND_WINDOW_MIN = 30;

const REGION = /^[a-z0-9-]{1,40}$/;
/** What the phone says it likes (#416, web/picks-rules.ts) → a push_picks row, or null when picks are off. */
export function picksRow(p) {
  if (p?.on !== true) return null;
  const ids = new Set(), traits = [];
  for (const t of Array.isArray(p.traits) ? p.traits.slice(0, 40) : []) {
    if (!isTrait(t?.id) || ids.has(t.id)) continue;
    if (t.id === 'near' && !(Math.abs(t.lat) <= 90 && Math.abs(t.lng) <= 180)) continue;
    ids.add(t.id);
    traits.push(t.id === 'near' ? { id: t.id, label: str(t.label, 60), lat: Number(t.lat), lng: Number(t.lng) } : { id: t.id });
  }
  const regions = [...new Set((Array.isArray(p.regions) ? p.regions : []).filter((r) => typeof r === 'string' && REGION.test(r)))].slice(0, 5);
  return { traits, regions, quiet: p.quiet !== false };
}

const TOKEN = /^[0-9a-f]{64,200}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar day: one impossible date would fail the whole registration in the database. */
const isDay = (d) => { const t = DATE.test(d) ? Date.parse(`${d}T00:00:00Z`) : NaN; return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d; };
const TIME = /^\d{2}:\d{2}$/;
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** A device token, or null. */
export const pushToken = (v) => (typeof v === 'string' && TOKEN.test(v.trim()) ? v.trim().toLowerCase() : null);

/** One saved item (web/saved.js shape) → a push_saves row, or null if it isn't one. */
export function saveRow(x) {
  if (!x || typeof x !== 'object') return null;
  const kind = x.kind === 'session' ? 'session' : x.kind === 'event' ? 'event' : null;
  const key = str(x.key, 300), id = str(x.id, 200), title = str(x.title, 200), date = str(x.date, 10);
  if (!kind || !key || !id || !title || !isDay(date)) return null;
  const start = typeof x.start === 'string' && TIME.test(x.start) ? x.start : null;
  return { key, kind, item_id: id, region: str(x.region, 40) || null, title, venue: str(x.venue, 200) || null, date, start_time: start };
}

/**
 * A request body → what to store, or an error message.
 * { token, remind?, remindMinutes?, changes?, saved?: SavedItem[], picks?: { on, quiet, regions, traits } }
 */
export function pushRequest(body) {
  const token = pushToken(body?.token);
  if (!token) return { error: 'token' };
  const minutes = Number(body.remindMinutes);
  const saves = [];
  const seen = new Set();
  for (const x of Array.isArray(body.saved) ? body.saved.slice(-MAX_SAVES) : []) {
    const r = saveRow(x);
    if (r && !seen.has(r.key)) { seen.add(r.key); saves.push(r); }
  }
  return {
    token,
    remind: body.remind !== false,
    remindMinutes: REMIND_CHOICES.includes(minutes) ? minutes : 60,
    changes: body.changes !== false,
    saves,
    picks: picksRow(body.picks),
  };
}

/** The instant a local date and 'HH:MM' happen in a time zone (ms). */
export function zonedInstant(date, time, timeZone) {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const offset = (at) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(at).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - at;
  };
  const first = guess - offset(guess);
  return guess - offset(first);
}

/** '17:30' → '5:30 PM'; '12:00' → '12 PM'. */
export function clock(t) {
  const [h, m] = t.split(':').map(Number);
  const hh = h % 12 || 12, ap = h % 24 < 12 ? 'AM' : 'PM';
  return m ? `${hh}:${String(m).padStart(2, '0')} ${ap}` : `${hh} ${ap}`;
}
const lead = (min) => (min >= 1440 ? 'Tomorrow' : min >= 60 ? `${min / 60} hour${min > 60 ? 's' : ''} to go` : `${min} minutes to go`);
const dayWord = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

const DAY_MS = 86_400_000;
const addDays = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const isoDay = (d) => (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10));
/** The day it is in a time zone at an instant. */
export const dayIn = (now, timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
/** When an item without a start time is reminded, local time: that morning (the morning before with "1 day before"). */
export const NO_TIME_REMIND_AT = '09:00';
/** Days between the first reminder of a long run and its last day for the last day to get one too. */
export const LAST_CALL_AFTER_DAYS = 3;

/**
 * What a saved item is now: the row as saved, with what the database says over it.
 * state (lib/push-job.js currentState): { id?, date, end_date?, dates?, start_time, venue, callOff?, gone? } or null.
 */
function itemNow(row, state) {
  const date = isoDay(state?.date ?? row.date);
  const dates = state?.dates?.length ? state.dates : null; // listed days; else every day from date to end_date
  const last = dates ? dates[dates.length - 1] : state?.end_date && isoDay(state.end_date) > date ? isoDay(state.end_date) : date;
  return {
    date, last, start: state?.start_time ?? row.start_time, venue: state?.venue ?? row.venue,
    on: (d) => (dates ? dates.includes(d) : d >= date && d <= last),
    next: (from) => (dates ? dates.find((d) => d >= from) ?? null : from > last ? null : from > date ? from : date),
  };
}

/**
 * A reminder for a saved item, or null when none is due. A long run (a month of lights, a market on
 * four Saturdays) is reminded once, on the first day still ahead, and again on its last day when
 * that is LAST_CALL_AFTER_DAYS or more later. Without a start time it goes out in the morning.
 * row: a push_saves row plus remind_minutes. reminded: the days already reminded about.
 */
export function reminderFor(row, { now, timeZone, state = null, reminded = [] }) {
  if (state?.callOff) return null;
  const item = itemNow(row, state);
  const today = dayIn(now, timeZone);
  const before = reminded.filter((d) => item.on(d)).sort(); // a day it has since moved from doesn't count
  for (const day of [today, addDays(today, 1)]) {
    if (!item.on(day) || before.includes(day)) continue;
    const lastCall = before.length > 0;
    if (lastCall && (day !== item.last || day < addDays(before[before.length - 1], LAST_CALL_AFTER_DAYS))) continue;
    const start = item.start ? zonedInstant(day, item.start, timeZone) : null;
    const dayBefore = row.remind_minutes >= 1440;
    const at = start != null ? start - row.remind_minutes * 60_000 : zonedInstant(dayBefore ? addDays(day, -1) : day, NO_TIME_REMIND_AT, timeZone);
    if (now < at || now >= Math.min(at + REMIND_WINDOW_MIN * 60_000, start ?? Infinity)) continue;
    const where = item.venue ? ` at ${item.venue.split(',')[0]}` : '';
    const body = start != null ? `Starts at ${clock(item.start)}${where}. ${lead(row.remind_minutes)}.` : `${dayBefore ? 'Tomorrow' : 'Today'}${where}. No start time listed, so check before you go.`;
    return { what: `reminder:${day}`, title: row.title, body: `${lastCall ? 'Last day. ' : ''}${body}` };
  }
  return null;
}

const norm = (v) => (v ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9, ]+/g, ' ').replace(/ +/g, ' ').trim();
const streetNumbers = (v) => [...norm(v).matchAll(/\b(\d{2,5}) (?=[a-z0-9])/g)].map((m) => m[1]);
/**
 * Whether two venue texts are certainly different places. Sources rewrite the same place all the
 * time ("Whisper Valley Discovery Center, 9400 Petrichor Blvd" → "Whisper Valley: 9400 Petrichor
 * Blvd", a name → its bare address), and that is not a move.
 */
export function otherPlace(a, b) {
  const x = norm(a?.split(',')[0]), y = norm(b?.split(',')[0]);
  if (!x || !y || x.includes(y) || y.includes(x)) return false;
  const nx = streetNumbers(a), ny = streetNumbers(b);
  if (nx.some((n) => ny.includes(n))) return false;
  return /^\d/.test(x) === /^\d/.test(y) || (nx.length > 0 && ny.length > 0); // a name against a bare address says nothing
}

/**
 * What changed about a saved item since it was saved, or null. state: what the database has now
 * (null when it can't be found at all, which says nothing: never alert on a lookup that failed).
 * Called off: until its last day is over. Moved or taken down: only before the saved day has
 * begun, since a feed drops what is over and moves a weekly market on to its next week.
 */
export function changeFor(row, state, { now, timeZone }) {
  if (!state) return null;
  const date = isoDay(row.date);
  const today = dayIn(now, timeZone);
  const item = itemNow(row, state);
  const when = `${dayWord(date)}${row.start_time ? `, ${clock(row.start_time)}` : ''}`;
  const begun = row.start_time ? now >= zonedInstant(date, row.start_time, timeZone) : today > date;
  if (state.callOff && (!begun || (item.last > date && today <= item.last))) {
    return state.callOff === 'postponed'
      ? { what: 'cancelled', title: `Postponed: ${row.title}`, body: `It's no longer on ${when}. Check with the organizer for the new date.` }
      : { what: 'cancelled', title: `Cancelled: ${row.title}`, body: `${when}. The organizer called it off.` };
  }
  if (begun || state.callOff) return null;
  if (state.gone) return { what: 'cancelled', title: `Taken down: ${row.title}`, body: `It's no longer listed for ${dayWord(date)}. It may be cancelled, so check before you go.` };
  const newDay = item.on(date) ? null : item.next(today);
  if (!item.on(date) && !newDay) return null; // a date already over is a misread, not a move
  const newTime = item.start && row.start_time && item.start !== row.start_time ? item.start : null;
  const newPlace = otherPlace(row.venue, state.venue) ? state.venue.split(',')[0].trim() : null;
  const moved = [...(newDay ? [dayWord(newDay)] : []), ...(newTime ? [clock(newTime)] : [])];
  if (!moved.length && !newPlace) return null;
  const to = { date: newDay ?? date, start_time: item.start ?? row.start_time, venue: state.venue ?? row.venue };
  return {
    what: `moved:${to.date}|${to.start_time ?? ''}|${norm(to.venue?.split(',')[0])}`,
    title: `Moved: ${row.title}`,
    body: moved.length ? `Now ${moved.join(', ')}${newPlace ? ` at ${newPlace}.` : '. Same place.'}` : `Now at ${newPlace}.`,
    update: to,
  };
}

/** The address a tap opens (skelly://open?<query>, ios/App/App/CapacitorView.swift). id: the event's id now, when it has a new one. */
export function openQuery(row, id = row.item_id) {
  const r = encodeURIComponent(row.region ?? 'austin');
  if (row.kind === 'event') return `region=${r}&view=events&event=${encodeURIComponent(id)}`;
  return `region=${r}&view=openplay&day=${isoDay(row.date)}`;
}

// ---- database -----------------------------------------------------------------------------

/**
 * Store a device's settings and replace what it saved, all or nothing: a registration that fails
 * halfway keeps the last list, and two at once (opening the app while saving) wait for each other
 * on the device's row.
 */
export async function registerDevice(db, req) {
  await db.begin(async (tx) => {
    await tx.query(
      `insert into push_devices (token, remind, remind_minutes, changes) values ($1, $2::text::boolean, $3::text::integer, $4::text::boolean)
       on conflict (token) do update set remind = excluded.remind, remind_minutes = excluded.remind_minutes, changes = excluded.changes, updated_at = now()`,
      [req.token, String(req.remind), String(req.remindMinutes), String(req.changes)],
    );
    // The API is live before the refresh has run a new migration, so the table may not be there yet:
    // the reminders still register, and the app sends its picks again the next time it opens.
    const [{ ready }] = await tx.query("select to_regclass('push_picks') is not null as ready");
    if (ready && !req.picks) await tx.query('delete from push_picks where token = $1', [req.token]);
    if (ready && req.picks) {
      await tx.query(
        `insert into push_picks (token, traits, regions, quiet) values ($1, $2::text::jsonb, $3::text::jsonb, $4::text::boolean)
         on conflict (token) do update set traits = excluded.traits, regions = excluded.regions, quiet = excluded.quiet`,
        [req.token, JSON.stringify(req.picks.traits), JSON.stringify(req.picks.regions), String(req.picks.quiet)],
      );
    }
    await tx.query('delete from push_saves where token = $1', [req.token]);
    if (!req.saves.length) return;
    await tx.query(
      `insert into push_saves (token, key, kind, item_id, region, title, venue, date, start_time)
       select $1, r.key, r.kind, r.item_id, r.region, r.title, r.venue, r.date, r.start_time
         from jsonb_to_recordset($2::text::jsonb) as r(key text, kind text, item_id text, region text, title text, venue text, date date, start_time text)`,
      [req.token, JSON.stringify(req.saves)],
    );
  });
}

/** Forget a device: it, what it saved and what it was sent. */
export async function forgetDevice(db, token) {
  await db.query('delete from push_devices where token = $1', [token]);
}
