// Draws the page (moved out of web/app.js, #191): which parts each tab shows, and the order they are
// drawn in. Every part draws itself; this only says whose turn it is and hides what belongs to another
// tab. test/page.test.mjs.
import { $, hide, SPORT_CARDS } from './parts.ts';
import { BOOKABLE } from './sports-options.ts';
import { PROGRAM_VIEWS, type ViewState } from './view-state.ts';

type Part = { render: () => void };
export type PageCtx = {
  st: ViewState;
  /** web/sports-data.ts */
  data: { schedule: unknown; scheduleError: string | null; programs: unknown; programsError: string | null; region: { name: string } | null };
  /** Have the open sport's schedule here: asked of every Sports draw, read once (web/sports-data.ts). */
  needSchedule: () => void;
  /** Its schedule didn't load: no map of the last city behind the error. */
  noMap: () => void;
  /** Have the city's court calendars and sign-ups here: asked of every Sports draw, loaded once (web/sports-data.ts). */
  needLists: () => void;
  syncUrl: () => void;
  shell: Part;
  panels: Part & { sports: () => void; modes: () => void };
  headFold: Part & { fit: () => void };
  /** The Events tab, the map, and Sports' parts from the top down. */
  events: Part; map: Part; search: Part; when: Part; chart: Part; meta: Part; programs: Part;
  dayList: Part & { without: (p: { status: 'error'; message: string } | { status: 'loading'; city: string }) => void };
  saved: () => void;
  footer: (text: string) => void;
  /** After the draw: what is open, counted once per change (web/usage-view.ts). */
  note: () => void;
};
const CARDS = [...SPORT_CARDS, 'sourcesLink'];
/** Everything Saved steps in front of. */
const NOT_SAVED = [...CARDS, 'eventsPanel', 'sessionsPanel', 'signupsPanel', 'mapCard', 'searchWrap'];

export function createPage({ st, data, ...ctx }: PageCtx) {
  const noLines = () => { $('asof').textContent = ''; ctx.footer(''); };

  function saved() {
    hide(NOT_SAVED);
    document.body.classList.remove('layout-map', 'split', 'view-booking');
    ctx.saved();
    noLines();
  }
  /** No schedule: the city or sport just picked is still loading, or its file failed. The last city's lists and charts go; Leagues and Tournaments (their own file) still work. */
  function noSchedule() {
    if (data.scheduleError) ctx.noMap();
    if (data.programs || data.programsError) { ctx.panels.modes(); ctx.programs.render(); }
    hide(CARDS);
    const signups = !!PROGRAM_VIEWS[st.view];
    $('sessionsPanel').hidden = signups || document.body.classList.contains('layout-map');
    if (!signups) noLines();
    ctx.dayList.without(data.scheduleError ? { status: 'error', message: data.scheduleError } : { status: 'loading', city: data.region?.name.split(',')[0] ?? 'schedules' });
  }
  function sports() {
    $('eventsPanel').hidden = true;
    $('filters').hidden = false;
    $('searchWrap').hidden = true; // the search box shows itself again on open play
    if (!BOOKABLE.includes(st.sport)) st.view = 'openplay';
    ctx.needSchedule();
    if (data.schedule || data.scheduleError || PROGRAM_VIEWS[st.view]) ctx.needLists(); // open play's schedule first
    if (!data.schedule) { noSchedule(); return; }
    for (const part of [ctx.panels, ctx.search, ctx.when, ctx.chart, ctx.dayList, ctx.meta, ctx.map, ctx.programs]) part.render();
  }
  return function render() {
    ctx.syncUrl();
    ctx.shell.render();
    ctx.panels.sports();
    queueMicrotask(ctx.note);
    ctx.headFold.render();
    $('sportHead').hidden = st.section !== 'sports';
    $('savedPanel').hidden = st.section !== 'saved';
    if (st.section === 'saved') saved();
    else if (st.section === 'events') { ctx.events.render(); ctx.map.render(); } // the events feed alone: no schedule needed
    else sports();
    ctx.headFold.fit();
  };
}
