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

/** Away this long, coming back is entering Skelly again: where the phone is counts, not what was picked before. */
export const AWAY_MS = 30 * 60e3;
/** Whether it is, from when Skelly was last left (null: not known, so yes). */
export const isFresh = (leftAt, now) => !(leftAt != null && now >= leftAt && now - leftAt < AWAY_MS);

/**
 * Whether to bring the browser's location question back. Safari forgets a yes, so Skelly couldn't look
 * again after a trip (Dec 29 2026). Only for someone who has said yes before, on entering anew, and only
 * when the network puts them in another city: once per city, so a network that is always wrong asks once.
 * The network itself never switches the city: phone carriers are often a city or two off.
 */
export function askAgain({ fresh, saidYes, turnedOff, permission, current, network, askedFor }) {
  return !!(fresh && saidYes && !turnedOff && permission !== 'denied' && permission !== 'granted' && network && network !== current && network !== askedFor);
}

/**
 * How a visit starts choosing its city (Dec 21 2026, Bryan: he changed cities and Skelly still showed
 * the old one). `phoneCity` is the city the phone was in when Skelly last looked, kept between visits:
 * - a bare open shows the phone's city;
 * - a city picked by hand, a reload or a resumed app keeps its city until the phone is in another
 *   city than last time. Picks made before Skelly kept the phone's city (`oldPick`) had nothing to
 *   compare with and stuck for good: those, and an own address without one, start over once;
 * - `fresh` (away for AWAY_MS or more, isFresh) is entering Skelly anew, not a reload: the phone's
 *   city, whatever was picked or open before (Dec 29 2026: a pick held for days, until the phone moved);
 * - a shared link's city stays for that visit; only where the phone is gets noted.
 */
export function startFrom({ openedBy, picked, oldPick, phoneCity, fresh = false }) {
  if (openedBy === 'link') return { first: false, lastNearest: null };
  const known = phoneCity ?? null;
  if (fresh && openedBy !== 'link-again') return { first: true, lastNearest: known };
  if (openedBy === 'link-again' || (picked && !oldPick)) return { first: false, lastNearest: known };
  if (picked || openedBy === 'own') return { first: known == null, lastNearest: known };
  return { first: true, lastNearest: known };
}

/**
 * What to do about the phone's location when Skelly opens (Bryan, Dec 5 2026: "check location on
 * load to load the relevant games"; web/location-on-open.ts applies it):
 * - 'stay': a shared link's city is the viewer's choice; so is one picked by hand, unless location is
 *   already allowed (then it's followed, and the pick holds until the phone changes cities: startFrom).
 * - 'follow': location is already allowed: turn "Use my location" on (no prompt), which opens the
 *   nearest city and keeps distances true.
 * - 'ask': the first open on this device: turn it on, which shows the browser's prompt once.
 *   Also whenever the iPhone app's own question is up (`appAsks`: "Allow Once", "Ask Next Time"): the
 *   app asks on every start then, and a yes went unheard (Dec 29 2026).
 * - 'nearest': read one position without turning it on (📍 was turned off by hand, or a test browser).
 * - 'network': guess the city from the network (api/where), as before.
 * Automated browsers keep the old first-visit behaviour (their tests set the city) unless they opt in.
 */
export function locateOnOpen({ linked, pickedByHand, turnedOff, askedBefore, permission, automated, appAsks = false }) {
  if (linked || (pickedByHand && permission !== 'granted')) return 'stay';
  if (automated || turnedOff) return permission === 'granted' ? 'nearest' : 'network';
  if (permission === 'granted') return 'follow';
  if (permission !== 'denied' && (!askedBefore || appAsks)) return 'ask';
  return 'network';
}
