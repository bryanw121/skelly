// The next events on a city's page (skellyevents.com/<city>), as plain rows in the HTML. Until Dec 23 2026
// Google got the same empty app on every city's address, read all four and listed none of them.
//
// The one thing that leaves outside /v1 (Bryan's decision, Dec 23 2026), so it stays small: PAGE_EVENTS
// events of one city, each only its name, day, hours and venue, with no paging and nothing to ask for.
// The rows come from the copy /v1 keeps (lib/reserve.js), so a crawler never wakes the database.
// api/city.js serves it; the app draws its own list over it. test/city-page.test.mjs.
import { addDays, today as todayIn } from './time.js';
import { eventDays } from './v1-views.js';

export const PAGE_EVENTS = 20;
const AHEAD_DAYS = 60;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const dayName = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
const clock = (t) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h % 24 >= 12 ? 'PM' : 'AM'}`; };
const TIME = /^\d{1,2}:\d{2}$/;

/** The soonest events still on: [{ id, title, venue, day, hours }], by their next day, then start. */
export function nextEvents(rows, { now, timeZone, max = PAGE_EVENTS }) {
  const day0 = todayIn(now, timeZone), end = addDays(day0, AHEAD_DAYS);
  const time = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
  // Over today: its hours have passed (one that runs past midnight has not).
  const over = (e) => TIME.test(e.endTime ?? '') && (!e.startTime || e.endTime.padStart(5, '0') > e.startTime.padStart(5, '0')) && e.endTime.padStart(5, '0') <= time;
  return (rows ?? []).flatMap((e) => {
    if (!e?.id || !e.title) return [];
    const day = eventDays(e, day0, end).find((d) => d !== day0 || !over(e));
    return day ? [{ id: e.id, title: e.title, venue: String(e.venue ?? '').split(',')[0].trim(), day, start: TIME.test(e.startTime ?? '') ? e.startTime.padStart(5, '0') : '99',
      hours: TIME.test(e.startTime ?? '') ? `${clock(e.startTime)}${TIME.test(e.endTime ?? '') ? `–${clock(e.endTime)}` : ''}` : '' }] : [];
  }).sort((a, b) => a.day.localeCompare(b.day) || a.start.localeCompare(b.start) || a.title.localeCompare(b.title)).slice(0, max).map(({ start, ...e }) => e);
}

/** The rows, by day, as the app's own list looks (web/components/EventsHome.tsx). */
export function eventRows(events, city) {
  const days = [...new Set(events.map((e) => e.day))];
  const row = (e) => `<div class="hm-row"><a class="hm-open" href="/?view=events&amp;region=${esc(city)}&amp;event=${esc(encodeURIComponent(e.id))}"><span class="hm-txt"><span class="hm-t">${esc(e.title)}</span><span class="hm-m">${esc([e.hours, e.venue].filter(Boolean).join(' · '))}</span></span></a></div>`;
  return `<div data-served>${days.map((d) => `<section class="hm-sec"><h2 class="hm-day">${esc(dayName(d))}</h2><div class="hm-rows">${events.filter((e) => e.day === d).map(row).join('')}</div></section>`).join('')}</div>`;
}

/** The parts of the page that are Sports': they step aside, as when the app shows Events. */
const SPORTS = ['sessionsPanel', 'glance', 'courtsCard', 'sessionFreshness'];

/** The built city page with its events in it; as built when there are none. */
export function withEvents(html, events, city) {
  if (!events.length) return html;
  const spot = /(<div id="eventsPanel") hidden(>\s*<div id="events">)<p class="loading">[^<]*<\/p>/;
  if (!spot.test(html)) throw new Error('the city page has no place for its events');
  let out = html.replace(spot, (_, a, b) => `${a}${b}${eventRows(events, city)}`);
  for (const id of SPORTS) out = out.replace(new RegExp(`(<(?:div|section)[^>]*\\bid="${id}")(?! hidden)`), '$1 hidden');
  return out;
}
