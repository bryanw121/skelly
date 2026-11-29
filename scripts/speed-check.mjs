// Weekly (speed-check.yml, #258): load times from people's devices against the budget.
// Writes speed-report.md (the run summary and, when a tab is over, the issue body) and exits 0;
// speed-over.txt says whether anything is over. Reads only (DATABASE_URL_READONLY, else DATABASE_URL).
//   DATABASE_URL_READONLY=… node scripts/speed-check.mjs
import { writeFileSync } from 'node:fs';
import { connect } from '../lib/db.js';
import { usageStats } from '../lib/usage-stats.js';
import { speedReport } from '../lib/speed-check.js';

const url = process.env.DATABASE_URL_READONLY || process.env.DATABASE_URL; // only reads
if (!url) { console.log('No database URL is set; nothing to read.'); writeFileSync('speed-over.txt', 'no'); process.exit(0); }
const db = await connect(url);
const stats = await usageStats(db, 7);
await db.end?.();
const { markdown, over } = speedReport(stats.speed);
writeFileSync('speed-report.md', markdown + '\n');
writeFileSync('speed-over.txt', over.length ? 'yes' : 'no');
console.log(markdown);
