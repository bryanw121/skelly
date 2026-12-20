// What a city has besides events, sessions and programs (#330): venues, free public courts, open
// hours, markets without hours, the sources that feed it, court calendars. Each job that publishes
// one of these in a file (scrape, events load, programs, courts) also writes it here, per city
// (db/migrations/0009_city_parts.sql), and /v1/cities, /v1/places, /v1/sources and /v1/courts read
// it (lib/city-parts-db.js). Pure: a published body in, [{ region, part, data }] out, with a row for
// every covered city, so a city that lost its last market or calendar doesn't keep the old one.
import { eventIndex } from './event-index.js';
import { withCityListings } from './event-sources.js';
import { isOpenHours } from './occurrences.js';
import { stateOf } from './programs-db.js';

/** From a scrape: `cities` are the bodies of data/regions/<id>/schedule.json, `index` is data/index.json. */
export function scheduleParts(cities, index) {
  return cities.flatMap((c) => {
    const { sports = [], sessions = 0, venues = 0 } = index.regions.find((r) => r.id === c.region.id) ?? {};
    const rows = { counts: { sports, sessions, venues }, venues: c.venues, publicCourts: c.publicCourts ?? { courts: [] }, openHours: c.sessions.filter(isOpenHours), sessionSources: c.sources };
    return Object.entries(rows).map(([part, data]) => ({ region: c.region.id, part, data }));
  });
}

/**
 * From the events feed. A source is a city's when its config (config/events.json) says so, when it
 * lists something there, or when it has no city of its own (Instagram, the weekly markets).
 * `eventIndex` is the city's events in short (lib/event-index.js).
 */
export function eventParts(feed, { config, regions }) {
  const known = new Map(withCityListings(config, regions).sources.map((s) => [s.id, s]));
  return regions.flatMap(({ id }) => {
    const events = (feed.events ?? []).filter((e) => e.region === id), here = new Set(events.map((e) => e.sourceId));
    const mine = (feed.sources ?? []).filter((s) => here.has(s.id) || !known.get(s.id)?.region || known.get(s.id).region === id);
    return [
      { region: id, part: 'markets', data: (feed.markets ?? []).filter((m) => m.region === id) },
      { region: id, part: 'eventSources', data: mine.map((s) => ({ ...s, ...(known.get(s.id)?.name ? { name: known.get(s.id).name } : {}), checkedAt: s.checkedAt ?? feed.listingsAt ?? feed.generatedAt })) },
      { region: id, part: 'eventIndex', data: eventIndex(events) },
    ];
  });
}

/** From the programs feed: a city's sources by config, or by what /v1/programs lists there (its own and its state's). */
export function programParts(feed, { regions }) {
  return regions.map((r) => {
    const here = new Set((feed.programs ?? []).filter((p) => p.region === r.id || (!p.region && p.state && p.state === stateOf(r))).map((p) => p.feed_source));
    return { region: r.id, part: 'programSources', data: (feed.sources ?? []).filter((s) => here.has(s.id) || (s.regions ?? []).includes(r.id)) };
  });
}

/** From data/courts.json: each city's calendars, and the ones that didn't answer. `calendars` is the config (lib/courts.js VENUES). */
export function courtParts(body, { regions, calendars }) {
  const home = new Map(calendars.map((v) => [v.id, v.region]));
  return regions.map(({ id }) => ({
    region: id, part: 'courts',
    data: { from: body.from, venues: body.venues.filter((v) => (v.region ?? home.get(v.id)) === id), errors: (body.errors ?? []).filter((e) => home.get(e.venue) === id) },
  }));
}
