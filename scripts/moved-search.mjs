// The moved job's second look: sources with no new home found are asked again with what a web
// search found for their organizer (moved-search.json: { "<id>": ["https://…", …] }, written by the
// job's search step). Fixes it finds join moved-report.json and moved-fixes/ before moved-act runs.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { repoPath } from '../lib/paths.js';
import { activeSources, loadSources } from '../lib/registry.js';
import { mergeSearch, searchAgain } from '../lib/moved-job.js';

const dir = repoPath('moved-fixes/search');
const saved = Object.fromEntries((existsSync(dir) ? readdirSync(dir) : []).filter((f) => f.endsWith('.json')).map((f) => [f.slice(0, -5), JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'))]));
const search = existsSync(repoPath('moved-search.json')) ? JSON.parse(readFileSync(repoPath('moved-search.json'), 'utf8')) : {};
const { outcomes, requests } = await searchAgain({
  saved, search, sources: activeSources(loadSources().sources), fetch: globalThis.fetch, log: console.log,
  readConfig: (region) => readFileSync(repoPath(`config/regions/${region}/sources.json`), 'utf8'),
});
console.log(`${mergeSearch(repoPath('.'), outcomes).length} found by searching, ${requests} requests`);
