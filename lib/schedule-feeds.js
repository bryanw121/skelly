// An organizer's own schedule, read from the feed behind its website. Many small organizers
// (pop-ups, matcha carts, makers) keep their dates on their own site, and the page draws them
// from a feed rather than writing them into the HTML: a JSON endpoint on the same site
// (morimatchabar.com's "upcoming" list is /api/schedule) or a calendar (Google Calendar, .ics).
//
//   findScheduleFeeds(pageUrl, html, { get })  ->  [{ url, reader: 'json' | 'ical' }]
//   readScheduleFeed(feed, { get, region, today })  ->  { ok, error?, events }
//
// Only feeds on the site itself (or a public calendar it embeds) are followed, and only what the
// feed says is kept: every entry becomes one of the organizer's events, titled with its name.
// Entries marked private ("not open to the public") are dropped.
import { createHash } from 'node:crypto';
import { classify } from './event-sources.js';
import { icsTime, parseIcs } from '../scripts/adapters/ical.mjs';

const MAX_SCRIPTS = 4;
const API_WORDS = '(?:schedule|events?|calendar|pop-?ups?|upcoming|dates)';
const API_PATH = new RegExp(`["'\`](/api/[A-Za-z0-9_/-]*?${API_WORDS}[A-Za-z0-9_/-]*)["'\`]`, 'gi');
const PRIVATE = /\bnot open to the public\b|\bprivate (event|party)\b|\binvite[- ]only\b|\bclosed to the public\b/i;
const SMALL = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'x', 'with']);
const norm = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '');
const clean = (s) => String(s ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const sameSite = (a, b) => { try { return new URL(a).hostname.replace(/^www\./, '') === new URL(b).hostname.replace(/^www\./, ''); } catch { return false; } };

/** "solidcore domain" -> "Solidcore Domain"; words already capitalised or with digits stay. */
export function titleCase(s) {
  return clean(s).split(' ').map((w, i) => (/[A-Z]/.test(w) || /\d/.test(w) ? w : SMALL.has(w) && i ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
}

/** Same-site paths a page or its script names for a schedule: "/api/schedule". */
export function apiPaths(text) {
  return [...new Set([...String(text).matchAll(API_PATH)].map((m) => m[1]))].slice(0, 6);
}

/** Calendar feeds a page links or embeds: .ics links, webcal:, a Google Calendar embed. */
export function icalLinks(html, pageUrl) {
  const out = new Set();
  const text = String(html).replace(/&amp;/g, '&');
  for (const m of text.matchAll(/(?:href|src)=["']([^"']+)["']/gi)) {
    const raw = m[1];
    let u;
    try { u = new URL(raw.replace(/^webcal:/i, 'https:'), pageUrl); } catch { continue; }
    if (u.protocol !== 'https:') continue;
    if (/\.ics$/i.test(u.pathname)) out.add(u.href);
    else if (u.hostname === 'calendar.google.com' && /\/calendar\/(u\/\d+\/)?embed/.test(u.pathname)) {
      for (const src of u.searchParams.getAll('src')) if (/^[\w.@%+-]{3,200}$/.test(src)) out.add(`https://calendar.google.com/calendar/ical/${encodeURIComponent(src)}/public/basic.ics`);
    }
  }
  return [...out].slice(0, 4);
}

/** Script files the page loads from its own site. */
export function ownScripts(html, pageUrl) {
  const out = [];
  for (const m of String(html).matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)) {
    try { const u = new URL(m[1], pageUrl); if (u.protocol === 'https:' && sameSite(u.href, pageUrl)) out.push(u.href); } catch { /* not a url */ }
  }
  return out.slice(0, MAX_SCRIPTS);
}

/**
 * The schedule feeds behind a page: calendars it embeds, then JSON endpoints its HTML or its own
 * scripts name, each kept only if it answers with entries that have dates.
 */
export async function findScheduleFeeds(pageUrl, html, { get }) {
  const feeds = icalLinks(html, pageUrl).map((url) => ({ url, reader: 'ical' }));
  const paths = new Set(apiPaths(html));
  for (const src of ownScripts(html, pageUrl)) {
    if (paths.size >= 6) break;
    const r = await get(src).catch(() => ({ ok: false }));
    if (r.ok) for (const p of apiPaths(r.text)) paths.add(p);
  }
  for (const p of paths) {
    const url = new URL(p, pageUrl).href;
    const r = await get(url).catch(() => ({ ok: false }));
    if (!r.ok) continue;
    let data;
    try { data = JSON.parse(r.text); } catch { continue; }
    if (jsonRecords(data).length) feeds.push({ url, reader: 'json' });
  }
  return feeds;
}

const DATE_KEYS = ['rawDate', 'startDate', 'start_date', 'start', 'startsAt', 'starts_at', 'date', 'day'];
const TITLE_KEYS = ['title', 'name', 'summary', 'eventName'];
const PLACE_KEYS = ['location', 'venue', 'address', 'place', 'where'];
const pick = (o, keys) => { for (const k of keys) { const v = o[k]; if (typeof v === 'string' && v.trim()) return v; if (v && typeof v === 'object' && !Array.isArray(v)) { const s = v.name ?? v.address ?? v.dateTime ?? v.date; if (typeof s === 'string' && s.trim()) return s; } } return null; };

/** Clock times out of "9:00 am – 2:00 pm", "8:30AM-1:30PM", "7pm". */
export function timesOf(text) {
  const out = [];
  for (const m of String(text ?? '').matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\b\.?/gi)) {
    let h = +m[1] % 12; if (m[3].toLowerCase() === 'p') h += 12;
    out.push(`${String(h).padStart(2, '0')}:${m[2] ?? '00'}`);
  }
  return { start: out[0] ?? null, end: out[1] ?? null };
}

/** Every object in a JSON answer that reads as a dated entry: { id, date, time, title, place, description }. */
export function jsonRecords(data) {
  const out = [];
  const walk = (v, depth) => {
    if (depth > 6 || out.length > 400) return;
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
    if (!v || typeof v !== 'object') return;
    const when = pick(v, DATE_KEYS);
    const m = when && /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(when);
    const title = pick(v, TITLE_KEYS);
    if (m && title) {
      const t = timesOf(v.time ?? v.hours ?? '');
      const endRaw = pick(v, ['endDate', 'end_date', 'end', 'endsAt', 'ends_at']);
      const e = endRaw && /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(endRaw);
      out.push({
        id: String(v.id ?? v.uid ?? `${m[1]}-${title}`).slice(0, 120),
        date: m[1], start: m[2] ? `${m[2]}:${m[3]}` : t.start, end: e?.[2] && e[1] === m[1] ? `${e[2]}:${e[3]}` : t.end,
        title: clean(title), place: clean(pick(v, PLACE_KEYS)), description: clean(v.description ?? v.details ?? v.notes ?? ''),
      });
      return;
    }
    for (const x of Object.values(v)) walk(x, depth + 1);
  };
  walk(data, 0);
  return out;
}

/** Entries of a calendar feed, in the same shape. */
export function icsRecords(text, timezone) {
  const out = [];
  for (const ev of parseIcs(text)) {
    if (/^CANCELLED$/i.test(ev.STATUS?.value ?? '')) continue;
    const s = icsTime(ev.DTSTART, timezone), e = icsTime(ev.DTEND, timezone);
    const title = clean(ev.SUMMARY?.value?.replace(/\\([,;\\])/g, '$1'));
    if (!s?.date || !title) continue;
    out.push({ id: String(ev.UID?.value ?? `${s.date}-${title}`).slice(0, 120), date: s.date, start: s.time ?? null, end: e?.date === s.date ? e.time ?? null : null, title, place: clean(ev.LOCATION?.value?.replace(/\\([,;\\])/g, '$1')), description: clean(ev.DESCRIPTION?.value?.replace(/\\n/g, ' ')) });
  }
  return out;
}

/** A place line as Skelly shows venues: "96 red river st, austin, tx 78701, usa" -> "96 Red River St". */
function venueOf(place, title, organizer) {
  const street = titleCase(place.replace(/,\s*(usa|united states)$/i, '').replace(/,\s*[a-z .]+,\s*[a-z]{2}\s*\d{5}(-\d{4})?$/i, '').replace(/,\s*[a-z]{2}\s*\d{5}(-\d{4})?$/i, ''));
  const name = titleCase(stripOrganizer(title, organizer));
  if (!street) return name || null;
  if (!/^\d/.test(street) || !name || norm(street).includes(norm(name))) return street;
  return `${name}, ${street}`;
}

/** "1 hotel x mori" -> "1 hotel" when the organizer is Mori Matcha. */
function stripOrganizer(title, organizer) {
  const first = String(organizer ?? '').toLowerCase().split(/\s+/)[0];
  if (!first || first.length < 3) return title;
  return title.replace(new RegExp(`\\s*[x×+&]\\s*${first}\\b[^,]*$`, 'i'), '').replace(new RegExp(`^${first}\\b[^,]*?\\s*[x×+&]\\s*`, 'i'), '').trim() || title;
}

/** Records -> feed events, every one the organizer's own. */
export function recordsToEvents(records, { organizer, pageUrl, feedUrl, region, today, until = null }) {
  const seen = new Set();
  const out = [];
  for (const r of records) {
    if (r.date < today || (until && r.date > until)) continue;
    if (PRIVATE.test(`${r.title} ${r.description}`)) continue;
    const venue = venueOf(r.place || r.title, r.title, organizer);
    if (!venue) continue;
    const at = stripOrganizer(r.title, organizer);
    const title = norm(r.title).includes(norm(organizer)) ? titleCase(r.title) : `${organizer} at ${titleCase(at)}`;
    const id = `evt-${createHash('sha256').update(`${feedUrl}|${r.id}|${r.date}`).digest('hex').slice(0, 16)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const { kind, tags } = classify(`${organizer} ${r.title}`, r.description);
    out.push({
      id, category: tags.includes('asian-inspired') && kind === 'popup' ? 'asian-inspired' : kind, kind, tags,
      title, venue, city: region?.city ?? null, startDate: r.date,
      ...(r.start && r.start !== '00:00' ? { startTime: r.start } : {}),
      ...(r.end && r.start && r.end > r.start ? { endTime: r.end } : {}),
      sourceUrl: pageUrl, source: organizer,
      ...(r.description ? { description: r.description.slice(0, 180) } : {}),
      region: region?.id ?? null,
    });
  }
  return out;
}

/** Read one configured feed: { url, reader, page, organizer }. */
export async function readScheduleFeed(feed, { get, region, today, timezone }) {
  const r = await get(feed.url).catch((e) => ({ ok: false, status: e.message }));
  if (!r.ok) return { ok: false, error: `${feed.url}: ${r.status}`, events: [] };
  let records;
  try { records = feed.reader === 'ical' ? icsRecords(r.text, timezone ?? region?.timezone) : jsonRecords(JSON.parse(r.text)); } catch (e) { return { ok: false, error: `${feed.url}: not readable (${String(e.message).slice(0, 60)})`, events: [] }; }
  return { ok: true, events: recordsToEvents(records, { organizer: feed.organizer, pageUrl: feed.page ?? feed.url, feedUrl: feed.url, region, today }) };
}
