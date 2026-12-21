// After a scrape writes public/data (scrape.yml), compare each JSON file with the published copy
// on the data branch and report any that grew more than 25% (lib/data-size.js) to
// scrape-failures/data-size.md, which the workflow turns into an issue. Never blocks publishing.
//   node scripts/check-data-size.mjs
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { repoPath } from '../lib/paths.js';
import { grown, grownReport, isCompared } from '../lib/data-size.js';

const root = repoPath('.');
const files = (dir) => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : n.endsWith('.json') ? [p] : []; });
const after = new Map(), before = new Map();
for (const p of files(repoPath('public/data'))) {
  const rel = relative(root, p);
  if (!isCompared(rel)) continue;
  after.set(rel, statSync(p).size);
  try { before.set(rel, Number(execFileSync('git', ['cat-file', '-s', `origin/data:${rel}`], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim())); } catch { /* new file */ }
}
const rows = grown(before, after);
mkdirSync(repoPath('scrape-failures'), { recursive: true });
writeFileSync(repoPath('scrape-failures/data-size.md'), grownReport(rows));
console.log(rows.length ? grownReport(rows) : `Data sizes OK (${after.size} files).`);
