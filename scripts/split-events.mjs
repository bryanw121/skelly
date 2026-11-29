// At deploy (pages.yml, before the build): public/data/events.json into one file per city and a
// summary (lib/events-split.js, #258). Without the feed there's nothing to split.
//   node scripts/split-events.mjs [data dir]   (default public/data)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoPath } from '../lib/paths.js';
import { splitEvents } from '../lib/events-split.js';

const dir = process.argv[2] ?? repoPath('public/data');
const src = join(dir, 'events.json');
if (!existsSync(src)) { console.log('No events.json; nothing to split.'); process.exit(0); }
const { files, summary } = splitEvents(JSON.parse(readFileSync(src, 'utf8')));
for (const [id, feed] of Object.entries(files)) {
  mkdirSync(join(dir, 'regions', id), { recursive: true });
  writeFileSync(join(dir, 'regions', id, 'events.json'), JSON.stringify(feed));
  console.log(`regions/${id}/events.json: ${feed.events.length} events`);
}
writeFileSync(join(dir, 'events-summary.json'), JSON.stringify(summary));
