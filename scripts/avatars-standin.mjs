#!/usr/bin/env node
// The organizers' pictures from the published site, for a job that found the Actions cache empty
// (lib/avatars-standin.js, #330). Exits 1 when they can't all be read, so a deploy stops and the site
// keeps the ones it has.
//   SITE_URL=https://… node scripts/avatars-standin.mjs
import { repoPath } from '../lib/paths.js';
import { fetchPublishedAvatars } from '../lib/avatars-standin.js';

if (!process.env.SITE_URL) { console.error('SITE_URL is not set'); process.exit(1); }
const n = await fetchPublishedAvatars({ site: process.env.SITE_URL, dir: repoPath('public/data/avatars') });
console.log(n ? `::warning::The Actions cache had no organizers' pictures; took ${n} from the published site.` : '::notice::No organizers\' pictures are published yet.');
