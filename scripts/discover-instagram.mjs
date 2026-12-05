#!/usr/bin/env node
// Weekly Instagram organizer discovery for every region (lib/ig-discover.js). The "Discover
// Instagram organizers" workflow runs it:
//   node scripts/discover-instagram.mjs --plan                  write discover-ig-queries.json (one list per region)
//   node scripts/discover-instagram.mjs --results <file.json>   { query: [urls] } -> read new handles, add the good ones
// With BRAVE_SEARCH_API_KEY set, plain `node scripts/discover-instagram.mjs` searches itself.
// State (handles tried, when) is discover-ig-state.json, kept on the discover-state branch.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { get } from '../lib/http.js';
import { repoPath } from '../lib/paths.js';
import { loadRegions } from '../lib/regions.js';
import { today as todayIn } from '../lib/time.js';
import { readInstagram } from '../lib/instagram.js';
import { regionQueries, runDiscovery } from '../lib/ig-discover.js';
import { braveSearch } from './discover-reclub.mjs';

const STATE = repoPath('discover-ig-state.json');
const CONFIG = repoPath('config/instagram.json');
const readJson = (p, d) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return d; } };
const regions = loadRegions().map((r) => r.info);
const plan = () => regions.map((r) => ({ region: r.id, queries: regionQueries(r) }));

async function run(urlsByQuery) {
  const cfg = JSON.parse(readFileSync(CONFIG, 'utf8'));
  const out = await runDiscovery({
    urlsByQuery, regions, text: readFileSync(CONFIG, 'utf8'), state: readJson(STATE, { tried: {} }), today: todayIn(new Date()),
    read: (region, city, handles) => (!process.env.IG_ACCESS_TOKEN ? Promise.reject(new Error('IG_ACCESS_TOKEN is not set')) : readInstagram({ region, city, accounts: handles.map((handle) => ({ handle })) },
      { get, today: todayIn(new Date()), igUserId: process.env.IG_USER_ID || cfg.igUserId, token: process.env.IG_ACCESS_TOKEN })),
  });
  writeFileSync(CONFIG, out.text);
  writeFileSync(STATE, `${JSON.stringify(out.state, null, 1)}\n`);
  writeFileSync(repoPath('discover-ig-added.json'), `${JSON.stringify(out.adds)}\n`);
  console.log(out.lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Instagram organizer discovery\n\n${out.lines.map((l) => `- ${l}`).join('\n')}\n`);
  // Every city's searches finding no Instagram link at all means the search step is broken
  // (Dec 4 2026: site: searches returned none and the run passed): fail so it emails.
  if (!out.handlesFound) { console.log('::error::No Instagram links in any search: the search step found nothing to check.'); process.exitCode = 1; }
}

const [flag, file] = process.argv.slice(2);
if (flag === '--plan') {
  const qs = plan().flatMap((p) => p.queries);
  writeFileSync(repoPath('discover-ig-queries.json'), `${JSON.stringify(qs, null, 1)}\n`);
  console.log(`${qs.length} queries for ${regions.length} regions.`);
} else if (flag === '--results') {
  const raw = existsSync(file) ? readJson(file, {}) : {};
  // Only URLs are taken from the search step's file; anything else in it is ignored.
  const clean = Object.fromEntries(Object.entries(raw ?? {}).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.filter((u) => typeof u === 'string' && /^https:\/\//.test(u))]));
  await run(clean);
} else if (process.env.BRAVE_SEARCH_API_KEY) {
  const urls = {};
  for (const q of plan().flatMap((p) => p.queries)) urls[q] = await braveSearch(q, { key: process.env.BRAVE_SEARCH_API_KEY }).catch(() => []);
  await run(urls);
} else {
  console.log('::notice::No BRAVE_SEARCH_API_KEY and no --results file: nothing to search with.');
}
