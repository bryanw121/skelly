// Puts the Events tab on the page (moved out of web/app.js, #191): what steps aside for it, the line
// saying how many events and when they were checked, and what an event's card needs from the page
// (the map's place sheet). The tab itself, its sheets and Saved are events-tab.tsx.
import { drawFooter } from './components/Sheets';
import type { CardContext } from './components/EventCard';
import { clockTime } from './clock.ts';
import { fmtMiles } from './distance.ts';
import { eventCalItem } from './event-item.ts';
import { stillOn } from './home.js';
import { eventsLine } from './meta-line.ts';
import { fmtT } from './times.ts';
import type { SkellyEvent } from './types';
import { windowNote } from './when.js';

export type EventsPanelCtx = {
  /** This city's events, or null before the feed lands. */
  events: () => SkellyEvent[] | null;
  /** web/events-data.ts: when the feed was made, and why it didn't load. */
  data: { feed: { generatedAt: string } | null; error: string | null };
  now: () => { iso: string; minutes: number };
  tz: () => string;
  link: { event: string | null };
  open: (id: string, from?: Element) => boolean;
  /** The tab's lists, and the search box over them. */
  home: () => void;
  search: (events: SkellyEvent[] | null) => void;
  topic: (id: string) => void;
  query: () => string;
  win: () => { from: number; to: number } | null;
  dataBase: string;
  milesToCoords: (lat: number, lng: number) => number | null;
  addToCalendar: (key: string, item: ReturnType<typeof eventCalItem>, from?: Element | null) => void;
};
/** Events aren't about a day or a sport: the Sports lists and charts step aside (the map, when open, is map-tab.ts's). */
const SPORTS_PARTS = ['filters', 'sessionsPanel', 'glance', 'bookingCalendarsCard', 'venueCalendarsCard', 'courtsCard', 'sessionFreshness', 'signupsPanel', 'sourcesLink'];

export function createEventsPanel(ctx: EventsPanelCtx) {
  const $ = (id: string) => document.getElementById(id)!;
  const calendar = (ev: SkellyEvent, from?: Element | null) => ctx.addToCalendar(`ev:${ev.id}`, eventCalItem(ev, ctx.now().iso, ctx.tz()), from);
  return {
    calendar,
    /** What an event's card on the map's place sheet needs (components/EventCard.tsx). */
    card: (): CardContext => ({
      today: ctx.now().iso, query: ctx.query() || '', dataBase: ctx.dataBase, linkedId: null,
      milesTo: (ev) => ctx.milesToCoords(ev.lat as number, ev.lng as number),
      fmtMiles, fmtTime: fmtT, fitNote: (start, end) => windowNote(start, end, ctx.win()) || '', nowMin: () => ctx.now().minutes,
      calendar, topic: ctx.topic, openPost: ctx.open,
    }),
    render() {
      for (const id of SPORTS_PARTS) $(id).hidden = true;
      $('eventsPanel').hidden = false;
      document.body.classList.remove('view-booking');
      const now = ctx.now(), feed = ctx.data.feed, events = ctx.events();
      $('asof').textContent = eventsLine({ events: events ?? [], generatedAt: feed?.generatedAt ?? null, failed: !!ctx.data.error, now, tz: ctx.tz() });
      if (feed) {
        $('asof').title = `Events checked ${clockTime(feed.generatedAt, ctx.tz())}`;
        drawFooter($('footer'), 'Each event links to its own page or post. Dates and prices change, so check it before you go.');
      }
      ctx.search(events?.filter((e) => stillOn(e, now.iso, now.minutes)) ?? null);
      ctx.home();
      // A link to one event opens its sheet once the feed is here.
      if (ctx.link.event && feed) { ctx.open(ctx.link.event); ctx.link.event = null; }
    },
  };
}
