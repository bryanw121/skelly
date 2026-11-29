// Weekly (markets-osm.yml): the marketplaces from a state's OpenStreetMap extract into the markets
// cache, per region (lib/markets-osm.js). Reads osmium's GeoJSON-sequence export.
//   node scripts/markets-osm.mjs <markets.geojsonseq> [cache file]   (default public/data/markets-osm.json)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { repoPath } from '../lib/paths.js';
import { loadRegions } from '../lib/regions.js';
import { cacheFromExtract, elementsByRegion } from '../lib/markets-osm.js';

const [src, out = repoPath('public/data/markets-osm.json')] = process.argv.slice(2);
if (!src) { console.error('usage: node scripts/markets-osm.mjs <markets.geojsonseq> [cache file]'); process.exit(2); }
const features = readFileSync(src, 'utf8').split('\n').map((l) => l.replace(/^\x1e/, '').trim()).filter(Boolean).map((l) => JSON.parse(l));
const byRegion = elementsByRegion(features, loadRegions().map((r) => r.info));
const empty = Object.entries(byRegion).filter(([, els]) => !els.length).map(([id]) => id);
if (empty.length) { console.error(`No marketplaces for ${empty.join(', ')}: the extract or the filter is wrong; keeping the last cache.`); process.exit(1); }
const cache = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : {};
writeFileSync(out, `${JSON.stringify(cacheFromExtract(cache, byRegion, new Date().toISOString()))}\n`);
for (const [id, els] of Object.entries(byRegion)) console.log(`${id}: ${els.length} marketplaces`);
