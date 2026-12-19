// Writes public/data/courts.json from the live Skedda calendars (High Point, Crossover, Treehouse).
// Runs every ~15 minutes on GitHub Actions. If a venue fails, keeps its last good copy marked stale.
// The work is buildCourts in lib/pipeline.js (tested offline in test/pipeline.test.mjs).
import { loadEnv } from '../lib/paths.js';
import { courtParts } from '../lib/city-parts.js';
import { persistParts } from '../lib/city-parts-db.js';
import { VENUES } from '../lib/courts.js';
import { connect } from '../lib/db.js';
import { loadRegions } from '../lib/regions.js';
import { buildCourts } from '../lib/pipeline.js';

loadEnv();

const body = await buildCourts({ siteUrl: process.env.SITE_URL });
if (!body.venues.length) process.exitCode = 1; // nothing usable: fail the run so it shows up red
// The same calendars for /v1/courts (#330). An unusable run leaves the last good ones there.
else await persistParts({ url: process.env.DATABASE_URL, rows: courtParts(body, { regions: loadRegions().map((r) => r.info), calendars: VENUES }), at: body.fetchedAt, open: connect });
