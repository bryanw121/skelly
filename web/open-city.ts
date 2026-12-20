// Opening a city (moved out of web/app.js, #191): picked in Where?, found by the phone, or moved onto
// on the map. Its clock, its events and a sport it has; a Sports screen asks for its schedule when it
// draws (web/page.ts). test/open-city.test.mjs.
import type { CityClock } from './city-clock.ts';
import type { Region } from './types';
import type { ViewState } from './view-state.ts';
import { setSportDays } from './sport-days.js';

export type OpenCityCtx = {
  st: ViewState;
  /** web/sports-data.ts */
  data: { pick: (id: string | null) => Region | null };
  clock: Pick<CityClock, 'set' | 'week'>;
  loadEvents: (cityId: string | null) => void;
  save: () => void;
  render: () => void;
};

export function createOpenCity({ st, data, clock, ...ctx }: OpenCityCtx) {
  /** `day`: a link's, read in this city's own week. No id, or one that isn't covered: the first city. */
  return function openCity(id: string | null, { keepDay = false, day = null }: { keepDay?: boolean; day?: string | null } = {}) {
    const region = data.pick(id);
    if (region) st.region = region.id;
    ctx.loadEvents(st.region);
    clock.set(region?.timezone);
    if (day) setSportDays(st, day, clock.week()); else if (!keepDay) st.di = st.to = 0;
    if (region?.sports?.length && !region.sports.includes(st.sport)) { st.sport = region.sports[0]; st.tab = 'all'; }
    ctx.save();
    ctx.render();
  };
}
