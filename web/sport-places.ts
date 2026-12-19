// The Sports map's places for a day (moved out of web/app.js, #191): each with its pin's words and
// its status line. Pure, tested in test/sport-places.test.mjs; web/map/view.ts pins them.
import { courtFree, type DaySession, type Facility } from './court-day.ts';
import { NO_PRICE } from './out-links.ts';
import { fmtMin, fmtT, hasEnded, mins, shortMin } from './times.ts';

type BookingLink = { sport?: string; url?: string; price?: string; reviewBy?: string };
type Venue = { id: string; name: string; short?: string; city?: string; lat?: number | null; lng?: number | null; bookingLink?: BookingLink };
export type PublicCourt = { park: string; surface: string; courts: number; lights?: boolean; fee?: string; address?: string; closedUntil?: string; lat?: number; lng?: number };
/** A session on the map; league nights and the like may list no hours. */
type PlaceSession = Omit<DaySession, 'start' | 'end'> & { start?: string | null; end?: string | null };
export type SportPlace = {
  id: string; name: string; short: string; city?: string; lat: number; lng: number; sessions: PlaceSession[]; booking: BookingLink | null; court?: PublicCourt;
  done: boolean; full: boolean; live: boolean; detail: string; status: string; label: string; aria: string;
};
export type SportPlacesInput = {
  iso: string; // the day picked, or the first of them
  today: string;
  now: number; // minutes from midnight in the region
  booking: boolean; // Court booking, else open play
  sport: string;
  cityName: string; // the region's own name ("Austin"), left off the front of its venues' pins
  venues: Venue[];
  sessions: PlaceSession[]; // without the hidden ones: the day's, or (each with its day, `on`) every picked day's
  dayName?: (iso: string) => string; // several days picked: "Sat", said with the next session's time
  facilities: Facility[]; // live court calendars here
  publicCourts: PublicCourt[]; // free public courts for this sport and court type
  price: (b: BookingLink | null) => string;
  monthYear: (iso: string) => string;
};

const placed = <T extends { lat?: number | null; lng?: number | null }>(x: T): x is T & { lat: number; lng: number } => Number.isFinite(x.lat) && Number.isFinite(x.lng);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * A place's name for a map pin: the venue's own `short` name if it has one, else its name without the
 * leading city, with "(Georgetown)" as plain words and "Recreation Center" as "Rec Center".
 */
export const pinName = (v: { name: string; short?: string }, cityName: string) => v.short
  || (cityName ? v.name.replace(new RegExp(`^${escaped(cityName)} (?=\\S+\\s*\\S)`), '') : v.name).replace(/\s*\(([^)]+)\)/, ' $1').replace(/Recreation Center/, 'Rec Center').trim();
