// The map (MapLibre): pins, the "+N more" folding, the picked place, the size button, and the
// bubbles for other cities and, zoomed out, for the towns of this one. Moved out of app.js (#191);
// map-panels.ts decides what the places are and what is said about them, and map-tab.ts passes them in.
//
// Near you (#239): when the viewer's location (📍) is inside the city, the map opens around them,
// on the nearest dozen places (lib/near.js), with a "Near you · Plano" chip and an "All of …"
// button. Zoomed out past the city's detail, its pins fold into one bubble per town ("Plano · 10
// events"), the viewer's town in blue; a tap zooms to the town.
import { frameAround, inBox, nearestTown, townGroups } from '../../lib/near.js';
import { glyphUrls } from './glyphs';
import { drawMapNear, drawMapLocate } from '../components/MapNear';
import { track } from '../usage.js';
import { androidPage, appPage } from '../app-page.ts';
import type { createRetry, Retry } from '../retry';

type Box = [number, number, number, number]; // west, south, east, north
export type Town = { name: string; center: [number, number] };
export type MapRegion = { id: string; name: string; center?: [number, number]; towns?: Town[] };
export type MapsInfo = { maps: { region: string; bbox: Box }[]; overview?: { file: string; bbox: Box } | null };
/** A pin: an event's place (title, lead, more) or a sports place (short, sessions). */
export type MapPlace = {
  id: string; name: string; short?: string; lat: number; lng: number; aria: string;
  title?: string; more?: number; lead?: unknown; avatar?: string; court?: unknown;
  done?: boolean; full?: boolean; wait?: boolean; sessions?: unknown[]; events?: unknown[];
};
export type MapContext = {
  maps: () => MapsInfo | null;
  region: () => MapRegion | null;
  regions: () => MapRegion[];
  here: () => { lat: number; lng: number } | null;
  pick: () => string | null;
  setPick: (id: string | null) => void;
  save: () => void;
  syncUrl: () => void;
  /** What the map shows (city, section, sport, view, day): a new key frames the map again. */
  viewKey: () => string;
  isEvents: () => boolean;
  /** Whether the map last filled the phone's screen (kept on the device). */
  big: () => boolean;
  isBooking: () => boolean;
  /** How much is on in a city for this view ({ n, label }), or null when unknown. */
  cityCount: (r: MapRegion) => { n: number; label: string } | null;
  /** Whether a city has anything to show in this view (the map moving onto it switches city). */
  hasPlaces: (regionId: string) => boolean;
  chooseRegion: (id: string, o: { keepDay: boolean }) => void;
  /** The picture leading an event pin (organizer photo or kind icon), as HTML. */
  pinVisual: (p: MapPlace) => string;
  /** Draw the place sheet for the current pick, and mark the rows under the map. */
  drawPick: () => void;
  /** Draw the map whole: a place was picked before it was drawn. */
  redraw: () => void;
  /** These pins can be seen: an event's name is asked for then, not before (#330). */
  inSight: (ps: MapPlace[]) => void;
  /** Trying a failed download again (retry.ts), passed in so the first load stays one file. */
  retry: typeof createRetry;
  /** 📍 on the map with location off: turn it on (the browser asks the first time). */
  locate: () => void;
};

const DETAIL_ZOOM = 9; // the city's detailed map draws from here up; the overview below it
const TOWN_ZOOM = 9.6; // under this the city's pins fold into one bubble per town
const FAR_ZOOM = 7.8; // under this the city's towns fold into its one bubble, like the other cities'
const MAPS = (base: string) => `${base}maps/`;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** A region's own bounds with room to pan a pin clear of the place sheet (the map before the overview). */
const regionBounds = (b: Box): [[number, number], [number, number]] => [[b[0] - (b[2] - b[0]) * 0.6, b[1] - (b[3] - b[1]) * 0.75], [b[2] + (b[2] - b[0]) * 0.6, b[3] + (b[3] - b[1]) * 0.75]];
const $ = (id: string) => document.getElementById(id) as HTMLElement;

type Marker = { el: HTMLButtonElement; p: MapPlace; marker: any; html?: string };

/** The map's scripts, in the order they must run (pmtiles and basemaps use maplibre's globals). */
export const MAP_SCRIPTS = ['vendor/map/maplibre-gl.js', 'vendor/map/pmtiles.js', 'vendor/map/basemaps.js'];

