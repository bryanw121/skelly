// One event, opened from a row, a tile or a link (#249): a sheet from the bottom on a phone, a
// panel over the map on a computer. Its date and hours, the place and how far, one line about it,
// the main link out (See the post / Event page), then Directions · Calendar · Save · Share.
import { render } from 'preact';
import type { SkellyEvent } from '../types';
import { EventVisual } from './EventCard';
import { Icon, ICON } from './Icons';
import { eventCta, eventDateRange, eventPlaceParts, eventSummary, avatarPath, eventKind } from '../events-ui.js';
import { eventIcon } from '../search.js';
import { kicker, fmtSpan, fmtMi, onNow, directionsUrl, foundOn, isFree } from '../home.js';

type Ev = SkellyEvent & { avatar?: string };
export type EventSheetProps = {
  ev: Ev;
  today: string;
  nowMin: number;
  miles: number | null;
  dataBase: string;
  saved: boolean;
  calKey: string; // the Calendar sheet's key (data-cal, handled by app.js)
  checked: string; // "today", "Sat, Nov 21"
  close: () => void;
  save: () => void;
  share: () => void;
  shared: string; // "Link copied" after Share, else ''
};
const safeUrl = (u?: string) => /^https:\/\//i.test(u ?? '');

export function EventSheet(p: EventSheetProps) {
  const { ev } = p;
  const parts = eventPlaceParts(ev) as string[];
  const summary = (eventSummary(ev) as string | null) ?? '';
  const hours = fmtSpan(ev.startTime, ev.endTime);
  const now = onNow(ev, p.today, p.nowMin);
  const k = kicker(ev);
  const icon = (eventIcon as (e: unknown, k?: string | null) => string)(ev, eventKind(ev) as string | null);
  return (
    <div class="es">
      <div class="es-grab" aria-hidden="true" />
      <div class="es-head">
        <EventVisual ev={ev} size={72} dataBase={p.dataBase} />
        <div class="es-who">
          {k ? <div class={`hm-kick ic-${icon}`}>{k}</div> : null}
          <h2 class="es-title" id="eventSheetTitle">{ev.title}</h2>
          {ev.account && avatarPath(ev) ? <div class="es-by">{ev.sourceId === 'instagram' ? 'by' : 'via'} <b>@{ev.account}</b></div> : null}
        </div>
        <button type="button" class="es-x" aria-label="Close" onClick={p.close}><Icon d={ICON.close} size={18} sw={2.4} /></button>
      </div>
      <div class="es-facts">
        <div class="es-fact"><Icon d={ICON.clock} size={20} /><div class="es-f1"><b>{eventDateRange(ev)}</b>{hours ? ` · ${hours}` : ''}</div>{now ? <span class="es-now">On now</span> : null}</div>
        <div class="es-fact"><Icon d={ICON.pin} size={20} /><div class="es-f1"><b>{parts[0] ?? ev.venue}</b>{parts.length > 1 || p.miles != null ? <><br /><span class="es-sub">{[...parts.slice(1), fmtMi(p.miles)].filter(Boolean).join(' · ')}</span></> : null}</div></div>
        {ev.price || isFree(ev) ? <div class="es-fact"><span class="es-cost" aria-hidden="true">$</span><div class="es-f1">{ev.price || 'Free'}</div></div> : null}
      </div>
      {summary ? <p class="es-what">{summary}</p> : null}
      {safeUrl(ev.sourceUrl) ? <a class="es-go" href={ev.sourceUrl} target="_blank" rel="noopener">{eventCta(ev)} ↗</a> : null}
      <div class="es-acts">
        <a class="es-act" href={directionsUrl(ev)} target="_blank" rel="noopener"><Icon d={ICON.directions} size={22} />Directions</a>
        <button type="button" class="es-act" data-cal={p.calKey} aria-haspopup="dialog" aria-label={`Add ${ev.title} to your calendar`}><Icon d={ICON.calendar} size={22} />Calendar</button>
        <button type="button" class={`es-act${p.saved ? ' on' : ''}`} aria-pressed={p.saved} onClick={p.save}><Icon d={ICON.heart} size={22} fill={p.saved} />{p.saved ? 'Saved' : 'Save'}</button>
        <button type="button" class="es-act" onClick={p.share}><Icon d={ICON.share} size={22} />{p.shared || 'Share'}</button>
      </div>
      <div class="es-foot">Found on {foundOn(ev)} · checked {p.checked}</div>
    </div>
  );
}

export const drawEventSheet = (el: HTMLElement, p: EventSheetProps | null) => render(p ? <EventSheet {...p} /> : null, el);
