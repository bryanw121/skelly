// What the map shows and says (moved out of web/app.js, #191): its places for the days picked, the
// list under it, and what the place sheet says about a picked one. Pure (the clock, the filters and
// the distance come in): test/map-panels.test.mjs. map-tab.ts draws it.
import type { CardContext } from './components/EventCard';
import type { Days, PlayCity } from './city-counts.ts';
import type { EventPlaceRow, MapPanelProps, SportPlaceRow } from './components/MapPanel';
import type { DaySessions, OnDay } from './day-sessions.ts';
import type { SkellyEvent } from './types';
import type { ViewState } from './view-state.ts';
import { ownTitle, type Facility } from './court-day.ts';
import { fmtDate } from './dates.ts';
import { fmtMiles } from './distance.ts';
import { eventPlaceParts, eventPlaces, placeGroups } from './events-ui.js';
import { NO_PRICE, onDay, signupOf } from './out-links.ts';
import { sportDays } from './sport-days.js';
import { sportPlaces, type PublicCourt, type SportPlace, type SportPlacesInput } from './sport-places.ts';
import { SPORTS } from './sports.ts';
import { eventHours, fmtT, hasEnded } from './times.ts';

/** Events at one spot (web/events-ui.js `eventPlaces`). */
export type EventPlace = {
  id: string; name: string; short: string; city: string; lat: number; lng: number; title: string; more: number; avatar?: string;
  events: SkellyEvent[]; lead: SkellyEvent | null; status: string; aria: string; done: boolean; full: boolean;
  /** Its name is on its way (#330): the words of these events. */
  wait: boolean; naming: string[];
};
export type PinnedPlace = EventPlace | SportPlace;
type City = { id: string; name: string; timezone?: string };
export type MapPanelsCtx = {
  st: Pick<ViewState, 'section' | 'view' | 'sport' | 'di' | 'to' | 'place'>;
  schedule: () => { venues?: unknown[]; publicCourts?: { note?: string } } | null;
  region: () => { name: string } | null;
  week: () => string[]; // today first
  now: () => { iso: string; minutes: number };
  tz: () => string;
  sessions: Pick<DaySessions, 'on' | 'calendar' | 'heart' | 'placeOf'>;
  facilities: () => Facility[]; // live court calendars here
  publicCourts: () => PublicCourt[]; // free public courts for this sport and court type
  price: SportPlacesInput['price'];
  milesTo: (venueId: string) => number | null;
  /** Miles to a place on the map (an event's place carries its own coordinates). */
  placeMiles: (p: PinnedPlace) => number | null;
  here: () => unknown;
  /** The events the Events list shows, and what its When says ("Coming up"). */
  events: () => { shown: SkellyEvent[]; label: string };
  /** Have the words of these events here (#330); the page draws again once they are. */
  need: (ids: string[]) => Promise<void>;
  /** Why events didn't load, or null. */
  eventsError: () => string | null;
  card: () => CardContext;
  dataBase: string;
  /** A row's tap. */
  pick: (id: string) => void;
  /** How many events are coming up in a city. */
  upcoming: (cityId: string) => number;
  /** How many sessions of a sport are on in a city, by day, or null until they're here. */
  plays: (city: PlayCity, sport: string, today: string) => Days | null;
};

const words = (xs: (string | null | false | undefined)[]) => xs.filter(Boolean).join(' · ');
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const weekday = (iso: string) => fmtDate(iso, { weekday: 'short' });
const placed = (x: { lat?: number | null } | undefined) => Number.isFinite(x?.lat);

