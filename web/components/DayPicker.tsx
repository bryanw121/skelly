// The 📅 chip's calendar (Events and Sports alike): quick picks (This weekend, Any day) over a
// month to tap a day in. Days with something on get a dot; days the tab can't show (in the past,
// or past how far Sports' schedules go) are greyed out. A tap applies at once and closes it.
import { useState } from 'preact/hooks';
import { mount } from './mount';
import { monthGrid, monthOf, addMonths } from '../day-grid.js';

export type DayPickerProps = {
  today: string;
  /** The picked day (a date), or a quick pick's id ('weekend', 'all'), or 'today'. */
  on: string;
  /** The last day that can be picked. */
  last: string;
  /** Whether anything is on that day (a dot). */
  has: (iso: string) => boolean;
  quick: { id: string; label: string }[];
  note?: string; // "Sports schedules go a week ahead."
  pick: (v: string) => void;
};

const DOW = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const MONTH = (ym: string) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const LONG = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
const $ = (id: string) => document.getElementById(id) as HTMLDialogElement & { returnTo?: Element | null };

function DayPicker(p: DayPickerProps) {
  const start = /^\d{4}-\d{2}-\d{2}$/.test(p.on) ? monthOf(p.on) : monthOf(p.today);
  const [ym, setYm] = useState(start);
  const first = monthOf(p.today), lastYm = monthOf(p.last);
  const close = () => $('dayPickSheet').close();
  const choose = (v: string) => { close(); p.pick(v); };
  return (
    <>
      <div class="sheet-head"><h2 id="dayPickTitle">Pick a day</h2><button type="button" class="sheet-x" aria-label="Close" onClick={close}>✕</button></div>
      <div class="dp-quick" role="group" aria-label="Quick picks">
        {[{ id: 'today', label: 'Today' }, ...p.quick].map((q) => <button key={q.id} type="button" class="hm-chip" aria-pressed={p.on === q.id} data-dpq={q.id} onClick={() => choose(q.id)}>{q.label}</button>)}
      </div>
      <div class="dp-head">
        <button type="button" class="dp-nav" aria-label="Previous month" disabled={ym <= first} onClick={() => setYm(addMonths(ym, -1))}>‹</button>
        <b>{MONTH(ym)}</b>
        <button type="button" class="dp-nav" aria-label="Next month" disabled={ym >= lastYm} onClick={() => setYm(addMonths(ym, 1))}>›</button>
      </div>
      <div class="dp-grid" role="grid" aria-label={MONTH(ym)}>
        {DOW.map((d, i) => <span key={`h${i}`} class="dp-dow" aria-hidden="true">{d}</span>)}
        {monthGrid(ym).flat().map((iso, i) => (iso
          ? <button key={iso} type="button" class={`dp-day${iso === p.today ? ' today' : ''}${p.has(iso) ? ' has' : ''}`} data-dp={iso} aria-pressed={p.on === iso || (iso === p.today && p.on === 'today')}
            disabled={iso < p.today || iso > p.last} aria-label={`${LONG(iso)}${p.has(iso) ? '' : ', nothing listed'}`} onClick={() => choose(iso)}>{+iso.slice(8)}</button>
          : <span key={`b${i}`} />))}
      </div>
      {p.note ? <p class="note dp-note">{p.note}</p> : null}
    </>
  );
}

/** Open the calendar sheet from the 📅 chip. */
export function openDayPicker(p: DayPickerProps, opener?: Element | null) {
  const d = $('dayPickSheet');
  mount(null, $('dayPickIn')); // a fresh month each time it opens
  mount(<DayPicker {...p} />, $('dayPickIn'));
  d.returnTo = opener ?? document.activeElement;
  if (!d.open) d.showModal();
  (d.querySelector('.dp-day[aria-pressed="true"]') as HTMLElement | null ?? d.querySelector('.dp-quick button') as HTMLElement | null)?.focus();
}
