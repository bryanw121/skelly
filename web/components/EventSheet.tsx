// One event, opened from a row, a tile or a link (#249): a sheet from the bottom on a phone, a
// panel over the map on a computer. Its date and hours, the place and how far, one line about it,
// the main link out (See the post / Event page), then Directions · Calendar · Save · Share.
// An Instagram post shows itself under "Live from Instagram" (#300), loaded from Instagram when the
// sheet opens and never kept, with Open in Instagram as a second button.
import { useEffect, useRef, useState } from 'preact/hooks';
import { mount } from './mount';
import { inApp, slot } from '../slots.ts';
import type { SkellyEvent } from '../types';
import { EventVisual } from './EventCard';
import { Icon, ICON } from './Icons';
import { eventCta, eventDateRange, eventPlaceParts, eventSummary, avatarPath, eventKind, igEmbedUrl } from '../events-ui.js';
import { eventIcon } from '../search.js';
import { kicker, fmtSpan, fmtMi, onNow, directionsUrl, foundOn, isFree, maybeToday } from '../home.js';

type Ev = SkellyEvent & { avatar?: string };
export type EventSheetProps = {
  ev: Ev;
  today: string;
  nowMin: number;
  miles: number | null;
  dataBase: string;
  saved: boolean;
  calendar: (opener: Element) => void; // opens Add to calendar
  checked: string; // "today", "Sat, Nov 21"
  close: () => void;
  save: () => void;
  share: () => void;
  shared: string; // "Link copied" after Share, else ''
};
const safeUrl = (u?: string) => /^https:\/\//i.test(u ?? '');

/** The post itself, in Instagram's embed page. Its height follows the size Instagram reports. */
function IgPost({ src, account }: { src: string; account?: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [h, setH] = useState(620);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== 'https://www.instagram.com' || e.source !== ref.current?.contentWindow) return;
      try {
        const d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
        const n = Number(d?.details?.height);
        if (d?.type === 'MEASURE' && n > 100 && n < 3000) setH(Math.round(n));
      } catch { /* not a size message */ }
    };
    addEventListener('message', on);
    return () => removeEventListener('message', on);
  }, []);
  return (
    <div class="es-ig">
      <div class="es-ig-l">Live from Instagram</div>
      <iframe ref={ref} class="es-ig-f" src={src} style={`height:${h}px`} loading="lazy" title={`Instagram post${account ? ` by @${account}` : ''}`} referrerpolicy="strict-origin-when-cross-origin" />
    </div>
  );
}

export function EventSheet(p: EventSheetProps) {
  const { ev } = p;
  const parts = eventPlaceParts(ev) as string[];
  const summary = (eventSummary(ev) as string | null) ?? '';
  const hours = fmtSpan(ev.startTime, ev.endTime);
  const now = onNow(ev, p.today, p.nowMin);
  const k = kicker(ev);
  const ig = igEmbedUrl(ev.sourceUrl) as string | null;
  const icon = (eventIcon as (e: unknown, k?: string | null) => string)(ev, eventKind(ev) as string | null);
  return (
    <div class="es">
      <div class="es-grab" aria-hidden="true" />
      <div class="es-head">
        <EventVisual ev={ev} size={72} dataBase={p.dataBase} />
        <div class="es-who">
          {inApp() ? <div class="pick-slot" ref={slot('pick-tag', ev)} /> : null}
          {k ? <div class={`hm-kick ic-${icon}`}>{k}</div> : null}
          <h2 class="es-title" id="eventSheetTitle">{ev.title}</h2>
          {ev.account && avatarPath(ev) ? <div class="es-by">{ev.sourceId === 'instagram' ? 'by' : 'via'} <b>@{ev.account}</b></div> : null}
        </div>
        <button type="button" class="es-x" aria-label="Close" onClick={p.close}><Icon d={ICON.close} size={18} sw={2.4} /></button>
      </div>
      <div class="es-facts">
        <div class="es-fact"><Icon d={ICON.clock} size={20} /><div class="es-f1"><b>{eventDateRange(ev)}</b>{hours ? ` · ${hours}` : ''}</div>{now ? <span class="es-now">Happening now</span> : maybeToday(ev, p.today) ? <span class="es-now maybe">Maybe today</span> : null}</div>
        <div class="es-fact"><Icon d={ICON.pin} size={20} /><div class="es-f1"><b>{parts[0] ?? ev.venue}</b>{parts.length > 1 || p.miles != null ? <><br /><span class="es-sub">{[...parts.slice(1), fmtMi(p.miles)].filter(Boolean).join(' · ')}</span></> : null}</div></div>
        {ev.price || isFree(ev) ? <div class="es-fact"><span class="es-cost" aria-hidden="true">$</span><div class="es-f1">{ev.price || 'Free'}</div></div> : null}
      </div>
      {inApp() ? <div class="pick-slot" ref={slot('pick', ev)} /> : null}
      {summary ? <p class="es-what">{summary}</p> : null}
      {ig ? <IgPost key={ig} src={ig} account={ev.account} /> : null}
      {ig ? <a class="es-go alt" href={ev.sourceUrl} target="_blank" rel="noopener">Open in Instagram ↗</a>
        : safeUrl(ev.sourceUrl) ? <a class="es-go" href={ev.sourceUrl} target="_blank" rel="noopener">{eventCta(ev)} ↗</a> : null}
      <div class="es-acts">
        <a class="es-act" href={directionsUrl(ev)} target="_blank" rel="noopener"><Icon d={ICON.directions} size={22} />Directions</a>
        <button type="button" class="es-act" data-cal onClick={(e) => p.calendar(e.currentTarget)} aria-haspopup="dialog" aria-label={`Add ${ev.title} to your calendar`}><Icon d={ICON.calendar} size={22} />Calendar</button>
        <button type="button" class={`es-act${p.saved ? ' on' : ''}`} aria-pressed={p.saved} onClick={p.save}><Icon d={ICON.heart} size={22} fill={p.saved} />{p.saved ? 'Saved' : 'Save'}</button>
        <button type="button" class="es-act" onClick={p.share}><Icon d={ICON.share} size={22} />{p.shared || 'Share'}</button>
      </div>
      <div class="es-foot">{ig ? `Details from ${ev.account ? `@${ev.account}'s` : 'the'} post · the post above is the latest word` : `Found on ${foundOn(ev)} · checked ${p.checked}`}</div>
    </div>
  );
}

export const drawEventSheet = (el: HTMLElement, p: EventSheetProps | null) => mount(p ? <EventSheet {...p} /> : null, el);
