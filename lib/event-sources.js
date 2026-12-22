// Events from organizers' and listing sites' own pages (config/events.json), merged into the
// events feed (public/data/events.json). Each page is read for schema.org Event objects in its
// JSON-LD (AllEvents category pages, Visit Austin's event lists, organizers' pages): the same
// structured data those sites publish for search engines. Only pages robots.txt allows are
// listed in the config; sites that block automated reading (Do512, Eventbrite, the Austin
// Chronicle) or need a sign-in (Instagram) are never read.
//
// Kept: markets, pop-ups, fairs, festivals and seasonal things (lights, holiday markets);
// dropped: classes, talks, networking and anything outside the region. Each kept event gets a
// kind (popup / seasonal) and tags (asian-inspired), the same shape the site reads.

import { createHash } from 'node:crypto';
import { kmBetween } from './geocode.js';
import { readScheduleFeed } from './schedule-feeds.js';
import { tidyTimes } from './event-times.js';
import { localDateTime } from './time.js';

const DATE = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2}))?/;
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…' };
export const decode = (s) => String(s ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENTITIES[e.toLowerCase()] ?? m));
const clean = (s) => decode(String(s ?? '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

/** Every schema.org Event in a page's JSON-LD (nested @graph, ItemList items included). */
export function jsonLdEvents(html) {
  const out = [];
  const walk = (o) => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) { o.forEach(walk); return; }
    const types = [].concat(o['@type'] ?? []);
    if (types.some((t) => /Event$/.test(String(t))) && o.name && o.startDate) { out.push(o); return; }
    for (const v of Object.values(o)) walk(v);
  };
  for (const m of String(html).matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { walk(JSON.parse(m[1].trim())); } catch { /* a broken block is skipped */ }
  }
  return out;
}

/**
 * The hours on an event's own page, for a listing that gave only its date: the page's Event that
 * starts on `startDate`, when its time is local (no "Z" or +00:00) and not midnight.
 * → { startTime?, endTime? } ({} when the page has none).
 */
export function pageHours(html, startDate) {
  for (const o of jsonLdEvents(html)) {
    const raw = String(o.startDate), s = raw.match(DATE);
    if (!s || s[1] !== startDate || !s[2] || /(Z|\+00:?00)$/.test(raw) || `${s[2]}:${s[3]}` === '00:00') continue;
    const e = o.endDate ? String(o.endDate).match(DATE) : null;
    const end = e && e[2] && e[1] === startDate && `${e[2]}:${e[3]}` > `${s[2]}:${s[3]}` && `${e[2]}:${e[3]}` !== '23:59' ? `${e[2]}:${e[3]}` : null;
    return { startTime: `${s[2]}:${s[3]}`, ...(end ? { endTime: end } : {}) };
  }
  return {};
}
/**
 * Fill in hours for listing events that have none, from each event's own page: read once and
 * remembered in `cache` ({ [url]: { checkedAt, startTime?, endTime? } }; a page without hours is
 * asked again after 3 days), at most `limit` pages a run, only where the site's robots.txt allows.
 * Mutates the events and the cache; returns how many pages it read.
 */
export async function fillHours(events, cache, { get, allowed, now, limit = 25 }) {
  let read = 0;
  for (const ev of events) {
    if (ev.startTime || !ev.sourceUrl) continue;
    let c = cache[ev.sourceUrl];
    const due = !c || (!c.startTime && now - Date.parse(c.checkedAt) > 3 * 864e5);
    if (due && read < limit && await allowed(ev.sourceUrl)) {
      read++;
      const r = await get(ev.sourceUrl).catch(() => ({ ok: false }));
      if (r.ok) c = cache[ev.sourceUrl] = { checkedAt: new Date(now).toISOString(), ...pageHours(r.text, ev.startDate) };
    }
    if (c?.startTime) { ev.startTime = c.startTime; if (c.endTime && !ev.endDate) ev.endTime = c.endTime; }
  }
  for (const url of Object.keys(cache)) if (now - Date.parse(cache[url].checkedAt) > 120 * 864e5) delete cache[url];
  return read;
}

