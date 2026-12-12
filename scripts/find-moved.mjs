// After a scrape: did a failing source's schedule move (to a new address, API endpoint or platform),
// or did its reader break? (lib/moved-job.js) Writes moved-report.json and moved-fixes/ (what the
// `moved` job acts on: config changes, broken readers' answers, sources to search the web for) and
// data/moved.json (when each source was last checked, so it is checked once a day, not every run).
// moved-before.json, when the workflow saved it, is the schedule from before this scrape.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { repoPath } from '../lib/paths.js';
import { get } from '../lib/http.js';
import { loadRegions } from '../lib/regions.js';
import { activeSources, loadSources } from '../lib/registry.js';
import { igLookup } from '../lib/moved-platform.js';
import { runMoved, writeReport } from '../lib/moved-job.js';

const read = (p, d) => (existsSync(repoPath(p)) ? JSON.parse(readFileSync(repoPath(p), 'utf8')) : d);
const { memory, outcomes, requests } = await runMoved({
  schedule: read('public/data/schedule.json', {}),
  before: read('moved-before.json', {}),
  sources: activeSources(loadSources().sources),
  readConfig: (region) => readFileSync(repoPath(`config/regions/${region}/sources.json`), 'utf8'),
  memory: read('data/moved.json', {}),
  fetch: globalThis.fetch,
  // Meta's Business Discovery, when the token is here: an organizer's Instagram leads to its new home.
  ig: igLookup({ token: process.env.IG_ACCESS_TOKEN, igUserId: process.env.IG_USER_ID || read('config/instagram.json', {}).igUserId, regions: loadRegions().map((r) => r.info), get }),
  log: console.log,
});
writeReport(repoPath('.'), outcomes);
writeFileSync(repoPath('data/moved.json'), `${JSON.stringify(memory, null, 1)}\n`);
console.log(`${outcomes.length} moved-endpoint finding(s), ${requests} requests`);
