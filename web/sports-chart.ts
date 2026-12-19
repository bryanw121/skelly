// What the Sports chart shows (moved out of web/app.js, #191): the picked day's timed sessions, or on
// Court bookings the courts and the public sessions on them. components/CourtTimeline.tsx draws it.
import type { Booking } from './booking.ts';
import type { TimelineInput } from './components/CourtTimeline';
import type { DaySessions } from './day-sessions.ts';
import { fmtDate } from './dates.ts';
import { SPORTS, sportOf, tabOf } from './sports.ts';
import type { ViewState } from './view-state.ts';

type CourtErrors = { sport?: string; venue: string; calendar?: string | null }[];
export type SportsChartCtx = {
  st: Pick<ViewState, 'section' | 'view' | 'sport' | 'tab' | 'di'>;
  week: () => string[];
  now: () => { minutes: number };
  sessions: Pick<DaySessions, 'on'>;
  booking: Pick<Booking, 'live' | 'facilities' | 'price'>;
  /** web/sports-data.ts: the court calendars, or why they didn't load, and the venues' booking links. */
  data: { courts: { errors?: unknown[] } | null; courtsError: string | null; schedule: { venues?: unknown[] } | null };
  milesTo: (venueId?: string) => number | null;
  draw: (input: TimelineInput) => void;
};

export function createSportsChart({ st, sessions, booking, data, ...ctx }: SportsChartCtx) {
  return {
    render() {
      const iso = ctx.week()[st.di], isToday = st.di === 0, onBooking = st.view === 'booking', live = onBooking && booking.live(), sp = SPORTS[st.sport];
      const timed = (opts?: Parameters<DaySessions['on']>[1]) => sessions.on(iso, opts).filter((x) => x.start && x.end).sort((a, b) => a.start!.localeCompare(b.start!)) as unknown as TimelineInput['sessions'];
      const venues = (data.schedule?.venues ?? []) as { id: string; bookingLink?: Parameters<Booking['price']>[0] }[];
      ctx.draw({
        hidden: st.section === 'events' || (onBooking && !live), booking: onBooking, live, iso, now: isToday ? ctx.now().minutes : null, dayKey: [st.sport, st.view, iso, st.tab].join('|'),
        title: `${onBooking ? 'Court bookings' : sp.chart ?? 'Open-play calendar'} · ${isToday ? 'today' : fmtDate(iso)}`, group: sp.group,
        sessions: timed(), meets: live ? timed({ ignoreTab: true, ignoreWindow: true }) : [],
        facilities: live ? booking.facilities().filter((f) => st.tab === 'all' || sp.filter || f.surface === st.tab) : [], // level chips don't apply to courts
        courtsState: data.courts ? 'ready' : data.courtsError ? 'failed' : 'loading',
        errors: [...((data.courts?.errors ?? []) as CourtErrors).filter((e) => sportOf(e) === st.sport).map((e) => ({ venue: e.venue, calendar: e.calendar || null })), ...(data.courtsError ? [{ venue: '', calendar: null }] : [])],
        color: (x) => tabOf(x as Parameters<typeof tabOf>[0]).c!, price: (id) => booking.price(venues.find((v) => v.id === id)?.bookingLink), milesTo: ctx.milesTo,
      });
    },
  };
}
