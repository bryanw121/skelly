// The frame around every screen (#249), moved out of web/app.js (#191): "Near Plano ▾" and the
// Where? sheet (your location, the cities), and the sections bar (Events, Sports, Map, Saved: at
// the bottom on a phone, in the header on a computer). main.ts connects it to the data.
import { drawTabs, drawMapButton, drawPlace, drawLocate, drawCities, type Tab } from './components/Shell';
import { nearestTown, inBox } from '../lib/near.js';
import { watchFirstScreen } from './load-timing';
import type { Region } from './types';

type Town = { name: string; center: [number, number] };
type R = Region & { towns?: Town[]; box?: [number, number, number, number] };
export type ShellCtx = {
  st: { section: string; layout: string };
  region: () => R | null;
  regions: () => R[];
  here: () => { lat: number; lng: number } | null;
  saved: () => number;
  mapReady: () => boolean;
  pick: (id: string) => void; // a city picked in Where?
  changed: () => void; // a section picked: forget the map's pick, save, redraw
};
const $ = (id: string) => document.getElementById(id)!;

// Sports' data (schedule, courts, leagues) waits while Events is the first screen (#258): it loads
// once Events has drawn and the browser is idle, at once when another section is opened, and after
// 8 s at the latest, so a phone opening Events spends its connection on Events.
let releaseSports: (() => void) | null = null, sportsReady = false;
export function sportsDataWait(section: string): Promise<void> {
  if (sportsReady || section !== 'events' || typeof MutationObserver === 'undefined') { sportsReady = true; return Promise.resolve(); }
  return new Promise((resolve) => {
    const obs = new MutationObserver(() => drawn());
    releaseSports = () => { if (sportsReady) return; sportsReady = true; obs.disconnect(); resolve(); };
    const idle = (f: () => void) => ((window as any).requestIdleCallback ? (window as any).requestIdleCallback(f, { timeout: 2000 }) : setTimeout(f, 300));
    function drawn() { if (document.querySelector('#events .hm-row:not(.hm-wait), #events .hm-tile:not(.hm-wait), #events .empty, #events .ev-away, #events .error')) { obs.disconnect(); idle(() => releaseSports?.()); } }
    obs.observe(document.body, { childList: true, subtree: true });
    drawn();
    setTimeout(() => releaseSports?.(), 8000);
  });
}

/** The service worker (public/sw.js, #258): registered once the page has settled, on https or this machine. */
function registerWorker() {
  if (!('serviceWorker' in navigator) || !(location.protocol === 'https:' || /^(localhost|127\.0\.0\.1)$/.test(location.hostname))) return;
  const go = () => setTimeout(() => navigator.serviceWorker.register('sw.js').catch(() => {}), 1000);
  if (document.readyState === 'complete') go(); else addEventListener('load', go, { once: true }); // the page may have loaded while the data did
}

export function createShell(ctx: ShellCtx) {
  const st = ctx.st;
  registerWorker();
  watchFirstScreen(() => st.section, () => ctx.region()?.id ?? null);
  /** "Plano" when the viewer shared a location inside the city's area, else null. */
  function town(): string | null {
    const h = ctx.here(), r = ctx.region();
    if (!h || !r?.towns?.length || (r.box && !inBox(r.box, [h.lat, h.lng]))) return null;
    return (nearestTown(r.towns, [h.lat, h.lng]) as Town | null)?.name ?? null;
  }
  /** A tab in the sections bar (Events, Sports, Saved), or 'map': the Map button, the map of the section you're in. */
  let pushed = false; // Map was opened from a list in this visit: Back (or ☰ List) returns to it (#253)
  function go(t: Tab) {
    if (t !== 'events') releaseSports?.();
    if (t === 'map' && st.layout !== 'map' && st.section !== 'saved') { history.pushState(history.state, '', location.href); pushed = true; }
    else if (t !== 'map') pushed = false;
    if (t === 'map') { if (st.section === 'saved') st.section = 'events'; st.layout = 'map'; } else { st.layout = 'list'; st.section = t; }
    for (const d of document.querySelectorAll<HTMLDialogElement>('dialog.sheet')) if (d.open) d.close();
    ctx.changed(); scrollTo({ top: 0 });
  }
  /** ☰ List on the map: the list of the same section, day and filters. */
  function toList() {
    if (pushed) { history.back(); return; }
    st.layout = 'list'; ctx.changed();
  }
  addEventListener('popstate', () => {
    if (st.layout !== 'map') return;
    pushed = false; st.layout = 'list'; ctx.changed();
  });
  function render() {
    const t = town(), short = (ctx.region()?.name ?? '').split(',')[0], here = !!ctx.here();
    drawPlace($('placeBtn'), t ? `Near ${t}` : short || 'Pick a city');
    $('placeBtn').setAttribute('aria-label', `${t ? `Near ${t}` : short}. Change city or use your location`);
    $('nearest').hidden = !('geolocation' in navigator);
    $('nearest').setAttribute('aria-pressed', String(here));
    drawLocate($('nearest'), { here, town: t });
    const regions = ctx.regions();
    drawCities($('cityOpts'), (regions.length > 1 ? regions : []).map((r) => ({ id: r.id, name: r.name, on: r.id === ctx.region()?.id })), (id) => { ($('citySheet') as HTMLDialogElement).close(); ctx.pick(id); });
    let usage = false; try { usage = !!localStorage.getItem('skelly.owner'); } catch { /* storage off */ }
    const tabs = { current: st.section as Tab, saved: ctx.saved(), usage, go };
    drawTabs($('tabBar'), { ...tabs, tip: true }); drawTabs($('topNav'), tabs);
    drawMapButton($('mapFab'), { show: ctx.mapReady() && st.layout !== 'map' && st.section !== 'saved', go: () => go('map') });
    document.body.dataset.section = st.section;
  }
  return { render, go, town, toList };
}
