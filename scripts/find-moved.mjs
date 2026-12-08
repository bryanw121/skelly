// After a scrape: did a failing source's schedule move to a new address? (lib/moved-job.js)
// Writes moved-report.json (what the workflow turns into a pull request or an issue),
// moved-fixes/<source>.json ({ file, text }: the config change for each proposed fix) and
// data/moved.json (when each source was last checked, so it is checked once a day, not every run).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { repoPath } from '../lib/paths.js';
import { activeSources, loadSources } from '../lib/registry.js';
import { runMoved } from '../lib/moved-job.js';

const read = (p, d) => (existsSync(repoPath(p)) ? JSON.parse(readFileSync(repoPath(p), 'utf8')) : d);
const { memory, outcomes, requests } = await runMoved({
  schedule: read('public/data/schedule.json', {}),
  sources: activeSources(loadSources().sources),
  readConfig: (region) => readFileSync(repoPath(`config/regions/${region}/sources.json`), 'utf8'),
  memory: read('data/moved.json', {}),
  fetch: globalThis.fetch,
  log: console.log,
});
mkdirSync(repoPath('moved-fixes'), { recursive: true });
for (const o of outcomes) if (o.fix) writeFileSync(repoPath(`moved-fixes/${o.id}.json`), JSON.stringify(o.fix));
writeFileSync(repoPath('moved-report.json'), `${JSON.stringify(outcomes.map(({ fix, outcome, ...o }) => ({ ...o, url: outcome.url ?? null, hasFix: !!fix })), null, 1)}\n`);
writeFileSync(repoPath('data/moved.json'), `${JSON.stringify(memory, null, 1)}\n`);
console.log(`${outcomes.length} moved-endpoint finding(s), ${requests} requests`);
