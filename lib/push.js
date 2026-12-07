// Push notifications (#376): what a phone registers (POST /api/push) and what the sender
// (scripts/push-send.mjs) decides to send. The rules are pure and tested in test/push.test.mjs;
// the database calls are small and come last.

export const MAX_SAVES = 200; // web/saved.js keeps at most 200
export const REMIND_CHOICES = [30, 60, 120, 1440]; // minutes, as the Saved → Notifications picker offers
/** How long after its time a reminder may still go out (the job runs every 15 minutes). */
export const REMIND_WINDOW_MIN = 30;

const TOKEN = /^[0-9a-f]{64,200}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** A device token, or null. */
export const pushToken = (v) => (typeof v === 'string' && TOKEN.test(v.trim()) ? v.trim().toLowerCase() : null);

/** One saved item (web/saved.js shape) → a push_saves row, or null if it isn't one. */
export function saveRow(x) {
  if (!x || typeof x !== 'object') return null;
  const kind = x.kind === 'session' ? 'session' : x.kind === 'event' ? 'event' : null;
  const key = str(x.key, 300), id = str(x.id, 200), title = str(x.title, 200), date = str(x.date, 10);
  if (!kind || !key || !id || !title || !DATE.test(date)) return null;
  const start = typeof x.start === 'string' && TIME.test(x.start) ? x.start : null;
  return { key, kind, item_id: id, region: str(x.region, 40) || null, title, venue: str(x.venue, 200) || null, date, start_time: start };
}

/**
 * A request body → what to store, or an error message.
 * { token, remind?, remindMinutes?, changes?, saved?: SavedItem[] }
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

/**
 * A reminder for a saved item, or null when none is due. Only items with a start time get one
 * ("Maybe today" events don't say when to remind). row: a push_saves row plus remind_minutes.
 */
export function reminderFor(row, { now, timeZone }) {
  if (!row.start_time) return null;
  const date = typeof row.date === 'string' ? row.date : row.date.toISOString().slice(0, 10);
  const start = zonedInstant(date, row.start_time, timeZone);
  const at = start - row.remind_minutes * 60_000;
  if (now < at || now >= Math.min(at + REMIND_WINDOW_MIN * 60_000, start)) return null;
  const where = row.venue ? ` at ${row.venue.split(',')[0]}` : '';
  return { what: 'reminder', title: row.title, body: `Starts at ${clock(row.start_time)}${where}. ${lead(row.remind_minutes)}.` };
}

/**
 * What changed about a saved item since it was saved, or null. current: what the database has
 * now, { gone, canceled, date, start_time, venue } (null when it can't be found at all, which says
 * nothing: never alert on a lookup that failed).
 */
export function changeFor(row, current) {
  if (!current) return null;
  const date = typeof row.date === 'string' ? row.date : row.date.toISOString().slice(0, 10);
  if (current.canceled) return { what: 'cancelled', title: `Cancelled: ${row.title}`, body: `${dayWord(date)}${row.start_time ? `, ${clock(row.start_time)}` : ''}. The organizer called it off.` };
  if (current.gone) return { what: 'cancelled', title: `Taken down: ${row.title}`, body: `It's no longer listed for ${dayWord(date)}. It may be cancelled, so check before you go.` };
  const moved = [];
  if (current.date && current.date !== date) moved.push(dayWord(current.date));
  if (current.start_time && row.start_time && current.start_time !== row.start_time) moved.push(clock(current.start_time));
  const place = (v) => (v ?? '').split(',')[0].trim().toLowerCase();
  const newPlace = current.venue && row.venue && place(current.venue) !== place(row.venue) ? current.venue.split(',')[0].trim() : null;
  if (!moved.length && !newPlace) return null;
  return {
    what: `moved:${current.date ?? date}|${current.start_time ?? ''}|${place(current.venue)}`,
    title: `Moved: ${row.title}`,
    body: moved.length ? `Now ${moved.join(', ')}${newPlace ? ` at ${newPlace}.` : '. Same place.'}` : `Now at ${newPlace}.`,
    update: { date: current.date ?? date, start_time: current.start_time ?? row.start_time, venue: current.venue ?? row.venue },
  };
}

/** The address a tap opens (skelly://open?<query>, ios/App/App/CapacitorView.swift). */
export function openQuery(row) {
  const r = encodeURIComponent(row.region ?? 'austin');
  if (row.kind === 'event') return `region=${r}&view=events&event=${encodeURIComponent(row.item_id)}`;
  const date = typeof row.date === 'string' ? row.date : row.date.toISOString().slice(0, 10);
  return `region=${r}&view=openplay&day=${date}`;
}

// ---- database -----------------------------------------------------------------------------

/** Store a device's settings and replace what it saved. */
export async function registerDevice(db, req) {
  await db.query(
    `insert into push_devices (token, remind, remind_minutes, changes) values ($1, $2, $3, $4)
     on conflict (token) do update set remind = excluded.remind, remind_minutes = excluded.remind_minutes, changes = excluded.changes, updated_at = now()`,
    [req.token, req.remind, req.remindMinutes, req.changes],
  );
  await db.query('delete from push_saves where token = $1', [req.token]);
  for (const s of req.saves) {
    await db.query(
      'insert into push_saves (token, key, kind, item_id, region, title, venue, date, start_time) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
      [req.token, s.key, s.kind, s.item_id, s.region, s.title, s.venue, s.date, s.start_time],
    );
  }
}

/** Forget a device: it, what it saved and what it was sent. */
export async function forgetDevice(db, token) {
  await db.query('delete from push_devices where token = $1', [token]);
}
