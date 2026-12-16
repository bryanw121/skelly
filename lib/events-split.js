// The events feed per city (#258): public/data/events.json holds every city's events (Austin is
// about a third), and every visit downloaded all of it. At deploy (pages.yml) it is split into
// data/regions/<id>/events.json, plus data/events-summary.json: each city's end dates, enough for
// the city list and the map's other-city bubbles to count what's on there without the events.
// The site loads its city's file and falls back to the whole feed (web/events-data.ts). Pure.
import { tidyTimes } from './event-times.js';

const regionOf = (e, feed) => e.region ?? feed.region ?? 'austin';

/** { files: { [region]: feed }, summary } from the whole feed. */
export function splitEvents(feed) {
  const ids = new Set([...(feed.events ?? []).map((e) => regionOf(e, feed)), ...(feed.markets ?? []).map((m) => m.region ?? 'austin')]);
  const files = {}, regions = {};
  for (const id of [...ids].sort()) {
    const events = (feed.events ?? []).filter((e) => regionOf(e, feed) === id).map(tidyTimes); // whatever wrote the feed (lib/event-times.js)
    files[id] = { ...feed, region: id, events, markets: (feed.markets ?? []).filter((m) => (m.region ?? 'austin') === id) };
    regions[id] = { ends: events.map((e) => e.endDate ?? e.startDate).sort() };
  }
  return { files, summary: { generatedAt: feed.generatedAt, regions } };
}

/** How many of a city's events are on or after `today`, from the summary. */
export const upcomingIn = (summary, id, today) => (summary?.regions?.[id]?.ends ?? []).filter((d) => d >= today).length;
