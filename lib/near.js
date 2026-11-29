// "Near you" on the map (#239): which town someone is in, the part of the map around them that
// holds the nearest things, and places grouped by town for the zoomed-out view. Pure: the site
// (web/map/view.ts) imports these, and test/near.test.mjs checks them.

const R = Math.PI / 180;
/** Miles between two [lat, lng] points. */
export function milesBetween([a, b], [c, d]) {
  const x = Math.sin(((c - a) * R) / 2) ** 2 + Math.cos(a * R) * Math.cos(c * R) * Math.sin(((d - b) * R) / 2) ** 2;
  return 7917.6 * Math.asin(Math.sqrt(x));
}

const DEFAULT_RADIUS_MI = 4;
const boxArea = (b) => (b[2] - b[0]) * (b[3] - b[1]);
/**
 * The town `at` is in (from a region's `towns`: [{ name, center: [lat, lng], radiusMi, box? }]),
 * or null when there are none (#257). A big city's centre is far from most of it (the Domain is
 * 9.4 mi from downtown Austin and 6.8 mi from Pflugerville's centre), so the plain nearest centre
 * named the wrong town. Now: inside a town's `box` (the smallest box wins, so an enclave beats the
 * city around it); else the town whose centre is nearest for its size (miles / radiusMi).
 */
export function nearestTown(towns, at) {
  let best = null, bestScore = Infinity, boxed = null;
  for (const t of towns ?? []) {
    if (!Array.isArray(t.center)) continue;
    if (t.box && inBox(t.box, at) && (!boxed || boxArea(t.box) < boxArea(boxed.box))) boxed = t;
    const score = milesBetween(t.center, at) / (t.radiusMi ?? DEFAULT_RADIUS_MI);
    if (score < bestScore) { best = t; bestScore = score; }
  }
  return boxed ?? best;
}

/** Whether `at` is inside a [west, south, east, north] box. */
export const inBox = (box, [lat, lng]) => !!box && lng >= box[0] && lng <= box[2] && lat >= box[1] && lat <= box[3];

/**
 * The part of the map to open on around someone: a circle around `at` big enough to hold the
 * nearest `count` places, between `minMi` and `maxMi` miles, as [[west, south], [east, north]]
 * plus its radius and how many places fall inside. A quiet suburb still shows something; a busy
 * one doesn't open zoomed in on two blocks.
 */
export function frameAround(at, points, { count = 12, minMi = 5, maxMi = 15 } = {}) {
  const dists = points.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng)).map((p) => milesBetween(at, [p.lat, p.lng])).sort((a, b) => a - b);
  const reach = dists.length ? dists[Math.min(count, dists.length) - 1] : minMi;
  const radiusMi = Math.min(maxMi, Math.max(minMi, Math.ceil(reach)));
  const dLat = radiusMi / 69.05, dLng = radiusMi / (69.05 * Math.cos(at[0] * R));
  return {
    bounds: [[at[1] - dLng, at[0] - dLat], [at[1] + dLng, at[0] + dLat]],
    radiusMi,
    inside: dists.filter((d) => d <= radiusMi).length,
  };
}

/**
 * Places grouped by their nearest town, for the bubbles shown when the map is zoomed out:
 * [{ name, center, count }], busiest first. Places farther than `maxMi` from every town, and
 * towns with nothing, are left out.
 */
export function townGroups(towns, points, { maxMi = 25 } = {}) {
  const counts = new Map();
  for (const p of points) {
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
    const t = nearestTown(towns, [p.lat, p.lng]);
    if (!t || milesBetween(t.center, [p.lat, p.lng]) > maxMi) continue;
    counts.set(t, (counts.get(t) ?? 0) + (p.count ?? 1));
  }
  return [...counts].map(([t, count]) => ({ name: t.name, center: t.center, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
