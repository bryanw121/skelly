// How many events are coming up in each city, for the map's bubbles over the other cities (#330):
// /v1/cities, or the published events-summary.json where /v1 isn't there or doesn't answer.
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
