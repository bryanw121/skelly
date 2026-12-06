// Where the phone is, checked when Skelly opens (Dec 5 2026, Bryan: "check location on load to load
// the relevant games"; moved out of web/app.js, #191; loaded after the first screen, #258). The rules are pure in location-rules.js
// (locateOnOpen, test/location.test.mjs); this applies them once per visit:
// a shared link's city or one picked by hand stays; otherwise "Use my location" turns itself on
// (the first open on a device shows the browser's prompt once; later opens only when it's already
// allowed), and the network's guess (api/where.js: approximate, only a city id) covers the rest.
import { locateOnOpen, nearestRegion } from './location-rules.js';
import { pickedByHand, turnedOffByHand } from './location';

type RegionLike = { id: string; center?: [number, number] };
export type OnOpenCtx = {
  regions: () => RegionLike[];
  region: () => RegionLike | null;
  choose: (id: string) => void;
  /** A city picked this visit (a later network answer never overrides it). */
  pickedNow: () => boolean;
  /** A city came with the link (?region=). */
  linked: boolean;
  /** A city was saved from an earlier visit (the network is only asked without one). */
  knewRegion: boolean;
  loc: { startOnOpen: () => void; on: () => boolean };
};
const ASKED_KEY = 'skelly.locationAsked';
const get = (k: string) => { try { return localStorage.getItem(k) === '1'; } catch { return false; } };
const set = (k: string, on: boolean) => { try { if (on) localStorage.setItem(k, '1'); else localStorage.removeItem(k); } catch { /* storage off */ } };

function automated(): boolean {
  try { return !!navigator.webdriver && localStorage.getItem('skelly.locateOnOpen') !== 'on'; } catch { return false; }
}

export async function locateOnOpenNow(ctx: OnOpenCtx): Promise<string> {
  if ((ctx.regions()?.length ?? 0) < 2) return 'stay';
  const geo = typeof navigator !== 'undefined' ? navigator.geolocation : undefined;
  let permission = geo ? 'unknown' : 'denied';
  if (geo && navigator.permissions?.query) {
    try { permission = (await navigator.permissions.query({ name: 'geolocation' as PermissionName })).state; } catch { /* unknown */ }
  }
  const step = locateOnOpen({ linked: ctx.linked, pickedByHand: pickedByHand(), turnedOff: turnedOffByHand(), askedBefore: get(ASKED_KEY), permission, automated: automated() });
  const whereAmI = () => fetch('api/where', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((w) => {
    // A fix from the phone, or a city picked meanwhile, wins over the network's guess.
    if (w?.region && w.region !== ctx.region()?.id && !ctx.pickedNow() && !ctx.loc.on() && ctx.regions().some((r) => r.id === w.region)) ctx.choose(w.region);
  }).catch(() => {});
  if (step === 'follow') ctx.loc.startOnOpen();
  else if (step === 'ask') {
    set(ASKED_KEY, true);
    if (!ctx.knewRegion) void whereAmI(); // while the prompt is up; a fix replaces it
    ctx.loc.startOnOpen();
  } else if (step === 'nearest' && geo) {
    geo.getCurrentPosition((pos) => {
      const best = nearestRegion(ctx.regions(), { lat: pos.coords.latitude, lng: pos.coords.longitude });
      if (best && best.id !== ctx.region()?.id && !ctx.pickedNow()) ctx.choose(best.id);
    }, () => {}, { maximumAge: 3600e3, timeout: 10e3 });
  } else if (step === 'network' && !ctx.knewRegion) void whereAmI();
  return step;
}
