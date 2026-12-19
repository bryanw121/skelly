// Sports' "when" row, the same as Events': 📅 Pick a day · Filters (#280; Dec 3: no Today chip, today
// shows until you pick and a picked day's ✕ goes back). The 📅 calendar (components/DayPicker.tsx)
// only offers the week Sports' schedules cover. The level and the time of day are the Filters sheet.
// A pick in the calendar sets the day here and redraws.
import { mount } from './components/mount';
import { Icon, ICON } from './components/Icons';
import { DayChip } from './components/EventsHome';
import { openSheet } from './sheets';
import { setSportDays, sportDays, sportWhen } from './sport-days.js';

export type SportsWhenCtx = {
  st: { di: number; to: number; view: string };
  week: () => string[];
  /** How many sessions the day has (0 for court bookings, which count none). */
  count: (iso: string) => number;
  /** "Sat, Dec 5" */
  dayName: (iso: string) => string;
  /** Whether a level / court-type filter applies to this view, and whether one is set. */
  level: () => { off: boolean; on: boolean };
  /** A time window is set (open play only). */
  timeOn: () => boolean;
  /** ✕ on a picked day: back to today. */
  today: () => void;
  /** The day changed: save and redraw. */
  changed: () => void;
};

const $ = (id: string) => document.getElementById(id)!;

export function createSportsWhen(ctx: SportsWhenCtx) {
  const st = ctx.st;
  function pick(v: string) {
    setSportDays(st, v, ctx.week());
    ctx.changed();
  }
  function render() {
    const week = ctx.week();
    if (!week.length) return;
    $('spWhen').hidden = false; // leagues and tournaments hide it (app.js renderSignups, after this)
    const openplay = st.view === 'openplay';
    const lv = ctx.level();
    const filtersOn = (lv.off ? 0 : lv.on ? 1 : 0) + (openplay && ctx.timeOn() ? 1 : 0);
    const label = st.to > st.di ? `${ctx.dayName(week[st.di])} – ${ctx.dayName(week[st.to])}` : st.di === 0 ? '' : st.di === 1 ? 'Tomorrow' : ctx.dayName(week[st.di]);
    mount(
      <>
        <DayChip label={label} onClick={(e) => { const at = e.currentTarget; void import('./components/DayPicker').then(({ openDayPicker }) => openDayPicker({
          today: week[0], on: sportWhen(st, week), last: week[week.length - 1], has: (iso) => ctx.count(iso) > 0,
          count: st.view === 'booking' ? undefined : (w) => { const r = { di: 0, to: 0 }; setSportDays(r, w, week); return sportDays(r, week).reduce((n, iso) => n + ctx.count(iso), 0); }, noun: ['session', 'sessions'],
          note: 'Sports schedules go a week ahead.', pick,
        }, at)); }} clear={ctx.today} />
        {lv.off && !openplay ? null : (
          <button type="button" class={`hm-chip hm-filt${filtersOn ? ' on' : ''}`} onClick={(e) => openSheet('spFiltersSheet', e.currentTarget)} aria-haspopup="dialog" id="spFiltersBtn">
            <Icon d={ICON.filters} size={16} sw={2.2} /><span class="hm-filt-l">Filters</span>{filtersOn ? <span class="hm-n">{filtersOn}</span> : null}
          </button>
        )}
      </>, $('spWhen'));
    // The Filters sheet: Level (or Court type) where it applies, What time? on open play.
    $('levelPart').hidden = lv.off;
    $('timePart').hidden = !openplay;
  }
  /** Containers for the picked days after the first (#350: a range lists each day under the first). */
  function moreDays(n: number) {
    const host = $('moreDays');
    while (host.children.length > n) host.lastElementChild!.remove();
    while (host.children.length < n) {
      const d = document.createElement('div'); d.className = 'day-more';
      const head = document.createElement('div'); head.className = 'dayhead'; head.append(document.createElement('h2'));
      const list = document.createElement('div'); list.className = 'list';
      d.append(head, list); host.append(d);
    }
    return [...host.children].map((c) => ({ title: c.querySelector('h2') as HTMLElement, list: c.querySelector('.list') as HTMLElement }));
  }
  return { render, moreDays };
}
