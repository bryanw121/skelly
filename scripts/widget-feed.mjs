#!/usr/bin/env node
// The home screen widget's per-city files, public/data/widget/<region>.json (lib/widget.js, #238).
// Runs after the events job and its geocoder, so events have their map coordinates.
//
//   node scripts/widget-feed.mjs                 public/data (what the scrape publishes)
//   node scripts/widget-feed.mjs --data <dir>    another data folder (tests)
import { repoPath } from '../lib/paths.js';
import { loadRegions } from '../lib/regions.js';
import { runWidgetFeeds } from '../lib/widget.js';

const i = process.argv.indexOf('--data');
const dataDir = i > 0 ? process.argv[i + 1] : repoPath('public/data');
const counts = runWidgetFeeds({ dataDir, regions: loadRegions().map((r) => r.info) });
for (const [id, c] of Object.entries(counts)) console.log(`widget/${id}.json: ${c.events} events, ${c.sessions} sessions`);
