// Court bookings and the Sports tab's venue cards (moved out of web/app.js, #191): which venues can
// be booked from here, the free public courts, the venues that keep their own open-play calendar,
// and what each card says. Pure (the clock, the filters and the distance come in):
// test/booking.test.mjs. sports-panels.ts draws the cards; the chart and the map read the same venues.
import type { BookingRow, Court, Place, VenueCalendar } from './components/SportsPanels';
import type { CourtVenue, Facility } from './court-day.ts';
import type { ViewState } from './view-state.ts';
import { fmtDate } from './dates.ts';
import { fmtMiles } from './distance.ts';
import { NO_PRICE, onDay } from './out-links.ts';
import { courtId, type PublicCourt } from './sport-places.ts';
import { SPORTS } from './sports.ts';

/** config/regions/<id>/venues.json: a venue's own booking page, and its own open-play calendar. */
type BookingLink = { sport?: string; url: string; surface?: string; note?: string; price?: string; source?: string; reviewBy?: string };
type CalendarLink = { sport?: string; url: string; note: string; details?: { label: string; text: string; url?: string }[]; reviewedOn?: string; reviewBy?: string };
export type Venue = { id: string; name: string; city: string; lat?: number | null; lng?: number | null; parent?: string; bookingLink?: BookingLink; calendarLink?: CalendarLink };
export type BookingCtx = {
  st: Pick<ViewState, 'sport' | 'tab' | 'view'>;
  schedule: () => { venues?: Venue[]; publicCourts?: { note?: string; courts?: (PublicCourt & { sport?: string })[] } | null } | null;
  /** Every city's live court calendars (data/courts.json). */
  courts: () => { venues?: (CourtVenue & { sport?: string; region?: string })[] } | null;
  region: () => { id: string; name: string } | null;
  today: () => string;
  /** The day picked (the first of them). */
  day: () => string;
  /** Whether the viewer's location is on: the nearest venue then comes first. */
  near: () => boolean;
  milesTo: (venueId: string) => number | null;
  placeOf: (venueId: string) => Place;
};

const web = (url: string | undefined) => /^https?:\/\//.test(url ?? '');
const sportIs = (x: { sport?: string }, sport: string) => (x.sport || 'volleyball') === sport;

