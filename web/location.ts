// "Use my location" (moved out of web/app.js, #191): while it's on, the site follows the phone, so
// "Near <town>", the distances and nearest-first order stay true as you move, and driving into
// another covered city switches to it. Before, one position was read when the button was tapped and
// kept for a day, so "Using your location" went on saying where you had been.
//
// - On: the browser's watchPosition, only while the page is visible (stopped when hidden, resumed when
//   shown). A new spot counts after 150 m; redraws at most every 10 s; a city switch at once.
// - Remembered: only that it's on (or turned off by hand), on this device. Opening Skelly turns it on
//   by itself (Dec 5 2026, web/location-on-open.ts): the first open asks once, later opens only when
//   the browser already allows it.
// - Never sent anywhere: distances are worked out here from the venues' coordinates.
import { cityAfterFix, isFresh, movedEnough, RENDER_EVERY_MS, startFrom } from './location-rules.js';

import type { OpenedBy } from './view-state.ts';

type Here = { lat: number; lng: number; at: number };
type RegionLike = { id: string; center?: [number, number] };
export type LocationCtx = {
  /** The covered cities; empty until their list is in. */
  regions: () => RegionLike[];
  /** What brought this visit here (web/view-state.ts). */
  openedBy: OpenedBy;
  region: () => RegionLike | null;
  /** The phone is in another covered city: show it. */
  switchCity: (id: string) => void;
  /** Where the phone is changed (or location went off): redraw. */
  changed: (here: Here | null) => void;
  /** Finding the phone (spinners on the location buttons). */
  busy: (on: boolean) => void;
  /** Entered again after a while away, with location off: the open check once more (web/location-on-open.ts). */
  back?: () => void;
};
const ON_KEY = 'skelly.locationOn';
const OLD_KEY = 'schelagg.here'; // the one-off position kept for a day before; no longer used
const store = (on: boolean) => { try { if (on) localStorage.setItem(ON_KEY, '1'); else localStorage.removeItem(ON_KEY); localStorage.removeItem(OLD_KEY); } catch { /* storage off: on for this visit */ } };
const wasOn = () => { try { return localStorage.getItem(ON_KEY) === '1'; } catch { return false; } };
// Dec 5 2026: Skelly checks location on open (web/location-on-open.ts). 📍 turned off by hand is
// remembered so it stays off; turning it on by hand lets a later open follow the phone again.
const OFF_KEY = 'skelly.locationOff';
const markOff = (off: boolean) => { try { if (off) localStorage.setItem(OFF_KEY, '1'); else localStorage.removeItem(OFF_KEY); } catch { /* storage off */ } };
/** A city picked from the sheet: kept on later opens until the phone is in another city, or 📍 is turned on by hand. '1' is a pick from before PHONE_KEY. */
const PICKED_KEY = 'skelly.cityPicked';
export const notePickedByHand = (picked: boolean) => { try { if (picked) localStorage.setItem(PICKED_KEY, '2'); else localStorage.removeItem(PICKED_KEY); } catch { /* storage off */ } };
const pick = () => { try { return localStorage.getItem(PICKED_KEY); } catch { return null; } };
export const pickedByHand = () => !!pick();
/** The city the phone was in when Skelly last looked (only its id, only on this device). */
const PHONE_KEY = 'skelly.phoneCity';
const phoneCity = () => { try { return localStorage.getItem(PHONE_KEY); } catch { return null; } };
const notePhoneCity = (id: string) => { try { localStorage.setItem(PHONE_KEY, id); } catch { /* storage off */ } };
/** When Skelly was last left (hidden or closed), to tell entering it anew from a reload. */
const LEFT_KEY = 'skelly.leftAt';
const leftAt = () => { try { const v = localStorage.getItem(LEFT_KEY); return v ? +v : null; } catch { return null; } };
const noteLeft = () => { try { localStorage.setItem(LEFT_KEY, String(Date.now())); } catch { /* storage off */ } };
export const turnedOffByHand = () => { try { return localStorage.getItem(OFF_KEY) === '1'; } catch { return false; } };

export function createLocation(ctx: LocationCtx) {
  const geo = typeof navigator !== 'undefined' ? navigator.geolocation : undefined;
  let here: Here | null = null, watch: number | null = null, on = false, looking = false;
  let fresh = isFresh(leftAt(), Date.now());
  if (fresh && ctx.openedBy !== 'link' && ctx.openedBy !== 'link-again') notePickedByHand(false);
  let { first, lastNearest } = startFrom({ openedBy: ctx.openedBy, picked: pickedByHand(), oldPick: pick() === '1', phoneCity: phoneCity(), fresh });
  let lastRender = 0, pending: ReturnType<typeof setTimeout> | null = null;

  /** The city to change to for a phone at `at`, or null. Before the list of cities is in, nothing is decided (startOnOpen asks again). */
  function cityFor(at: { lat: number; lng: number }): string | null {
    if (!ctx.regions().length) return null;
    const c = cityAfterFix({ regions: ctx.regions(), current: ctx.region()?.id ?? null, lastNearest, at, first });
    const moved = lastNearest != null && c.nearest !== lastNearest;
    if (c.nearest) { lastNearest = c.nearest; notePhoneCity(c.nearest); first = false; }
    if (c.switchTo || moved) notePickedByHand(false); // the phone went somewhere else: an earlier pick is over
    return c.switchTo;
  }
  function fix(pos: GeolocationPosition) {
    ctx.busy(false);
    const next = { lat: +pos.coords.latitude.toFixed(4), lng: +pos.coords.longitude.toFixed(4), at: Date.now() };
    const wasFirst = !here, to = cityFor(next);
    if (!movedEnough(here, next) && !to) return;
    here = next;
    if (to) { ctx.switchCity(to); ctx.changed(here); lastRender = Date.now(); return; }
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
    on = true; looking = false; store(true);
    ctx.busy(true);
    startWatch();
  }
  function stop() {
    on = false; pauseWatch(); store(false);
    if (pending) { clearTimeout(pending); pending = null; }
    here = null; ctx.busy(false);
    ctx.changed(null);
  }
  /** One read, without turning 📍 on: only the city follows. Again each time Skelly comes back to the front. */
  function look() {
    looking = true;
    geo?.getCurrentPosition((pos) => {
      const to = cityFor({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      if (to) ctx.switchCity(to);
    }, () => {}, { timeout: 10e3 });
  }
  addEventListener('pagehide', noteLeft);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { noteLeft(); pauseWatch(); return; }
    fresh = isFresh(leftAt(), Date.now());
    if (fresh && ctx.openedBy !== 'link' && ctx.openedBy !== 'link-again') { notePickedByHand(false); first = true; }
    if (on) startWatch();
    else if (looking) look();
    else if (fresh) ctx.back?.(); // location wasn't readable last time: see if it is now
  });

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
    toggle() { if (on) { markOff(true); stop(); } else { markOff(false); first = true; start(); } },
    /** On open (web/location-on-open.ts): turn it on unless it already is. May prompt when not yet allowed. */
    startOnOpen() {
      if (!on) { start(); return; }
      const to = here && cityFor(here); // a fix that came before the list of cities
      if (to) { ctx.switchCity(to); ctx.changed(here); }
    },
    look,
    /** Entering Skelly anew: first time, or after AWAY_MS away. */
    fresh: () => fresh,
    /** Someone who let Skelly read where the phone is before. */
    saidYes: () => phoneCity() != null,
    /** A city was just picked: an answer still on its way doesn't undo it. */
    picked() { first = false; lastNearest ??= phoneCity(); },
  };
}
