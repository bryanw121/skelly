// What the page has open and picked, in one place (moved out of web/app.js, #191): the section,
// city, sport, day, filters, search, and the place open on the map. It starts from the last visit
// (localStorage), then the address, which wins; save() and syncUrl() write it back to both, so a
// reload or a shared link shows the same thing. Nothing here draws: the parts of the page read and
// change `state`, then redraw. test/view-state.test.mjs.
import { isWhat, normalWhen, whatFromOld } from './home.js';
import { applyLinkFilters, filtersToSave, keptFilters } from './link-filters.js';
import { SEARCH_TAGS, searchTagLabel } from './search.js';
import { setSportDays, sportWhen } from './sport-days.js';
import { SPORTS, tabsOf } from './sports.ts';
import { parseWindow, toHHMM } from './when.js';

type Window = { from: number; to: number };
export type ViewState = {
  /** Events (the default), Sports or Saved. */
  section: string;
  layout: string; // 'list' or 'map'
  region: string | null;
  // Sports: the sport, its tab (court type or level), the view, the days picked (indexes into the week), the host.
  sport: string; tab: string; view: string; di: number; to: number; host: string; showAll: boolean; spQ: string;
  // Events: When, What, How far, Free only, the search and its tag.
  evWhen: string; evWhat: string[]; evFar: number | null; evFree: boolean; evQ: string; evTopic: string | null;
  /** The Events filters on screen came from a link: saved only once changed here (web/link-filters.js). */
  evLink: boolean;
  /** The time of day picked. */
  win: Window | null;
  /** Saved: Been to, not Coming up. */
  been: boolean;
  /** The place open on the map. */
  place: string | null;
};
/** What a link opens once its data is here. */
export type Link = { region: string | null; day: string | null; place: string | null; event: string | null };
/** What brought this visit here: a bare address, a shared link, that link's page reloaded, or a page Skelly wrote the address of (a reload, the app resumed). */
export type OpenedBy = 'bare' | 'link' | 'link-again' | 'own';
/** What the address also depends on. */
export type AddressCtx = {
  week: string[]; // today first
  today: string;
  oneCity: boolean; // the address names no city
  here: boolean; // the location is shared: "within 5 miles" means something
  openEvent: string | null;
  mapMayOpen: boolean; // false where this city has no map: the address then doesn't say map
};

const KEY = 'vatx';
const VIEWS = ['openplay', 'booking', 'leagues', 'tournaments'];
/** The two sign-up views and the program kind each lists. */
export const PROGRAM_VIEWS: Record<string, string> = { leagues: 'league', tournaments: 'tournament' };
/** A view from a remembered or shared value; the old single "signups" view (kind=…) maps onto the new two. */
const viewFrom = (v: string | null, kind: string | null) => (v === 'signups' ? (kind === 'tournament' || kind === 'nagva' ? 'tournaments' : 'leagues') : v && VIEWS.includes(v) ? v : null);

const fresh = (): ViewState => ({ region: null, sport: 'volleyball', tab: 'all', di: 0, to: 0, showAll: false, view: 'openplay', layout: 'list', host: 'all', section: 'events', evWhen: 'today', evWhat: [], evFar: null, evFree: false, win: null, evQ: '', evTopic: null, spQ: '', evLink: false, been: false, place: null });

/** The last visit's choices; anything unknown (an older site's value, a broken save) is left at its default. */
function remember(state: ViewState, storage: () => Pick<Storage, 'getItem'>) {
  try {
    const s = JSON.parse(storage().getItem(KEY) || '{}');
    if (typeof s.region === 'string') state.region = s.region;
    if (SPORTS[s.sport]) state.sport = s.sport;
    const tab = s.tab ?? s.surf; // `surf` from before skating
    if (tab && tabsOf(state.sport)[tab]) state.tab = tab;
    if (typeof s.showAll === 'boolean') state.showAll = s.showAll;
    const view = viewFrom(s.view, s.kind);
    if (view) state.view = view;
    if (typeof s.host === 'string' && s.host) state.host = s.host;
    if (['events', 'sports', 'saved'].includes(s.section)) state.section = s.section;
    if (Array.isArray(s.evWhat)) state.evWhat = s.evWhat.filter(isWhat);
    if ([5, 10, 15].includes(s.evFar)) state.evFar = s.evFar;
    state.evFree = s.evFree === true;
  } catch { /* nothing kept, or storage off */ }
}

