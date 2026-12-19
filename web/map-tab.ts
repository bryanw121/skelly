// Draws the map and what goes with it (moved out of web/app.js, #191): when it shows (the Map tab, or
// beside the list on a computer) and what steps aside for it, the places under it (#mapPanel) and the
// place sheet over it (#placeSheet). What they say is map-panels.ts; the map itself is map/view.ts.
//
// The map (public/maps/<region>.pmtiles, cut by scripts/build-maps.mjs) and its libraries
// (public/vendor/map) load only when someone opens it. Without WebGL or a map for the region, the Map
// button doesn't appear and the list stays.
import { drawMapPanel, drawPlaceSheet } from './components/MapPanel';
import { drawMapSwitch, type MapSwitchProps } from './components/MapNear';
import { eventVisualHtml } from './components/EventCard';
import type { SkellyEvent } from './types';
import { createMap, type MapContext, type MapPlace } from './map/view';
import { createMapPanels, type MapPanelsCtx, type PinnedPlace } from './map-panels.ts';
import { PROGRAM_VIEWS, type Link, type ViewState } from './view-state.ts';

export type MapTabCtx = Omit<MapPanelsCtx, 'st' | 'pick' | 'occurrences' | 'region' | 'here'> & Pick<MapContext, 'maps' | 'regions' | 'locate' | 'save' | 'syncUrl' | 'chooseRegion'> & {
  st: ViewState;
  link: Link;
  here: MapContext['here'];
  region: MapContext['region'];
  /** The city's events, or null when it has no feed yet. */
  regionEvents: () => SkellyEvent[] | null;
  /** A city's dated sessions: asked for once, then `arrived`. */
  occurrences: (cityId: string, arrived: () => void) => ReturnType<MapPanelsCtx['occurrences']>;
  /** The city's sports, for the switch over the map, and what a tap on it does. */
  sports: () => MapSwitchProps['sports'];
  onSwitch: MapSwitchProps['pick'];
  toList: () => void;
};

export function createMapTab(ctx: MapTabCtx, pagesBase: string) {
  const $ = (id: string) => document.getElementById(id)!;
  const st = ctx.st;
  let drawn: PinnedPlace[] = [], failed = false;
  const panels = createMapPanels({ ...ctx, pick: (id) => map.pickPlace(id, { fromList: true }), occurrences: (id) => ctx.occurrences(id, () => map.cities()) }); // a row opens its place with the map in sight
  const map = createMap({
    ...ctx, pick: () => st.place, setPick: (id) => { st.place = id; }, redraw: () => { void render(); }, drawPick: () => drawPanels(),
    viewKey: () => (st.section === 'events' ? `${ctx.region()?.id}|events|all` : `${ctx.region()?.id}|${st.sport}|${st.view}|${st.di}-${st.to}|${st.tab}`),
    isEvents: () => st.section === 'events', isBooking: () => st.view === 'booking', cityCount: panels.cityCount,
    hasPlaces: (id) => st.section !== 'events' || ctx.upcoming(id) > 0,
    pinVisual: (p) => eventVisualHtml(p.lead as SkellyEvent, 24, p, ctx.dataBase),
  }, pagesBase);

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
    drawPlaceSheet(s, { id: p.id, name: p.short || p.name, panel: panels.place(p), close: () => map.pickPlace(p.id) });
    if (!was) s.focus({ preventScroll: true });
  }

  async function render() {
    const events = st.section === 'events', body = document.body.classList;
    // Events with nothing to pin here (a region without a feed yet) have no map.
    const noEvents = events && !(ctx.regionEvents() ?? []).some((e) => Number.isFinite(e.lat));
    // A computer shows the list beside the map on Events and Sports alike (#249, #280); the Map tab is the map alone.
    const split = st.layout !== 'map' && matchMedia('(min-width: 1000px)').matches;
    const on = (st.layout === 'map' || split) && map.ready() && !noEvents && (events || !PROGRAM_VIEWS[st.view]);
    $('mapCard').hidden = !on;
    body.toggle('split', on && split);
    body.toggle('layout-map', on && !split);
    body.toggle('map-big', on && map.isBig());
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
    const ok = await map.show(drawn as MapPlace[], { section: st.section });
    if (failed === ok) { failed = !ok; drawPanels(); } // the note comes with the failure, and goes once the map draws
  }
  return { render, ready: map.ready, preload: map.preload, resize: map.resize };
}
