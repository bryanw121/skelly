// Draws the map and what goes with it (moved out of web/app.js, #191): when it shows (the Map tab, or
// beside the list on a computer) and what steps aside for it, the places under it (#mapPanel) and the
// place sheet over it (#placeSheet). What they say is map-panels.ts; the map itself is map/view.ts.
//
// The map (public/maps/<region>.pmtiles, cut by scripts/build-maps.mjs) and its libraries
// (public/vendor/map) load only when someone opens it, and so does the code that draws it (map/view.ts). Without WebGL or a map for the region, the Map
// button doesn't appear and the list stays.
import { $ } from './parts.ts';
import { drawMapPanel, drawPlaceSheet } from './components/MapPanel';
import { drawMapSwitch, type MapSwitchProps } from './components/MapNear';
import { eventVisualHtml } from './components/EventCard';
import type { SkellyEvent } from './types';
import type { createMap, MapContext, MapPlace } from './map/view';
import { createMapPanels, type MapPanelsCtx, type PinnedPlace } from './map-panels.ts';
import { createImport, createRetry } from './retry.ts';
import { PROGRAM_VIEWS, type Link, type ViewState } from './view-state.ts';

export type MapTabCtx = Omit<MapPanelsCtx, 'st' | 'pick' | 'plays' | 'region' | 'here'> & Pick<MapContext, 'maps' | 'regions' | 'locate' | 'save' | 'syncUrl' | 'chooseRegion'> & {
  st: ViewState;
  link: Link;
  here: MapContext['here'];
  region: MapContext['region'];
  /** The city's events, or null when it has no feed yet. */
  regionEvents: () => SkellyEvent[] | null;
  /** A city's sessions by day: asked for once, then `arrived`. */
  plays: (...a: [...Parameters<MapPanelsCtx['plays']>, arrived: () => void]) => ReturnType<MapPanelsCtx['plays']>;
  /** The city's sports, for the switch over the map, and what a tap on it does. */
  sports: () => MapSwitchProps['sports'];
  onSwitch: MapSwitchProps['pick'];
  toList: () => void;
};

type MapView = ReturnType<typeof createMap>;

const webgl = (() => { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; } })();
/** The size button's last choice (map/view.ts keeps it). */
const wasBig = () => { try { return localStorage.getItem('schelagg.mapBig') === '1'; } catch { return false; } }; // private mode: half map
/** A page not served over http(s) is the iPhone app, whose map scripts are part of the app. */
const bundledLibs = () => !/^https?:$/.test(location.protocol);

