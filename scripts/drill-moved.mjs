// The live drill (lib/drill-moved.js): real sources, real network, temporary configs only. Run by
// hand through .github/workflows/drill-moved.yml (this sandbox can't reach the sources), or locally:
//
//   node scripts/drill-moved.mjs            writes drill-report.md; exits 1 if a scenario fails
//
// Polite: lib/canary.js politeFetch (robots.txt, 1 s per host, at most DRILL_BUDGET requests).
import { appendFileSync, globSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { repoPath } from '../lib/paths.js';
import { activeSources, loadSources } from '../lib/registry.js';
import { politeFetch } from '../lib/canary.js';
import { DRILL_BUDGET, drill, drillMarkdown } from '../lib/drill-moved.js';

const configs = () => globSync('config/regions/*/sources.json', { cwd: repoPath('.') }).sort().map((f) => createHash('sha256').update(readFileSync(repoPath(f))).digest('hex')).join();
const before = configs();
const budget = { max: DRILL_BUDGET, used: 0 };
const rows = await drill({
  sources: activeSources(loadSources().sources),
  fetch: politeFetch(globalThis.fetch, { budget, unitMax: DRILL_BUDGET }),
  now: new Date(),
  regionConfig: (id) => JSON.parse(readFileSync(repoPath(`config/regions/${id}/sources.json`), 'utf8')),
});
if (configs() !== before) rows.push({ scenario: 'no changes', source: 'config/regions/*/sources.json', ok: false, found: '', report: '', note: 'the drill changed a real config file' });
const md = drillMarkdown(rows, { requests: budget.used });
writeFileSync(repoPath('drill-report.md'), md);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
console.log(md);
process.exit(rows.every((r) => r.ok) ? 0 : 1);
