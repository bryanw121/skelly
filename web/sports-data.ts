// What the Sports tab (and the city list and map) reads (moved out of web/app.js, #191): the cities,
// which of them have a map, the open city's schedule, and once Sports is open its court calendars and
// sign-ups (city-lists.ts). The events feed is events-data.ts. Nothing here draws: main.ts awaits a
// load, then renders. test/sports-data.test.mjs.
import type { CityLists, Courts, ListsCtx } from './city-lists.ts';
import { SLOW_MS } from './events-part.ts'; // passed on, not imported there: a shared file would be one more in the first load
import type { MapsInfo } from './map/view';
import type { ProgramsFeed, Region, Schedule } from './types';

type Occurrences = { occurrences: { sport: string; canceled?: boolean; starts_at: string }[] };
export type SportsDataCtx = {
  /** Where data/ is (next to the page, or GitHub Pages). */
  base: string;
  /** Where maps/ is. */
  maps: string;
  getJson: (url: string) => Promise<unknown>;
} & Pick<ListsCtx, 'v1' | 'store'>;

export async function getJson(url: string): Promise<unknown> {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}

export function createSportsData({ base, maps, getJson, v1, store }: SportsDataCtx) {
  let lists: Promise<CityLists> | null = null, listsFor: string | null = null; // city-lists.ts, and the city whose lists are here or on their way
  const occurrences = new Map<string, Occurrences | null>(); // null: asked for, not here yet (or it failed)
  const data = {
    index: null as { regions?: Region[] } | null,
    /** The open city, or null before the index is here (and for data from before cities). */
    region: null as Region | null,
    /** maps.json: which cities have a map. Null while it loads; no maps when it failed. */
    maps: null as MapsInfo | null,
    /** The open city's schedule: null while it loads, and when it failed (`scheduleError` says why). */
    schedule: null as Schedule | null,
    scheduleError: null as string | null,
    courts: null as Courts | null,
    courtsError: null as string | null,
    programs: null as ProgramsFeed | null,
    programsError: null as string | null,

    regions: (): Region[] => data.index?.regions ?? [],
    /** Where the open city's files are; data/ itself without an index. */
    folder: () => (data.region ? `${base}regions/${data.region.id}/` : base),
    async loadIndex() {
      // Side by side: a first visit's events wait for both.
      const index = getJson(`${base}index.json`), mapsFile = getJson(`${maps}maps.json`).catch(() => ({ maps: [] }));
      try { data.index = (await index) as { regions: Region[] }; } catch { data.index = null; }
      data.maps = (await mapsFile) as MapsInfo;
    },
    /** Open a city (the first one when the id isn't covered). Its schedule comes with loadSchedule; the last city's goes now, so it never shows under this one's name. */
    pick(id: string | null) {
      const last = data.region;
      data.region = data.regions().find((r) => r.id === id) ?? data.regions()[0] ?? null;
      if (last && last.id !== data.region?.id) { data.schedule = null; data.scheduleError = null; }
      return data.region;
    },
    /**
     * The schedule of `city`, or the combined one without an index. `stale`: another city was opened
     * before this answer came, so it was dropped; whichever city is open decides, not whichever
     * file arrives last.
     */
    async loadSchedule(city: Region | null): Promise<{ stale?: true }> {
      const stale = () => data.region?.id !== city?.id;
      if (stale()) return { stale: true };
      let next: Schedule | null = null, error: string | null = null;
      try { next = (await getJson(`${data.folder()}schedule.json`)) as Schedule; } catch (e) { error = (e as Error).message; }
      if (stale()) return { stale: true };
      data.schedule = next; data.scheduleError = error;
      return {};
    },
    /**
     * The open city's court calendars, and its leagues and tournaments: asked for once a Sports screen
     * draws (page.ts says so each time), then `arrived` as each comes. Another city's go at once.
     */
    needLists(arrived: () => void) {
      const city = data.region?.id ?? '';
      if (listsFor === city) return;
      listsFor = city;
      data.courts = data.programs = data.courtsError = data.programsError = null;
      lists ??= import('./city-lists.ts').then((m) => m.createCityLists({ base, getJson, v1, store, slowMs: SLOW_MS }));
      const here = (done: () => void) => { if (listsFor === city) { done(); arrived(); } };
      void lists.then((l) => l.courts(city)).then((d) => here(() => { data.courts = d; }), (e: Error) => here(() => { data.courtsError = e.message; }));
      void lists.then((l) => l.programs(city)).then((d) => here(() => { data.programs = d; }), (e: Error) => here(() => { data.programsError = e.message; }));
    },
    /** A city's dated sessions (the other cities' map bubbles), or null until they're here: asked for once, then `arrived`. */
    occurrences(id: string, arrived: () => void): Occurrences | null {
      if (!occurrences.has(id)) {
        occurrences.set(id, null);
        getJson(`${base}regions/${id}/occurrences.json`).then((d) => { occurrences.set(id, d as Occurrences); arrived(); }, () => {});
      }
      return occurrences.get(id) ?? null;
    },
  };
  return data;
}
