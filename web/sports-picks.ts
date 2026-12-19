// What a tap on Sports' controls does (moved out of web/app.js's document-level handler, #191): the
// sport chips, the level or court type, Open play / Court bookings / Leagues / Tournaments, the host
// chips, the day links and What time?. Each changes what is picked (web/view-state.ts), keeps it for
// the next visit where it should be kept, and redraws. test/sports-picks.test.mjs.
import type { ViewState } from './view-state.ts';
import { parseWindow, TIME_PRESETS } from './when.js';

export type SportsPicksCtx = {
  st: ViewState;
  save: () => void;
  render: () => void;
  /** A choice in a sheet closes it (web/sheets.ts). */
  closeSheets: () => void;
};

export function createSportsPicks({ st, save, render, closeSheets }: SportsPicksCtx) {
  const toSport = (id: string) => { if (id !== st.sport) st.tab = 'all'; st.section = 'sports'; st.sport = id; };
  const focus = (sel: string) => document.querySelector<HTMLElement>(sel)?.focus();
  const view = (v: string) => { if (v !== st.view) st.host = 'all'; st.view = v; st.section = 'sports'; save(); render(); };
  return {
    sport(id: string) { if (id !== st.sport) st.place = null; toSport(id); save(); render(); },
    /** The map's own switch: Events, or a sport. */
    onMap(id: string) { if (id === 'events') st.section = 'events'; else toSport(id); st.place = null; save(); render(); },
    level(id: string) { st.tab = id; save(); closeSheets(); render(); },
    /** Open play, Court bookings, Leagues or Tournaments; each starts with every host. */
    view,
    /** "Sign-ups closing today" over the day's list. It goes away with the list, so focus moves to Leagues, where it led. */
    headsUp(v: string) { view(v); focus('#calendarModes [data-view="leagues"]'); },
    host(id: string) { st.host = id; save(); render(); },
    /** A day of the week shown (0 is today). Its link goes away with the redraw, so focus moves to the 📅 chip. */
    day(di: number) { st.di = st.to = di; render(); focus('#spWhen [data-daypick]'); },
    /** What time?: applies at once; the sheet stays open until Show or ✕. */
    time(id: string) { const p = TIME_PRESETS.find((x) => x.id === id); st.win = p ? { from: p.from, to: p.to } : null; st.place = null; render(); },
    /** A time of one's own: either side alone works (from 2pm on; until 6pm); a From at or after To is ignored. */
    range(from: string, to: string) {
      const win = parseWindow(from, to);
      if (!win && (from || to)) return;
      st.win = win; st.place = null; render();
    },
  };
}
export type SportsPicks = ReturnType<typeof createSportsPicks>;