const KEEP = /\b(markets?|bazaars?|pop[- ]?ups?|cook[- ]?offs?|supper clubs?|food trucks?|fairs?|festivals?|fest|expo|makers|craft|artisan|vendors?|flea|night market|holiday|christmas|xmas|santa|lights|luminations|tree lighting|winter|thanksgiving|halloween|new year|lunar|matsuri|parade|trail of lights)\b/i;
const DROP = /\b(class|classes|workshop|summit|webinar|meetup|networking|conference|seminar|course|bootcamp|training|startups?|career|job fair|hiring|info session|orientation|marketing|investor|panel|lecture|preview|worship|mass|service|concert|comedy|tour|recipes?|cookin'?|cooking|meal|bash|registration)\b|\blive:/i;
const SEASONAL = /\b(holiday|christmas|xmas|santa|winter|lights|luminations|tree lighting|thanksgiving|halloween|new year|hanukkah|chanukah|kwanzaa|valentine|easter|pumpkin|fall fest|spring fest|lunar new year|d[ií]a de (los )?muertos|mardi gras|trail of lights|peppermint|yule|noel|jingle)\b/i;
const ASIAN = /\b(asian|japan|japanese|matcha|mochi|boba|korean|k-?pop|chinese|lunar new year|vietnam(ese)?|pho|banh mi|thai|ramen|sushi|dumplings?|filipino|taiwan(ese)?|hong kong|anime|matsuri|izakaya|onigiri|hojicha|kimchi|indian|diwali|holi)\b/i;

/** Whether a listing is the kind of thing the Events tab is for. */
export const isWanted = (title, description = '') => KEEP.test(`${title} ${description}`) && !DROP.test(title);
/** popup or seasonal, and the tags, from the title and description. */
export function classify(title, description = '') {
  const text = `${title} ${description}`;
  return { kind: SEASONAL.test(text) ? 'seasonal' : 'popup', tags: ASIAN.test(text) ? ['asian-inspired'] : [] };
}

const money = (n) => (Number(n) === 0 ? 'Free' : Number.isFinite(Number(n)) ? `$${Number(n) % 1 ? Number(n).toFixed(2) : Number(n)}` : null);
function priceOf(offers) {
  const list = [].concat(offers ?? []).filter(Boolean);
  if (!list.length) return null;
  const nums = list.flatMap((o) => [o.lowPrice, o.price, o.highPrice]).map(Number).filter(Number.isFinite);
  if (!nums.length) return null;
  const lo = Math.min(...nums), hi = Math.max(...nums);
  return lo === 0 && hi === 0 ? 'Free' : lo === hi ? money(lo) : `${money(lo)}–${money(hi)}`.replace('Free–', '$0–');
}
const short = (s, n = 180) => { const t = clean(s); if (t.length <= n) return t || null; const cut = t.slice(0, n); const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! ')); return `${(end > 60 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '')).trim()}${end > 60 ? '' : '…'}`; };
const hhmm = (h, m) => (h ? `${h}:${m}` : null);

const MONTHS = '(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
/** A listing's title without its decorations: emoji, a trailing date ("✨ Nov. 21"), "| AUSTIN". */
export function tidyTitle(t) {
  return clean(t).replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(new RegExp(`[\\s,|–-]*${MONTHS}\\s+\\d{1,2}(st|nd|rd|th)?(,?\\s*\\d{4})?\\s*$`, 'i'), '')
    .replace(/\s*[|–-]\s*(austin|atx)(,?\s*tx)?\s*$/i, '')
    .replace(/[\s!|–-]+$/, '').replace(/\s+/g, ' ').trim()
    // "JAPAN Fes Texas Unlimited | All-You-Can-Eat Japanese Festival" → the name before the tagline.
    .replace(/^(.{6,}?)\s+[|–-]\s+.*$/, (m, head) => (head.trim().split(/\s+/).length >= 2 ? head.trim() : m));
}

/** A schema.org date as [all, YYYY-MM-DD, HH, MM] on the city's clock; one with an offset is converted. */
export function cityClock(raw, timeZone) {
  const str = String(raw ?? ''), m = str.match(DATE);
  if (!m || !m[2] || !timeZone || !/(Z|[+-]\d{2}:?\d{2})$/.test(str) || Number.isNaN(Date.parse(str))) return m;
  const { date, time } = localDateTime(Date.parse(str), timeZone);
  return [str, date, time.slice(0, 2), time.slice(3)];
}
/** A schema.org Event as a feed event, or null when it isn't one we keep. */
export function toFeedEvent(o, { source, region, today }) {
  const title = tidyTitle(o.name);
  const description = short(o.description);
  if (!title || !isWanted(title, description ?? '')) return null;
  // A time with an offset ("…T02:00:00Z") is an instant: read it on the city's clock, not as written (Dec 16 2026).
  const s = cityClock(o.startDate, region?.timezone), e = o.endDate ? cityClock(o.endDate, region?.timezone) : null;
  if (!s) return null;
  const startDate = s[1], endDate = e && e[1] > startDate ? e[1] : null;
  if ((endDate ?? startDate) < today) return null;
  const place = [].concat(o.location ?? [])[0] ?? {};
  const addr = place.address ?? {};
  const street = clean(typeof addr === 'string' ? addr : addr.streetAddress).replace(/,\s*(United States|USA)$/i, '').replace(/,\s*[A-Za-z .]+,\s*TX\s*\d{5}(-\d{4})?$/i, '');
  const name = clean(place.name);
  // "Name, street", or one of them when the other says the same ("6100 Airport Blvd" and "6100 Airport Boulevard").
  const sameNumber = /^\d+\s/.test(name) && name.split(' ')[0] === street.split(' ')[0];
  const venue = (sameNumber ? street || name : [name, street && !name.toLowerCase().includes(street.toLowerCase().split(',')[0]) ? street : ''].filter(Boolean).join(', ')) || null;
  if (!venue) return null;
  const lat = Number(place.geo?.latitude), lng = Number(place.geo?.longitude);
  const located = Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0;
  if (located && region?.center && region?.radiusKm && kmBetween(region.center, [lat, lng]) > region.radiusKm) return null;
  const city = clean(typeof addr === 'object' ? addr.addressLocality : '') || region?.city || null;
  const url = String(o.url ?? o['@id'] ?? '').split('#')[0];
  if (!/^https:\/\//.test(url)) return null;
  const { kind, tags } = classify(title, description ?? '');
  return tidyTimes({
    id: `evt-${createHash('sha256').update(`${url}|${startDate}`).digest('hex').slice(0, 16)}`,
    category: tags.includes('asian-inspired') && kind === 'popup' ? 'asian-inspired' : kind, // for older readers
    kind, tags, title, venue, city, startDate,
    ...(endDate ? { endDate } : {}),
    ...(hhmm(s[2], s[3]) && hhmm(s[2], s[3]) !== '00:00' ? { startTime: hhmm(s[2], s[3]) } : {}),
    ...(e && hhmm(e[2], e[3]) && hhmm(e[2], e[3]) !== '00:00' && hhmm(e[2], e[3]) !== '23:59' ? { endTime: hhmm(e[2], e[3]) } : {}),
    ...(priceOf(o.offers) ? { price: priceOf(o.offers) } : {}),
    sourceUrl: url, source,
    ...(description ? { description } : {}),
    region: region?.id ?? 'austin',
    ...(located ? { lat: +lat.toFixed(5), lng: +lng.toFixed(5), located: 'source' } : {}),
  });
}

/** Event pages read per source per run when following a listing's links (`follow`). */
export const FOLLOW_MAX = 25;

/** What happened to a source's followed event pages, for its log line and a failed read's reason (#518). */
export function followNote(f) {
  if (!f) return '';
  if (!f.links) return 'event pages: its listings link to none';
  const parts = [`${f.read} of ${f.links} read`];
  if (f.closed) parts.push(`${f.closed} closed by robots.txt`);
  if (f.failed) parts.push(`${f.failed} failed (last: ${f.last})`);
  return `event pages: ${parts.join(', ')}`;
}

/**
 * The links on a listing page that go to one event's own page on the same site: `pattern` is
 * matched against the path ("^/event/[^/]+/\\d+/$" for Visit Austin). In page order, once each.
 */
export function eventLinks(html, pageUrl, pattern) {
  const base = new URL(pageUrl);
  const out = [];
  for (const m of String(html).matchAll(/href="([^"]+)"/gi)) {
    let u;
    try { u = new URL(decode(m[1]), base); } catch { continue; }
    if (u.origin !== base.origin || !pattern.test(u.pathname)) continue;
    const link = `${u.origin}${u.pathname}`;
    if (!out.includes(link)) out.push(link);
  }
  return out;
}

/**
 * Read every configured page; returns { results: [{ id, ok, error, events }] }.
 * A source with `follow` (a path pattern) also reads the event pages its listings link to and
 * don't describe themselves: Visit Austin's lists carry structured data for three featured
 * events and only links for the rest (Trail of Lights, The Nutcracker…). Those pages are read
 * only where robots.txt allows (`allowed`), at most `followMax` (FOLLOW_MAX) a run.
 */
export async function readEventSources(config, { get, today, regions, allowed = null }) {
  const results = [];
  for (const src of config.sources ?? []) {
    const region = regions.find((r) => r.id === (src.region ?? 'austin'));
    const events = [];
    let failed = 0, error = null;
    const place = region && { ...region, city: region.name?.split(',')[0] };
    const pages = [];
    for (const url of src.urls ?? []) {
      const r = await get(url).catch((e) => ({ ok: false, status: e.message }));
      if (!r.ok) { failed++; error = `${url}: ${r.status}`; continue; }
      pages.push({ url, text: r.text });
      for (const o of jsonLdEvents(r.text)) {
        const ev = toFeedEvent(o, { source: src.name, region: place, today });
        if (ev && !events.some((x) => x.id === ev.id)) events.push(ev);
      }
    }
    let followed = null;
    if (src.follow && allowed) {
      const pattern = new RegExp(src.follow);
      const have = new Set(events.map((e) => e.sourceUrl));
      const links = [...new Set(pages.flatMap((p) => eventLinks(p.text, p.url, pattern)))].filter((u) => !have.has(u)).slice(0, src.followMax ?? FOLLOW_MAX);
      followed = { links: links.length, read: 0, closed: 0, failed: 0, last: null };
      for (const link of links) {
        if (!(await allowed(link).catch(() => false))) { followed.closed++; continue; }
        const r = await get(link).catch((e) => ({ ok: false, status: e.message }));
        if (!r.ok) { followed.failed++; followed.last = r.status ?? 'no answer'; continue; } // one event page missing doesn't fail the source
        followed.read++;
        for (const o of jsonLdEvents(r.text)) {
          const ev = toFeedEvent({ ...o, url: o.url ?? o['@id'] ?? link }, { source: src.name, region: place, today });
          if (ev && !events.some((x) => x.id === ev.id)) events.push(ev);
        }
      }
    }
    // An organizer's own schedule feed (lib/schedule-feeds.js): a JSON endpoint or a calendar.
    for (const feed of src.feeds ?? []) {
      const r = await readScheduleFeed({ ...feed, organizer: feed.organizer ?? src.name }, { get, today, region: region && { ...region, city: region.name?.split(',')[0] }, timezone: region?.timezone });
      if (!r.ok) { failed++; error = r.error; continue; }
      for (const ev of r.events) if (!events.some((x) => x.id === ev.id)) events.push(ev);
    }
    let ok = failed < (src.urls ?? []).length + (src.feeds ?? []).length;
    // Its listings link to event pages and not one of them could be read: that's a failed read
    // too, not a smaller list (#518: Visit Austin gave its 3 featured events of 7, and no reason).
    if (ok && followed?.links && !followed.read) { ok = false; error = `none of its ${followed.links} event pages read`; }
    results.push({ id: src.id, ok, error: ok ? null : error, events, ...(followed ? { followed } : {}) });
  }
  return results;
}

const STOP = new Set(['the', 'a', 'an', 'and', 'of', 'at', 'in', 'on', 'austin', 'atx', 'tx', 'annual', '2026', '2027', 'presents', 'x', 'with']);
const words = (t) => new Set(String(t).toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w)));
/**
 * Two listings of the same thing: their dates overlap and their titles share most words
 * ("A Christmas Affair" Nov 18–22 on one site, Nov 19–22 on another).
 */
