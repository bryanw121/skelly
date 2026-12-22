// At deploy (pages.yml, before the build): public/data/events.json into one file per city and a
// summary (lib/events-split.js, #258). Without the feed there's nothing to split. Every event is
// placed first and kept once (lib/event-publish.js): whatever wrote it, it is published under the city it's in.
//   node scripts/split-events.mjs [data dir]   (default public/data; CHECKED_EVENTS_DIR: another regions folder, for tests)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoPath } from '../lib/paths.js';
import { splitEvents } from '../lib/events-split.js';
import { publishedEvents } from '../lib/event-publish.js';
import { readCheckedEvents, readEventDays, readInstagramAccounts } from '../lib/event-fixes.js';
import { feedToday, loadRegions } from '../lib/regions.js';

const dir = process.argv[2] ?? repoPath('public/data');
const src = join(dir, 'events.json');
if (!existsSync(src)) { console.log('No events.json; nothing to split.'); process.exit(0); }
const whole = JSON.parse(readFileSync(src, 'utf8'));
const pub = publishedEvents(whole.events, {
  eventDays: readEventDays(), checked: readCheckedEvents(process.env.CHECKED_EVENTS_DIR || undefined),
  regions: loadRegions().map((r) => r.info), today: feedToday(new Date()), instagram: readInstagramAccounts(),
});
for (const line of pub.log) console.log(line);
const feed = { ...whole, events: pub.events };
if (pub.log.length) writeFileSync(src, JSON.stringify(feed)); // the whole feed (the site's fallback) says the same
const { files, summary } = splitEvents(feed);
for (const [id, feed] of Object.entries(files)) {
  mkdirSync(join(dir, 'regions', id), { recursive: true });
  writeFileSync(join(dir, 'regions', id, 'events.json'), JSON.stringify(feed));
  console.log(`regions/${id}/events.json: ${feed.events.length} events`);
}
writeFileSync(join(dir, 'events-summary.json'), JSON.stringify(summary));
