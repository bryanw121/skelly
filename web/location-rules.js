// "Use my location" follows the phone (pure rules; web/location.ts applies them, test/location.test.mjs).
export const MOVE_M = 150; // a new spot counts once it's this far from the last one (GPS jitter stays put)
export const RENDER_EVERY_MS = 10e3; // redraw for a move at most this often (a city switch redraws at once)

/** Metres between two { lat, lng }. */
export function metersBetween(a, b) {
  const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371e3 * Math.asin(Math.min(1, Math.sqrt(h)));
}
/** Whether `next` is a new spot (or the first one). */
export const movedEnough = (prev, next, m = MOVE_M) => !prev || metersBetween(prev, next) >= m;
/** The covered city whose centre is nearest `at` (regions: [{ id, center: [lat, lng] }]), or null. */
export function nearestRegion(regions, at) {
  const d = (c) => (c[0] - at.lat) ** 2 + ((c[1] - at.lng) * Math.cos((at.lat * Math.PI) / 180)) ** 2;
  return [...(regions ?? [])].filter((r) => Array.isArray(r.center)).sort((a, b) => d(a.center) - d(b.center))[0] ?? null;
}
/**
 * Which city to show after a fix: the nearest one on the first fix after "Use my location" was
 * tapped, and afterwards only when the phone has moved into another city's area (so a city picked
 * by hand stays until the phone actually goes somewhere else).
 */
export function cityAfterFix({ regions, current, lastNearest, at, first }) {
  const best = nearestRegion(regions, at);
  if (!best || (regions?.length ?? 0) < 2) return { switchTo: null, nearest: best?.id ?? null };
  const moved = first ? best.id !== current : lastNearest != null && best.id !== lastNearest;
  return { switchTo: moved && best.id !== current ? best.id : null, nearest: best.id };
}

/**
 * What to do about the phone's location when Skelly opens (Bryan, Dec 5 2026: "check location on
 * load to load the relevant games"; web/location-on-open.ts applies it):
 * - 'stay': a shared link's city or one picked by hand is the viewer's choice.
 * - 'follow': location is already allowed: turn "Use my location" on (no prompt), which opens the
 *   nearest city and keeps distances true.
 * - 'ask': the first open on this device: turn it on, which shows the browser's prompt once.
 * - 'nearest': read one position without turning it on (📍 was turned off by hand, or a test browser).
 * - 'network': guess the city from the network (api/where), as before.
 * Automated browsers keep the old first-visit behaviour (their tests set the city) unless they opt in.
 */
export function locateOnOpen({ linked, pickedByHand, turnedOff, askedBefore, permission, automated }) {
  if (linked || pickedByHand) return 'stay';
  if (automated || turnedOff) return permission === 'granted' ? 'nearest' : 'network';
  if (permission === 'granted') return 'follow';
  if (permission !== 'denied' && !askedBefore) return 'ask';
  return 'network';
}