export function sameEvent(a, b) {
  const end = (e) => e.endDate ?? e.startDate;
  if (!(a.startDate <= end(b) && b.startDate <= end(a))) return false;
  // Listings from two cities are never one event: Visit Austin's "Miracle on 5th Street" took a
  // Tacoma church's pin and moved to Seattle (Dec 2026), and kept it run after run.
  if (a.region && b.region && a.region !== b.region) return false;
  // The same series at two places on one day ("Witches Market @ Buzz Mill", "@ The Brewtorium") are two events.
  if ([a.lat, a.lng, b.lat, b.lng].every(Number.isFinite) && kmBetween([a.lat, a.lng], [b.lat, b.lng]) > 1) return false;
  // One post can announce several dates or places — those are several events. The same post
  // for the same date at the same place is one event, even if the title was tweaked between reads.
  if (a.sourceUrl && a.sourceUrl === b.sourceUrl) return true;
  const x = words(a.title), y = words(b.title);
  if (!x.size || !y.size) return false;
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared / Math.min(x.size, y.size) >= (a.startDate === b.startDate ? 0.6 : 0.8);
}

/**
 * The new feed: this run's events from the sources, plus the previous feed's events from
 * anywhere else (another discovery run's) that this run doesn't duplicate and that aren't
 * over. A source that failed keeps its last events. A listing with coordinates wins a tie.
 */
