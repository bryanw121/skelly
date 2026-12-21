// What the Sports tab (and the city list and map) reads (moved out of web/app.js, #191): the cities
// (cities.ts), which of them have a map, and once Sports is open the open city's schedule, court calendars and
// sign-ups (city-lists.ts). The events feed is events-data.ts. Nothing here draws: main.ts awaits a
// load, then renders. test/sports-data.test.mjs.
import { loadCities } from './cities.ts';
import type { createPlays, Days, PlayCity } from './city-counts.ts';
import type { CityLists, CitySchedule, Courts, ListsCtx } from './city-lists.ts';
import { createImport, createRetry } from './retry.ts';
import { SLOW_MS } from './events-part.ts'; // passed on, not imported there: a shared file would be one more in the first load
import type { MapsInfo } from './map/view';
import type { ProgramsFeed, Region } from './types';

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
  let lists: CityLists | null = null; // city-lists.ts
  let redraw = () => {}; // the last Sports screen's `arrived`
  let listsFor: string | null = null, scheduleFor: string | null = null; // whose lists, and which city, sport and day's schedule, are here or on their way
  let opened = false; // a city was: before that, whose schedule to read isn't known
  const listsCode = createImport(() => import('./city-lists.ts')), countsCode = createImport(() => import('./city-counts.ts'));
  /**
   * city-lists.ts didn't download: tried again by itself, then what went without it is asked for by the next
   * draw (until Dec 21 2026 the failed download was kept, and Sports had no lists until the page was reloaded).
   */
  const again = createRetry(() => void load().catch(() => {}));
  let without = false;
  const load = (): Promise<CityLists> => listsCode().then((m) => {
    lists ??= m.createCityLists({ base, getJson, v1, store, slowMs: SLOW_MS });
    if (without) {
      without = false; again.worked();
      if (data.scheduleError) scheduleFor = null;
      if (data.courtsError || data.programsError) listsFor = null;
      redraw();
    }
    return lists;
  }, (e) => { without = true; again.failed(); throw e; });
  let counting: Promise<void> | null = null, plays: ReturnType<typeof createPlays> | null = null; // city-counts.ts
  const data = {
    index: null as { regions?: Region[] } | null,
    /** The open city, or null before the index is here (and for data from before cities). */
    region: null as Region | null,
    /** maps.json: which cities have a map. Null while it loads; no maps while it fails (it is tried again by itself). */
    maps: null as MapsInfo | null,
    /** The open city's schedule: null while it loads, and when it failed (`scheduleError` says why). */
    schedule: null as CitySchedule | null,
    scheduleError: null as string | null,
    courts: null as Courts | null,
    courtsError: null as string | null,
    programs: null as ProgramsFeed | null,
    programsError: null as string | null,

    regions: (): Region[] => data.index?.regions ?? [],
    /**
     * The cities and their maps. `wanted`: the saved or linked city. `mapsHere`: maps.json failed and came
     * after all (until Dec 21 2026 one failure hid the Map button until the page was reloaded).
     */
    async loadIndex(wanted: string | null = null, mapsHere = () => {}) {
      // Side by side: a first visit's events wait for both.
      const mapsFile = () => getJson(`${maps}maps.json`) as Promise<MapsInfo>;
      const index = loadCities({ v1: v1?.(), file: () => getJson(`${base}index.json`), store, slowMs: SLOW_MS }, wanted), first = mapsFile().catch(() => null);
      try { data.index = await index; } catch { data.index = null; }
      data.maps = await first;
      if (data.maps) return;
      data.maps = { maps: [] };
      const late = createRetry(() => void mapsFile().then((m) => { late.worked(); data.maps = m; mapsHere(); }, late.failed), { tries: 8 }); // about 5 minutes, then when the connection returns
      late.failed();
    },
    /** Open a city (the first one when the id isn't covered). The last city's schedule goes now, so it never shows under this one's name; picking a city again tries a schedule that failed once more. */
    pick(id: string | null) {
      const last = data.region;
      opened = true;
      data.region = data.regions().find((r) => r.id === id) ?? data.regions()[0] ?? null;
      if (last?.id !== data.region?.id || data.scheduleError) { scheduleFor = data.schedule = data.scheduleError = null; }
      return data.region;
    },
    /** Sports opens first: have its code here by the time the cities are. */
    warm: () => void load().catch(() => {}),
    /**
     * The open sport's week (`week`: its days) in the open city: asked for whenever a Sports screen
     * draws, read once, then `arrived`. Null while another city's or sport's is on its way; a new day
     * keeps the last one up meanwhile. An answer for what is no longer open is dropped.
     */
    needSchedule(sport: string, week: string[], arrived: () => void) {
      const city = data.region?.id ?? '', want = `${city} ${sport} ${week[0]}`, last = scheduleFor;
      if (!opened || last === want || data.schedule?.every) return; // the file has every sport and day
      scheduleFor = want; redraw = arrived;
      if (!last?.startsWith(`${city} ${sport} `)) data.schedule = null;
      data.scheduleError = null;
      const here = (d: CitySchedule | null, error: string | null) => {
        if (scheduleFor !== want) return;
        if (d || !data.schedule) { data.schedule = d; data.scheduleError = error; }
        arrived();
      };
      void load().then((l) => l.schedule(city, sport, week[0], week[week.length - 1])).then((d) => here(d, null), (e: Error) => here(null, e.message));
    },
    /**
     * The open city's court calendars, and its leagues and tournaments: asked for once a Sports screen
     * draws (page.ts says so each time), then `arrived` as each comes. Another city's go at once.
     */
    needLists(arrived: () => void) {
      const city = data.region?.id ?? '';
      if (listsFor === city) return;
      listsFor = city; redraw = arrived;
      data.courts = data.programs = data.courtsError = data.programsError = null;
      const lists = load(), here = (done: () => void) => { if (listsFor === city) { done(); arrived(); } };
      void lists.then((l) => l.courts(city)).then((d) => here(() => { data.courts = d; }), (e: Error) => here(() => { data.courtsError = e.message; }));
      void lists.then((l) => l.programs(city)).then((d) => here(() => { data.programs = d; }), (e: Error) => here(() => { data.programsError = e.message; }));
    },
    /** How many of a sport's sessions are on in a city, by day (the map's city bubbles, city-counts.ts), or null until they're here; `arrived` says so. */
    plays(city: PlayCity, sport: string, today: string, arrived: () => void): Days | null {
      counting ??= countsCode().then((m) => { plays = m.createPlays({ base, getJson, v1: v1?.() ?? null }); arrived(); }, () => { counting = null; });
      return plays?.(city, sport, today, arrived) ?? null;
    },
  };
  return data;
}
