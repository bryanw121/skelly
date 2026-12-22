// Not losing events by mistake, and not keeping cancelled ones (#231, step 4). The grace period
// (lib/event-sources.js) covers a source that stops listing one event; these cover the rest:
//   - a short answer: a source that suddenly lists far fewer upcoming events than last time had a
//     bad day (a truncated page, a missing page 2), so its read counts as failed and its last
//     events are kept, as for an outage;
//   - tombstones: an event a source marks cancelled or postponed leaves the feed at once, and its
//     twins from other sources stay out until its date has passed;
//   - a 72-hour check: an unconfirmed event starting within three days has its own page read; a
//     page that's gone (404/410) drops it now instead of after the grace period.
// Pure apart from checkSoon's reads.
import { followNote, sameEvent } from './event-sources.js';

export const SHORT_RATIO = 0.5; // fewer than half of last time's upcoming events
export const SHORT_MIN = 6; // only for a source that listed at least this many
export const SOON_DAYS = 3;
const CANCELLED = /\b(cancel+ed|postponed|called off)\b/i;

const upcomingOf = (events, id, today) => (events ?? []).filter((e) => e.sourceId === id && (e.endDate ?? e.startDate) >= today);

/** Results with each short answer turned into a failed read (its events still count, its old ones are kept). */
export function markShortAnswers(results, previous, today) {
  return results.map((r) => {
    if (!r.ok) return r;
    const before = upcomingOf(previous?.events, r.id, today).length;
    const now = (r.events ?? []).filter((e) => (e.endDate ?? e.startDate) >= today).length;
    if (before < SHORT_MIN || now >= before * SHORT_RATIO) return r;
    const why = followNote(r.followed);
    return { ...r, ok: false, short: true, error: `short answer: ${now} upcoming events, ${before} last time (kept the last ones)${why ? `; ${why}` : ''}` };
  });
}

/** Whether an event says it's cancelled or postponed. */
export const isCancelled = (e) => CANCELLED.test(`${e.title ?? ''} ${e.status ?? ''}`) || /Cancelled|Postponed/.test(String(e.eventStatus ?? ''));

/** How a cancelled event was called off, for the alert to whoever saved it (#376). */
const callOffOf = (e) => (/postponed/i.test(`${e.title ?? ''} ${e.status ?? ''} ${e.eventStatus ?? ''}`) ? 'postponed' : 'cancelled');

/**
 * The feed's events without cancelled ones or their twins, and the tombstones to keep
 * ({ id, title, venue, startDate, endDate, region, callOff }), dropping those whose date has passed.
 */
export function applyTombstones(events, tombstones, today) {
  const stones = [...(tombstones ?? []).filter((t) => (t.endDate ?? t.startDate) >= today)];
  for (const e of events) if (isCancelled(e) && !stones.some((t) => t.id === e.id)) stones.push({ id: e.id, title: e.title, venue: e.venue, startDate: e.startDate, endDate: e.endDate ?? null, ...(e.region ? { region: e.region } : {}), callOff: callOffOf(e) });
  const dead = (e) => isCancelled(e) || stones.some((t) => t.id === e.id || sameEvent(t, e));
  return { events: events.filter((e) => !dead(e)), tombstones: stones };
}

const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/**
 * Read the own page of every unconfirmed event starting within SOON_DAYS (robots.txt allowing),
 * the soonest first and none after `until` (ms, on `clock`); returns the events without those whose page is gone, and how many were checked and dropped.
 */
export async function checkSoon(events, { get, allowed, today, until = Infinity, clock = Date.now }) {
  const lastDay = addDays(today, SOON_DAYS);
  const soon = events.filter((e) => e.unconfirmedSince && e.startDate <= lastDay && /^https:\/\//.test(e.sourceUrl ?? '')).sort((a, b) => a.startDate.localeCompare(b.startDate));
  const gone = new Set();
  let checked = 0;
  for (const e of soon) {
    if (clock() >= until) break; // out of time: the rest wait for the next run, or the grace period
    checked++;
    try {
      if (!(await allowed(e.sourceUrl))) continue;
      const r = await get(e.sourceUrl);
      if (r.status === 404 || r.status === 410) gone.add(e.id);
    } catch { /* no answer: the grace period decides */ }
  }
  return { events: events.filter((e) => !gone.has(e.id)), checked, waiting: soon.length - checked, dropped: gone.size };
}
