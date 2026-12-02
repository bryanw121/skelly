// Sports' "when" row (#280), the same as Events': Today · Tomorrow · This weekend · Filters, and a
// picked day as its own chip (Thu 3 ✕). Replaces the seven-day strip and the Level and Time pills:
// the day, the level and the time are one Filters sheet, as on Events. Taps go through app.js's
// data-* handlers: data-di (a day, with data-wk="1" for the weekend) and data-sheet (open a sheet).
import { mount } from './components/mount';
import { Icon, ICON } from './components/Icons';
import { drawDays, type DayView } from './components/Controls';
import { weekendOf } from './sport-days.js';

export type SportsWhenCtx = {
  st: { di: number; wk: boolean; view: string };
  week: () => string[];
  /** The day's sessions shown (null for court bookings, which count none). */
  sessions: (iso: string) => { c: string }[] | null;
  /** Long names of the days ("Wednesday"), short ("Wed"). */
  dayName: (iso: string, long?: boolean) => string;
  /** Whether a level / court-type filter applies to this view, and whether one is set. */
  level: () => { off: boolean; on: boolean };
  /** A time window is set (open play only). */
  timeOn: () => boolean;
};

const $ = (id: string) => document.getElementById(id)!;

export function createSportsWhen(ctx: SportsWhenCtx) {
  const st = ctx.st;
  function render() {
    const week = ctx.week();
    if (!week.length) return;
    $('spWhen').hidden = false; // leagues and tournaments hide it (app.js renderSignups, after this)
    const wk = weekendOf(week);
    const openplay = st.view === 'openplay';
    const lv = ctx.level();
    const filtersOn = (lv.off ? 0 : lv.on ? 1 : 0) + (openplay && ctx.timeOn() ? 1 : 0);
    const picked = !st.wk && st.di > 1 ? week[st.di] : null;
    const chip = (label: string, on: boolean, di: number, w = false) => (
      <button key={label} type="button" class="hm-chip" aria-pressed={on} data-di={di} data-wk={w ? '1' : undefined}>{label}</button>
    );
    mount(
      <>
        {chip('Today', !st.wk && st.di === 0, 0)}
        {chip('Tomorrow', !st.wk && st.di === 1, 1)}
        {wk.length ? chip('This weekend', st.wk, wk[0], true) : null}
        {picked ? <button type="button" class="hm-chip" aria-pressed="true" data-di={0} data-clear="1" aria-label={`${ctx.dayName(picked, true)}. Back to today`}>{ctx.dayName(picked)} {+picked.slice(8)} <span aria-hidden="true">✕</span></button> : null}
        <button type="button" class={`hm-chip hm-filt${filtersOn ? ' on' : ''}`} data-sheet="spFiltersSheet" aria-haspopup="dialog" id="spFiltersBtn">
          <Icon d={ICON.filters} size={16} sw={2.2} /><span class="hm-filt-l">Filters</span>{filtersOn ? <span class="hm-n">{filtersOn}</span> : null}
        </button>
      </>, $('spWhen'));
    // The Filters sheet's days: this week, each with a dot per kind of session on it.
    drawDays($('days'), week.map((iso, i): DayView => {
      const list = ctx.sessions(iso);
      return { i, iso, name: i === 0 ? 'Today' : ctx.dayName(iso), date: +iso.slice(8), label: `${ctx.dayName(iso, true)} ${+iso.slice(8)}${list ? `, ${list.length} sessions` : ', court bookings'}`, on: !st.wk && st.di === i, pips: [...new Set((list ?? []).map((x) => x.c))] };
    }));
    // The Filters sheet: Level (or Court type) where it applies, What time? on open play.
    $('levelPart').hidden = lv.off;
    $('timePart').hidden = !openplay;
  }
  return { render };
}
