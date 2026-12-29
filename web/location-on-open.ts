// Where the phone is, checked when Skelly opens (Dec 5 2026, Bryan: "check location on load to load
// the relevant games"; moved out of web/app.js, #191; loaded after the first screen, #258). The rules are pure in location-rules.js
// (locateOnOpen, test/location.test.mjs); this applies them once per visit:
// a shared link's city stays, and one picked by hand until the phone is in another city; otherwise "Use my location" turns itself on
// (the first open on a device shows the browser's prompt once; later opens only when it's already
// allowed), and the network's guess (api/where.js: approximate, only a city id) covers the rest.
import { askAgain, locateOnOpen } from './location-rules.js';
import { pickedByHand, turnedOffByHand } from './location';
import { inApp } from './slots.ts';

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
  loc: { startOnOpen: () => void; look: () => void; on: () => boolean; fresh: () => boolean; saidYes: () => boolean };
};
const ASKED_KEY = 'skelly.locationAsked';
/** The city the network named when the question last came back. */
const ASKED_FOR_KEY = 'skelly.locationAskedFor';
const askedFor = () => { try { return localStorage.getItem(ASKED_FOR_KEY); } catch { return null; } };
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
  const asks = permission === 'prompt' || permission === 'unknown';
  const step = locateOnOpen({ appAsks: inApp() && asks, linked: ctx.linked, pickedByHand: pickedByHand(), turnedOff: turnedOffByHand(), askedBefore: get(ASKED_KEY), permission, automated: automated() });
  const whereAmI = () => fetch('api/where', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((w) => {
    // A fix from the phone, or a city picked meanwhile, wins over the network's guess.
    if (w?.region && w.region !== ctx.region()?.id && !ctx.pickedNow() && !ctx.loc.on() && ctx.regions().some((r) => r.id === w.region)) ctx.choose(w.region);
  }).catch(() => {});
  if (step === 'follow') ctx.loc.startOnOpen();
  else if (step === 'ask') {
    set(ASKED_KEY, true);
    if (!ctx.knewRegion) void whereAmI(); // while the prompt is up; a fix replaces it
    ctx.loc.startOnOpen();
  } else if (step === 'nearest') ctx.loc.look();
  else if (step === 'network' && !ctx.knewRegion) void whereAmI();
  else if (step === 'network' && asks && ctx.loc.fresh() && ctx.loc.saidYes() && !automated()) {
    const w = await fetch('api/where', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const network = ctx.regions().some((r) => r.id === w?.region) ? w.region : null;
    if (!ctx.loc.on() && !ctx.pickedNow() && askAgain({ fresh: true, saidYes: true, turnedOff: turnedOffByHand(), permission, current: ctx.region()?.id ?? null, network, askedFor: askedFor() })) {
      try { localStorage.setItem(ASKED_FOR_KEY, network); } catch { /* storage off */ }
      ctx.loc.startOnOpen();
      return 'ask-again';
    }
  }
  return step;
}
