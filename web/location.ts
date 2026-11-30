// "Use my location" (moved out of web/app.js, #191): while it's on, the site follows the phone, so
// "Near <town>", the distances and nearest-first order stay true as you move, and driving into
// another covered city switches to it. Before, one position was read when the button was tapped and
// kept for a day, so "Using your location" went on saying where you had been.
//
// - On: the browser's watchPosition, only while the page is visible (stopped when hidden, resumed when
//   shown). A new spot counts after 150 m; redraws at most every 10 s; a city switch at once.
// - Remembered: only that it's on, on this device. A later visit resumes it only if the browser
//   already allows location for this site (no prompt is ever raised without a tap); otherwise it's off.
// - Never sent anywhere: distances are worked out here from the venues' coordinates.
import { cityAfterFix, movedEnough, RENDER_EVERY_MS } from './location-rules.js';

type Here = { lat: number; lng: number; at: number };
type RegionLike = { id: string; center?: [number, number] };
export type LocationCtx = {
  regions: () => RegionLike[];
  region: () => RegionLike | null;
  /** The phone is in another covered city: show it. */
  switchCity: (id: string) => void;
  /** Where the phone is changed (or location went off): redraw. */
  changed: (here: Here | null) => void;
  /** Finding the phone (spinners on the location buttons). */
  busy: (on: boolean) => void;
};
const ON_KEY = 'skelly.locationOn';
const OLD_KEY = 'schelagg.here'; // the one-off position kept for a day before; no longer used
const store = (on: boolean) => { try { if (on) localStorage.setItem(ON_KEY, '1'); else localStorage.removeItem(ON_KEY); localStorage.removeItem(OLD_KEY); } catch { /* storage off: on for this visit */ } };
const wasOn = () => { try { return localStorage.getItem(ON_KEY) === '1'; } catch { return false; } };

export function createLocation(ctx: LocationCtx) {
  const geo = typeof navigator !== 'undefined' ? navigator.geolocation : undefined;
  let here: Here | null = null, watch: number | null = null, on = false, first = false;
  let lastNearest: string | null = null, lastRender = 0, pending: ReturnType<typeof setTimeout> | null = null;

  function fix(pos: GeolocationPosition) {
    ctx.busy(false);
    const next = { lat: +pos.coords.latitude.toFixed(4), lng: +pos.coords.longitude.toFixed(4), at: Date.now() };
    const c = cityAfterFix({ regions: ctx.regions(), current: ctx.region()?.id ?? null, lastNearest, at: next, first });
    lastNearest = c.nearest;
    const wasFirst = first; first = false;
    if (!movedEnough(here, next) && !c.switchTo) return;
    here = next;
    if (c.switchTo) { ctx.switchCity(c.switchTo); ctx.changed(here); lastRender = Date.now(); return; }
    const wait = wasFirst ? 0 : RENDER_EVERY_MS - (Date.now() - lastRender);
    if (wait <= 0) { lastRender = Date.now(); ctx.changed(here); return; }
    pending ??= setTimeout(() => { pending = null; lastRender = Date.now(); ctx.changed(here); }, wait);
  }
  function fail(err: GeolocationPositionError) {
    ctx.busy(false);
    if (err?.code === 1) stop(); // PERMISSION_DENIED: said no (now or in settings): off, not pretending
  }
  function startWatch() {
    if (!geo || watch != null || document.visibilityState === 'hidden') return;
    watch = geo.watchPosition(fix, fail, { maximumAge: 30e3, timeout: 30e3 });
  }
  function pauseWatch() { if (geo && watch != null) { geo.clearWatch(watch); watch = null; } }
  function start() {
    if (!geo) return;
    on = true; first = true; store(true);
    ctx.busy(true);
    startWatch();
  }
  function stop() {
    on = false; pauseWatch(); store(false);
    if (pending) { clearTimeout(pending); pending = null; }
    here = null; lastNearest = null; ctx.busy(false);
    ctx.changed(null);
  }
  document.addEventListener('visibilitychange', () => { if (!on) return; if (document.visibilityState === 'hidden') pauseWatch(); else startWatch(); });

  // A visit after it was left on: resume only where the browser already allows it (no prompt).
  if (geo && wasOn()) {
    const q = navigator.permissions?.query?.({ name: 'geolocation' as PermissionName });
    if (q) q.then((p) => { if (p.state === 'granted') start(); else store(false); }, () => store(false));
    else store(false);
  } else store(false);

  return {
    here: () => here,
    on: () => on,
    /** The 📍 button: on (asks the browser the first time) or off. */
    toggle() { if (on) stop(); else start(); },
  };
}
