// Writes what's around the Sports lists (moved out of web/app.js, #191): when the page was updated, the
// sources link, the note under the court chart, each source's last check, the calendar subscription
// and the footer. What they say is meta-line.ts; Leagues and Tournaments have their own (program-list.ts).
import type { Booking } from './booking.ts';
import { agoText, clockTime } from './clock.ts';
import { drawFooter } from './components/Sheets';
import { drawSourceList, drawSubscribe } from './components/SportsPanels';
import { metaLine, sourceRows, type MetaInput } from './meta-line.ts';
import { SPORTS } from './sports.ts';
import type { Region } from './types';
import { PROGRAM_VIEWS, type ViewState } from './view-state.ts';

export type SportsMetaCtx = {
  st: Pick<ViewState, 'sport' | 'view'>;
  /** web/sports-data.ts */
  data: { schedule: unknown; courts: { fetchedAt: string } | null; region: Region | null; folder: () => string };
  booking: Pick<Booking, 'calendars'>;
  tz: () => string;
  programs: { meta: () => void };
};

export function createSportsMeta({ st, data, booking, ...ctx }: SportsMetaCtx) {
  const $ = (id: string) => document.getElementById(id)!;
  function schedule() {
    const sp = SPORTS[st.sport], now = Date.now(), ago = (iso: string) => agoText(iso, ctx.tz(), now), clock = (iso: string) => clockTime(iso, ctx.tz());
    const from = data.schedule as MetaInput['schedule'];
    const m = metaLine({ schedule: from, courts: data.courts, sport: st.sport, sportLabel: sp.label, sportFooter: sp.footer, regionId: data.region?.id ?? null,
      regionCourts: booking.calendars(), sourcesPage: 'sources.html', ago, clock });
    $('asof').textContent = m.asof;
    $('asof').title = m.asofTitle;
    const link = $('sourcesLink') as HTMLAnchorElement;
    link.hidden = !m.sourcesLink;
    if (m.sourcesLink) { link.href = m.sourcesLink.href; link.textContent = m.sourcesLink.text; }
    $('calNote').textContent = m.calNote;
    $('sourceStatus').textContent = m.sourceStatus;
    drawFooter($('footer'), m.footer);
    drawSourceList($('sourceList'), sourceRows(from.sources, st.sport, ago));
    // Calendar subscription for this sport (public/data/<sport>.ics, rebuilt every scrape).
    const ics = new URL(`${data.folder()}${st.sport}.ics`, location.href).href;
    drawSubscribe($('subscribe'), { webcal: ics.replace(/^https?:/, 'webcal:'), https: ics, sport: sp.label.toLowerCase() });
  }
  return {
    /** With each draw, and once a minute so "x min ago" stays true while the page is open. */
    render() {
      if (data.schedule) schedule();
      if (PROGRAM_VIEWS[st.view as keyof typeof PROGRAM_VIEWS]) ctx.programs.meta();
    },
  };
}
