// The Events tab after the revamp (#249): pure helpers, no DOM, no network (node tests import them).
// What a row says, what "on now" means, which day is picked, the Filters sheet's choices and how
// the list is ordered: nearest first when the viewer shared a location, else soonest.
import { goodEnd } from '../lib/end-time.js';
import { eventKind, eventTags, eventPlaceParts, eventPinName, isOn, isOnDay, nextOn, eventDays, lastDay, weekendRange } from './events-ui.js';
import { matchesText, eventText, searchTags, eventTopics, searchTagLabel } from './search.js';
import { inWindow } from './when.js';

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const parseDay = (iso) => { const [y, m, d] = (iso || '').split('-').map(Number); return new Date(Date.UTC(y || 1970, (m || 1) - 1, d || 1)); };
export const addDays = (iso, n) => { const d = parseDay(iso); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** "Sat, Nov 28" */
export const dayName = (iso) => { const d = parseDay(iso); return `${WEEKDAY[d.getUTCDay()]}, ${MONTH[d.getUTCMonth()]} ${d.getUTCDate()}`; };
const toMin = (t) => { if (!/^\d{1,2}:\d{2}$/.test(t ?? '')) return null; const [h, m] = t.split(':').map(Number); return h * 60 + m; };

// ---------- what (the Filters sheet's grid) ----------
/** Each choice is a set of topics (search tags), kinds or theme tags; an event matches if it has any. */
export const WHATS = [
  { id: 'popups', label: 'Pop-ups', icon: 'popup', kinds: ['popup'], topics: ['matcha'] },
  { id: 'markets', label: 'Markets', icon: 'makers-market', kinds: ['weekly'], topics: ['makers-market', 'farmers-market', 'vintage'] },
  { id: 'night', label: 'Night markets', icon: 'night-market', topics: ['night-market'] },
  { id: 'food', label: 'Food & drink', icon: 'food', topics: ['food', 'matcha', 'drinks'] },
  { id: 'holiday', label: 'Holiday', icon: 'holiday', kinds: ['seasonal'], topics: ['holiday'] },
  { id: 'kids', label: 'Kids & family', icon: 'kids-family', topics: ['kids-family'] },
  { id: 'art', label: 'Art & lights', icon: 'art-lights', topics: ['art-lights'] },
  { id: 'culture', label: 'Music & culture', icon: 'culture', topics: ['music', 'culture'] },
  { id: 'asian', label: 'Asian-inspired', icon: 'matcha', tags: ['asian-inspired'] },
];
export const isWhat = (id) => WHATS.some((w) => w.id === id);
/** Old links' ?type= and ?tag= as a What choice. */
export const whatFromOld = (v) => ({ popup: 'popups', weekly: 'markets', seasonal: 'holiday', 'asian-inspired': 'asian' })[v] ?? null;
export function matchesWhat(ev, whats) {
  if (!whats?.length) return true;
  const topics = searchTags(ev), kind = eventKind(ev), tags = eventTags(ev);
  return whats.some((id) => {
    const w = WHATS.find((x) => x.id === id);
    return !!w && ((w.kinds ?? []).includes(kind) || (w.topics ?? []).some((t) => topics.includes(t)) || (w.tags ?? []).some((t) => tags.includes(t)));
  });
}
export const isFree = (ev) => /^\s*free\b/i.test(ev?.price ?? '') || searchTags(ev).includes('free');

// ---------- when ----------
/**
 * The day picked: 'today' (the default), 'tomorrow', 'weekend', 'now' (what's on right now), 'all'
 * (everything coming up) or a date. Anything else, or a date already past, reads as today.
 */
export function normalWhen(v, today) {
  if (['today', 'tomorrow', 'weekend', 'now', 'all'].includes(v)) return v;
  // A range of days (#350): 'YYYY-MM-DD..YYYY-MM-DD', in either order; one ending in the past reads as today.
  const r = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(v ?? '');
  if (r) {
    let [a, b] = r[1] <= r[2] ? [r[1], r[2]] : [r[2], r[1]];
    if (b < today) return 'today';
    if (a < today) a = today;
    return a === b ? normalWhen(a, today) : `${a}..${b}`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(v ?? '') && v >= today) return v === today ? 'today' : v === addDays(today, 1) ? 'tomorrow' : v;
  return 'today';
}
/** The days a When covers, or null for any day. */
export function whenDays(when, today) {
  if (when === 'all') return null;
  if (when === 'today' || when === 'now') return { from: today, to: today };
  if (when === 'tomorrow') { const t = addDays(today, 1); return { from: t, to: t }; }
  if (when === 'weekend') return weekendRange(today);
  if (when.includes('..')) { const [from, to] = when.split('..'); return { from, to }; }
  return { from: when, to: when };
}
export function whenLabel(when, today) {
  if (when === 'today') return 'Today';
  if (when === 'tomorrow') return 'Tomorrow';
  if (when === 'weekend') return 'This weekend';
  if (when === 'now') return 'Happening now';
  if (when === 'all') return 'Coming up';
  if (when.includes('..')) return when.split('..').map(dayName).join(' – ');
  return dayName(when);
}

/** An event's hours as minutes [from, to] (to past midnight when it closes after 12 AM), or null. */
export function hoursOf(ev) {
  const a = toMin(ev.startTime), b = toMin(ev.endTime);
  if (a == null) return null;
  // An end earlier than the start is the next morning only up to 6 AM; "8 PM–2 PM" is a run's last show, not tonight's close (lib/event-times.js).
  if (b == null || !goodEnd(ev.startTime, ev.endTime)) return [a, null];
  return [a, b > a ? b : b + 1440];
}
/**
 * On right now: on today and inside its hours. An event that lists only a start counts from then
 * for three hours. One with no hours is never "on now" (Dec 7 2026, Bryan: "on now is misleading
 * if the time is actually not at that time"): it is maybeToday instead.
 */
export function onNow(ev, today, nowMin) {
  if (!isOn(ev, today)) return false;
  const h = hoursOf(ev);
  if (!h) return false;
  const end = h[1] ?? h[0] + 180;
  return nowMin >= h[0] && nowMin < end;
}
/** From 9 PM, a Today with only "Maybe today" events left rolls to tomorrow. */
export const LATE_MIN = 21 * 60;
/** On today, but its hours aren't listed: the page says "Maybe today", never "On now". */
export const maybeToday = (ev, today) => isOn(ev, today) && !hoursOf(ev);
/** The pill a card shows today: 'now' (inside its hours), 'maybe' (no hours listed) or null. */
export const todayPill = (ev, today, nowMin) => (onNow(ev, today, nowMin) ? 'now' : maybeToday(ev, today) ? 'maybe' : null);
/** Over for today: its hours (or its start plus three hours) are behind us. */
export function doneToday(ev, nowMin) {
  const h = hoursOf(ev);
  if (!h) return false;
  return nowMin >= (h[1] ?? h[0] + 180);
}
/**
 * Still worth showing: it has a day today or later, and if today is its last day, it hasn't ended.
 * Every list, tile, map pin and count goes through this (Dec 15 2026, Bryan: Skelly showed events
 * after they were over). test/ended-events.test.mjs walks a whole day through every When to hold it.
 */
export const stillOn = (ev, today, nowMin) => {
  const last = lastDay(ev);
  return last > today || (last === today && !doneToday(ev, nowMin));
};

// ---------- words ----------
/** "7 PM", "4–11 PM", "10 AM–2 PM", "12–6 PM", "6:30 PM" */
export function fmtSpan(start, end) {
  const a = toMin(start), b0 = toMin(end);
  if (a == null) return '';
  const b = b0 == null || b0 === a ? null : b0;
  const part = (m) => { const h = Math.floor(m / 60) % 24, mm = m % 60; return { n: `${h % 12 || 12}${mm ? `:${String(mm).padStart(2, '0')}` : ''}`, ap: h >= 12 ? 'PM' : 'AM' }; };
  const x = part(a);
  if (b == null) return `${x.n} ${x.ap}`;
  const y = part(b);
  return x.ap === y.ap ? `${x.n}–${y.n} ${y.ap}` : `${x.n} ${x.ap}–${y.n} ${y.ap}`;
}
/** "<1 mi", "2.4 mi", "17 mi" */
export const fmtMi = (mi) => (mi == null || !Number.isFinite(mi) ? '' : mi < 0.95 ? '<1 mi' : `${mi < 9.95 ? mi.toFixed(1) : Math.round(mi)} mi`);
/** The short place name for a row: the venue's name (before its address), else the area or city. */
export function placeName(ev) {
  const v = eventPinName(ev?.venue);
  if (v && !/^\d+\s/.test(v)) return v;
  return eventPlaceParts(ev)[1] ?? ev?.city ?? v ?? '';
}
/** The line above the title: its main topics, else its kind ("MATCHA · POP-UP", "HOLIDAY"). */
export function kicker(ev) {
  const topics = eventTopics(ev).slice(0, 2).map(searchTagLabel);
  const kind = eventKind(ev);
  const k = kind === 'popup' ? 'Pop-up' : kind === 'weekly' ? 'Every week' : kind === 'seasonal' ? 'Seasonal' : null;
  const parts = topics.length ? [...topics, ...(kind === 'popup' && topics.length < 2 ? ['Pop-up'] : [])] : k ? [k] : [];
  return parts.join(' · ').toUpperCase();
}
/** How long it's on, for a tile in On now: "until 6 PM", "all week", "all day", "last day". */
export function tileWhen(ev, today) {
  const h = hoursOf(ev);
  const end = lastDay(ev);
  if (end > today && !eventDays(ev)) {
    const left = Math.round((parseDay(end) - parseDay(today)) / 864e5);
    return left <= 6 ? 'all week' : `through ${dayName(end)}`;
  }
  if (h?.[1] != null) return `until ${fmtSpan(ev.endTime)}`;
  return h ? `from ${fmtSpan(ev.startTime)}` : 'all day';
}
/**
 * A row's second line: "7 PM · 2.4 mi · Eisemann Center", plus "through Sun, Dec 13" for a run.
 * With no hours listed, a row under today says "Maybe today" (never a time it doesn't know).
 * @param {any} ev
 * @param {{ day: string|null, miles: number|null, today?: string|null }} opts
 */
export function rowMeta(ev, { day, miles, today = null }) {
  const parts = [hoursOf(ev) ? fmtSpan(ev.startTime, ev.endTime) : today && day === today ? 'Maybe today' : '', fmtMi(miles), placeName(ev)];
  const days = eventDays(ev);
  if (days) { // a pop-up on listed days: the day shown, then when it's back ("also Mon, Dec 28")
    const shown = day ?? days[0], rest = days.filter((x) => x > shown);
    if (!day) parts.unshift(dayName(shown));
    if (rest.length) parts.push(`also ${rest.length > 2 ? `${dayName(rest[0])} + ${rest.length - 1} more` : rest.map(dayName).join(', ')}`);
  } else if (day && lastDay(ev) > day && lastDay(ev) !== ev.startDate) parts.push(`through ${dayName(lastDay(ev))}`);
  else if (!day) parts.unshift(ev.startDate === lastDay(ev) ? dayName(ev.startDate) : `${dayName(ev.startDate)} – ${dayName(lastDay(ev))}`);
  return parts.filter(Boolean).join(' · ');
}

// ---------- the list ----------
/**
 * Everything the Filters sheet and search narrow by, except the day: what, how far (needs
 * `milesOf`), free only, a time window from an old link, and the search words (or `found`, the ids /v1 found for them) or tag.
 * @param {any[]} events
 * @param {{ whats?: string[], far?: number|null, free?: boolean, window?: {from:number,to:number}|null, q?: string, found?: Set<string>|null, topic?: string|null }} [opts]
 * @param {(e: any) => number|null} [milesOf]
 * @returns {any[]}
 */
export function narrow(events, { whats = [], far = null, free = false, window = null, q = '', found = null, topic = null } = {}, milesOf = () => null) {
  return (events ?? []).filter((e) => matchesWhat(e, whats)
    && (!far || ((m) => m != null && m <= far)(milesOf(e)))
    && (!free || isFree(e))
    && inWindow(e.startTime, e.endTime, window)
    && (!topic || searchTags(e).includes(topic))
    && (!found || found.has(e.id))
    && (!q || matchesText(eventText(e), q)));
}
/**
 * Nearest first when distances are known, then soonest start, then title (index rows have none: they come in its order).
 * @param {any[]} list
 * @param {(e: any) => number|null} [milesOf]
 */
export function byNear(list, milesOf = () => null) {
  return [...list].sort((a, b) => {
    const ma = milesOf(a), mb = milesOf(b);
    if (ma != null || mb != null) { const d = (ma ?? 1e9) - (mb ?? 1e9); if (d) return d; }
    return (a.startDate || '').localeCompare(b.startDate || '') || (toMin(a.startTime) ?? 1e4) - (toMin(b.startTime) ?? 1e4) || (a.title ?? '').localeCompare(b.title ?? '', 'en');
  });
}
/**
 * The Events home: the On now tiles and the list under the chips, as day sections.
 * `events` are already narrowed; `when` is normalWhen's. Returns
 * { rail: { events, total }, sections: [{ key, label, events }], count, rolled }.
 * Today's list leaves out what the tiles show and what has finished for the day; when nothing is
 * left today it shows tomorrow instead (rolled).
 * @param {any[]} events
 * @param {{ when: string, today: string, nowMin: number, milesOf?: (e: any) => number|null, railMax?: number }} opts
 * @returns {{ rail: { events: any[], total: number }, sections: { key: string, label: string, events: any[] }[], count: number, rolled: boolean }}
 */
export function homeView(events, { when, today, nowMin, milesOf = () => null, railMax = 10 }) {
  const live = (events ?? []).filter((e) => stillOn(e, today, nowMin));
  const now = byNear(live.filter((e) => onNow(e, today, nowMin)), milesOf);
  const rail = { events: now.slice(0, railMax), total: now.length };
  const shownInRail = new Set(when === 'today' ? rail.events : []);
  let sections, rolled = false;
  if (when === 'now') sections = [{ key: 'now', label: 'Happening now', events: now }];
  else if (when === 'all') {
    // Everything coming up, a section per day (runs under the day they start, or today when on).
    const byDay = new Map();
    for (const e of live) { const d = nextOn(e, today) ?? today; if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(e); }
    sections = [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([d, list]) => ({ key: d, label: dayLabel(d, today), events: byNear(list, milesOf) }));
  } else {
    const { from, to } = whenDays(when, today);
    sections = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      let list = live.filter((e) => isOnDay(e, d));
      if (d === today) list = list.filter((e) => !shownInRail.has(e) && !doneToday(e, nowMin));
      // Late at night, events with no hours listed ("Maybe today") don't keep Today from rolling over.
      if (d === today && nowMin >= LATE_MIN && list.every((e) => maybeToday(e, today))) list = [];
      // A weekend shows a run once, on its first day in the range.
      if (d > from) list = list.filter((e) => nextOn(e, from) === d);
      if (list.length) sections.push({ key: d, label: dayLabel(d, today), events: byNear(list, milesOf) });
    }
    // Late in the day, with nothing left today, Today shows tomorrow (Dec 5 2026: at 11:57 PM in Seattle the
    // list was empty while the city said 120 events). `rolled` lets the page say why.
    if (when === 'today' && !sections.length) {
      const d = addDays(today, 1), list = live.filter((e) => isOnDay(e, d) && !shownInRail.has(e));
      if (list.length) { sections.push({ key: d, label: dayLabel(d, today), events: byNear(list, milesOf) }); rolled = true; }
    }
  }
  const count = new Set(sections.flatMap((s) => s.events)).size;
  return { rail, sections, count, rolled };
}
export const dayLabel = (d, today) => (d === today ? `Today · ${dayName(d)}` : d === addDays(today, 1) ? `Tomorrow · ${dayName(d)}` : dayName(d));
/**
 * How many events a When would show, tiles included (the Filters sheet's "Show N events").
 * @param {any[]} events
 * @param {{ when: string, today: string, nowMin: number, milesOf?: (e: any) => number|null }} opts
 */
export function countFor(events, opts) {
  const v = homeView(events, opts);
  return v.count + (opts.when === 'today' ? v.rail.events.length : 0);
}

/** Directions to an event: its coordinates when it has them, else its venue and city. */
export function directionsUrl(ev) {
  const dest = Number.isFinite(ev?.lat) && Number.isFinite(ev?.lng) ? `${ev.lat},${ev.lng}` : [ev?.venue, ev?.city].filter(Boolean).join(', ');
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}`;
}
/** Where a listing was found, for the sheet's last line ("Instagram", "AllEvents"). */
export const foundOn = (ev) => (/(^|\.)instagram\.com$/i.test((() => { try { return new URL(ev.sourceUrl).hostname; } catch { return ''; } })()) ? 'Instagram' : (ev?.source ?? '').split(' / ')[0] || 'the web');
