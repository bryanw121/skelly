// The Sports tab's day in minutes (moved out of web/app.js, #191): the chart's hours and labels,
// sessions merged into blocks, and when a venue's courts are free. Pure, tested in
// test/court-day.test.mjs; components/CourtTimeline.tsx draws it, sport-places.ts pins it.
import { endMins, mins } from './times.ts';

export type Span = [from: number, to: number];
/** A court calendar's venue and facilities (data/courts.json). */
export type CourtVenue = { id: string; calendar?: string; calendarDay?: string; hours?: (string[] | null)[]; stale?: boolean; facilities: Omit<Facility, 'venue'>[] };
export type Facility = { id: string; name: string; city: string; surface?: string; venueId?: string; venue: CourtVenue; courts: { name: string; days: Record<string, string[][]> }[] };
/** A session as the day's list reads it (data/regions/<id>/schedule.json, plus its day and freshness). */
export type DaySession = {
  id: string; title: string; venue: string; venueId?: string; city?: string; facility?: string; rink?: string; level?: string; price?: string;
  start: string; end: string; date?: string | null; on?: string; f: { k: string }; signup?: { url?: string | null; label?: string; dropIn?: boolean } | null;
};

const dow = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay();
/** A venue's opening hours on a day, or null when it's closed. */
export function hoursOn(v: CourtVenue, iso: string): Span | null {
  const h = v.hours?.[dow(iso)];
  return h ? [mins(h[0]), endMins(h[1])] : null;
}
/** Each court's bookings on a day. */
export const bookings = (f: Pick<Facility, 'courts'>, iso: string): Span[][] => f.courts.map((c) => (c.days[iso] || []).map(([a, b]): Span => [mins(a), endMins(b)]));

const MIN_SPAN = 6 * 60;
/**
 * The chart's hours, zoomed to the day: from the first hour anything starts to the last hour anything
 * ends (at least 6 hours), so a 9am–9pm day isn't squeezed into 6am–midnight.
 */
export function zoomTo(ranges: Span[]): Span {
  const rs = ranges.filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a);
  if (!rs.length) return [6 * 60, 24 * 60];
  let a = Math.floor(Math.min(...rs.map((r) => r[0])) / 60) * 60;
  let b = Math.min(24 * 60, Math.ceil(Math.max(...rs.map((r) => r[1])) / 60) * 60);
  if (b - a < MIN_SPAN) { b = Math.min(24 * 60, a + MIN_SPAN); a = Math.max(0, b - MIN_SPAN); }
  return [a, b];
}
/** Where a minute sits across the chart, in percent (clamped to it). */
export const pct = ([t0, t1]: Span, m: number) => +(((Math.min(Math.max(m, t0), t1) - t0) / (t1 - t0)) * 100).toFixed(2);
/** The hours the axis labels: every hour on a phone (it scrolls a zoomed-in day, 64px an hour), else as many as fit. */
export function axisTicks([t0, t1]: Span, everyHour: boolean) {
  const span = (t1 - t0) / 60, step = everyHour || span <= 7 ? 1 : span <= 12 ? 2 : 3;
  const ticks: number[] = [];
  for (let m = t0; m <= t1; m += 60) if ((m / 60) % step === 0 || m === t0 || m === t1) ticks.push(m);
  if (ticks.length > 2 && ticks[1] - t0 < (step * 60) / 2) ticks.splice(1, 1); // keep the first two apart
  if (ticks.length > 2 && t1 - ticks[ticks.length - 2] < (step * 60) / 2) ticks.splice(-2, 1);
  return ticks;
}

export type Block<T> = { s: number; e: number; items: T[] };
/** Sessions that overlap (five levels at 9am) become one block, so bars never cover each other. */
export function blocksOf<T extends { start: string; end: string }>(sessions: T[]): Block<T>[] {
  const out: Block<T>[] = [];
  for (const x of [...sessions].sort((a, b) => mins(a.start) - mins(b.start))) {
    const last = out[out.length - 1], s = mins(x.start), e = endMins(x.end);
    if (last && s < last.e) { last.items.push(x); last.e = Math.max(last.e, e); } else out.push({ s, e, items: [x] });
  }
  return out;
}

/** How many courts are free per stretch of the day, between every booking edge. */
export function freeStretches(busy: Span[][], open: number, close: number) {
  const edges = [...new Set([open, close, ...busy.flat(2)].filter((m) => m >= open && m <= close))].sort((a, b) => a - b);
  const out: { a: number; b: number; free: number }[] = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const [a, b] = [edges[i], edges[i + 1]], free = freeAt(busy, a, b), last = out[out.length - 1];
    if (last && last.free === free) last.b = b; else out.push({ a, b, free });
  }
  return out;
}
const freeAt = (busy: Span[][], a: number, b: number) => busy.filter((bl) => !bl.some(([s, e]) => s < b && e > a)).length;
/** When at least one court is free for `least` minutes or more. */
export function freeWindows(busy: Span[][], open: number, close: number, least = 30): Span[] {
  const out: Span[] = [];
  for (const x of freeStretches(busy, open, close)) {
    if (!x.free) continue;
    const last = out[out.length - 1];
    if (last && last[1] === x.a) last[1] = x.b; else out.push([x.a, x.b]);
  }
  return out.filter(([a, b]) => b - a >= least);
}

/**
 * A live court venue's day for its pin: when a court is free (today, from now on: pass `now`) and how
 * many are free right now.
 */
export function courtFree(f: Facility, iso: string, now: number | null) {
  const hours = hoursOn(f.venue, iso);
  if (!hours) return { closed: true, windows: [] as Span[], nowFree: 0 };
  const [open, close] = hours, busy = bookings(f, iso);
  return {
    closed: false,
    windows: freeWindows(busy, Math.max(open, now ?? 0), close),
    nowFree: now != null && now >= open && now < close ? freeAt(busy, now, now + 1) : 0,
  };
}

/** A session's title without a leading repeat of its venue's name ("Gus Garcia Recreation Center · Pickleball open play" → "Pickleball open play"). */
export const ownTitle = (x: { title: string; venue?: string }) => (!x.venue ? x.title : x.title.replace(new RegExp(`^${x.venue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[·:–—-]?\\s*`, 'i'), '').trim());
/** The public session a booking is for: one on the same hours, give or take 15 minutes. */
export const meetFor = <T extends { start: string; end: string }>(meets: T[], [s, e]: Span) => meets.find((x) => Math.abs(mins(x.start) - s) <= 15 && Math.abs(endMins(x.end) - e) <= 15);
