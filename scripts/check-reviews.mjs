// In the scrape (scrape.yml): hand-reviewed sources whose review date is near or past, as
// scrape-failures/reviews.md, which becomes a "Source reviews due" issue (lib/reviews.js).
//   node scripts/check-reviews.mjs [today]
import { mkdirSync, writeFileSync } from 'node:fs';
import { repoPath } from '../lib/paths.js';
import { loadRegions } from '../lib/regions.js';
import { dueReviews, reviewsReport } from '../lib/reviews.js';

const today = process.argv[2] ?? new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
const md = reviewsReport(dueReviews(loadRegions(), today));
mkdirSync(repoPath('scrape-failures'), { recursive: true });
writeFileSync(repoPath('scrape-failures/reviews.md'), md);
console.log(md || 'No source reviews due.');
