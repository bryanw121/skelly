// Draws the Leagues and Tournaments tabs (#signupsPanel): the host chips, the cards, and under them
// where the listings come from (moved out of web/app.js, #191). What each card says is programs.ts.
import { drawHosts } from './components/Controls';
import { drawPrograms } from './components/ProgramsList';
import { drawFooter } from './components/Sheets';
import { listWords } from './meta-line.ts';
import type { Programs } from './programs.ts';
import type { ProgramsFeed, Region } from './types';
import { PROGRAM_VIEWS, type ViewState } from './view-state.ts';

export type ProgramListCtx = {
  programs: Programs;
  st: Pick<ViewState, 'view' | 'host'>;
  /** web/sports-data.ts: the feed, or why it didn't load. */
  data: { programs: ProgramsFeed | null; programsError: string | null; region: Region | null };
  pickHost: (id: string) => void;
  /** The picked host lists nothing here any more, so every host shows again: keep that. */
  hostGone: () => void;
  ago: (iso: string) => string;
  clock: (iso: string) => string;
};
/** Leagues and tournaments aren't about a day: the day strip, the level filter, the charts and the map step aside. */
const DAY_PARTS = ['spWhen', 'sessionsPanel', 'glance', 'bookingCalendarsCard', 'venueCalendarsCard', 'courtsCard', 'sessionFreshness', 'mapCard'];

export function createProgramList({ programs, st, data, ...ctx }: ProgramListCtx) {
  const $ = (id: string) => document.getElementById(id)!;
  /** The freshness line, the note and the sources (kept current with the rest of the page's "x ago"). */
  function meta() {
    const feed = data.programs;
    if (!feed) return;
    const bad = (feed.sources ?? []).filter((x) => !x.ok).map((x) => x.name || x.id).join(', ');
    $('programsNote').textContent = `From each organizer's sign-up page, checked twice a day. Prices, caps and deadlines change: confirm on their page before you pay.${bad ? ` Last check couldn't read ${bad}; their listings are from the check before.` : ''}`;
    $('asof').textContent = `Checked ${ctx.ago(feed.generatedAt)} · twice a day`;
    $('asof').title = `Leagues and tournaments checked ${ctx.clock(feed.generatedAt)}`;
    const orgs = [...new Set([...programs.list('league'), ...programs.list('tournament')].map((p) => p.org))];
    drawFooter($('footer'), orgs.length ? `Sources: ${listWords(orgs)}. Sign up on the organizer's site; Skelly only links to it.` : '');
  }
  function render() {
    const kind = (PROGRAM_VIEWS as Record<string, 'league' | 'tournament' | undefined>)[st.view];
    $('signupsPanel').hidden = !kind;
    if (!kind) return;
    for (const id of DAY_PARTS) $(id).hidden = true;
    document.body.classList.remove('layout-map', 'view-booking');
    const noun = `${kind}s`;
    if (!data.programs) {
      drawHosts($('hosts'), [], noun, ctx.pickHost);
      drawPrograms($('programs'), data.programsError ? { status: 'error', noun, message: data.programsError } : { status: 'loading', noun });
      $('programsNote').textContent = '';
      return;
    }
    // A host with nothing here falls back to all, but only once the feed is here, so a shared ?host= survives the first render.
    const all = programs.list(kind), hosts = programs.hosts(all);
    if (st.host !== 'all' && !hosts.some(([org]) => org === st.host)) { st.host = 'all'; ctx.hostGone(); }
    const everyone = st.host === 'all', shown = everyone ? all : all.filter((p) => p.org === st.host);
    drawHosts($('hosts'), hosts.length > 1 ? [{ id: 'all', label: 'All hosts', n: all.length, on: everyone }, ...hosts.map(([org, n]) => ({ id: org, label: org, n, on: st.host === org }))] : [], noun, ctx.pickHost);
    const where = data.region ? ` in ${data.region.name.split(',')[0]}` : '';
    drawPrograms($('programs'), { status: 'list', sections: programs.sections(kind, shown),
      empty: shown.length ? null : { lead: `No ${noun} open for sign-up${where} right now.`, text: `Organizers post new ${kind === 'league' ? 'seasons' : 'dates'} every month or two; this checks twice a day.` } });
    $('programsCount').textContent = `${shown.length} ${noun}${everyone ? '' : ` from ${st.host}`} listed`;
    meta();
  }
  return { render, meta };
}
