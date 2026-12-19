// What Sports' controls offer (moved out of web/app.js, #191): the sport chips, Open play / Court
// bookings / Leagues, Leagues / Tournaments, the levels or court types with how many sessions each
// shows, and What time?. Pure: test/sports-options.test.mjs. sports-panels.ts draws them;
// sports-picks.ts is what a tap does.
import type { LevelOpt, Mode, SportOpt } from './components/Controls';
import type { WhenSheetProps } from './components/Sheets';
import type { DaySessions } from './day-sessions.ts';
import type { ViewState } from './view-state.ts';
import { SPORTS, sportOf, tabsOf } from './sports.ts';
import { PROGRAM_VIEWS } from './view-state.ts';
import { presetOf, TIME_PRESETS, toHHMM } from './when.js';

export type SportsOptionsCtx = {
  st: Pick<ViewState, 'sport' | 'tab' | 'view' | 'win'>;
  schedule: () => { sessions?: { sport?: string; date?: string | null }[] } | null;
  /** The sports a city offers (data/index.json). */
  region: () => { sports?: string[] } | null;
  today: () => string;
  /** Every day picked: the list shows them all, so the counts are of them all. */
  days: () => string[];
  sessions: Pick<DaySessions, 'on'>;
};
/** The sports with courts to book, leagues and tournaments. */
export const BOOKABLE = ['volleyball', 'pickleball'];
const MODES = [['openplay', 'Open play'], ['booking', 'Court bookings'], ['leagues', 'Leagues']];
const KINDS = [['leagues', 'Leagues'], ['tournaments', 'Tournaments']];

export function createSportsOptions(ctx: SportsOptionsCtx) {
  const st = ctx.st;
  /** The sessions the list shows. */
  const shown = (which?: { ignoreTab: boolean }) => ctx.days().flatMap((iso) => ctx.sessions.on(iso, which));
  /** The city's sports: the open one, those it offers, and any with a session coming up. */
  function sports(): SportOpt[] {
    const offered = new Set(ctx.region()?.sports ?? []), coming = new Set((ctx.schedule()?.sessions ?? []).filter((x) => !x.date || x.date >= ctx.today()).map(sportOf));
    return Object.entries(SPORTS).filter(([k]) => k === st.sport || offered.has(k) || coming.has(k)).map(([id, sp]) => ({ id, label: sp.label, menu: sp.menu, on: st.sport === id }));
  }
  const modes = (): Mode[] => (BOOKABLE.includes(st.sport) ? MODES.map(([id, label]) => ({ id, label, on: st.view === id || (id === 'leagues' && st.view === 'tournaments') })) : []);
  const kinds = (): Mode[] => (PROGRAM_VIEWS[st.view] ? KINDS.map(([id, label]) => ({ id, label, on: st.view === id })) : []);
  /**
   * The levels (pickleball) or court types, or null for a sport with neither. A level means nothing
   * for court booking, so it's hidden there; booking counts no sessions, so it says no count.
   */
  function levels(): { hidden: boolean; title: string; note: string; opts: LevelOpt[] } | null {
    const { by, filter } = SPORTS[st.sport];
    if (!by) return null;
    const counting = st.view !== 'booking', all = counting ? shown({ ignoreTab: true }) : [];
    const opt = (id: string, label: string, desc: string | null, color: string | null = null): LevelOpt => ({ id, label, color, desc, counting, on: st.tab === id,
      n: all.filter((x) => id === 'all' || (filter ? filter.match(x, id) : x[by] === id)).length });
    return {
      hidden: !!filter && !counting, title: filter ? 'Level' : 'Court type',
      note: filter ? 'Read from each listing\'s words: Beginner / Intermediate / Advanced, a DUPR range or "Level N". Sessions that don\'t say show under every level.' : '',
      opts: [opt('all', filter ? 'All levels' : 'All', filter ? 'Everything on the day' : 'Every court type'), ...Object.entries(tabsOf(st.sport)).map(([id, t]) => opt(id, t.label, t.desc ?? null, t.c ?? null))],
    };
  }
  /** What time?: the time of day picked, one's own From and To, and how many sessions that leaves. */
  function time(): Omit<WhenSheetProps, 'time' | 'range'> {
    const preset = presetOf(st.win);
    return { presets: TIME_PRESETS, on: preset?.id ?? null, n: shown().length, own: st.win && !preset ? { from: toHHMM(st.win.from), to: st.win.to < 1440 ? toHHMM(st.win.to) : '' } : null };
  }
  return { sports, modes, kinds, levels, time };
}
export type SportsOptions = ReturnType<typeof createSportsOptions>;
