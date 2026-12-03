// Weekly (crawl-report.yml, #231): the crawl report as Markdown into crawl-report.md (lib/crawl-report.js).
//   node scripts/crawl-report.mjs [data dir]   (default public/data)
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoPath } from '../lib/paths.js';
import { crawlReport } from '../lib/crawl-report.js';

const dir = process.argv[2] ?? repoPath('public/data');
const read = (p, d) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return d; } };
// events.json's `sources` can be missing (the events discovery rewrites the feed without it), so
// each source's last read comes from events-sources.json.
const feed = read(join(dir, 'events.json'), null);
const status = read(join(dir, 'events-sources.json'), null);
const instagramReads = read(join(dir, 'instagram-reads.json'), {});

const schedules = {}, venuesByRegion = {}, sourcesByRegion = {}, courtsByRegion = {};
const regionsDir = repoPath('config/regions');
for (const region of (() => { try { return readdirSync(regionsDir); } catch { return []; } })()) {
  const sched = read(join(dir, 'regions', region, 'schedule.json'), null);
  if (sched) schedules[region] = sched;
  const venues = read(join(regionsDir, region, 'venues.json'), null);
  if (venues) venuesByRegion[region] = venues;
  const sources = read(join(regionsDir, region, 'sources.json'), null);
  if (sources) sourcesByRegion[region] = sources;
  const courts = read(join(regionsDir, region, 'courts.json'), null);
  if (courts) courtsByRegion[region] = courts;
}

const today = new Date().toISOString().slice(0, 10);
const md = crawlReport(
  read(join(dir, 'crawl-stats.json'), { runs: [] }),
  feed && { ...feed, sources: status?.sources ?? feed.sources },
  Date.now() - 7 * 864e5,
  { instagramReads, sports: { schedules, venuesByRegion, sourcesByRegion, courtsByRegion, today } },
);
writeFileSync('crawl-report.md', `${md}\n`);
console.log(md);
