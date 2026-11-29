// Weekly (crawl-report.yml, #231): the crawl report as Markdown into crawl-report.md (lib/crawl-report.js).
//   node scripts/crawl-report.mjs [data dir]   (default public/data)
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoPath } from '../lib/paths.js';
import { crawlReport } from '../lib/crawl-report.js';

const dir = process.argv[2] ?? repoPath('public/data');
const read = (f, d) => { try { return JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { return d; } };
const md = crawlReport(read('crawl-stats.json', { runs: [] }), read('events.json', null), Date.now() - 7 * 864e5);
writeFileSync('crawl-report.md', `${md}\n`);
console.log(md);