export function createBooking(ctx: BookingCtx) {
  const st = ctx.st;
  const venues = () => ctx.schedule()?.venues ?? [];
  /** A venue's details were read by hand, and past this day nobody has read them again. */
  const stale = (x: { reviewBy?: string }) => !!x.reviewBy && ctx.today() > x.reviewBy;
  /** A venue's published court price ("$40/hr"), unless it's past its review date. */
  const price = (b: { price?: string; reviewBy?: string } | null | undefined) => (b?.price && !stale(b) ? b.price : '');

  /** This city's venues with a live court calendar for this sport. */
  const calendars = () => (ctx.courts()?.venues ?? []).filter((v) => { const r = ctx.region(); return sportIs(v, st.sport) && (!r || !v.region || v.region === r.id); });
  /** Their facilities, each with the calendar it came from. */
  const facilities = (): Facility[] => calendars().flatMap((v) => v.facilities.map((f) => ({ ...f, venue: v })));
  /** Booking shows court lanes when the sport has calendars here (volleyball always: it waits for them to load). */
  const live = () => SPORTS[st.sport].courts || calendars().length > 0;

  /** Free public courts for this sport and court type (Court bookings lists them; the map pins those with coordinates). */
  const publicCourts = () => (ctx.schedule()?.publicCourts?.courts ?? []).filter((c) => sportIs(c, st.sport) && (st.tab === 'all' || c.surface === st.tab));
  /** A free court by its id on the map. */
  const courtById = (id: string) => (ctx.schedule()?.publicCourts?.courts ?? []).find((c) => courtId(c) === id) ?? null;

  /** A venue offers the court type picked. A level (pickleball's filter) isn't a court type. */
  const surfaceFits = (b: BookingLink) => st.tab === 'all' || !!SPORTS[st.sport].filter || !b.surface || b.surface === 'mixed' || b.surface === st.tab;
  /**
   * The venues to book on their own site: one line each. One with live court lanes above is booked
   * from there. A note several venues share is said once over the list (`intro`); a venue's own note,
   * its address and its price's source fold under Details.
   */
  function links(): { intro: string; rows: BookingRow[] } {
    const lanes = new Set(facilities().map((f) => f.venueId).filter(Boolean));
    const list = venues().flatMap((v) => (v.bookingLink && v.bookingLink.sport === st.sport && web(v.bookingLink.url) && surfaceFits(v.bookingLink) && !lanes.has(v.id) ? [{ v, b: v.bookingLink, mi: ctx.milesTo(v.id) }] : []));
    const notes = list.map(({ b }) => b.note).filter((n): n is string => !!n), common = notes.find((n) => notes.filter((m) => m === n).length > 1) ?? '';
    if (ctx.near()) list.sort((a, b) => +(a.mi == null) - +(b.mi == null) || (a.mi ?? 0) - (b.mi ?? 0));
    return {
      intro: common || "Reserve a court for your own group on the venue's site, where you'll see open times and prices.",
      rows: list.map(({ v, b, mi }) => ({
        key: v.id, name: v.name, city: v.city, miles: mi != null ? ` · ${fmtMiles(mi)}` : '', price: price(b) || null, noPrice: NO_PRICE, url: onDay(b.url, ctx.day()), place: ctx.placeOf(v.id),
        note: stale(b) ? 'Published rates need rechecking; consult the venue for current prices.' : b.note && b.note !== common ? b.note : '',
        priceSource: /^https:\/\//.test(b.source ?? '') ? b.source! : null,
      })),
    };
  }
  /** The free public courts' card: on Court bookings, for a sport with courts, where there are some. */
  function freeCourts(): { hidden: boolean; title: string; note: string; courts: Court[] } {
    const list = publicCourts();
    return {
      hidden: st.view !== 'booking' || !SPORTS[st.sport].courts || !list.length,
      title: `Free public courts · ${list.length}`, note: `${ctx.schedule()?.publicCourts?.note || ''} 💡 = lit.`,
      courts: list.map((c, i) => ({ key: `${c.park}|${i}`, park: c.park, what: `${c.courts} ${c.surface}${c.lights ? ' · 💡' : ''}`,
        closed: c.closedUntil && ctx.today() < c.closedUntil ? `closed to ${fmtDate(c.closedUntil, { month: 'short', year: 'numeric' })}` : null })),
    };
  }
  /** When a venue's details were read, and whose clock its hours are on ("Details checked Tue, Nov 3 · Dallas local time"). */
  const checked = (c: CalendarLink) => [c.reviewedOn && `Details checked ${fmtDate(c.reviewedOn)}`, `${ctx.region()?.name.split(',')[0] ?? ''} local time`.trim()].filter(Boolean).join(' · ');
  /** Venues that list open play only on their own calendar; none on Court bookings. */
  const venueCalendars = (): VenueCalendar[] => (st.view === 'booking' ? [] : venues().flatMap((v) => {
    const c = v.calendarLink;
    return c && c.sport === st.sport && web(c.url) ? [{
      key: v.id, name: v.name, city: v.city, place: ctx.placeOf(v.id), note: c.note, stale: stale(c), checked: checked(c), url: onDay(c.url, ctx.day()),
      details: (c.details ?? []).map((d) => ({ label: d.label, text: d.text, url: web(d.url) ? d.url! : null })),
    }] : [];
  }));
  return { price, calendars, facilities, live, publicCourts, courtById, links, freeCourts, venueCalendars };
}
export type Booking = ReturnType<typeof createBooking>;
