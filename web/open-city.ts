// Opening a city (moved out of web/app.js, #191): picked in Where?, found by the phone, or moved onto
// on the map. Its clock, its events, then its schedule and a sport it has. test/open-city.test.mjs.
import type { CityClock } from './city-clock.ts';
import type { Region } from './types';
import type { ViewState } from './view-state.ts';
import { setSportDays } from './sport-days.js';

export type OpenCityCtx = {
  st: ViewState;
  /** web/sports-data.ts */
  data: { region: Region | null; schedule: unknown; scheduleError: string | null; pick: (id: string | null) => Region | null; loadSchedule: (city: Region | null) => Promise<{ stale?: true }> };
  clock: Pick<CityClock, 'set' | 'week'>;
  loadEvents: (cityId: string | null) => void;
  /** Events first: Sports' data waits until Events has drawn (#258). */
  wait: (section: string) => Promise<void>;
  save: () => void;
  render: () => void;
  /** Its schedule didn't load: no map of the last city behind the error. */
  noMap: () => void;
};

export function createOpenCity({ st, data, clock, ...ctx }: OpenCityCtx) {
  /** `day`: a link's, read in this city's own week. No id, or one that isn't covered: the first city. */
  return async function openCity(id: string | null, { keepDay = false, day = null }: { keepDay?: boolean; day?: string | null } = {}) {
    const region = data.pick(id);
    if (region) st.region = region.id;
    ctx.loadEvents(st.region);
    clock.set(region?.timezone);
    if (day) setSportDays(st, day, clock.week()); else if (!keepDay) st.di = st.to = 0;
    if (!data.schedule) { ctx.render(); await ctx.wait(st.section); } // its name, its events if they're here, and that the rest is loading (`wait` waits for the events to be drawn)
    const { stale } = await data.loadSchedule(region);
    if (stale) return; // another city was opened meanwhile: its own call draws it
    if (data.scheduleError) { ctx.noMap(); ctx.render(); return; } // the error in the list
    if (region?.sports?.length && !region.sports.includes(st.sport)) { st.sport = region.sports[0]; st.tab = 'all'; }
    ctx.save();
    ctx.render();
  };
}
