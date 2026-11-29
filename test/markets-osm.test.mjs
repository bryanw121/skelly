// #223/#237: weekly markets from the OpenStreetMap extract, in the shape the Overpass answer had.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { centerOf, elementsByRegion, cacheFromExtract, extractOf } from '../lib/markets-osm.js';
import { readMarkets, EXTRACT_REFRESH_MS } from '../lib/markets.js';

const AUSTIN = { id: 'austin', name: 'Austin, TX', center: [30.2672, -97.7431], radiusKm: 60 };
const DALLAS = { id: 'dallas', name: 'Dallas, TX', center: [32.7767, -96.797], radiusKm: 60 };
const pt = (id, lng, lat, tags) => ({ type: 'Feature', id, properties: tags, geometry: { type: 'Point', coordinates: [lng, lat] } });
const FEATURES = [
  pt('n1', -97.705, 30.298, { amenity: 'marketplace', name: 'Texas Farmers Market at Mueller', opening_hours: 'Su 10:00-14:00' }),
  { type: 'Feature', id: 'a46', properties: { amenity: 'marketplace', name: 'SFC Farmers Market Downtown', opening_hours: 'Sa 09:00-13:00' }, geometry: { type: 'Polygon', coordinates: [[[-97.75, 30.26], [-97.74, 30.26], [-97.74, 30.27], [-97.75, 30.27], [-97.75, 30.26]]] } },
  pt('n2', -96.80, 32.78, { amenity: 'marketplace', name: 'Dallas Farmers Market' }),
  pt('n3', -97.7, 30.3, { amenity: 'marketplace' }), // no name
  pt('n4', -97.7, 30.3, { shop: 'supermarket', name: 'Not a market' }),
  pt('n1', -97.705, 30.298, { amenity: 'marketplace', name: 'Texas Farmers Market at Mueller' }), // the same node twice
];

test('elementsByRegion: named marketplaces per region, in Overpass shape, with polygon centres and area ids', () => {
  const by = elementsByRegion(FEATURES, [AUSTIN, DALLAS]);
  assert.deepEqual(by.austin.map((e) => `${e.type}/${e.id}`), ['node/1', 'way/23']);
  assert.deepEqual(by.austin[1].center, { lat: 30.265, lon: -97.745 });
  assert.deepEqual(by.dallas.map((e) => e.tags.name), ['Dallas Farmers Market']);
  assert.equal(centerOf(null), null);
  assert.equal(extractOf(AUSTIN), 'north-america/us/texas');
});

test('readMarkets uses the extract for 9 days without asking Overpass, then falls back to it', async () => {
  const at = '2026-11-23T09:00:00Z', now = Date.parse(at) + 5 * 864e5;
  const cache = cacheFromExtract({}, elementsByRegion(FEATURES, [AUSTIN]), at);
  let asked = 0;
  const fetch = async () => { asked++; throw new Error('blocked'); };
  const r = await readMarkets([AUSTIN], { today: '2026-11-28', now, cache, fetch, clock: () => now });
  assert.equal(asked, 0);
  assert.ok(r.ok);
  assert.ok(r.events.some((e) => /Mueller/.test(e.title)), r.events.map((e) => e.title).join(', '));
  const later = Date.parse(at) + EXTRACT_REFRESH_MS + 864e5;
  const r2 = await readMarkets([AUSTIN], { today: '2026-12-03', now: later, cache, fetch, clock: () => later });
  assert.ok(asked > 0, 'stale extract: Overpass is the fallback');
  assert.ok(r2.ok, 'not reported yet: the last good answer stands in');
  assert.ok(r2.events.length > 0);
});

test('scripts/markets-osm.mjs writes every region into the cache, and refuses an extract with none for a region', async () => {
  const { mkdtempSync, writeFileSync, readFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const { loadRegions } = await import('../lib/regions.js');
  const dir = mkdtempSync(join(tmpdir(), 'mk-'));
  const seq = join(dir, 'm.geojsonseq'), out = join(dir, 'cache.json');
  const one = loadRegions().map((x) => x.info).map((r, i) => pt(`n${i + 10}`, r.center[1], r.center[0], { amenity: 'marketplace', name: `${r.id} market` }));
  writeFileSync(seq, one.map((f) => `\x1e${JSON.stringify(f)}`).join('\n'));
  assert.equal(spawnSync(process.execPath, ['scripts/markets-osm.mjs', seq, out]).status, 0);
  const cache = JSON.parse(readFileSync(out, 'utf8'));
  for (const { info: r } of loadRegions()) assert.equal(cache[r.id].source, 'osm-extract', r.id);
  writeFileSync(seq, JSON.stringify(one[0]));
  assert.equal(spawnSync(process.execPath, ['scripts/markets-osm.mjs', seq, out]).status, 1, 'a region with no markets keeps the last cache');
});