export function createMapPanels(ctx: MapPanelsCtx) {
  const st = ctx.st;
  const miles = (mi: number | null) => (mi != null ? fmtMiles(mi) : '');
  const booking = () => st.view === 'booking';
  /** The days on the map. Court bookings are for one day, as their chart is. */
  const days = () => (booking() ? [ctx.week()[st.di]] : (sportDays(st, ctx.week()) as string[]));
  const isToday = (iso: string) => iso === ctx.week()[0];
  const on = (opts?: { ignoreTab: boolean }): OnDay[] => days().flatMap((iso) => ctx.sessions.on(iso, opts));

  /** Every place to pin. */
  function places(): PinnedPlace[] {
    if (st.section === 'events') return eventPlaces(ctx.events().shown, ctx.now().iso) as EventPlace[];
    const list = days();
    return sportPlaces({
      iso: list[0], today: ctx.week()[0], now: ctx.now().minutes, booking: booking(), sport: st.sport, cityName: ctx.region()?.name.split(',')[0] ?? '', venues: (ctx.schedule()?.venues ?? []) as SportPlacesInput['venues'],
      sessions: on({ ignoreTab: booking() }), dayName: list.length > 1 ? weekday : undefined, facilities: ctx.facilities(), publicCourts: ctx.publicCourts(), price: ctx.price, monthYear: (d) => fmtDate(d, { month: 'short', year: 'numeric' }),
    });
  }

  /** The heading over the map: "Open play · Today", "Open play · Today – Sun, Nov 22". */
  function title() {
    if (st.section === 'events') return `Events · ${ctx.events().label}`;
    const list = days(), name = (iso: string) => (isToday(iso) ? 'Today' : fmtDate(iso));
    return `${booking() ? 'Court booking' : 'Open play'} · ${name(list[0])}${list.length > 1 ? ` – ${name(list[list.length - 1])}` : ''}`;
  }

  /** How much is on in a city for what the map is showing, or null when unknown. */
  function cityCount(r: City) {
    if (st.section === 'events') { const n = ctx.upcoming(r.id); return { n, label: plural(n, 'event') }; }
    if (st.view !== 'openplay') return null;
    const on = ctx.plays({ ...r, timezone: r.timezone ?? ctx.tz() }, st.sport, ctx.week()[0]);
    if (!on) return null;
    const list = days(), name = (iso: string) => (isToday(iso) ? 'today' : weekday(iso));
    const n = list.reduce((sum, d) => sum + (on[d] ?? 0), 0);
    return { n, label: `${plural(n, 'open play')} ${name(list[0])}${list.length > 1 ? `–${name(list[list.length - 1])}` : ''}` };
  }

  // ---------- the list under the map ----------
  /** Events: the same headings as the list (On now, This week, Next week, then months), nearest first when the location is known. */
  function eventRows(list: EventPlace[]): MapPanelProps {
    const groups = placeGroups(list, ctx.now().iso) as { key: string; label: string; sub: string; places: EventPlace[] }[];
    if (ctx.here()) for (const g of groups) g.places.sort((a, b) => (ctx.placeMiles(a) ?? 1e9) - (ctx.placeMiles(b) ?? 1e9));
    const row = (x: EventPlace): EventPlaceRow => ({
      need: x.wait ? () => inSight([x]) : null,
      id: x.id, on: x.id === st.place, lead: x.lead, holder: x, title: x.title, more: x.more || 0,
      at: words([x.short || x.name, x.city, miles(ctx.placeMiles(x))]), status: x.status, hours: !x.more && x.lead ? eventHours(x.lead) : '',
    });
    return { kind: 'event-places', pick: ctx.pick, count: list.length, today: ctx.now().iso, dataBase: ctx.dataBase, groups: groups.map((g) => ({ key: g.key, label: g.label, sub: g.sub, rows: g.places.map(row) })) };
  }
  /** "4 places with volleyball today. Tap one for its day and sign-ups." and how many have no place on the map. */
  function hint(list: SportPlace[]) {
    const all = days(), several = all.length > 1, name = (iso: string) => (isToday(iso) ? 'today' : fmtDate(iso));
    const when = several ? `from ${name(all[0])} to ${name(all[all.length - 1])}` : isToday(all[0]) ? 'today' : `on ${name(all[0])}`;
    const pinned = new Set(((ctx.schedule()?.venues ?? []) as { id: string; lat?: number }[]).filter(placed).map((v) => v.id));
    const untimed = st.view === 'openplay' ? on().filter((x) => !pinned.has(x.venueId ?? '')).length : 0;
    const unplaced = booking() ? ctx.publicCourts().filter((c) => !placed(c)).length : 0;
    const free = list.filter((x) => x.court).length, booked = list.length - free;
    const what = booking()
      ? [...(booked || !free ? [{ bold: plural(booked, 'place'), text: ' to book a court' }] : []), ...(free ? [{ bold: plural(free, 'free public court'), text: '' }] : [])]
      : [{ bold: plural(list.length, 'place'), text: ` with ${SPORTS[st.sport].label.toLowerCase()}` }];
    if (what.length > 1) what[0].text += ' and ';
    what[what.length - 1].text += ` ${when}${ctx.here() ? ', nearest first' : ''}. Tap one for its ${several ? 'days' : 'day'}${booking() ? ', Book or directions' : ' and sign-ups'}.`
      + (untimed ? ` ${untimed} more without a location are in the list.` : '') + (unplaced ? ` ${plural(unplaced, 'public court')} without a location ${unplaced === 1 ? 'is' : 'are'} in the list.` : '');
    return what;
  }
  /** Sports: every place as a row, what it is, where, and the one thing that decides it. */
  function sportRows(list: SportPlace[]): MapPanelProps {
    const order = [...list].sort((a, b) => +(a.done || a.full) - +(b.done || b.full) || (ctx.milesTo(a.id) ?? 1e9) - (ctx.milesTo(b.id) ?? 1e9) || a.name.localeCompare(b.name));
    const rows = order.map((x): SportPlaceRow => ({ id: x.id, on: x.id === st.place, dim: x.done || x.full, name: x.name, at: words([x.city, miles(ctx.milesTo(x.id))]), status: x.status }));
    return { kind: 'sport-places', pick: ctx.pick, hint: hint(list), rows };
  }
  const list = (all: PinnedPlace[]) => (st.section === 'events' ? eventRows(all as EventPlace[]) : sportRows(all as SportPlace[]));

  // ---------- the place sheet ----------
  function eventPlace(p: EventPlace): MapPanelProps {
    void ctx.need(p.events.map((e) => e.id));
    if (p.events.some((e) => !e.title)) {
      return { kind: 'event-place-wait', text: ctx.eventsError() ? "Couldn't load what's on here. Check your connection and try again." : `Loading ${plural(p.events.length, 'event')}…` };
    }
    // Under the name: the rest of the venue string (its address) and the area, without repeating the name.
    const rest = p.short && p.name.startsWith(p.short) ? p.name.slice(p.short.length).replace(/^[,\s]+/, '') : '';
    return { kind: 'event-place', name: p.short || p.name, sub: words([rest, ...(eventPlaceParts(p.events[0]) as string[]).slice(1), plural(p.events.length, 'event'), miles(ctx.placeMiles(p))]), events: p.events, ctx: ctx.card() };
  }
  /** A free court: no booking, no sessions; what's there, and how to get there. */
  function freeCourt(p: SportPlace, c: PublicCourt): MapPanelProps {
    return { kind: 'court', status: p.status, park: c.park, sub: words(['Free public court', miles(ctx.milesTo(p.id))]), note: ctx.schedule()?.publicCourts?.note || '',
      place: c.address ? { name: c.park, address: c.address, dest: `${c.park}, ${c.address}, ${ctx.region()?.name || ''}` } : null };
  }
  function venue(p: SportPlace): MapPanelProps {
    const now = ctx.now(), all = days();
    const rows = (p.sessions as OnDay[]).map((x) => {
      const own = ownTitle(x) || x.title, past = x.on === now.iso && hasEnded(x, now.minutes);
      return { key: `${x.id}|${x.date || x.on || ''}`, past, time: x.start ? `${fmtT(x.start)}${x.end ? `–${fmtT(x.end)}` : ''}` : 'Any time', day: all.length > 1 ? (isToday(x.on) ? 'Today' : fmtDate(x.on)) : undefined,
        what: `${own}${x.level && !own.includes(x.level) ? ` · ${x.level}` : ''}`, price: x.price || '', signup: signupOf(x), calendar: past ? null : ctx.sessions.calendar(x), ...(past ? { save: null, saved: false } : ctx.sessions.heart(x)), title: x.title };
    });
    return { kind: 'venue', status: booking() ? p.status : null, name: p.name, sub: words([p.city, miles(ctx.milesTo(p.id))]),
      price: booking() ? { text: ctx.price(p.booking) || null, none: NO_PRICE } : null,
      book: p.booking?.url ? { url: onDay(p.booking.url, all[0]), name: p.name } : null,
      sessions: rows, emptyNote: booking() ? 'No public sessions here on this day; book a court on the venue\'s site.' : 'Nothing else here on this day.', place: ctx.sessions.placeOf(p.id) };
  }
  /** These pins (or a row) are in sight: have the words of the events they're named for. */
  function inSight(ps: PinnedPlace[]) { void ctx.need([...new Set(ps.flatMap((p) => ('events' in p ? p.naming : [])))]); }
  const place = (p: PinnedPlace) => ('events' in p ? eventPlace(p) : p.court ? freeCourt(p, p.court) : venue(p));

  return { places, title, list, place, cityCount, inSight };
}
export type MapPanels = ReturnType<typeof createMapPanels>;
