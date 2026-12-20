// What each source of a city lists there (#330), for the sources page and /v1/sources: `lists` on a
// source's row. The jobs count it as they write the city's sources (lib/city-parts.js), so reading the
// page takes no session, event or program: { sessions, weekly } (dated in the week from the write's own
// day; time slots that repeat every week), { events } or { leagues, tournaments }, with `statewide`
// when none of those are the city's own. Pure; the page counts the published files with it too, when
// it has no /v1 (web/sources-data.ts). test/sources-data.test.mjs.
import { addDays } from './time.js';

/** A city's state from its name ("Austin, TX" → "TX"), or null. */
export const stateOf = (city) => /,\s*([A-Z]{2})\s*$/.exec(city?.name ?? '')?.[1] ?? null;

/** How many of these sessions are in the week from `from`, and how many run weekly in it. */
export function sessionCounts(sessions, from) {
  const to = addDays(from, 6);
  return {
    sessions: sessions.filter((x) => x.date && x.date >= from && x.date <= to).length,
    weekly: sessions.filter((x) => !x.date && x.days?.length && (!x.validUntil || x.validUntil >= from) && (!x.startsOn || x.startsOn <= to)).length,
  };
}
export const withSessions = (sources, sessions, from) => sources.map((s) => ({ ...s, lists: sessionCounts(sessions.filter((x) => x.sourceId === s.id), from) }));

/** `events`: the city's. */
export const withEvents = (sources, events) => sources.map((s) => ({ ...s, lists: { events: events.filter((e) => e.sourceId === s.id).length } }));

/** A city's program sources: its own by config, or any that lists something there or across its `state`. */
export function programSources(feed, { id, state }) {
  return (feed.sources ?? []).flatMap((s) => {
    const all = (feed.programs ?? []).filter((p) => p.feed_source === s.id), own = all.filter((p) => p.region === id);
    const across = own.length ? [] : all.filter((p) => !p.region && p.state && p.state === state);
    if (!own.length && !across.length && !(s.regions ?? []).includes(id)) return [];
    const n = (kind) => [...own, ...across].filter((p) => p.kind === kind).length;
    return [{ ...s, lists: { leagues: n('league'), tournaments: n('tournament'), ...(across.length ? { statewide: true } : {}) } }];
  });
}
