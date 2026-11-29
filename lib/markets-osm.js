// Weekly markets from an OpenStreetMap extract instead of the public Overpass servers (#223, #237).
// Root cause of the failures: the scrape runs on GitHub's runners (Microsoft Azure addresses),
// which the main Overpass instance has blocked at the network level since late 2025, and its
// mirrors time out or answer 502 under load; the operators also ask that apps not use the public
// servers as a regular backend. So once a week (markets-osm.yml) the state's extract is downloaded
// from Geofabrik, cut down to marketplaces with osmium, and turned here into the same `elements`
// the Overpass answer had, per region, in the markets cache (public/data/markets-osm.json).
// lib/markets.js reads that cache as before; Overpass is only a fallback if the extract is stale.
import { kmBetween } from './markets.js';

/** Where a region's extract comes from (Geofabrik path); every region so far is in Texas. */
export const extractOf = (region) => region.osmExtract ?? 'north-america/us/texas';
export const EXTRACT_SOURCE = 'osm-extract';

/** The centre of a GeoJSON geometry (its bounding box's middle), as { lat, lon }. */
export function centerOf(geometry) {
  const pts = [];
  const walk = (c) => { if (typeof c?.[0] === 'number') pts.push(c); else for (const x of c ?? []) walk(x); };
  walk(geometry?.coordinates);
  if (!pts.length) return null;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return { lat: (Math.min(...ys) + Math.max(...ys)) / 2, lon: (Math.min(...xs) + Math.max(...xs)) / 2 };
}

// osmium's unique ids: n123, w123, r123, and a<area id> for closed ways (2 × way id) and multipolygons (2 × relation id + 1).
const idOf = (k, n) => (k === 'a' ? (n % 2 ? { type: 'relation', id: (n - 1) / 2 } : { type: 'way', id: n / 2 }) : { type: { n: 'node', w: 'way', r: 'relation' }[k], id: n });
/**
 * GeoJSON features (osmium export, --add-unique-id=type_id) → { [region id]: elements } in Overpass's
 * shape: { type, id, tags, center: { lat, lon } }, named marketplaces within each region's radius.
 */
export function elementsByRegion(features, regions) {
  const out = Object.fromEntries(regions.map((r) => [r.id, []]));
  const seen = new Set();
  for (const f of features) {
    const tags = f?.properties ?? {};
    if (tags.amenity !== 'marketplace' || !tags.name) continue;
    const m = String(f.id ?? tags['@id'] ?? '').match(/^([nwra])(\d+)$/);
    const center = centerOf(f.geometry);
    if (!m || !center) continue;
    const el = { ...idOf(m[1], Number(m[2])), tags, center };
    const key = `${el.type}/${el.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const r of regions) if (r.center && r.radiusKm && kmBetween(r.center, [center.lat, center.lon]) <= r.radiusKm) out[r.id].push(el);
  }
  return out;
}

/** The markets cache with each region's elements from the extract, stamped `at` and marked as from the extract. */
export const cacheFromExtract = (cache, byRegion, at) => ({ ...cache, ...Object.fromEntries(Object.entries(byRegion).map(([id, elements]) => [id, { at, source: EXTRACT_SOURCE, elements }])) });