export function createMapTab(ctx: MapTabCtx, pagesBase: string) {
  const st = ctx.st;
  let drawn: PinnedPlace[] = [], failed = false;
  let map: MapView | null = null, coming: Promise<MapView | null> | null = null;
  const panels = createMapPanels({ ...ctx, pick: (id) => pickPlace(id, { fromList: true }), plays: (...a) => ctx.plays(...a, () => map?.cities()) }); // a row opens its place with the map in sight
  const parts: MapContext = {
    ...ctx, big: wasBig, pick: () => st.place, setPick: (id) => { st.place = id; }, redraw: () => { void render(); }, drawPick: () => drawPanels(),
    viewKey: () => (st.section === 'events' ? `${ctx.region()?.id}|events|all` : `${ctx.region()?.id}|${st.sport}|${st.view}|${st.di}-${st.to}|${st.tab}`),
    isEvents: () => st.section === 'events', isBooking: () => st.view === 'booking', cityCount: panels.cityCount, inSight: (ps) => panels.inSight(ps as PinnedPlace[]),
    hasPlaces: (id) => st.section !== 'events' || ctx.upcoming(id) > 0,
    retry: createRetry,
    pinVisual: (p) => eventVisualHtml(p.lead as SkellyEvent, 24, p, ctx.dataBase),
  };
  /** The map's code didn't download: tried again by itself while the map is on screen (until Dec 21 2026 the note stayed until something else drew the map). */
  const again = createRetry(() => { if (!$('mapCard').hidden) void render(); });
  const viewCode = createImport(() => import('./map/view'));
  /** The map, once its code is here; null when that didn't download (`again`, or the next draw, tries again). */
  const load = () => (map ? Promise.resolve(map) : (coming ??= viewCode().then((m) => (map = m.createMap(parts, pagesBase)), () => null).finally(() => { coming = null; })));
  /** Open a place's day, or close it. */
  function pickPlace(id: string, o?: { fromList: boolean }) {
    if (map) { map.pickPlace(id, o); return; }
    st.place = st.place === id ? null : id; // no map on screen (yet): the list and the sheet still work
    void render();
  }
  /** Whether the current city has a map (and the browser can draw one). */
  const ready = () => { const r = ctx.region(); return webgl && !!r && !!ctx.maps()?.maps.some((m) => m.region === r.id); };
  /** Warm the map's code and libraries (~275 KB gzipped) when idle, only where a map is likely soon (#258):
   * a computer (Events shows one beside the list) on a connection that isn't slow or saving data.
   * A phone loads them when Map is tapped ("Loading map…"), so a list visit doesn't pay for them. */
  function preload() {
    const c = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (!ready()) return;
    // In the iPhone app the scripts are inside the app (no download), so warming them costs nothing
    // and the first tap on Map no longer waits for them (Dec 7 2026). On the web, computers only.
    if (!bundledLibs() && (!matchMedia('(min-width: 1000px)').matches || c?.saveData || /(^|-)(2g|3g)$/.test(c?.effectiveType ?? ''))) return;
    void load().then((m) => m?.warm());
  }

  /** The list under the map (the picked place marked) and the place sheet. */
  function drawPanels() {
    drawMapPanel($('mapPanel'), panels.list(drawn), failed);
    drawSheet();
  }
  /**
   * The place sheet: what's on at the picked pin, over the map (a bottom sheet on a phone, a panel
   * docked inside the map on a computer). ✕, Esc, a tap on the map, or a swipe down closes it.
   */
  function drawSheet() {
    const s = $('placeSheet'), p = drawn.find((x) => x.id === st.place), was = !s.hidden;
    s.hidden = !p;
    if (!p) { drawPlaceSheet(s, null); return; }
    s.setAttribute('aria-label', p.short || p.name);
    drawPlaceSheet(s, { id: p.id, name: p.short || p.name, panel: panels.place(p), close: () => pickPlace(p.id) });
    if (!was) s.focus({ preventScroll: true });
  }

  async function render() {
    const events = st.section === 'events', body = document.body.classList;
    // Events with nothing to pin here (a region without a feed yet) have no map.
    const noEvents = events && !(ctx.regionEvents() ?? []).some((e) => Number.isFinite(e.lat));
    // A computer shows the list beside the map on Events and Sports alike (#249, #280); the Map tab is the map alone.
    const split = st.layout !== 'map' && matchMedia('(min-width: 1000px)').matches;
    const on = (st.layout === 'map' || split) && ready() && !noEvents && (events || !PROGRAM_VIEWS[st.view]);
    $('mapCard').hidden = !on;
    body.toggle('split', on && split);
    body.toggle('layout-map', on && !split);
    body.toggle('map-big', on && (map ? map.isBig() : wasBig()));
    drawMapSwitch($('mapSwitch'), on && !split ? { events, sports: ctx.sports(), sport: st.sport, list: ctx.toList, pick: ctx.onSwitch } : null);
    // In the events map the list (cards, pager) steps aside for the map, as the sessions list does
    // in the sports map. Its filter chips (kind, When, Near me) sit above the map and stay.
    if (events) $('eventsPanel').hidden = on && !split;
    if (!on) return;
    // The map replaces the day's chart and lists (beside the map, only the chart); the free-courts and sources cards stay.
    for (const id of split ? ['glance'] : ['glance', 'sessionsPanel', 'bookingCalendarsCard', 'venueCalendarsCard']) $(id).hidden = true;
    drawn = panels.places();
    // A link to a place on the map opens it once its data is here.
    if (ctx.link.place && drawn.length) { if (drawn.some((p) => p.id === ctx.link.place)) st.place = ctx.link.place; ctx.link.place = null; }
    if (st.place && !drawn.some((p) => p.id === st.place)) st.place = null;
    $('mapTitle').textContent = panels.title();
    drawPanels();
    const ok = !!(await (await load())?.show(drawn as MapPlace[], { section: st.section }));
    if (ok) again.worked(); else again.failed();
    if (failed === ok) { failed = !ok; drawPanels(); } // the note comes with the failure, and goes once the map draws
  }
  // A link that opens on the map: its code starts now, beside the event data, not after it
  // (it waited 0.6 s for the data in the latency audit, Dec 7 2026).
  if (new URLSearchParams(location.search).get('layout') === 'map') void load().then((m) => m?.warm());
  return { render, ready, preload, resize: () => map?.resize() };
}
