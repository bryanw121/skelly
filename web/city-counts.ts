// How many events are coming up in each city, for the map's bubbles over the other cities (#330):
// /v1/cities, or the published events-summary.json where /v1 isn't there or doesn't answer. And how many
// of a sport's sessions are on there each day (`?sport=`): one call for every city, not a file of each.
import { upcomingIn } from '../lib/events-split.js';

export type CityCounts = Record<string, number>;
type Summary = { regions: Record<string, { ends: string[] }> };
type V1 = { list: <T>(path: string) => Promise<T[]> };

export async function loadCityCounts({ v1, file, today }: { v1: V1 | null; file: () => Promise<unknown>; today: string }): Promise<CityCounts> {
  if (v1) {
    try {
      // /v1 counts by each city's own date.
      return Object.fromEntries((await v1.list<{ id: string; events: number }>('cities')).map((c) => [c.id, c.events]));
    } catch { /* the published copy, as long as there is one */ }
  }
  const s = (await file()) as Summary;
  return Object.fromEntries(Object.keys(s.regions).map((id) => [id, upcomingIn(s, id, today)]));
}

/** How many sessions are on, by date in the city's own time zone. */
export type Days = Record<string, number>;
export type PlayCity = { id: string; timezone?: string };
type Dated = { occurrences: { sport: string; canceled?: boolean; starts_at: string }[] };

/**
 * A city's sessions of a sport by day, or null until they're here (or when nothing has them): asked for
 * once per sport and `today`, then `arrived`. /v1 answers for every city at once; where it isn't there
 * or doesn't answer, each city's published file, as it is asked for.
 */
export function createPlays({ base, getJson, v1 }: { base: string; getJson: (url: string) => Promise<unknown>; v1: { whole: <T>(path: string) => Promise<{ rows: T[] }> } | null }) {
  const asked = new Map<string, { waiting: boolean; days: Record<string, Days | null> }>();
  const files = new Map<string, Promise<Dated>>();
  const file = (id: string) => {
    if (!files.has(id)) files.set(id, getJson(`${base}regions/${id}/occurrences.json`) as Promise<Dated>);
    return files.get(id)!;
  };
  return function plays(city: PlayCity, sport: string, today: string, arrived: () => void): Days | null {
    const key = `${sport} ${today}`;
    let all = asked.get(key);
    if (!all) {
      const a = all = { waiting: !!v1, days: {} as Record<string, Days | null> };
      asked.set(key, a);
      if (v1) {
        v1.whole<{ id: string; days?: Days }>(`cities?sport=${sport}`)
          .then(({ rows }) => { for (const c of rows) if (c.days) a.days[c.id] = c.days; }, () => { /* the files, then */ })
          .then(() => { a.waiting = false; arrived(); });
      }
    }
    if (all.waiting) return null;
    const { days } = all;
    if (!(city.id in days)) {
      days[city.id] = null;
      file(city.id).then(({ occurrences }) => {
        const day = new Intl.DateTimeFormat('en-CA', { timeZone: city.timezone }), n: Days = {};
        for (const o of occurrences) if (o.sport === sport && !o.canceled) { const d = day.format(new Date(o.starts_at)); n[d] = (n[d] ?? 0) + 1; }
        days[city.id] = n;
        arrived();
      }, () => { /* the bubble keeps its name, without a count */ });
    }
    return days[city.id];
  };
}