/** Reads in a row that must miss an event (and a day pass) before it leaves the feed. */
export const GRACE_READS = 3;
/**
 * How much each source's dates are trusted when two sources list the same event differently
 * (Dec 2026: AllEvents had the Armadillo Christmas Bazaar Nov 24–Dec 23; Visit Austin and the
 * bazaar itself say Dec 12–21). An aggregator that copies other sites' listings (a host in the
 * config's `aggregators`) is 1; Instagram, read from the organizers' posts, 2; an official or
 * organizer page (Visit Austin, an organizer's own feed) 3. → { [sourceId]: n }
 */
export function sourceTrust(config) {
  const hosts = new Set(config?.aggregators ?? ['allevents.in']);
  const out = { instagram: 2, 'weekly-markets': 2 };
  for (const s of config?.sources ?? []) {
    const urls = [...(s.urls ?? []), ...(s.feeds ?? []).map((f) => f.url).filter(Boolean)];
    out[s.id] = s.trust ?? (urls.length && urls.every((u) => hosts.has(new URL(u).host.replace(/^www\./, ''))) ? 1 : 3);
  }
  return out;
}

export function mergeEvents(previous, results, today, sourceNames, trust = {}) {
  const fromSources = new Set(sourceNames);
  const failed = new Set(results.filter((r) => !r.ok).map((r) => r.id));
  // A failed source's last events are kept; whatever it did read this run counts too (the markets
  // read reports a failure when one region has had no answer for days, with the others' markets).
  const fresh = results.flatMap((r) => r.events ?? []);
  const upcoming = (previous?.events ?? []).filter((e) => (e.endDate ?? e.startDate) >= today);
  const kept = upcoming.filter((e) => !fromSources.has(e.source) || failed.has(e.sourceId));
  // Grace before removal (#231, step 4): a source that answered but no longer lists an upcoming
  // event may just have had a bad day (a shorter page, a reordered list). The event stays, marked
  // `unconfirmedSince`, until GRACE_READS reads in a row have missed it and a day has passed.
  for (const e of upcoming) {
    if (!fromSources.has(e.source) || failed.has(e.sourceId) || fresh.some((f) => f.id === e.id || sameEvent(f, e))) continue;
    const missedReads = (e.missedReads ?? 0) + 1, since = e.unconfirmedSince ?? today;
    if (missedReads >= GRACE_READS && Date.parse(`${today}T00:00:00Z`) - Date.parse(`${since}T00:00:00Z`) >= 864e5) continue;
    kept.push({ ...e, missedReads, unconfirmedSince: since });
  }
  const out = [];
  for (let e of [...fresh, ...kept]) {
    const twin = out.findIndex((x) => sameEvent(x, e));
    if (twin < 0) { out.push(e); continue; }
    // Keep the copy from the more trusted source (its dates and title), else the first (this run's),
    // borrowing the other's pin, address, times and price when it has none.
    const rank = (x) => trust[x.sourceId] ?? 2;
    if (rank(e) > rank(out[twin])) [out[twin], e] = [e, out[twin]];
    const a = out[twin];
    if (!Number.isFinite(a.lat) && Number.isFinite(e.lat)) out[twin] = { ...a, lat: e.lat, lng: e.lng, located: e.located, ...(/\d/.test(a.venue) ? {} : { venue: e.venue }) };
    for (const k of ['startTime', 'endTime', 'price', 'description', 'dates']) if (out[twin][k] == null && e[k] != null) out[twin] = { ...out[twin], [k]: e[k] };
  }
  // A listing without a pin borrows one from the last feed's copy of the same event (the same
  // source's earlier copy included), so a pin placed once isn't lost on the next read.
  for (let i = 0; i < out.length; i++) {
    if (Number.isFinite(out[i].lat)) continue;
    const prev = (previous?.events ?? []).find((p) => Number.isFinite(p.lat) && sameEvent(out[i], p));
    if (prev) out[i] = { ...out[i], lat: prev.lat, lng: prev.lng, located: prev.located, ...(/\d/.test(out[i].venue ?? '') || !prev.venue ? {} : { venue: prev.venue }) };
  }
  // Listed days set on the last feed's copy (by hand, or by an earlier read) stay when a re-read
  // finds the same event without them: a monthly pop-up doesn't turn back into a run.
  for (let i = 0; i < out.length; i++) {
    if (out[i].dates) continue;
    const prev = (previous?.events ?? []).find((p) => Array.isArray(p.dates) && (p.id === out[i].id || sameEvent(out[i], p)));
    if (prev) out[i] = { ...out[i], dates: prev.dates };
  }
  // When Skelly first listed each event (the site's For you lifts new finds for a week): a copy in
  // the last feed keeps its date (none, for events from before this was recorded); anything else is new today.
  for (let i = 0; i < out.length; i++) {
    const prev = (previous?.events ?? []).find((p) => p.id === out[i].id || sameEvent(out[i], p));
    const firstSeen = prev ? prev.firstSeen : today;
    if (firstSeen) out[i] = { ...out[i], firstSeen }; else { const { firstSeen: _, ...rest } = out[i]; out[i] = rest; }
  }
  return out.map((e) => tidyTimes(tidyDates(e))).sort((a, b) => a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title));
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
/**
 * An event's listed days (`dates`, Dec 4, 2026), made consistent: real days, sorted, no repeats,
 * startDate the first and endDate the last; a single day is a plain one-day event. Without
 * `dates` (or with none usable) the event is unchanged and runs every day from start to end.
 */
