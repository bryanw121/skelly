// Sports' "when" row, the same as Events': 📅 Pick a day · Filters (#280; Dec 3: no Today chip, today
// shows until you pick and a picked day's ✕ goes back). The 📅 calendar (components/DayPicker.tsx)
// only offers the week Sports' schedules cover. The level and the time of day are the Filters sheet.
// ✕ goes through app.js's data-di handler; a pick in the calendar sets the day here and redraws.
import { mount } from './components/mount';
import { Icon, ICON } from './components/Icons';
import { DayChip } from './components/EventsHome';
import { weekendOf } from './sport-days.js';

export type SportsWhenCtx = {
  st: { di: number; wk: boolean; view: string };
  week: () => string[];
  /** How many sessions the day has (0 for court bookings, which count none). */
  count: (iso: string) => number;
  /** "Sat, Dec 5" */
  dayName: (iso: string) => string;
  /** Whether a level / court-type filter applies to this view, and whether one is set. */
  level: () => { off: boolean; on: boolean };
  /** A time window is set (open play only). */
  timeOn: () => boolean;
  /** The day changed: save and redraw. */
  changed: () => void;
};

const $ = (id: string) => document.getElementById(id)!;

export function createSportsWhen(ctx: SportsWhenCtx) {
  const st = ctx.st;
  function pick(v: string) {
    const week = ctx.week();
    if (v === 'weekend') { st.wk = true; st.di = weekendOf(week)[0] ?? 0; } else { st.wk = false; st.di = v === 'today' ? 0 : Math.max(0, week.indexOf(v)); }
    ctx.changed();
  }
  function render() {
    const week = ctx.week();
    if (!week.length) return;
    $('spWhen').hidden = false; // leagues and tournaments hide it (app.js renderSignups, after this)
    const openplay = st.view === 'openplay';
    const lv = ctx.level();
    const filtersOn = (lv.off ? 0 : lv.on ? 1 : 0) + (openplay && ctx.timeOn() ? 1 : 0);
    const label = st.wk ? 'This weekend' : st.di === 0 ? '' : st.di === 1 ? 'Tomorrow' : ctx.dayName(week[st.di]);
    mount(
      <>
        <DayChip label={label} onClick={(e) => { const at = e.currentTarget; void import('./components/DayPicker').then(({ openDayPicker }) => openDayPicker({
          today: week[0], on: st.wk ? 'weekend' : st.di === 0 ? 'today' : week[st.di], last: week[week.length - 1],
          has: (iso) => ctx.count(iso) > 0, quick: weekendOf(week).length ? [{ id: 'weekend', label: 'This weekend' }] : [],
          note: 'Sports schedules go a week ahead.', pick,
        }, at)); }} clearAttr={{ 'data-di': '0' }} />
        {lv.off && !openplay ? null : (
          <button type="button" class={`hm-chip hm-filt${filtersOn ? ' on' : ''}`} data-sheet="spFiltersSheet" aria-haspopup="dialog" id="spFiltersBtn">
            <Icon d={ICON.filters} size={16} sw={2.2} /><span class="hm-filt-l">Filters</span>{filtersOn ? <span class="hm-n">{filtersOn}</span> : null}
          </button>
        )}
      </>, $('spWhen'));
    // The Filters sheet: Level (or Court type) where it applies, What time? on open play.
    $('levelPart').hidden = lv.off;
    $('timePart').hidden = !openplay;
  }
  return { render };
}
