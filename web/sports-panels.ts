// Draws Sports' controls and its cards under the list (moved out of web/app.js, #191): the sport
// chips, the modes, the level or court type, What time?, the booking links, the venues' own
// calendars and the free public courts. What they say is sports-options.ts and booking.ts.
import type { Booking } from './booking.ts';
import type { SportsOptions } from './sports-options.ts';
import type { SportsPicks } from './sports-picks.ts';
import type { ViewState } from './view-state.ts';
import { drawLevelOptions, drawModes, drawSportOptions } from './components/Controls';
import { drawWhenSheet } from './components/Sheets';
import { drawBookingRows, drawCourts, drawVenueCalendars } from './components/SportsPanels';

export function createSportsPanels({ st, booking, options, picks }: { st: Pick<ViewState, 'view'>; booking: Booking; options: SportsOptions; picks: SportsPicks }) {
  const $ = (id: string) => document.getElementById(id)!;
  function levels() {
    const l = options.levels();
    $('tabs').hidden = !l || l.hidden;
    drawLevelOptions($('tabs'), l?.opts ?? [], picks.level);
    if (!l) return;
    $('levelSheetTitle').textContent = l.title;
    $('levelNote').textContent = l.note;
    $('levelNote').hidden = !l.note;
  }
  /** Open play, Court bookings or Leagues, and what each puts on the page. Leagues and Tournaments need no schedule, so this draws without one. */
  function modes() {
    const list = options.modes(), on = st.view === 'booking', links = booking.links();
    $('calendarModes').hidden = !list.length;
    drawModes($('calendarModes'), list, picks.view);
    drawModes($('programKinds'), options.kinds(), picks.view);
    // Booking puts the live court chart first; open play puts the list first (styles.css orders them).
    document.body.classList.toggle('view-booking', on);
    $('sessionsPanel').hidden = $('sessionFreshness').hidden = on;
    $('bookingCalendarsCard').hidden = !on;
    $('bookingIntro').textContent = links.intro;
    drawBookingRows($('bookingCalendars'), links.rows);
  }
  function cards() {
    const calendars = booking.venueCalendars(), free = booking.freeCourts();
    $('venueCalendarsCard').hidden = !calendars.length;
    drawVenueCalendars($('venueCalendars'), calendars);
    $('courtsCard').hidden = free.hidden;
    $('courtsTitle').textContent = free.title;
    $('courtsNote').textContent = free.note;
    drawCourts($('courts'), free.courts);
  }
  return {
    sports: () => drawSportOptions($('sportsOpts'), options.sports(), picks.sport),
    modes,
    render() { levels(); drawWhenSheet($('whenOpts'), { ...options.time(), time: picks.time, range: picks.range }); modes(); cards(); },
  };
}
