// The home screen widget's data (#238): one small file per city, public/data/widget/<region>.json,
// with the next week's events and sport sessions that have a place on the map, slimmed to what a
// widget draws. The full feed is ~0.5 MB, too big for a widget to load on every refresh; this is a
// few dozen KB. The widget (widget/scriptable/skelly.js, later the iPhone app) ranks by distance
// from the phone itself; nothing here knows where anyone is.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { TZ, addDays, dateIn } from './time.js';
import { tidyTimes } from './event-times.js';

const SITE = 'https://skellyevents.com/';
const DAY = 864e5;
const round = (n) => +n.toFixed(5);

/** An event's link on the site: its city's Events list, opened on it. */
export const eventLink = (region, id) => `${SITE}?region=${encodeURIComponent(region)}&view=events&event=${encodeURIComponent(id)}`;
/** A sport's open play on the site, on the session's day. */
export const sessionLink = (region, sport, day) => `${SITE}?region=${encodeURIComponent(region)}&view=openplay&sport=${encodeURIComponent(sport)}&day=${day}`;

/**
 * One city's widget file: { v, generatedAt, region: { id, name }, towns, events, sessions: { sport: [...] } }.
 * Events: on any day from `now` to `days` later (ongoing ones too), with coordinates, soonest
 * first. Sessions: not canceled, starting in that window, at a venue with coordinates.
 */
export function widgetFeed({ region, events = [], occurrences = [], sessions = [], venues = [], now = Date.now(), days = 7 }) {
  // Days on the city's clock: a UTC day starts at 4 PM in Seattle (Dec 5 2026).
  const tz = region.timezone ?? TZ;
  const today = dateIn(now, tz), last = addDays(today, days);
  const ev = events
    .filter((e) => e.region === region.id && Number.isFinite(e.lat) && Number.isFinite(e.lng))
    .map(tidyTimes) // believable times, whatever wrote the feed (lib/event-times.js)
    // A pop-up on listed days (`dates`) shows as its next day in the window, if it has one.
    .map((e) => (Array.isArray(e.dates) && e.dates.length ? { ...e, startDate: e.dates.find((d) => d >= today && d <= last) ?? '', endDate: undefined } : e))
    .filter((e) => e.startDate && (e.endDate ?? e.startDate) >= today && e.startDate <= last)
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || (a.startTime ?? '').localeCompare(b.startTime ?? ''))
    .map((e) => ({
      id: e.id, title: e.title, kind: e.kind ?? e.category ?? 'event',
      start: e.startDate, ...(e.endDate && e.endDate !== e.startDate ? { end: e.endDate } : {}),
      ...(e.startTime ? { time: e.startTime } : {}), ...(e.endTime && e.endTime !== e.startTime ? { endTime: e.endTime } : {}),
      venue: e.venue ?? null, city: e.city ?? null, lat: round(e.lat), lng: round(e.lng),
      ...(e.avatar ? { avatar: e.avatar } : {}), url: eventLink(region.id, e.id),
    }));
  const venueOf = new Map(venues.filter((v) => Number.isFinite(v.lat) && Number.isFinite(v.lng)).map((v) => [v.id, v]));
  const sessionVenue = new Map(sessions.map((s) => [s.id, s.venueId]));
  const out = {};
  const from = now, to = now + days * DAY;
  for (const o of occurrences) {
    if (o.region !== region.id || o.canceled) continue;
    const t = Date.parse(o.starts_at);
    if (!(t >= from - 3 * 3600e3 && t <= to)) continue; // started in the last 3 hours: still on
    const v = venueOf.get(sessionVenue.get(o.session_id));
    if (!v) continue;
    (out[o.sport] ??= []).push({
      id: o.id, title: o.title, starts: o.starts_at, ...(o.ends_at ? { ends: o.ends_at } : {}),
      venue: o.venue ?? v.name, city: o.city ?? v.city ?? null, lat: round(v.lat), lng: round(v.lng),
      ...(o.level ? { level: o.level } : {}), ...(o.price ? { price: o.price } : {}),
      url: o.signup_url && /^https:\/\//.test(o.signup_url) ? o.signup_url : sessionLink(region.id, o.sport, dateIn(o.starts_at, tz)),
    });
  }
  for (const list of Object.values(out)) list.sort((a, b) => a.starts.localeCompare(b.starts));
  return { v: 1, generatedAt: new Date(now).toISOString(), region: { id: region.id, name: region.name }, towns: region.towns ?? [], events: ev, sessions: out };
}

/**
 * Write every city's widget file from what the scrape and the events job published under
 * `dataDir` (events.json, regions/<id>/schedule.json and occurrences.json). Returns { id: counts }.
 */
export function runWidgetFeeds({ dataDir, regions, now = Date.now() }) {
  const read = (p, d) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return d; } };
  const events = read(join(dataDir, 'events.json'), { events: [] }).events ?? [];
  const dir = join(dataDir, 'widget');
  mkdirSync(dir, { recursive: true });
  const counts = {};
  for (const region of regions) {
    const rdir = join(dataDir, 'regions', region.id);
    if (!existsSync(rdir) && !events.some((e) => e.region === region.id)) continue;
    const schedule = read(join(rdir, 'schedule.json'), {});
    const occ = read(join(rdir, 'occurrences.json'), {}).occurrences ?? [];
    const feed = widgetFeed({ region, events, occurrences: occ, sessions: schedule.sessions ?? [], venues: schedule.venues ?? [], now });
    writeFileSync(join(dir, `${region.id}.json`), `${JSON.stringify(feed)}\n`);
    counts[region.id] = { events: feed.events.length, sessions: Object.values(feed.sessions).reduce((n, l) => n + l.length, 0) };
  }
  return counts;
}