export function tidyDates(e) {
  if (!Array.isArray(e?.dates)) return e;
  const days = [...new Set(e.dates.filter((d) => typeof d === 'string' && ISO_DAY.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`))))].sort();
  const { dates: _, endDate: __, ...rest } = e;
  if (days.length === 0) return { ...rest, ...(e.endDate ? { endDate: e.endDate } : {}) };
  if (days.length === 1) return { ...rest, startDate: days[0] };
  return { ...rest, startDate: days[0], endDate: days[days.length - 1], dates: days };
}

/**
 * Listing events another writer dropped. The feed has more than one writer (the listing readers
 * here, and an agent that adds Instagram finds), and a writer that rewrites the whole file can
 * leave the listing events out. `cached` is what the listing readers last found: any of those
 * still upcoming and no longer in the feed come back, so one writer never costs another its rows.
 */
export function missingListings(feedEvents, cached, today) {
  const have = feedEvents ?? [];
  return (cached ?? []).filter((e) => (e.endDate ?? e.startDate) >= today && !have.some((x) => sameEvent(x, e)));
}

/**
 * The ledger of accounts the feed has credited ("Instagram @x"), across runs:
 * { handle: { events: [event ids], first, last } }. A scout (an agent, a person) finds events by
 * hand; the ledger is how a repeat find turns into a fixed source (promotedAccounts).
 */
export function creditAccounts(ledger, events, today, handleOf) {
  const out = structuredClone(ledger ?? {});
  for (const e of events ?? []) {
    const h = handleOf(e.source);
    if (!h || !e.id) continue;
    const row = out[h] ?? (out[h] = { events: [], first: today, last: today });
    if (!row.events.includes(e.id)) { row.events = [...row.events, e.id].slice(-50); row.last = today; }
  }
  return out;
}
/** Accounts credited with `min` or more different events that aren't already followed or set aside: read by rule from now on. */
export const promotedAccounts = (ledger, known, min = 2) => Object.entries(ledger ?? {})
  .filter(([h, r]) => (r.events?.length ?? 0) >= min && !known.has(h)).map(([h]) => h).sort();

/** What a city's AllEvents listing reads (the categories Austin's, Houston's and Seattle's use). */
export const ALLEVENTS_CATEGORIES = ['markets', 'festivals', 'food-drinks', 'pop-up', 'christmas', 'shopping', 'exhibitions', 'night-market', 'art'];

/**
 * Every region gets an AllEvents listing without a line of config (Dec 4, 2026: Seattle's first
 * 112 events came from it). A region whose config already reads allevents.in/<slug>/ keeps its
 * own; others get the default, its slug from region.json's `allevents` or its id. A source the
 * config lists is never changed.
 */
export function withCityListings(config, regions) {
  const sources = [...(config?.sources ?? [])];
  for (const r of regions ?? []) {
    const slug = r.allevents ?? r.id;
    const has = sources.some((s) => (s.region ?? 'austin') === r.id && (s.urls ?? []).some((u) => u.startsWith(`https://allevents.in/${slug}/`)));
    if (!has && !sources.some((s) => s.id === `allevents-${r.id}`)) sources.push({ id: `allevents-${r.id}`, name: 'AllEvents', region: r.id, urls: ALLEVENTS_CATEGORIES.map((c) => `https://allevents.in/${slug}/${c}`) });
  }
  return { ...config, sources };
}
