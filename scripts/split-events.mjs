// At deploy (pages.yml, before the build): public/data/events.json into one file per city and a
// summary (lib/events-split.js, #258). Without the feed there's nothing to split. Every event is
// placed first (lib/event-region.js): whatever wrote it, it is published under the city it's in.
//   node scripts/split-events.mjs [data dir]   (default public/data; CHECKED_EVENTS_DIR: another regions folder, for tests)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoPath } from '../lib/paths.js';
import { splitEvents } from '../lib/events-split.js';
import { placeEvents } from '../lib/event-region.js';
import { addCheckedEvents, applyEventDays, readCheckedEvents, readEventDays } from '../lib/event-fixes.js';
import { feedToday } from '../lib/regions.js';
import { loadRegions } from '../lib/regions.js';

const dir = process.argv[2] ?? repoPath('public/data');
const src = join(dir, 'events.json');
if (!existsSync(src)) { console.log('No events.json; nothing to split.'); process.exit(0); }
const whole = JSON.parse(readFileSync(src, 'utf8'));
const days = applyEventDays(whole.events, readEventDays());
for (const t of days.applied) console.log(`listed days: ${t}`);
const checked = addCheckedEvents(days.events, readCheckedEvents(process.env.CHECKED_EVENTS_DIR || undefined), feedToday(new Date()));
for (const t of checked.added) console.log(`checked by hand: ${t}`);
const placed = placeEvents(checked.events, loadRegions().map((r) => r.info));
for (const c of placed.changes) console.log(`placed: ${c}`);
const feed = { ...whole, events: placed.events };
if (placed.changes.length || days.applied.length || checked.added.length) writeFileSync(src, JSON.stringify(feed)); // the whole feed (the site's fallback) says the same
const { files, summary } = splitEvents(feed);
for (const [id, feed] of Object.entries(files)) {
  mkdirSync(join(dir, 'regions', id), { recursive: true });
  writeFileSync(join(dir, 'regions', id, 'events.json'), JSON.stringify(feed));
  console.log(`regions/${id}/events.json: ${feed.events.length} events`);
}
writeFileSync(join(dir, 'events-summary.json'), JSON.stringify(summary));