/** A free court's pin name: the park without "Neighborhood", "District" or "Metro" ("Bailey Park"). */
export const courtPinName = (park: string) => park.replace(/\s+(Neighborhood|District|Metro(politan)?)\b/, '').replace(/\s+–\s+/, ' · ');
/** A public court's id on the map: `court:` + its park, in plain letters. */
export const courtId = (c: { park: string }) => `court:${c.park.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;

/** What a pin and its row say: { detail (the pin), status (the row), and whether it's dimmed }. */
function words(p: Pick<SportPlace, 'id' | 'sessions' | 'booking' | 'court'>, m: SportPlacesInput): Pick<SportPlace, 'done' | 'full' | 'live' | 'detail' | 'status'> {
  const isToday = m.iso === m.today, onToday = (x: PlaceSession) => (x.on ?? m.iso) === m.today;
  if (p.court) {
    // A free court: how many, what surface, lit or not; closed ones stay on the map, dimmed.
    const c = p.court, closed = !!c.closedUntil && m.today < c.closedUntil;
    return { done: false, live: false, full: closed, detail: closed ? 'closed' : `free · ${c.courts} ${c.surface}`,
      status: closed ? `Closed until ${m.monthYear(c.closedUntil!)}` : `Free, first come · ${plural(c.courts, `${c.surface} court`)}${c.lights ? ', lit' : ''}${c.fee ? ` · ${c.fee}` : ''}` };
  }
  if (m.booking) {
    // What a player needs to choose a court: is one free (and when), else what it costs.
    const f = m.facilities.find((x) => x.venueId === p.id), cost = m.price(p.booking);
    if (!f) return { done: false, live: false, full: false, detail: cost || 'see times', status: `${cost || NO_PRICE} · open times on the venue's site` };
    const c = courtFree(f, m.iso, isToday ? m.now : null), w = c.windows;
    return { done: false, live: true, full: c.closed || !w.length,
      detail: c.closed ? 'closed' : c.nowFree ? `${c.nowFree} free now` : w.length ? `free ${shortMin(w[0][0])}` : 'full',
      status: c.closed ? 'Closed this day'
        : w.length ? `Courts free ${w.map(([a, b]) => `${isToday && a <= m.now ? 'now' : fmtMin(a)}–${fmtMin(b)}`).join(', ')} · ${cost || NO_PRICE}`
          : `All courts booked${isToday ? ' for the rest of today' : ''}` };
  }
  // Today, a pin names the next session (ended ones stay in the place's day, dimmed, as in the list).
  const left = p.sessions.filter((x) => !(onToday(x) && hasEnded(x, m.now)));
  if (p.sessions.length && !left.length) return { done: true, full: false, live: false, detail: 'ended', status: "Today's sessions have ended" };
  const first = left.find((x) => x.start), next = first?.start, more = left.length - 1, n = plural(left.length, 'session');
  const day = m.dayName && first && !onToday(first) ? `${m.dayName(first.on ?? m.iso)} ` : '';
  return { done: false, full: false, live: false, detail: next ? `${shortMin(mins(next))}${more > 0 ? ` +${more}` : ''}` : n,
    status: `${n}${left.length < p.sessions.length ? ' still to come' : ''}${next ? ` · next ${day}${fmtT(next)}` : ''}` };
}

/** Places on the map for this sport, view and day (or days: a place open on several has all their sessions). */
export function sportPlaces(m: SportPlacesInput): SportPlace[] {
  type Bare = Pick<SportPlace, 'id' | 'name' | 'short' | 'city' | 'lat' | 'lng' | 'sessions' | 'booking' | 'court'>;
  const venues = new Map(m.venues.filter(placed).map((v) => [v.id, v]));
  const out = new Map<string, Bare>();
  const add = (v: Venue & { lat: number; lng: number }) => {
    let p = out.get(v.id);
    if (!p) out.set(v.id, p = { id: v.id, name: v.name, short: pinName(v, m.cityName), city: v.city, lat: v.lat, lng: v.lng, sessions: [], booking: m.booking || v.bookingLink?.sport === m.sport ? v.bookingLink ?? null : null });
    return p;
  };
  if (m.booking) {
    const live = new Set(m.facilities.map((f) => f.venueId));
    for (const v of venues.values()) if (v.bookingLink?.sport === m.sport || live.has(v.id)) add(v);
  }
  // Booking: sessions held on bookable courts still show in the place's day, but add no place.
  for (const x of m.sessions) { const v = venues.get(x.venueId ?? ''); if (v && (!m.booking || out.has(v.id))) add(v).sessions.push(x); }
  // Free public courts (first come, no booking) with coordinates get their own pins.
  if (m.booking) for (const c of m.publicCourts.filter(placed)) out.set(courtId(c), { id: courtId(c), name: c.park, short: courtPinName(c.park), city: 'Free public court', lat: c.lat!, lng: c.lng!, sessions: [], booking: null, court: c });
  return [...out.values()].map((p) => {
    p.sessions.sort((a, b) => (a.on ?? '').localeCompare(b.on ?? '') || (a.start || '99').localeCompare(b.start || '99'));
    const w = words(p, m);
    return { ...p, ...w, label: w.detail, aria: `${p.name}: ${w.status}` };
  });
}
