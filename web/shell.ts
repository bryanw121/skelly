// The frame around every screen (#249), moved out of web/app.js (#191): "Near Plano ▾" and the
// Where? sheet (your location, the cities), and the sections bar (Events, Sports, Map, Saved: at
// the bottom on a phone, in the header on a computer). app.js keeps the data and does the loading.
import { drawTabs, drawPlace, drawLocate, drawCities, type Tab } from './components/Shell';
import { nearestTown, inBox } from '../lib/near.js';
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

export function createShell(ctx: ShellCtx) {
  const st = ctx.st;
  /** "Plano" when the viewer shared a location inside the city's area, else null. */
  function town(): string | null {
    const h = ctx.here(), r = ctx.region();
    if (!h || !r?.towns?.length || (r.box && !inBox(r.box, [h.lat, h.lng]))) return null;
    return (nearestTown(r.towns, [h.lat, h.lng]) as Town | null)?.name ?? null;
  }
  /** A tab in the sections bar: Events and Sports are lists, Map is the map of either, Saved is its own. */
  function go(t: Tab) {
    if (t === 'map') { if (st.section === 'saved') st.section = 'events'; st.layout = 'map'; } else { st.layout = 'list'; st.section = t; }
    for (const d of document.querySelectorAll<HTMLDialogElement>('dialog.sheet')) if (d.open) d.close();
    ctx.changed(); scrollTo({ top: 0 });
  }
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
    const tabs = { current: (st.section === 'saved' ? 'saved' : st.layout === 'map' && ctx.mapReady() ? 'map' : st.section) as Tab, saved: ctx.saved(), map: ctx.mapReady(), usage, go };
    drawTabs($('tabBar'), tabs); drawTabs($('topNav'), tabs);
    document.body.dataset.section = st.section;
  }
  return { render, go, town };
}
