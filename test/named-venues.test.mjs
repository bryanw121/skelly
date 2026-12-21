// Every place config names is in its region's venues.json, with a point. Without it the
// sessions still show, but with no pin and no distance, and the only sign is a line in the refresh
// log (Dec 2026: South Austin and Parque Zaragoza rec centers, for two weeks).
// Places only a live answer names can't be checked here; those stay a source warning (lib/pipeline.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadRegions } from '../lib/regions.js';
import { resolveVenues } from '../lib/consolidate.js';

/** Every `venue: "<name>"` anywhere inside a piece of config. */
function named(value, found = new Set()) {
  if (Array.isArray(value)) for (const v of value) named(v, found);
  else if (value && typeof value === 'object') {
    for (const [key, v] of Object.entries(value)) {
      if (key === 'venue' && typeof v === 'string') found.add(v);
      else named(v, found);
    }
  }
  return found;
}

test('every place a source or a hand-checked session names has a place on the map', () => {
  const missing = [];
  let checked = 0;
  for (const r of loadRegions()) {
    const config = ['sources.json', 'manual.json'].map((f) => join(r.dir, f)).filter(existsSync).map((f) => JSON.parse(readFileSync(f, 'utf8')));
    for (const venue of named(config)) {
      checked++;
      // The same match the refresh makes.
      const [s] = resolveVenues([{ sourceId: 'config', venue }], r.venues).sessions;
      const v = r.venues.find((x) => x.id === s.venueId);
      if (!v) missing.push(`${r.info.id}: "${venue}" isn't in venues.json`);
      else if (v.lat == null) missing.push(`${r.info.id}: "${venue}" has no coordinates`);
    }
  }
  assert.ok(checked > 10, `only ${checked} places found in the config`);
  assert.deepEqual(missing, []);
});
