// The index of a city's events (/v1/event-index, #330). The Events tab counts, filters and sorts a
// whole city (the header, the Filters sheet, 📅, nearest first), and paging the events themselves for
// that would cost more than the one file it reads today: Dallas had 543 on Dec 19 2026. So the index
// has a short row for every event, with only what those rules read (when, where, what kind), and the
// page asks /v1/events?ids= for the ones on screen. The phone sorts by distance itself: its location
// stays on it, as the privacy page says.
//
// The events load writes it beside the events (lib/city-parts.js eventParts), so answering reads about
// a quarter of what the events would, and the rules stay the site's own (web/home.js takes an index
// row where it takes an event). Pure. test/event-index.test.mjs.
import { eventKind, eventTags, spotOf, streetOf } from '../web/events-ui.js';
import { eventText, matchesText, searchTags } from '../web/search.js';
import { tidyTimes } from './event-times.js';
import { eventDays } from './v1-views.js';

/** One event's short row. `topics` are its search tags, worked out here from the words the row leaves out. */
export function indexRow(ev) {
  const { id, startDate, endDate, dates, startTime, endTime, lat, lng } = ev;
  const kind = eventKind(ev), tags = eventTags(ev);
  return {
    id, startDate, ...(endDate ? { endDate } : {}), ...(dates?.length ? { dates } : {}),
    ...(startTime ? { startTime } : {}), ...(endTime ? { endTime } : {}),
    ...(Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : {}),
    ...(kind ? { kind } : {}), ...(tags.length ? { tags } : {}), topics: searchTags(ev),
  };
}

/**
 * Streets listed at more than one spot. The map pins two listings of one address together even when
 * their coordinates differ a little (web/events-ui.js eventPlaces), which takes the address; only
 * these rows carry it (the house number and a word of the street).
 */
function sharedStreets(events) {
  const spots = new Map();
  for (const e of events) {
    const st = streetOf(e), spot = spotOf(e);
    if (st && spot) spots.set(st, (spots.get(st) ?? new Set()).add(spot));
  }
  return new Set([...spots].filter(([, at]) => at.size > 1).map(([st]) => st));
}

/** A city's index, by title: the last thing the site's lists sort by, which the rows leave out. */
export function eventIndex(events) {
  const shared = sharedStreets(events);
  return events.map(tidyTimes).sort((a, b) => a.title.localeCompare(b.title, 'en')).map((e) => ({ ...indexRow(e), ...(spotOf(e) && shared.has(streetOf(e)) ? { street: streetOf(e) } : {}) }));
}

/** The rows on any day from..to. */
export const indexOn = (rows, { from, to }) => rows.filter((r) => eventDays(r, from, to).length > 0);

/** The ids of the events a search finds, by the site's own rule (web/home.js narrow). */
export const searchIds = (events, q) => new Set(events.filter((e) => matchesText(eventText(e), q)).map((e) => e.id));
