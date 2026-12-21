// After a scrape writes public/data (scrape.yml), compare each JSON file with what the run started from
// and report any that grew more than 25% (lib/data-size.js) to scrape-failures/data-size.md, which the
// workflow turns into an issue. Never blocks publishing.
//   node scripts/check-data-size.mjs --start   right after the data is loaded: remember the sizes
//   node scripts/check-data-size.mjs           after the scrape: compare with them
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { repoPath } from '../lib/paths.js';
import { dataSizes, grown, grownReport } from '../lib/data-size.js';

const root = repoPath('');
// Beside the job files' own note of what they loaded (scripts/job-files.mjs), out of the way of any commit.
const startFile = join(resolve(root, execFileSync('git', ['rev-parse', '--git-dir'], { cwd: root, encoding: 'utf8' }).trim()), 'skelly-start-sizes.json');
const now = dataSizes(root);
if (process.argv.includes('--start')) {
  writeFileSync(startFile, JSON.stringify(Object.fromEntries(now)));
  console.log(`Noted the sizes of ${now.size} data files.`);
} else if (!existsSync(startFile)) {
  // No report either: an empty one would close an open issue nobody checked.
  console.log("::warning::The data sizes weren't noted when this run started (check-data-size.mjs --start), so they weren't compared.");
} else {
  const rows = grown(new Map(Object.entries(JSON.parse(readFileSync(startFile, 'utf8')))), now);
  mkdirSync(repoPath('scrape-failures'), { recursive: true });
  writeFileSync(repoPath('scrape-failures/data-size.md'), grownReport(rows));
  console.log(rows.length ? grownReport(rows) : `Data sizes OK (${now.size} files).`);
}
