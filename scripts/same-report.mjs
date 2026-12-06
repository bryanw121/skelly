// node scripts/same-report.mjs <new report file>  (the last report's text on stdin)
// Exits 0 when they say the same thing apart from dates (lib/same-report.js), else 1.
import { readFileSync } from 'node:fs';
import { sameReport } from '../lib/same-report.js';

const last = readFileSync(0, 'utf8');
process.exit(sameReport(readFileSync(process.argv[2], 'utf8'), last) ? 0 : 1);