export function createMap(ctx: MapContext, pagesBase: string) {
  let view: any = null, libs: Promise<unknown> | null = null, markers: Marker[] = [], you: any = null;
  let key = '', onRegion: string | null = null, driven = false, shownPick: string | null = null;
  let cityMarkers: any[] = [], places: MapPlace[] = [];
  let busyTimer: ReturnType<typeof setTimeout> | null = null;
  let big = ctx.big();
  let proto: any = null;
  const again: Record<string, Retry> = {};
  /** The address of a map file: a city's, or the overview's. */
  const mapFile = (file: string) => `${new URL(MAPS(pagesBase), location.href).href}${file}`;
  /** Read a map file (again): the reader keeps a failed first read for good, so it starts afresh. */
  function readFile(source: string) {
    const file = source === 'overview' ? ctx.maps()?.overview?.file : `${onRegion}.pmtiles`;
    if (!file) return;
    proto.tiles.delete(mapFile(file));
    view.getSource(source)?.setUrl(`pmtiles://${mapFile(file)}`);
  }
  /** A map file (or a piece of it) didn't download: a few more tries, or the ground under the pins stays blank until the page is reloaded. */
  const fileFailed = (source?: string) => { if (source) (again[source] ??= ctx.retry(() => readFile(source), { tries: 6 })).failed(); };
  const boxOf = (id: string) => ctx.maps()?.maps.find((m) => m.region === id)?.bbox ?? null;

  /**
   * "Loading map…" over the map while its code or tiles download. It waits a moment before showing,
   * so a quick load (tiles already on the phone) doesn't flash it.
   */
  function busy(on: boolean) {
    const el = $('mapLoading');
    if (!on) { if (busyTimer) clearTimeout(busyTimer); busyTimer = null; el.hidden = true; return; }
    if (view?.loaded?.() && view.areTilesLoaded?.()) return;
    if (!busyTimer && el.hidden) busyTimer = setTimeout(() => { busyTimer = null; el.hidden = false; }, 250);
  }

  function loadLibs() {
    const add = (tag: string, attrs: Record<string, string>) => new Promise((ok, fail) => {
      const el = Object.assign(document.createElement(tag), attrs);
      el.onload = ok; el.onerror = () => fail(new Error(`${attrs.src || attrs.href} did not load`));
      document.head.append(el);
    });
    // The three scripts download side by side and still run in this order (async = false): one after
    // another they cost the sum of three downloads before the first tile (latency audit, Dec 7 2026).
    libs ??= Promise.all([
      add('link', { rel: 'stylesheet', href: 'vendor/map/maplibre-gl.css' }),
      ...MAP_SCRIPTS.map((src) => add('script', { src, async: false as unknown as string })),
    ]);
    return libs;
  }
  /** Where the viewer is, when that's inside the current city: { at, town }. */
  function nearYou() {
    const h = ctx.here(), r = ctx.region();
    if (!h || !r) return null;
    const box = boxOf(r.id);
    if (!inBox(box, [h.lat, h.lng])) return null;
    return { at: [h.lat, h.lng] as [number, number], town: nearestTown(r.towns ?? [], [h.lat, h.lng]) as Town | null };
  }

  /** The chip over the map: "Near you · Plano" with "All of Dallas–Fort Worth", or nothing. */
  function drawNear(on: boolean) {
    const host = $('mapNear');
    const n = on ? nearYou() : null, r = ctx.region();
    drawMapLocate($('mapLocate'), { on: !!ctx.here(), outside: ctx.here() && !n && r ? r.name.replace(/,\s*[A-Z]{2}$/, '') : null, tap: tapLocate });
    host.hidden = !n || !r;
    drawMapNear(host, n && r ? { town: n.town?.name ?? null, all: r.name.replace(/,\s*[A-Z]{2}$/, ''), toYou: () => frameNearYou(300), toAll: () => frameAll(300) } : null);
  }

  /** Frame the viewer's surroundings (the nearest dozen places). */
  function frameNearYou(duration = 0): boolean {
    const n = nearYou();
    if (!n || !view) return false;
    const f = frameAround(n.at, places);
    view.fitBounds(f.bounds, { padding: { top: 56, right: 24, left: 24, bottom: 96 }, duration });
    return true;
  }
  /** Frame every place in the city (or the city's box when there are none). */
  function frameAll(duration = 0) {
    const r = ctx.region();
    if (!view || !r) return;
    if (places.length) {
      const lngs = places.map((p) => p.lng), lats = places.map((p) => p.lat);
      view.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding: { top: 48, right: 48, left: 48, bottom: 96 }, maxZoom: 12, duration });
    } else {
      const b = boxOf(r.id);
      if (b) view.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 24, duration });
    }
  }

  /** Pins that would sit on top of each other fold into the one kept there, which shows "+N more". */
  function declutter() {
    const pick = ctx.pick();
    const towns = !!view && view.getZoom() < TOWN_ZOOM && townsHere().length > 0;
    const kept: { m: Marker; r: DOMRect; group: MapPlace[] }[] = [];
    for (const m of markers) { m.el.hidden = towns; m.el.querySelector('.more')?.remove(); delete m.el.dataset.group; m.el.setAttribute('aria-label', m.p.aria); }
    if (towns) return; // zoomed out: the town bubbles stand for the pins
    const rank = (m: Marker) => [m.p.id === pick ? 1 : 0, m.p.done || m.p.full ? 0 : 1, m.p.sessions?.length ?? 0];
    const order = [...markers].sort((a, b) => { const x = rank(a), y = rank(b); return y[0] - x[0] || y[1] - x[1] || y[2] - x[2]; });
    const boxes = new Map(markers.map((m) => [m, m.el.getBoundingClientRect()])); // all read first: hiding one between reads lays the page out again for each pin
    for (const m of order) {
      const r = boxes.get(m)!;
      const k = kept.find((x) => r.left < x.r.right + 4 && r.right > x.r.left - 4 && r.top < x.r.bottom + 4 && r.bottom > x.r.top - 4);
      if (k && m.p.id !== pick) { k.group.push(m.p); m.el.hidden = true; } else kept.push({ m, r, group: [] });
    }
    for (const { m, group } of kept) {
      if (!group.length) continue;
      m.el.dataset.group = [m.p, ...group].map((p) => p.id).join(',');
      (m.el.querySelector('.pin-t') ?? m.el).insertAdjacentHTML('beforeend', `<i class="more">+${group.length} more</i>`);
      const names = group.filter((p) => !p.wait).map((p) => p.name);
      m.el.setAttribute('aria-label', `${m.p.aria}. ${group.length} more here${names.length ? `${names.length < group.length ? ', with' : ':'} ${names.join(', ')}` : ''}. Tap to zoom in.`);
    }
  }
  /** Which pins can be seen now (folded and zoomed-out ones can't). */
  function tellSight() {
    const box = $('map').getBoundingClientRect();
    ctx.inSight(markers.filter((m) => !m.el.hidden && ((r) => r.right > box.left && r.left < box.right && r.bottom > box.top && r.top < box.bottom)(m.el.getBoundingClientRect())).map((m) => m.p));
  }
  const settle = () => { declutter(); tellSight(); };

  /** What a pin says and looks like. Only what changed is written: a finger or the keyboard may be on it. */
  function dress(m: Marker, pick: string | null) {
    const { el, p } = m, on = p.id === pick;
    // Sports pins name the place; events pins name the event (and how many more are there). One whose
    // name is on its way has a grey bar there.
    const html = p.title || p.wait ? `${ctx.pinVisual(p)}<span class="pin-t">${p.wait ? '<b class="pin-bar">&nbsp;</b>' : `<b>${esc(p.title!)}</b>`}${p.more ? `<span>+${p.more} more here</span>` : ''}</span>` : `<b>${esc(p.short ?? p.name)}</b>`;
    if (html !== m.html) { el.innerHTML = html; m.html = html; }
    const is = { free: p.court, book: !p.court && ctx.isBooking(), done: p.done || p.full, sel: on, 'has-av': p.avatar || p.lead }; // a picture leads the pin: the organizer's photo or the tag's icon
    for (const [k, v] of Object.entries(is)) el.classList.toggle(k, !!v);
    el.setAttribute('aria-label', p.aria); el.setAttribute('aria-pressed', String(on));
  }

  /** The current city's towns that have something on, for the zoomed-out bubbles. */
  function townsHere() {
    const towns = ctx.region()?.towns ?? [];
    // An events place counts its events; a sports place counts once.
    return towns.length ? townGroups(towns, places.map((p) => ({ lat: p.lat, lng: p.lng, count: p.events?.length ?? 1 }))) : [];
  }

  /**
   * One bubble per city on the one map: every other city always (tap it to go there), and, for the
   * current city, one per town once zoomed out past its detail and its own bubble once far out.
   */
  function renderCities() {
    for (const m of cityMarkers) m.remove();
    cityMarkers = [];
    const maps = ctx.maps(), region = ctx.region(), gl = (window as any).maplibregl;
    if (!view || !maps?.overview || !region || $('mapCard').hidden) return;
    const zoom = view.getZoom(), far = zoom < FAR_ZOOM;
    $('map').classList.toggle('far', far);
    const add = (el: HTMLElement, at: [number, number]) => cityMarkers.push(new gl.Marker({ element: el, anchor: 'center' }).setLngLat([at[1], at[0]]).addTo(view));
    for (const r of ctx.regions()) {
      if (!r.center || !boxOf(r.id) || (r.id === region.id && !far)) continue;
      const c = ctx.cityCount(r), name = r.name.replace(/,\s*[A-Z]{2}$/, '');
      // Events has nothing to show in a city without a feed: a plain name there, not a button.
      const dead = ctx.isEvents() && !c?.n;
      const el = document.createElement(dead ? 'div' : 'button');
      Object.assign(el, dead ? {} : { type: 'button' }, { className: `pin city${c && !c.n ? ' quiet' : ''}` });
      if (!dead) { el.dataset.city = r.id; el.addEventListener('click', () => tapCity(r.id)); }
      el.innerHTML = `<b>${esc(name)}</b>${c?.n ? `<span>${esc(c.label)}</span>` : ''}`;
      if (!dead) el.setAttribute('aria-label', `${name}${c ? `: ${c.label}` : ''}. Show this city.`);
      add(el, r.center);
    }
    if (far || zoom >= TOWN_ZOOM) return;
    const mine = nearYou()?.town?.name;
    const unit = ctx.isEvents() ? 'event' : 'place';
    for (const t of townsHere()) {
      const el = document.createElement('button');
      const label = `${t.count} ${unit}${t.count === 1 ? '' : 's'}`;
      Object.assign(el, { type: 'button', className: `pin city town${t.name === mine ? ' you-town' : ''}` });
      el.dataset.town = t.name; el.addEventListener('click', () => view.flyTo({ center: [t.center[1], t.center[0]], zoom: 11.5, duration: 400 }));
      el.innerHTML = `<b>${esc(t.name)}</b><span>${esc(label)}</span>`;
      el.setAttribute('aria-label', `${t.name}: ${label}${t.name === mine ? ' (you are here)' : ''}. Zoom to this town.`);
      add(el, t.center);
    }
  }

  /** The map was moved onto another city (zoomed in enough to mean it): that city becomes the current one, without moving the map. */
  function follow(e: any) {
    const maps = ctx.maps(), region = ctx.region();
    if (!maps?.overview || !region || !e?.originalEvent || view.getZoom() < 8) return;
    const c = view.getCenter();
    const hit = maps.maps.find((m) => m.region !== region.id && ctx.hasPlaces(m.region) && inBox(m.bbox, [c.lat, c.lng]) && ctx.regions().some((r) => r.id === m.region));
    if (hit) { driven = true; ctx.setPick(null); ctx.chooseRegion(hit.region, { keepDay: true }); }
  }

  /**
   * Bring the picked pin into the part of the map the place sheet leaves free (above it on a
   * phone, right of it on a computer). A pin already in sight there doesn't move the map at all;
   * otherwise the map pans, and zooms in only when its bounds wouldn't let it pan far enough —
   * a zoom loads new map tiles, which is the slow part on a phone.
   */
  function revealPick() {
    const hidden = () => {
      const m = markers.find((x) => x.p.id === ctx.pick());
      if (!m || !view) return null;
      const map = $('map').getBoundingClientRect(), sh = $('placeSheet').getBoundingClientRect(), pin = m.el.getBoundingClientRect();
      const docked = matchMedia('(min-width: 760px)').matches;
      const free = docked ? { left: sh.right + 8, right: map.right - 8, top: map.top + 8, bottom: map.bottom - 8 } : { left: map.left + 8, right: map.right - 8, top: map.top + 8, bottom: sh.top - 8 };
      if (pin.left >= free.left && pin.right <= free.right && pin.top >= free.top && pin.bottom <= free.bottom) return null;
      return { p: m.p, offset: [Math.round((free.left + free.right) / 2 - (map.left + map.width / 2)), Math.round((free.top + free.bottom) / 2 - (map.top + map.height / 2))] };
    };
    const first = hidden();
    if (!first) return;
    const pick = ctx.pick();
    view.easeTo({ center: [first.p.lng, first.p.lat], offset: first.offset, duration: 200 });
    view.once('moveend', () => {
      const still = ctx.pick() === pick ? hidden() : null;
      if (still) view.easeTo({ center: [still.p.lng, still.p.lat], zoom: Math.min(view.getZoom() + 1.5, 13), offset: still.offset, duration: 250 });
    });
  }

  function drawSize() {
    const b = $('mapSize');
    b.innerHTML = big ? '<span aria-hidden="true">⤡</span><span class="map-size-l">Collapse map</span>' : '<span aria-hidden="true">⤢</span><span class="map-size-l">Expand map</span>';
    b.setAttribute('aria-label', big ? 'Collapse map' : 'Expand map');
    b.setAttribute('aria-pressed', String(big));
  }
  // Phones: the map opens on the top half of the screen with its places under it; one button makes
  // the map fill the screen and back. The choice is remembered on the device.
  $('mapSize').addEventListener('click', () => {
    big = !big;
    try { localStorage.setItem('schelagg.mapBig', big ? '1' : '0'); } catch { /* not remembered */ }
    document.body.classList.toggle('map-big', big);
    drawSize();
    view?.resize();
    if (!big) $('mapCard').scrollIntoView({ block: 'start' });
  });

  /**
   * A pick (or closing one) on a map that's already drawn: mark the pin, fill the place sheet, and
   * nothing else. Returns false when the map isn't drawn yet (the caller draws it whole).
   */
  function showPick() {
    if (!view || !markers.length || $('mapCard').hidden) return false;
    const pick = ctx.pick();
    for (const m of markers) { const on = m.p.id === pick; m.el.classList.toggle('sel', on); m.el.setAttribute('aria-pressed', String(on)); }
    ctx.drawPick();
    if (pick && shownPick !== pick) revealPick();
    shownPick = pick;
    ctx.syncUrl(); // the address names the open place, so the link can be shared
    requestAnimationFrame(settle); // the picked pin is never folded into a neighbour
    return true;
  }

  /** Draw the map with these places (the map card is already showing). False when its code didn't download. */
  async function show(next: MapPlace[], { section }: { section: string }): Promise<boolean> {
    places = next;
    drawSize();
    busy(true); // the map's code, then its first tiles
    // A failed download is forgotten, so opening the map again tries again (Dec 6 2026: a rejected
    // promise was kept, and the map stayed broken until the page reloaded).
    try { await loadLibs(); } catch { libs = null; busy(false); report('libs'); return false; }
    const gl = (window as any).maplibregl, region = ctx.region(), maps = ctx.maps();
    if (!region || !maps) return true;
    if (!view) {
      proto = new (window as any).pmtiles.Protocol();
      gl.addProtocol('pmtiles', proto.tile);
      const theme = document.documentElement.dataset.theme;
      const dark = theme === 'dark' || (theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
      const base = new URL(MAPS(pagesBase), location.href).href, flavor = dark ? 'dark' : 'light';
      const box = boxOf(region.id) as Box;
      const ov = maps.overview ?? null, OSM = '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>';
      const bm = (window as any).basemaps;
      const layers = (source: string) => bm.layers(source, bm.namedFlavor(flavor), { lang: 'en' });
      // The labels' first font range, asked for now: the map only asks once its first tiles are read,
      // which put the fonts last, about 0.9 s after the tiles (latency audit, Dec 7 2026).
      for (const url of glyphUrls(base, layers('osm'))) fetch(url).catch(() => {});
      view = new gl.Map({
        container: 'map',
        // One map for every city (when the build made the overview file): a light file of the whole
        // area under zoom 9, and the current city's detailed file from zoom 9 up, drawn over it.
        style: { version: 8, glyphs: `${base}fonts/{fontstack}/{range}.pbf`, sprite: `${base}sprites/${flavor}`,
          sources: { ...(ov ? { overview: { type: 'vector', url: `pmtiles://${base}${ov.file}`, attribution: OSM } } : {}), osm: { type: 'vector', url: `pmtiles://${base}${region.id}.pmtiles`, attribution: OSM } },
          layers: ov
            ? [...layers('overview').map((l: any) => (l.type === 'symbol' ? { ...l, maxzoom: Math.min(l.maxzoom ?? 24, DETAIL_ZOOM) } : l)),
              ...layers('osm').filter((l: any) => l.type !== 'background').map((l: any) => ({ ...l, id: `d-${l.id}`, minzoom: Math.max(l.minzoom ?? 0, DETAIL_ZOOM) }))]
            : layers('osm') },
        // Room to pan past the region's edge: a picked pin near the edge can then slide clear of the place
        // sheet without zooming (a zoom fetches new tiles; the blank margin sits behind the sheet).
        bounds: [[box[0], box[1]], [box[2], box[3]]], maxBounds: ov ? [[ov.bbox[0], ov.bbox[1]], [ov.bbox[2], ov.bbox[3]]] : regionBounds(box), ...(ov ? { minZoom: 4.5 } : {}),
        attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false, cooperativeGestures: false,
      });
      view.touchZoomRotate.disableRotation();
      view.addControl(new gl.NavigationControl({ showCompass: false }), 'top-right');
      view.on('zoomend', declutter); view.on('moveend', settle);
      // New tiles after a zoom or a pan: say so while they download ('idle' = everything asked for is drawn).
      view.on('dataloading', () => busy(true)); view.on('idle', () => busy(false)); view.on('error', (e: any) => { busy(false); fileFailed(e?.sourceId); report('error', String(e?.error?.message ?? e?.error ?? '').slice(0, 60)); });
      // How the map's first draw went (usage, no names): ok with its time, or slow past 12 s.
      const t0 = performance.now();
      const slow = setTimeout(() => report('slow'), 12_000);
      view.once('idle', () => { clearTimeout(slow); report('ok', '', Math.round(performance.now() - t0)); });
      // While it zooms, a few times a second: a "+N more" pin opens up as soon as there is room.
      let lastFold = 0, lastTowns = false;
      view.on('zoom', () => {
        const t = performance.now();
        if (t - lastFold > 90) { lastFold = t; declutter(); }
        const towns = view.getZoom() < TOWN_ZOOM; // crossing into or out of the towns: their bubbles at once
        if (towns !== lastTowns) { lastTowns = towns; renderCities(); }
      });
      view.on('moveend', follow); view.on('zoomend', renderCities);
      onRegion = region.id;
      view.on('click', (e: any) => { if (!e.originalEvent?.target?.closest?.('.pin')) close(); }); // a tap on the map itself closes the place sheet
      (window as any).__schelaggMap = view; // for tests
    }
    if (onRegion !== region.id) {
      // Another city: its detailed file, and (without the overview) its own bounds.
      onRegion = region.id;
      const box = boxOf(region.id) as Box;
      again.osm?.worked(); // the last city's file no longer matters
      readFile('osm');
      if (!maps.overview) view.setMaxBounds(regionBounds(box));
    }
    const pick = ctx.pick();
    if (markers.length === places.length && places.every((p, i) => markers[i].p.id === p.id)) {
      // The same pins (their names arrived, or a background load drew again): they stay where they are.
      for (const [i, p] of places.entries()) { markers[i].p = p; markers[i].marker.setLngLat([p.lng, p.lat]); }
    } else {
      for (const m of markers) m.marker.remove();
      markers = places.map((p) => {
        const el = Object.assign(document.createElement('button'), { type: 'button', className: 'pin' }) as HTMLButtonElement;
        el.dataset.pin = p.id; el.addEventListener('click', () => tapPin(el, p.id));
        return { el, p, marker: new gl.Marker({ element: el, anchor: 'center' }).setLngLat([p.lng, p.lat]).addTo(view) };
      });
    }
    for (const m of markers) dress(m, pick);
    you?.remove(); you = null;
    const h = ctx.here();
    if (h) { const el = Object.assign(document.createElement('div'), { className: 'you', title: 'You (from 📍)' }); you = new gl.Marker({ element: el }).setLngLat([h.lng, h.lat]).addTo(view); }
    // A new city, sport, view or day frames its places (around the viewer when they're in the city);
    // picking a pin keeps the view and brings it into sight.
    view.resize(); // the box may have changed size (beside the list → the Map tab): frame for the new one
    // The viewer's location arriving (📍) counts too, and so does going from beside the list to the
    // whole Map tab (a different size): the map frames again, once.
    const k = `${ctx.viewKey()}|${nearYou() ? 'near' : ''}|${document.body.classList.contains('split') ? 'split' : ''}`;
    if (k !== key && driven) { key = k; driven = false; } // the user moved the map to this city: leave it where they put it
    else if (k !== key) { key = k; if (!frameNearYou()) frameAll(); }
    else if (pick) {
      const p = places.find((x) => x.id === pick);
      if (p && !view.getBounds().contains([p.lng, p.lat])) view.easeTo({ center: [p.lng, p.lat] });
    }
    drawNear(section === 'events' || section === 'sports');
    view.resize();
    if (pick && shownPick !== pick) revealPick();
    shownPick = pick;
    ctx.syncUrl(); // the address names the open place, so the link can be shared
    renderCities();
    requestAnimationFrame(settle);
    return true;
  }

  /** Close the place sheet (✕, Esc, a tap on the map, a swipe down). */
  /** One usage event per kind of outcome per page (lib/usage.js 'map'): where maps fail, in the app or on the web. */
  const reported = new Set<string>();
  function report(stage: string, error = '', ms?: number) {
    if (reported.has(stage)) return;
    reported.add(stage);
    track('map', { stage, error, ms, app: androidPage() ? 'android' : appPage() ? 'ios' : 'web', region: ctx.region()?.id ?? '' });
  }
  function close() { if (ctx.pick()) { ctx.setPick(null); ctx.save(); if (!showPick()) ctx.drawPick(); } }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ctx.pick() && !document.querySelector('dialog.sheet[open]')) close(); });
  // Swipe the sheet down by its handle or header to close it.
  {
    let y0: number | null = null;
    const sheet = $('placeSheet');
    sheet.addEventListener('pointerdown', (e) => { if ((e.target as HTMLElement).closest('.ps-grab, .g-venue') && !matchMedia('(min-width: 760px)').matches) y0 = e.clientY; });
    sheet.addEventListener('pointermove', (e) => { if (y0 != null && e.clientY - y0 > 0) sheet.style.transform = `translateY(${e.clientY - y0}px)`; });
    const end = (e: PointerEvent) => { if (y0 == null) return; const dy = e.clientY - y0; y0 = null; sheet.style.transform = ''; if (dy > 70) close(); };
    sheet.addEventListener('pointerup', end); sheet.addEventListener('pointercancel', () => { y0 = null; sheet.style.transform = ''; });
  }

  // ---------- taps on what the map drew ----------
  /** 📍 on the map. Off: turn location on (the map frames around you when it arrives). On: back to the dot. */
  function tapLocate() {
    const h = ctx.here();
    if (!h) ctx.locate();
    else if (nearYou() && view) view.flyTo({ center: [h.lng, h.lat], zoom: Math.max(view.getZoom(), 12.5), duration: 400 });
  }
  function tapCity(id: string) {
    if (id === ctx.region()?.id) frameAll(300);
    else { ctx.setPick(null); ctx.chooseRegion(id, { keepDay: true }); }
  }
  /** A pin standing for a group ("+N more") zooms in on it first; a single place opens (or closes) its day. */
  function tapPin(el: HTMLElement, id: string) {
    if (!el.dataset.group || !view || view.getZoom() >= 14.5) { pickPlace(id); return; }
    const ids = el.dataset.group.split(',');
    const ps = markers.filter((m) => ids.includes(m.p.id)).map((m) => m.p);
    const lngs = ps.map((p) => p.lng), lats = ps.map((p) => p.lat);
    view.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding: 80, maxZoom: 15, duration: 220 });
  }
  /** Open a place's day, or close it when it's the open one (its pin, its row under the map, the sheet's ✕). */
  function pickPlace(id: string, { fromList = false } = {}) {
    const open = ctx.pick() !== id;
    ctx.setPick(open ? id : null);
    if (!showPick()) ctx.redraw();
    if (open && fromList) $('map').scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (!open) markers.find((m) => m.p.id === id)?.el.focus();
  }

  return {
    warm: () => { loadLibs().catch(() => { libs = null; }); }, show, pickPlace,
    cities: renderCities,
    resize: () => view?.resize(),
    isBig: () => big,
  };
}
