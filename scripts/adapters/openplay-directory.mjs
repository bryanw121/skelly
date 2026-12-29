// OpenPlay's public directory of club open play: one page per market (openplaymap.com/open-play/<market>),
// server-rendered, with every session's club, street address, times and booking link.
//
// options.market   the page to read ("houston"). Every club on it is taken, so a club the directory
//                  adds shows up by itself. Its street address is geocoded (US Census, once per
//                  address and run) for the map, unless the club is already in the region's venues.json.
// options.venues   Austin's older form: only these clubs, by slug, each held to its own booking host.
// options.exclude  regex on a club's slug or name to leave out (market form).
import { get } from '../../lib/http.js';
import { censusUrl, parseCensus } from '../../lib/geocode.js';
import { pageObjects, findObject } from '../../lib/public-page-data.js';
import { addDays, localDateTime } from '../../lib/time.js';
import { contentHash } from '../../lib/health.js';

export const id = 'openplay-directory';

export const needsBrowser = false;
export const pageOf = (options) => `https://openplaymap.com/open-play/${options?.market ?? 'austin'}`;
// Where a club's own booking may live. A link anywhere else is withheld.
const COURTRESERVE = /^\/Online\/Events\/Details\/\d+\//;
const PODPLAY = /^\/community\/events\/[a-z0-9-]+$/;
// Names that say a session is not open to every player (private bookings, ladies/men-only,
// members-only, invite-only). Not public drop-in, so never imported as open play.
const RESTRICTED = /\b(private|ladies|women|womens|men|mens|invite|invitation|invitational|only)\b/i;

export function eventTimes(start, end, timezone = 'America/Chicago') {
  const a = Date.parse(String(start).replace(/^\$D/, '')), b = Date.parse(String(end).replace(/^\$D/, ''));
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a || b - a > 12 * 3600000) throw new Error('Invalid event times');
  const s = localDateTime(a, timezone), e = localDateTime(b, timezone);
  if (s.date !== e.date && !(addDays(s.date, 1) === e.date && e.time === '00:00')) throw new Error('Unsupported overnight event');
  return { date: s.date, start: s.time, end: s.date === e.date ? e.time : '24:00' };
}

/** Whether a session's link is a booking page of the club (`venue`: Austin's per-club rule, or null). */
function bookable(url, venue) {
  const { hostname: host, pathname: path } = url;
  const numbered = /^\d+$/.test(url.searchParams.get('resId') ?? '');
  if (url.protocol !== 'https:') return false;
  if (venue?.bookingHost) return host === venue.bookingHost && (venue.bookingPathPrefix ? path.startsWith(venue.bookingPathPrefix) && numbered : PODPLAY.test(path));
  // mobileapp: the same pages under CourtReserve's other address (Courtside Kitchen, Fort Worth).
  return host === 'app.courtreserve.com' || host === 'mobileapp.courtreserve.com' ? COURTRESERVE.test(path) && numbered : /^[a-z0-9-]+\.podplay\.app$/.test(host) && PODPLAY.test(path);
}

/** "830 Katy Ft Bend Rd, Katy, TX" -> its city, and the address when it has a street number to place it by. */
export function placeOf(address) {
  const m = String(address ?? '').trim().match(/^(.*?),\s*([^,]+),\s*([A-Z]{2})\b/);
  if (!m) return { city: null };
  const parts = String(address).split(',').map((x) => x.trim());
  const at = parts.findIndex((x) => /^[A-Z]{2}\b/.test(x));
  const city = parts[at - 1] ?? m[2];
  return { city, ...(/^\d/.test(parts[0]) ? { address: String(address).trim() } : {}) };
}

