// The events job (scripts/events.mjs) as a function: reads the listing sites, the weekly markets
// and (with its secrets) Instagram, fills in hours, merges with the previous feed and writes
// public/data/events.json and its side files. The network comes in as `get` / `fetch`, the clock
// as `now`, the files under `dataDir`, so the whole job runs offline on the canary's recordings
// (test/full-day.test.mjs). Returns { feed, results, skipped } (skipped: why nothing was read).
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { get as httpGet } from './http.js';
import { repoPath } from './paths.js';
import { loadRegions } from './regions.js';
import { placeEvents } from './event-region.js';
import { addCheckedEvents, applyEventDays, readCheckedEvents, readEventDays } from './event-fixes.js';
import { feedToday, timeZoneOf } from './regions.js';
import { creditAccounts, fillHours, followNote, sourceTrust, mergeEvents, missingListings, promotedAccounts, readEventSources, withCityListings } from './event-sources.js';
import { uniqueById } from './db.js';
import { eventId } from './events.js';
import { robotsAllows } from './robots.js';
import { readMarkets } from './markets.js';
import { oneEach } from './event-publish.js';
import { applyTombstones, checkSoon, markShortAnswers } from './hedging.js';
import { accountHomes, dueAccounts, handleOf, noteReads, pickAccounts, readInstagram } from './instagram.js';
import { saveAvatars, stampAvatars } from './avatars.js';

// Each listing page has its own revisit time now (lib/revisit.js, #231): a run reads only the pages
// that are due and answers the rest from the kept copies, so the job itself can run every hour.
export const LISTINGS_DUE_MS = 3600e3;
/** Profile pictures looked up per run for accounts the feed credits (the rest wait for later runs). */
export const AVATARS_PER_RUN = 15;
/** Discovered accounts read per run beyond the configured ones (each is a request; the API allows about 200 an hour). */
export const IG_ACCOUNTS_PER_RUN = 40;

/**
 * When the job stops asking and saves what it has, in ms from its start. The workflow ends the step
 * at 15 minutes (scrape.yml), and a job ended there saves nothing: on Dec 12-19, 2026 that threw away
 * 14 of 49 reads, with Meta's allowance for the hour spent on them (#464). What's left of the 15
 * is for the pictures and the geocoder after it (test/events-time.test.mjs).
 */
export const IG_STOP_MS = 9.5 * 60e3;
export const EVENTS_STOP_MS = 11.5 * 60e3;

const readJson = (p, fallback) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : fallback);

/**
 * Run the events job. `ifDue`: only if the last listing read is 5+ hours old (else put back any
 * listing events another writer dropped). `dry`: print, write nothing.
 */
