// What one screen of the site asks /v1 for (gate step 2, Dec 6 2026): the site no longer downloads
// a whole city, so filtering, search, nearest-first and the per-day counts behind the day chips and
// the calendar dots happen here, on the rows the gate already read for that window. Pure.

import { occurrenceDate } from './occurrences.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const lower = (s) => String(s ?? '').toLowerCase();

/**
 * The days an event is on, within from..to: every day of its run, or only its listed days.
 * The feed calls them `dates` (lib/event-sources.js tidyDates); reading `days` here showed a
 * pop-up listed for Dec 5 and Jan 2 on every day between (Dec 2026).
 */
export function eventDays(ev, from, to) {
  const listed = Array.isArray(ev.dates) && ev.dates.length ? ev.dates : null;
  if (listed) return listed.filter((d) => DAY.test(d) && d >= from && d <= to);
  const start = ev.startDate, end = ev.endDate ?? ev.startDate;
  if (!DAY.test(start ?? '')) return [];
  const out = [];
  let d = start < from ? from : start;
  const last = end > to ? to : end;
  while (d <= last && out.length < 400) {
    out.push(d);
    const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + 1); d = t.toISOString().slice(0, 10);
  }
  return out;
}

/** The query's filters, checked: category (slug), q (up to 80 characters, as the site's box), near ("lat,lng", rounded). */
export function viewParams(params) {
  const category = params.get('category');
  const q = (params.get('q') ?? '').trim().slice(0, 80);
  const near = params.get('near');
  let at = null;
  if (near != null) {
    const [lat, lng] = near.split(',').map(Number);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return { error: 'near is lat,lng' };
    // About a kilometre: enough to sort by distance, never a precise location.
    at = { lat: Math.round(lat * 100) / 100, lng: Math.round(lng * 100) / 100 };
  }
  if (category != null && !/^[a-z0-9][a-z0-9-]{0,39}$/.test(category)) return { error: 'category is a slug like popup' };
  return { category: category || null, q: q || null, near: at };
}

const miles = (a, b) => {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
};

/** Events for one screen: the filters, then nearest first when `near` is known (else as read). */
export function eventsView(rows, { from, to, category, q, near }) {
  const words = q ? lower(q).split(/\s+/).filter(Boolean) : [];
  const out = rows.filter((ev) => {
    if (category && ev.category !== category) return false;
    if (from && to && ev.startDate && !eventDays(ev, from, to).length) return false; // the query already limits rows to the window
    if (words.length) {
      const hay = lower([ev.title, ev.venue, ...(ev.tags ?? [])].join(' '));
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  });
  if (!near) return out;
  const dist = (ev) => (Number.isFinite(ev.lat) && Number.isFinite(ev.lng) ? miles(near, ev) : Infinity);
  return out.map((ev, i) => ({ ev, i, d: dist(ev) })).sort((a, b) => a.d - b.d || a.i - b.i).map((x) => x.ev);
}

/** Per day from..to: how many events and sessions are on, for the day chips and calendar dots. */
export function dayCounts({ events = [], sessions = [], from, to }) {
  const out = {};
  for (const d of eventDays({ startDate: from, endDate: to }, from, to)) out[d] = { events: 0, sessions: 0 };
  for (const ev of events) for (const d of eventDays(ev, from, to)) if (out[d]) out[d].events++;
  for (const s of sessions) { const d = occurrenceDate(s); if (out[d]) out[d].sessions++; }
  return out;
}