/** A shared link (?region=austin&sport=ice_skating) wins over what was remembered. */
function readLink(state: ViewState, search: string, week: string[]): Link {
  const params = new URLSearchParams(search);
  const region = params.get('region');
  if (region) state.region = region;
  if (params.has('view')) {
    const shown = params.get('view');
    if (shown === 'events' || shown === 'saved') state.section = shown;
    else { const v = viewFrom(shown, params.get('kind')); if (v) { state.view = v; state.section = 'sports'; } }
  } else if (['region', 'sport', 'host', 'kind', 'layout'].some((k) => params.has(k))) {
    // A schedule link (a region, a sport, a host, a map) is a sports link; only a bare link or
    // ?view=events opens Events.
    state.section = 'sports';
  }
  state.been = state.section === 'saved' && params.get('show') === 'been';
  if (params.get('kind') === 'nagva') state.host = 'NAGVA';
  state.host = params.get('host') || state.host;
  if (params.has('layout')) state.layout = params.get('layout') === 'map' ? 'map' : 'list';
  // Events (#249): ?when= (tomorrow, weekend, now, all) or ?on=YYYY-MM-DD, ?what= (repeatable), ?far=, ?free=1.
  // Old links' ?type=, ?tag=, ?cat= and ?weekend=1 read as their What and When.
  const what = [...params.getAll('what').filter(isWhat), ...[params.get('type'), params.get('cat'), ...params.getAll('tag')].map(whatFromOld).filter(Boolean)];
  applyLinkFilters(state, { what, far: params.get('far') ?? undefined, free: params.get('free') ?? undefined } as Parameters<typeof applyLinkFilters>[1]);
  state.evWhen = params.get('on') ?? params.get('when') ?? (params.get('weekend') === '1' ? 'weekend' : 'today');
  // ?from=HH:MM&to=HH:MM: a time window (open play; old Events links).
  state.win = parseWindow(params.get('from'), params.get('to'));
  // Search: ?q= belongs to the section the link opens (Events, or open play).
  const q = (params.get('q') ?? '').slice(0, 80);
  if (q) { if (state.section === 'events') state.evQ = q; else state.spQ = q; }
  // ?topic= is a search tag (Food, Night market...): exactly the events that carry it.
  const topic = params.get('topic');
  if (state.section === 'events' && SEARCH_TAGS.some((t) => t.id === topic)) { state.evTopic = topic; state.evQ = searchTagLabel(topic); }
  const sport = params.get('sport');
  if (sport && SPORTS[sport] && sport !== state.sport) { state.sport = sport; state.tab = 'all'; }
  // What else a shared link carries, so the person opening it sees what the sender saw:
  // ?day=YYYY-MM-DD (Sports: a day this week), ?court= (the court-type filter), ?place= (the place
  // open on the map) and ?event= (one event in the Events list, scrolled to and opened).
  const day = params.get('day');
  if (day) setSportDays(state, day, week); // a date, a range 'a..b' (#350) or an old link's 'weekend'
  const court = params.get('court');
  if (court && tabsOf(state.sport)[court]) state.tab = court;
  const event = state.section === 'events' ? params.get('event') : null;
  if (event && !what.length && state.evWhat.length) { state.evWhat = []; state.evLink = true; } // remembered filters mustn't hide the linked event, and stay remembered
  return { region, day, event, place: params.get('layout') === 'map' ? params.get('place') : null };
}

/** The time window in force: Events always; Sports only on open play (bookings, leagues and tournaments aren't about an hour). */
const windowOf = (st: ViewState) => (st.section === 'events' || st.view === 'openplay' ? st.win : null);
/** The search in force: Events' own, or open play's (other Sports views have no search box). */
const queryOf = (st: ViewState) => (st.section === 'events' ? (st.evTopic ? '' : st.evQ) : st.view === 'openplay' ? st.spQ : '').trim();

