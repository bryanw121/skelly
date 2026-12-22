#!/usr/bin/env node

// Load public/data/events.json (what the last refresh made) into Schelagg's database
// (lib/events.js persistEvents), after every refresh (scrape.yml) and once a day as a backup
// (load-events.yml). The same events the deploy publishes (lib/event-publish.js), so /v1 and the
// site list the same ones.
//
//   node scripts/load-events.mjs
//
// With DATABASE_URL set, the feed is written to the events table (db/migrations/0002_events.sql).
// Without it this is a notice and exits 0: the JSON feed is the fallback, as with the scrape.
// A failed write goes in scrape-failures/events.md (the workflow's issue) and still exits 0;
// the next run loads the database again.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { loadEnv, repoPath } from '../lib/paths.js';
import { persistEvents } from '../lib/events.js';
import { eventParts } from '../lib/city-parts.js';
import { publishedEvents } from '../lib/event-publish.js';
import { readCheckedEvents, readEventDays, readInstagramAccounts } from '../lib/event-fixes.js';
import { feedToday, loadRegions } from '../lib/regions.js';

loadEnv();

const OUT = repoPath('public/data/events.json');
const FAILURES = repoPath('scrape-failures/events.md');

mkdirSync(repoPath('scrape-failures'), { recursive: true });

if (!existsSync(OUT)) {
  console.log('::notice::public/data/events.json is not present yet; nothing to load.');
  process.exit(0);
}

const whole = JSON.parse(readFileSync(OUT, 'utf8'));
const regions = loadRegions().map((r) => r.info);
const pub = publishedEvents(whole.events, { eventDays: readEventDays(), checked: readCheckedEvents(), regions, today: feedToday(new Date()), instagram: readInstagramAccounts() });
for (const line of pub.log) console.log(line);
const feed = { ...whole, events: pub.events };

const STONES = repoPath('public/data/event-tombstones.json'); // cancelled or postponed by their source (lib/hedging.js)
const tombstones = existsSync(STONES) ? JSON.parse(readFileSync(STONES, 'utf8')) : [];

const result = await persistEvents({
  url: process.env.DATABASE_URL,
  feed,
  tombstones,
  parts: eventParts(feed, { config: JSON.parse(readFileSync(repoPath('config/events.json'), 'utf8')), regions }),
  failuresFile: FAILURES,
});

if (result.skipped) {
  console.log('::notice::DATABASE_URL is not set; skipping the events load.');
} else if (result.stats?.stale) {
  console.log('::notice::The database already has newer events than this feed; nothing to load.');
} else if (result.ok) {
  const { events, added, changed, removed, expired } = result.stats;
  console.log(`${events} events in the feed (+${added} ~${changed} -${removed}, ${expired} expired).`);
}

// A failed load goes in the failure report the workflow turns into an issue;
// anything else clears it, so the issue closes on recovery.
if (result.ok || result.skipped) writeFileSync(FAILURES, '');