export async function runEventsJob({
  fetch = globalThis.fetch, get = (url, opts = {}) => httpGet(url, { ...opts, fetch }), now = Date.now(),
  dataDir = repoPath('public/data'), failuresDir = repoPath('scrape-failures'), config = withCityListings(readJson(repoPath('config/events.json')), loadRegions().map((r) => r.info)), // every city has an AllEvents listing
  regions = loadRegions().map((r) => r.info), env = process.env, ifDue = false, dry = false, log = console.log, marketsPerRun,
  checked = readCheckedEvents(), // config/regions/<id>/checked-events.json
  clock = Date.now, // how long the job has run; `now` is the moment it answers for
  igConfig = () => readJson(repoPath('config/instagram.json')),
} = {}) {
  const startedAt = clock();
  const OUT = join(dataDir, 'events.json');
  const previous = readJson(OUT, null);
  // What the listing readers last found, kept beside the feed: the feed has other writers, and one
  // that rewrites the file must not cost the listing events until the next read (up to 5 hours).
  const CACHE = join(dataDir, 'event-listings.json');
  // Every account the feed has credited, across runs (creditAccounts): an organizer found twice by
  // the daily scout is promoted, and from then on read by rule with the configured accounts.
  const LEDGER = join(dataDir, 'event-accounts.json');
  // The earliest date any covered city is on: a Seattle event isn't over at 1 AM in Austin.
  const today = feedToday(now);
  const ledgerNow = () => creditAccounts(readJson(LEDGER, {}), previous?.events, today, handleOf);
  const saveLedger = (l) => { mkdirSync(dataDir, { recursive: true }); writeFileSync(LEDGER, `${JSON.stringify(l, null, 1)}\n`); };

  // A source added since the last read (Add a source) makes the read due now, not in up to 5 hours.
  const readIds = new Set((readJson(join(dataDir, 'events-sources.json'), null)?.sources ?? previous?.sources ?? []).map((s) => s.id));
  const newSource = (config.sources ?? []).find((s) => readIds.size && !readIds.has(s.id));
  if (newSource) log(`New source ${newSource.id}: reading listings now.`);
  if (ifDue && !newSource && previous?.listingsAt && now - Date.parse(previous.listingsAt) < LISTINGS_DUE_MS) {
    if (!dry) saveLedger(ledgerNow());
    const back = missingListings(previous.events, readJson(CACHE, { events: [] }).events, today);
    if (back.length && !dry) {
      const events = uniqueById([...previous.events, ...back], (e) => e.id ?? eventId(e.sourceUrl, e.startDate))
        .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title));
      writeFileSync(OUT, `${JSON.stringify({ ...previous, generatedAt: new Date(now).toISOString(), events }, null, 1)}\n`);
      log(`Put back ${back.length} listing event(s) another writer had dropped: ${back.map((e) => e.title).join('; ')}`);
      return { feed: null, results: [], skipped: 'not due; put back dropped listings', putBack: back.length };
    }
    log(`Listing events were read at ${previous.listingsAt}; not due yet.`);
    return { feed: null, results: [], skipped: 'not due' };
  }

  // Listing pages: each read when it's due (#231), the rest from the kept copy; a short answer is a failed read.
  const robots = new Map();
  const allowed = async (url) => {
    const u = new URL(url);
    if (!robots.has(u.origin)) robots.set(u.origin, await get(`${u.origin}/robots.txt`).then((r) => (r.ok ? r.text : r.status === 404 ? '' : null)).catch(() => null));
    const text = robots.get(u.origin);
    return text != null && robotsAllows(text, u.pathname + u.search); // no answer about the rules: don't read
  };
  // Listing pages (and, for a source with `follow`, the event pages they link to): each read when it's due.
  const results = markShortAnswers(await readEventSources(config, { get: (url, opts = {}) => get(url, { ...opts, revisit: true }), today, regions, allowed }), previous, today);
  // Weekly markets (farmers, makers, flea) from OpenStreetMap: each one's next market day (lib/markets.js).
  // Each region's answer is kept and asked for again at most once a day, so a slow Overpass changes nothing.
  const MARKETS = join(dataDir, 'markets-osm.json');
  const marketsRead = await readMarkets(regions, { today, now, fetch, cache: readJson(MARKETS, {}), ...(marketsPerRun ? { perRun: marketsPerRun } : {}) });
  results.push(marketsRead);
  // Listing pages give a date and no hours: each event's own page has them. Read once, remembered.
  const HOURS = join(dataDir, 'event-hours.json');
  const hours = readJson(HOURS, {});
  const hoursRead = await fillHours(results.flatMap((r) => r.events), hours, { get, allowed, now });
  log(`Hours: read ${hoursRead} event page(s); ${results.flatMap((r) => r.events).filter((e) => !e.startTime).length} listing event(s) still have none.`);

  // Instagram organizers through Meta's official API, when its two secrets exist (lib/instagram.js).
  // Besides the configured accounts' posts, it looks up the profile picture of any account the feed
  // already credits and has no fresh picture for.
  // The account the API calls are made as is public (config/instagram.json); only the token is secret.
  const { IG_ACCESS_TOKEN } = env;
  const IG_USER_ID = env.IG_USER_ID || (() => { try { return igConfig().igUserId; } catch { return undefined; } })();
  const AVATARS = join(dataDir, 'avatars');
  let profiles = {}, saveReads = () => {};
  // Muse shared the Meta app and had its mornings (#231) until it stopped querying (Dec 4, 2026).
  if (IG_USER_ID && IG_ACCESS_TOKEN) {
    const ig = igConfig();
    // Every account the feed has credited (the daily discovery's finds) is read too, a rotation of
    // IG_ACCOUNTS_PER_RUN a run, longest unread first; each is placed where its events are.
    const READS = join(dataDir, 'instagram-reads.json');
    const reads = readJson(READS, {});
    const homes = accountHomes(previous?.events);
    const credited = promotedAccounts(ledgerNow(), new Set(ig.skip ?? []), 1);
    const { read: extra, waiting } = pickAccounts(ig.accounts, credited, reads, { now, max: IG_ACCOUNTS_PER_RUN });
    const configured = new Set(ig.accounts.map((a) => a.handle));
    const due = dueAccounts(ig.accounts, reads, now);
    const justRead = configured.size - due.length;
    if (justRead) log(`Instagram: ${justRead} account(s) were read under 2 hours ago; not asked again.`);
    ig.accounts = [...due, ...extra.map((handle) => ({ handle }))].map((a) => (a.region ? a : { ...homes[a.handle], ...a }));
    if (extra.length) log(`Instagram: reading ${ig.accounts.length} accounts (${extra.length} found by the daily discovery${waiting ? `; ${waiting} more on later runs` : ''}).`);
    const index = readJson(join(AVATARS, 'index.json'), {});
    const stale = (h) => !index[h] || now - Date.parse(index[h].fetchedAt) > 7 * 864e5;
    // Pictures for credited accounts are fetched a few per run (each is a request), the stalest first.
    const reading = new Set(ig.accounts.map((a) => a.handle));
    const pictures = [...new Set((previous?.events ?? []).map((e) => handleOf(e.source)).filter(Boolean))].filter((h) => stale(h) && !reading.has(h) && !configured.has(h))
      .sort((a, b) => (index[a] ? Date.parse(index[a].fetchedAt) : 0) - (index[b] ? Date.parse(index[b].fetchedAt) : 0))
      .slice(0, AVATARS_PER_RUN);
    const r = await readInstagram(ig, { get, today, now, tzOf: timeZoneOf, igUserId: IG_USER_ID, token: IG_ACCESS_TOKEN, extraHandles: pictures, until: startedAt + IG_STOP_MS, clock });
    // Only accounts that were asked are stamped: after a rate limit the rest stay first in line.
    const asked = new Set([...r.read, ...r.skipped]);
    // Saved with the feed, below: stamped earlier, a run that ended in between lost their posts until their next turn.
    if (r.ok) saveReads = () => writeFileSync(READS, `${JSON.stringify(noteReads(reads, [...reading].filter((h) => asked.has(h)), r.skipped, now), null, 1)}\n`);
    // `partial`: fewer accounts than usual were asked, so its count says nothing about the source (lib/quiet.js).
    results.push({ id: 'instagram', ok: r.ok, error: r.error, events: r.events, ...(r.limited || justRead ? { partial: true } : {}), ...(r.skipped.length ? { skipped: r.skipped } : {}) });
    profiles = Object.fromEntries(Object.entries(r.profiles).filter(([h]) => stale(h)));
    if (r.skipped.length) log(`Instagram: couldn't read ${r.skipped.map((h) => `@${h}`).join(', ')} (personal, private or renamed accounts).`);
  } else log('Instagram: IG_ACCESS_TOKEN not set; skipped.');

  for (const r of results) for (const e of r.events) e.sourceId = r.id;
  // Each event under the city it's in, whatever wrote it (lib/event-region.js: Dec 4, 2026, Richardson under Austin).
  const fixed = applyEventDays(mergeEvents(previous, results, today, [...config.sources.map((s) => s.name), 'Weekly markets'], sourceTrust(config)), readEventDays()).events;
  // Big events no readable source lists, checked by hand per city (config/regions/<id>/checked-events.json).
  const placed = placeEvents(addCheckedEvents(fixed.filter((e) => e.sourceId !== 'checked'), checked, today).events, regions);
  for (const c of placed.changes) log(`Placed: ${c}`);
  const once = oneEach(placed.events); // one post read into two cities, or pinned twice, is one event
  for (const d of once.dropped) log(`Once: ${d}`);
  const merged = once.events;
  // Cancelled events leave at once (and their twins stay out); an unconfirmed one starting within 3 days has its page checked (#231).
  const TOMBS = join(dataDir, 'event-tombstones.json');
  const stoned = applyTombstones(merged, readJson(TOMBS, []), today);
  const soon = await checkSoon(stoned.events, { get, allowed, today, until: startedAt + EVENTS_STOP_MS, clock });
  const events = soon.events;
  if (soon.checked || soon.waiting) log(`Checked ${soon.checked} unconfirmed event(s) starting within 3 days: ${soon.dropped} gone.${soon.waiting ? ` Out of time for ${soon.waiting} more.` : ''}`);
  if (stoned.tombstones.length) log(`${stoned.tombstones.length} cancelled event(s) kept out.`);
  for (const r of results) log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.id}: ${r.events.length} events${r.error ? ` (${r.error})` : ''}${r.ok && r.followed ? ` (${followNote(r.followed)})` : ''}`);
  const unconfirmed = events.filter((e) => e.unconfirmedSince).length;
  log(`${events.length} events in the feed.${unconfirmed ? ` ${unconfirmed} no longer listed by their source, kept until it misses them 3 times (#231).` : ''}`);
  if (dry) {
    for (const e of results.flatMap((r) => r.events)) log(`  ${e.startDate}${e.endDate ? `..${e.endDate}` : ''}  ${e.kind.padEnd(8)} ${e.tags.join(',').padEnd(14)} ${e.title} · ${e.venue}${Number.isFinite(e.lat) ? '' : ' (no pin)'}`);
    return { feed: null, results, skipped: 'dry run', events };
  }

  mkdirSync(dataDir, { recursive: true });
  if (Object.keys(profiles).length) log(`Saved ${await saveAvatars(profiles, AVATARS, { now })} profile picture(s).`);
  stampAvatars(events, AVATARS);
  const at = new Date(now).toISOString();
  const prevSources = new Map((readJson(join(dataDir, 'events-sources.json'), null)?.sources ?? previous?.sources ?? []).map((s) => [s.id, s]));
  const sources = results.map((r) => {
    const prev = prevSources.get(r.id);
    const emptyRuns = r.events.length === 0 ? (prev?.emptyRuns ?? 0) + (r.partial ? 0 : 1) : 0;
    const lastNonEmptyAt = r.events.length > 0 ? at : (prev?.lastNonEmptyAt ?? null);
    return {
      id: r.id, ok: r.ok, count: r.events.length, emptyRuns,
      ...(lastNonEmptyAt ? { lastNonEmptyAt } : {}),
      ...(r.partial ? { partial: true } : {}),
      ...(r.skipped?.length ? { skipped: r.skipped } : {}),
      ...(r.error ? { error: r.error } : {}),
    };
  });
  const feed = { ...(previous ?? {}), feedVersion: 1, generatedAt: at, listingsAt: at, sources, events,
    // Weekly markets without listed hours (lib/markets.js); a failed read keeps the last list.
    markets: marketsRead.markets.length ? marketsRead.markets : previous?.markets ?? [] };
  saveLedger(creditAccounts(ledgerNow(), events, today, handleOf));
  // The listing readers' own events as merged into the feed (with their pins), for missingListings above.
  const listingIds = new Set([...config.sources.map((x) => x.id), 'weekly-markets', 'checked']);
  writeFileSync(CACHE, `${JSON.stringify({ listingsAt: at, events: events.filter((e) => listingIds.has(e.sourceId)) }, null, 1)}\n`);
  writeFileSync(HOURS, `${JSON.stringify(hours, null, 1)}\n`);
  writeFileSync(TOMBS, `${JSON.stringify(stoned.tombstones, null, 1)}\n`);
  writeFileSync(MARKETS, `${JSON.stringify(marketsRead.cache)}\n`);
  writeFileSync(OUT, `${JSON.stringify(feed, null, 1)}\n`);
  saveReads();
  // Each listing source's last read, apart from the feed: the events discovery rewrites events.json
  // without its `sources`, and the quiet-source check (lib/quiet.js) and crawl report read this.
  writeFileSync(join(dataDir, 'events-sources.json'), `${JSON.stringify({ generatedAt: at, sources: feed.sources }, null, 1)}\n`);
  mkdirSync(failuresDir, { recursive: true });
  const failed = results.filter((r) => !r.ok);
  writeFileSync(join(failuresDir, 'events-sources.md'), failed.length ? `Events (events.json): ${failed.length} listing source(s) failed; their last events are kept.\n\n${failed.map((r) => `- **${r.id}**: ${r.error}`).join('\n')}\n` : '');
  return { feed, results, skipped: null };
}