/** Every address part that is this page's, old links' ones first: all go, then what is on screen is written in one order, so nothing is left over from another screen and a screen has one address. */
const OWN = ['kind', 'type', 'tag', 'weekend', 'sort', 'cat', 'page', 'region', 'sport', 'view', 'on', 'when', 'what', 'far', 'free', 'event', 'host', 'day', 'court', 'q', 'topic', 'from', 'to', 'layout', 'place', 'show'];
/** The address of what is on screen (the defaults are left out); parts that aren't this page's stay. */
export function addressOf(st: ViewState, href: string, ctx: AddressCtx, linkPlace: string | null = null): string {
  const u = new URL(href), p = u.searchParams;
  for (const k of OWN) p.delete(k);
  const put = (k: string, v: string | null | false | undefined) => { if (v) p.set(k, v); };
  const events = st.section === 'events', saved = st.section === 'saved', sports = !events && !saved;
  const days = sports && !PROGRAM_VIEWS[st.view]; // leagues and tournaments have no day or court filter
  put('region', !ctx.oneCity && st.region);
  put('sport', !events && st.sport !== 'volleyball' && st.sport); // Events aren't about a sport, so its links don't name one
  put('view', sports ? st.view : st.section); // always named, open play too: a bare link opens Events
  put('show', saved && st.been && 'been');
  if (events) {
    const w = normalWhen(st.evWhen, ctx.today);
    if (/^\d/.test(w)) p.set('on', w); else if (w !== 'today') p.set('when', w);
    for (const g of st.evWhat) p.append('what', g);
    if (st.evFar && ctx.here) p.set('far', String(st.evFar));
    put('free', st.evFree && '1');
    put('event', ctx.openEvent);
  }
  put('host', sports && !days && st.host !== 'all' && st.host);
  put('day', days && (st.to > st.di || st.di > 0) && !!ctx.week[st.di] && sportWhen(st, ctx.week));
  put('court', days && st.tab !== 'all' && st.tab);
  put('q', queryOf(st));
  put('topic', events && st.evTopic);
  const win = windowOf(st);
  put('from', win && toHHMM(win.from)); put('to', win && toHHMM(win.to));
  const map = st.layout === 'map';
  put('layout', map && ctx.mapMayOpen && 'map');
  put('place', map && (st.place ?? linkPlace)); // until the map's data has loaded, a link's own ?place= stays
  return u.href;
}

export type ViewStateEnv = { search: string; storage: () => Pick<Storage, 'getItem' | 'setItem'>; week: string[]; /** history.state: syncUrl's mark, there after a reload and not on a fresh link. */ entry?: unknown };
export function createViewState({ search, storage, week, entry }: ViewStateEnv) {
  const state = fresh();
  remember(state, storage);
  const kept = keptFilters(state); // a link's filters show for this visit only (web/link-filters.js)
  const link = readLink(state, search, week);
  const mark = (entry as { city?: string } | null | undefined)?.city;
  const openedBy: OpenedBy = !link.region ? 'bare' : mark === 'own' ? 'own' : mark === 'link' ? 'link-again' : 'link';
  const kind = openedBy === 'bare' || openedBy === 'own' ? 'own' : 'link';
  return {
    state, link, openedBy,
    win: () => windowOf(state),
    query: () => queryOf(state),
    /** Keep the choices for the next visit on this device. */
    save() {
      const { region, sport, tab, showAll, view, host, section } = state;
      try { storage().setItem(KEY, JSON.stringify({ region, sport, tab, showAll, view, host, section, ...filtersToSave(state, kept) })); } catch { /* storage off */ }
    },
    /** Keep the address on what is shown, so it can be shared and reloaded. */
    syncUrl(ctx: AddressCtx) {
      const href = addressOf(state, location.href, ctx, link.place);
      if (href !== location.href || history.state?.city !== kind) history.replaceState({ city: kind }, '', href);
    },
  };
}
