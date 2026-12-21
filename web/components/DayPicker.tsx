// The 📅 chip's calendar (Events and Sports alike, #350): pick a range of days like Google Flights.
// Tap a start day, tap an end day, then Show; a single day is its tap and Show. Days with something
// on get a dot; days the tab can't show (in the past, or past how far Sports' schedules go) are
// greyed out. No quick picks (Bryan, Dec 6 2026): the list opens on today and the chip's ✕ goes back.
import { useState } from 'preact/hooks';
import { mount } from './mount';
import css from './DayPicker.css?inline'; // in the code, not a second download: a stylesheet that failed once isn't asked for again
import { monthGrid, monthOf, addMonths, pickedRange, tapDay } from '../day-grid.js';

document.head.append(Object.assign(document.createElement('style'), { textContent: css }));

export type DayPickerProps = {
  today: string;
  /** What is picked: 'today', a date, or a range 'YYYY-MM-DD..YYYY-MM-DD' (anything else reads as today). */
  on: string;
  /** The last day that can be picked. */
  last: string;
  /** Whether anything is on that day (a dot). */
  has: (iso: string) => boolean;
  /** How many the button would show for a pick ('a' or 'a..b'), and what they are ("events"); left out where nothing is counted (court bookings). */
  count?: (when: string) => number;
  noun?: [string, string];
  note?: string; // "Sports schedules go a week ahead."
  pick: (v: string) => void;
};

const DOW = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const MONTH = (ym: string) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const LONG = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
const SHORT = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const $ = (id: string) => document.getElementById(id) as HTMLDialogElement & { returnTo?: Element | null };

function DayPicker(p: DayPickerProps) {
  const init = pickedRange(p.on, p.today);
  // What is already picked counts as done, so the next tap starts a new pick rather than extending it.
  const [r, setR] = useState<{ from: string | null; to: string | null }>(p.on === 'today' ? { from: null, to: null } : { from: init.from, to: init.to ?? init.from });
  const end = r.to && r.to !== r.from ? r.to : null; // a range's last day (null for one day)
  const [ym, setYm] = useState(monthOf(init.from));
  const first = monthOf(p.today), lastYm = monthOf(p.last);
  const close = () => $('dayPickSheet').close();
  const when = r.from ? (end ? `${r.from}..${end}` : r.from) : null;
  const n = when && p.count ? p.count(when) : null;
  const days = r.from && end ? Math.round((Date.parse(end) - Date.parse(r.from)) / 864e5) + 1 : 1;
  const inBand = (iso: string) => !!(r.from && end && iso >= r.from && iso <= end);
  const show = () => { if (!when) return; close(); p.pick(when); };
  return (
    <>
      <div class="sheet-head"><h2 id="dayPickTitle">Pick days</h2><button type="button" class="sheet-x" aria-label="Close" onClick={close}>✕</button></div>
      <div class="dp-sel">
        <div class={`dp-box${!r.from || !r.to ? ' act' : ''}`} data-dp-from><small>From</small><b>{r.from ? SHORT(r.from) : 'Pick a day'}</b></div>
        <div class={`dp-box${r.from && r.to ? ' act' : ''}`} data-dp-to><small>To</small><b>{end ? SHORT(end) : r.from && !r.to ? 'Pick an end day' : '—'}</b></div>
      </div>
      <div class="dp-head">
        <button type="button" class="dp-nav" aria-label="Previous month" disabled={ym <= first} onClick={() => setYm(addMonths(ym, -1))}>‹</button>
        <b>{MONTH(ym)}</b>
        <button type="button" class="dp-nav" aria-label="Next month" disabled={ym >= lastYm} onClick={() => setYm(addMonths(ym, 1))}>›</button>
      </div>
      <div class="dp-grid" role="grid" aria-label={MONTH(ym)}>
        {DOW.map((d, i) => <span key={`h${i}`} class="dp-dow" aria-hidden="true">{d}</span>)}
        {monthGrid(ym).flat().map((iso, i) => (iso
          ? <span key={iso} class={`dp-cell${inBand(iso) ? ' band' : ''}${inBand(iso) && iso === r.from ? ' bs' : ''}${inBand(iso) && iso === end ? ' be' : ''}`}>
            <button type="button" class={`dp-day${iso === p.today ? ' today' : ''}${p.has(iso) ? ' has' : ''}`} data-dp={iso} aria-pressed={iso === r.from || iso === end}
              disabled={iso < p.today || iso > p.last} aria-label={`${LONG(iso)}${p.has(iso) ? '' : ', nothing listed'}`} onClick={() => setR(tapDay(r, iso))}>{+iso.slice(8)}</button>
          </span>
          : <span key={`b${i}`} />))}
      </div>
      <p class="note dp-note">{!r.from ? 'Tap a day, then another to pick a range.' : end ? `${days} days · tap a day to start over.` : r.to ? 'Tap a day to pick again.' : `Tap an end day, or Show for just ${SHORT(r.from)}.`}{p.note ? ` ${p.note}` : ''}</p>
      <button type="button" class="go-btn dp-go" disabled={!when} onClick={show}>
        {when ? `Show ${n != null && p.noun ? `${n} ${n === 1 ? p.noun[0] : p.noun[1]} · ` : ''}${end ? `${SHORT(r.from as string)} – ${SHORT(end)}` : SHORT(r.from as string)}` : 'Pick a day'}
      </button>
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
  (d.querySelector('.dp-day[aria-pressed="true"]') as HTMLElement | null ?? d.querySelector('.dp-day:not(:disabled)') as HTMLElement | null)?.focus();
}
