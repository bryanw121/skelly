// An event's times, made believable before anything shows them (Dec 16 2026, Bryan: "We should fix
// all Skelly event timing issues"). Read from the published feed that day:
// - 60 multi-day runs listed "7 PM–7 PM" and 15 "8 PM–2 PM": a listing's end is the end of the
//   whole run (the last show), not each day's close, so the site took "8 PM–2 PM" for an 18-hour
//   night, and the "7–7" ones ended the minute they began.
// - Parties listed "Dec 18–19, 9 PM–2 AM" are one night, not two days: Skelly showed them again
//   at 9 PM on the 19th.
// - A pop-up listed at 2:00 AM whose own text says "2 PM" (the organizer picked AM on AllEvents);
//   an Instagram market at "2 AM".
// - Instagram series ("Nov 28 … 3-8pm; Dec 5 … 1-6pm; Dec 12 …; Dec 19 …") stored as one run, so
//   the market showed every day from Nov 28 to Dec 19.
// tidyTimes fixes or drops each of these; an unknown time is honest ("Maybe today"), a wrong one
// isn't. Every reader of the feed goes through it: the listings merge (lib/event-sources.js), the
// database load (lib/events.js eventRow, which /v1 serves), the per-city site files
// (lib/events-split.js) and the widget feed (lib/widget.js); the site's own clock rules
// (web/home.js hoursOf, web/calendar.js) use lib/end-time.js, the same rule. test/event-times.test.mjs holds it.
import { addDays, daysBetween } from './time.js';
import { endsNextDay, goodEnd } from './end-time.js';

export { NIGHT_END, endsNextDay, goodEnd } from './end-time.js';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
/** 1:00–5:59 AM: no market, pop-up or holiday event starts then; it's AM picked for PM, or UTC. */
const smallHours = (t) => t >= '01:00' && t < '06:00';
const plus12 = (t) => `${String(+t.slice(0, 2) + 12).padStart(2, '0')}${t.slice(2)}`;

/** The text says this clock time is in the afternoon or evening ("2 PM", "2:30pm", "2 p.m."). */
function saysPm(text, t) {
  const h = +t.slice(0, 2), m = t.slice(3);
  return new RegExp(`(^|[^\\d:])${h}(?::${m}${m === '00' ? '|' : ''})?\\s*p\\.?\\s?m\\b`, 'i').test(text);
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_DAY = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?!\s*(?:[ap]\.?m\b|:\d))/gi;
const MORE = /\s*(?:([-–—]|to|through|thru)|&|and|,|\/)\s*(\d{1,2})(?:st|nd|rd|th)?\b(?!\s*(?:[ap]\.?m\b|:\d|[-–—]\s*\d{1,2}\s*[ap]\.?m))/iy;
const BETWEEN_RANGE = /^\s*,?\s*(?:\d{4}\s*,?)?\s*(?:[-–—]|to|through|thru|until)\s*$/i;
/** Words that say it's on more days than the ones named ("every Friday", "plus Mon–Tue"). */
const MORE_DAYS = /\b(every|daily|weekdays|weekends|nightly|(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\s*(?:[-–—]|to|through|thru)\s*(?:mon|tue|wed|thu|fri|sat|sun))\b/i;

/**
 * The days a text names inside [from, to]: "Nov 28 … Dec 5 … Dec 12", "Dec 4 & 11",
 * "Dec 18-19", "Nov 30 – Dec 2". Sorted, once each; times ("Dec 5, 10am–6pm") aren't days.
 */
export function listedDays(text, from, to) {
  const out = new Set();
  const dayOf = (mi, d) => {
    if (d < 1 || d > 31) return null;
    for (const y of [+from.slice(0, 4), +from.slice(0, 4) + 1]) {
      const iso = `${y}-${String(mi + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      if (Number.isNaN(Date.parse(`${iso}T00:00:00Z`)) || new Date(`${iso}T00:00:00Z`).getUTCDate() !== d) continue;
      if (iso >= from && iso <= to) return iso;
    }
    return null;
  };
  const span = (a, b) => { for (let d = a; d && d <= b; d = addDays(d, 1)) out.add(d); };
  let prev = null; // { day, end } of the last match, for "Nov 30 – Dec 2"
  for (const m of String(text ?? '').matchAll(MONTH_DAY)) {
    const mi = MONTHS.indexOf(m[1].toLowerCase().slice(0, 3));
    let last = +m[2], day = dayOf(mi, last);
    if (prev?.day && day && BETWEEN_RANGE.test(text.slice(prev.end, m.index))) span(prev.day, day);
    if (day) out.add(day);
    let pos = m.index + m[0].length;
    for (;;) {
      MORE.lastIndex = pos;
      const n = MORE.exec(text);
      if (!n || +n[2] <= last) break;
      const next = dayOf(mi, +n[2]);
      if (!next) break;
      if (n[1] && day) span(day, next); else out.add(next);
      last = +n[2]; day = next; pos = MORE.lastIndex;
    }
    prev = { day, end: pos };
  }
  return [...out].sort();
}

/**
 * The event with believable times and days (see the top of this file). Never adds a time that
 * isn't listed; drops one that can't be right. Returns the same object when nothing changes.
 */
export function tidyTimes(e) {
  if (!e || typeof e !== 'object') return e;
  const x = { ...e };
  const text = `${e.title ?? ''} ${e.description ?? ''}`;
  for (const k of ['startTime', 'endTime']) if (x[k] != null && !HHMM.test(x[k])) delete x[k];
  if (x.startTime && smallHours(x.startTime)) {
    if (saysPm(text, x.startTime)) {
      x.startTime = plus12(x.startTime);
      if (x.endTime && smallHours(x.endTime)) x.endTime = plus12(x.endTime);
    } else { delete x.startTime; delete x.endTime; }
  }
  if (!x.startTime) delete x.endTime;
  // "Dec 18–19, 9 PM–2 AM" is one night.
  if (x.endDate && !x.dates && x.endDate === addDays(x.startDate, 1) && endsNextDay(x.startTime, x.endTime)) delete x.endDate;
  if (x.endTime && !goodEnd(x.startTime, x.endTime)) delete x.endTime;
  // A run whose text names its days is on those days only.
  if (x.endDate && x.endDate > x.startDate && !Array.isArray(x.dates)) {
    const days = MORE_DAYS.test(text) ? [] : listedDays(text, x.startDate, x.endDate);
    if (days.length >= 2 && days[0] === x.startDate && days[days.length - 1] === x.endDate && days.length <= daysBetween(x.startDate, x.endDate)) x.dates = days;
  }
  for (const k of ['endDate', 'endTime', 'startTime', 'dates']) if (x[k] == null) delete x[k];
  const same = Object.keys(x).length === Object.keys(e).length && Object.keys(x).every((k) => JSON.stringify(x[k]) === JSON.stringify(e[k]));
  return same ? e : x;
}

/** What tidyTimes would change, as words (for the feed check and logs); empty when tidy. */
export function timeProblems(e) {
  const t = tidyTimes(e);
  if (t === e) return [];
  return ['startDate', 'endDate', 'startTime', 'endTime', 'dates']
    .filter((k) => JSON.stringify(t[k]) !== JSON.stringify(e[k]))
    .map((k) => `${k} ${JSON.stringify(e[k] ?? null)} → ${JSON.stringify(t[k] ?? null)}`);
}