export function parse(html, ref, options, timezone) {
  const data = findObject(pageObjects(html), (x) => Array.isArray(x.initialData?.events))?.initialData;
  if (!data) throw new Error('OpenPlay directory event list missing');
  const checked = Date.parse(data.checkedAt);
  if (data.mode !== 'live' || data.freshnessStatus !== 'fresh' || !Number.isFinite(checked)
    || localDateTime(checked, timezone).date < addDays(ref, -2)) throw new Error('OpenPlay directory data is stale or not live');
  const updated = new Date(checked).toLocaleString('en-US', { timeZone: timezone ?? 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  if (options.market && data.market?.slug && data.market.slug !== options.market) throw new Error(`OpenPlay directory answered for ${data.market.slug}, not ${options.market}`);
  const skip = options.exclude ? new RegExp(options.exclude, 'i') : null;
  const sessions = [], warnings = [], seen = new Set();
  for (const e of data.events) {
    const place = options.market ? placeOf(e.address) : null;
    const venue = options.market
      ? (e.venueSlug && e.venue && !skip?.test(`${e.venueSlug} ${e.venue}`) ? { slug: e.venueSlug, name: e.venue, ...place } : null)
      : options.venues.find((v) => v.slug === e.venueSlug);
    if (!venue || e.preview || !/open[\s-]*play/i.test(e.name ?? '') || RESTRICTED.test(e.name)) continue;
    try {
      const url = new URL(e.bookingUrl);
      if (!bookable(url, venue)) throw new Error(`Unexpected booking URL (${url.hostname})`);
      for (const key of [...url.searchParams.keys()]) if (key.startsWith('utm_')) url.searchParams.delete(key);
      const times = eventTimes(e.startsAt, e.endsAt, timezone);
      if (times.date < ref || times.date > addDays(ref, 14)) continue;
      const id = `openplay-${venue.slug}-${url.searchParams.has('resId') ? contentHash(url.pathname + url.search) : url.pathname.split('/').pop()}`;
      // A club that lists one session twice (two booking entries): shown once.
      const slot = `${venue.slug}|${times.date}|${times.start}|${times.end}|${e.name}`;
      if (seen.has(id) || (options.market && seen.has(slot))) continue;
      seen.add(id).add(slot);
      let price = typeof e.price === 'number' && Number.isFinite(e.price) && e.price >= 0
        ? `$${e.price} / person (listed)` : 'Price not listed';
      const rate = venue.openPlayRate;
      const useRate = price === 'Price not listed' && rate && times.date <= rate.reviewBy
        && (Date.parse(e.endsAt) - Date.parse(e.startsAt)) / 60000 === rate.minutes;
      if (useRate) price = `$${rate.amount} / person (venue rate; confirm)`;
      sessions.push({ id, ...times, sport: 'pickleball', title: e.name, venue: venue.name, city: venue.city ?? data.market?.label ?? null,
        ...(venue.address ? { venueAddress: venue.address } : {}),
        surface: e.indoor === true ? 'indoor' : e.indoor === false ? 'outdoor' : venue.surface ?? 'unspecified', type: 'Open play',
        ...(e.skillLabel && e.skillLabel !== 'All levels' ? { level: e.skillLabel } : {}), price,
        ...(useRate ? { priceSource: rate.url } : {}),
        scheduleBasis: 'directory_listing',
        note: `Listed by OpenPlay, an independent directory, updated ${updated} local time. Confirm time, skill requirements, final price and availability with the venue. Membership discounts may apply.`,
        source: pageOf(options), signup: { url: url.href, label: 'Book with venue' } });
    } catch (err) { warnings.push(`${venue.name}: ${err.message}; event withheld`); }
  }
  return { sessions, warnings };
}

/** A point for each club's street address (one geocoder request per address), so the map can pin it. */
async function locate(sessions, fetch) {
  const placed = new Map();
  for (const s of sessions) {
    if (!s.venueAddress || placed.has(s.venueAddress)) continue;
    // The geocoder doesn't know suites: "4801 Spring Valley Rd, Suite 108, Farmers Branch, TX".
    const parts = s.venueAddress.split(',').map((x) => x.trim()).filter((x) => !/^(suite|ste|unit|#)/i.test(x));
    let hit = null;
    try {
      const r = await get(censusUrl(parts[0].replace(/\s+(?:suite|ste|unit|#).*$/i, ''), parts.slice(1).join(', ')), { fetch });
      if (r.ok) hit = parseCensus(JSON.parse(r.text));
    } catch { /* no pin this run */ }
    placed.set(s.venueAddress, hit);
  }
  for (const s of sessions) {
    const hit = placed.get(s.venueAddress);
    if (hit) Object.assign(s, { venueLat: hit.lat, venueLng: hit.lng });
  }
}

export async function scrape({ ref, options, timezone, fetch }) {
  const res = await get(pageOf(options), { fetch });
  if (!res.ok) throw new Error(`OpenPlay directory: HTTP ${res.status}`);
  const result = parse(res.text, ref, options, timezone);
  if (options.market) await locate(result.sessions, fetch);
  return result;
}
