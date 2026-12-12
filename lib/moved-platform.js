// A source that moved to another platform (a Meetup group that now runs on Reclub, a club that
// left Reclub for Sweatpals). lib/moved.js calls findNewHome() when the organizer's own page has no
// link that reads the same schedule. It looks for the organizer's new home on every platform Skelly
// already reads, with the "Add a source" organizer lookup (lib/add-source.js, lib/ig-lookup.js):
//
//   - platform links (Reclub club, Sweatpals host, Meetup group) on the organizer's page, on its
//     Instagram account's website (Meta's Business Discovery, when a token is given), and among the
//     addresses a web search found for its name (scrape.yml's `moved` job, `searchUrls`)
//   - the organizer's names as account names on each platform (slugGuesses: "Vex Volleyball" ->
//     vex-volleyball, vexvolleyball, vex_volleyball)
//
// Each home is read with that platform's reader, set up the way the region already reads it, and
// accepted only by the same rule as a moved address (lib/moved.js matchReport). One passing home is
// a fix; applyHomeFix() writes it: the old entry is swapped (same platform) or removed (its source too
// if it was the last), and the new home is added the way "Add a source" adds one (applyPlan).
import { applyPlan, classify, slugGuesses } from './add-source.js';
import { lookupAccount } from './ig-lookup.js';
import { robotsAllows } from './robots.js';
import * as ical from '../scripts/adapters/ical.mjs';
import * as reclub from '../scripts/adapters/reclub.mjs';
import * as sweatpals from '../scripts/adapters/sweatpals.mjs';

/** Homes read per moved source, at most (each is one reader run). */
export const MAX_HOMES = 10;
/** Account-name spellings tried per name, and names tried. */
export const MAX_GUESSES = 3;
export const MAX_NAMES = 2;
export const KINDS = ['reclub', 'meetup', 'sweatpals'];
const SLUG = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const READERS = { reclub, meetup: ical, sweatpals };
const ADAPTER_OF = { reclub: 'reclub', meetup: 'ical', sweatpals: 'sweatpals' };
const isUrl = (v) => typeof v === 'string' && /^https?:\/\//i.test(v);

/** A home's address: the club page, the host page, the group's calendar. */
export const homeUrl = ({ kind, slug }) => (kind === 'reclub' ? `https://reclub.co/clubs/@${slug}` : kind === 'sweatpals' ? sweatpals.hostUrl(slug) : `https://www.meetup.com/${slug}/events/ical/`);

/** Platform homes among links: [{ kind, slug, url }], first seen first. */
export function homesFrom(links = []) {
  const out = new Map();
  for (const l of links) {
    const c = classify(l);
    if (!KINDS.includes(c.kind) || !SLUG.test(c.slug ?? '')) continue;
    const key = `${c.kind}:${c.slug.toLowerCase()}`;
    if (!out.has(key)) out.set(key, { kind: c.kind, slug: c.slug, url: homeUrl(c) });
  }
  return [...out.values()];
}

/** The list item in a source's options that held `dead` ({} for a plain list of addresses). */
export function entryOf(options, dead) {
  const has = (v) => JSON.stringify(v).includes(JSON.stringify(dead));
  for (const v of Object.values(options ?? {})) {
    if (!Array.isArray(v)) continue;
    const hit = v.find(has);
    if (hit !== undefined) return hit && typeof hit === 'object' ? hit : {};
  }
  return {};
}

/** Names the organizer goes by: the dead entry's host, the source's name (minus "Meetup ·"-style prefixes). */
export function organizerNames(source, entry) {
  const clean = (n) => String(n ?? '').replace(/^[^·]*·\s*/, '').replace(/\b(groups?|clubs?)\b$/i, '').trim();
  return [...new Set([entry.host, entry.name, clean(source.name)].map(clean).filter((n) => n.length >= 3))].slice(0, MAX_NAMES);
}

/** What the region already reads on a platform (its source for this sport), from its sources.json. */
const regionSource = (cfg, kind, sport) => {
  const dflt = cfg?.defaults?.sport ?? 'volleyball';
  return (cfg?.sources ?? []).find((s) => s.adapter === ADAPTER_OF[kind] && (s.sport ?? dflt) === sport && (kind !== 'meetup' || (s.options?.feeds ?? []).every((f) => /meetup\.com/.test(f.url ?? ''))));
};
const place = (entry) => Object.fromEntries(['venue', 'city', 'surface', 'include', 'exclude'].filter((k) => entry[k] != null).map((k) => [k, entry[k]]));

/** The options a home is read with: the region's own setup for that platform, holding only this home. */
export function trialOptions(home, { entry = {}, regionConfig, sport }) {
  const base = regionSource(regionConfig, home.kind, sport)?.options ?? {};
  if (home.kind === 'meetup') return { feeds: [{ ...place(entry), host: entry.host ?? home.slug, idPrefix: entry.idPrefix ?? `meetup-${home.slug.toLowerCase().slice(0, 24)}`, url: home.url }] };
  const fallbackVenue = base.fallbackVenue ?? { ...(entry.city ? { city: entry.city } : {}), surface: entry.surface ?? null };
  if (home.kind === 'reclub') return { venues: base.venues ?? [], fallbackVenue, clubs: [home.url] };
  return { venues: base.venues ?? [], fallbackVenue, include: base.include ?? entry.include, hosts: [{ slug: home.slug }] };
}

/** Links on a page, if robots.txt lets it be read. */
async function linksOn(url, probe, fetch) {
  let u; try { u = new URL(url); } catch { return []; }
  const robots = await probe(`${u.origin}/robots.txt`, fetch);
  if (!robotsAllows(robots.status === 200 ? robots.text : '', u.pathname + u.search)) return [];
  const page = await probe(u.href, fetch);
  return page.status === 200 ? [...String(page.text).matchAll(/https?:\/\/[^\s"'<>\\)]+/g)].map((m) => m[0]) : [];
}

/**
 * Look for the organizer's new home. `dead` is the address that stopped answering, `links` the
 * organizer's page links (already read by lib/moved.js), `probe(url, fetch)` lib/moved.js's polite
 * GET, `regionConfig` the region's sources.json, `ig` ({ igUserId, token, region, get }) for an
 * Instagram lookup, `searchUrls` what a web search found. Returns { status: 'fix', home, report, tried }
 * or { status: 'flag', reason, tried }.
 */
export async function findNewHome(source, { dead, links = [], fetch, probe, lastGood, ref, regionConfig, ig = null, searchUrls = [], matchReport }) {
  const entry = entryOf(source.options, dead);
  const names = organizerNames(source, entry);
  const found = [...links, ...searchUrls];
  if (ig) {
    for (const name of names) {
      const r = await lookupAccount(name, { region: ig.region, get: ig.get, igUserId: ig.igUserId, token: ig.token }).catch(() => ({}));
      if (r.account?.website) found.push(r.account.website, ...await linksOn(r.account.website, probe, fetch));
      if (r.account) break;
    }
  }
  const guessed = names.flatMap((n) => slugGuesses(n).slice(0, MAX_GUESSES)).flatMap((slug) => KINDS.map((kind) => ({ kind, slug, url: homeUrl({ kind, slug }) })));
  const seen = new Set([dead.toLowerCase()]);
  const homes = [...homesFrom(found), ...guessed].filter((h) => !seen.has(h.url.toLowerCase()) && seen.add(h.url.toLowerCase())).slice(0, MAX_HOMES);
  const tried = [], passed = [];
  for (const home of homes) {
    let report;
    try {
      const r = await READERS[home.kind].scrape({ browser: null, ref, options: trialOptions(home, { entry, regionConfig, sport: source.sport }), timezone: source.timezone, fetch });
      report = matchReport(r.sessions ?? [], lastGood);
    } catch (e) {
      report = { matched: 0, total: 0, share: 0, ok: false, error: e?.message ?? String(e) };
    }
    tried.push({ url: home.url, ...report });
    if (report.ok) passed.push({ home, report });
  }
  if (passed.length === 1) return { status: 'fix', home: passed[0].home, url: passed[0].home.url, report: passed[0].report, tried };
  if (passed.length > 1) return { status: 'flag', tried, reason: `${passed.length} homes on other platforms read the same schedule (${passed.map((p) => p.home.url).join(', ')}), so it needs a person to pick` };
  return { status: 'flag', tried, reason: `no link on its page, and none of ${tried.length} places it could have moved to on Reclub, Meetup or Sweatpals, reads the same schedule` };
}

/**
 * The region's sources.json text with source `id`'s `dead` entry moved to `home`. Same platform:
 * the address is swapped in place (ids and settings kept). Another platform: the entry is removed
 * (and its source, if it was the last), and the home is added the way "Add a source" adds one,
 * keeping the entry's venue and city. Returns { text, sources: ids whose recordings change }.
 */
export function applyHomeFix(text, { id, dead, home, region, swap }) {
  const cfg = JSON.parse(text);
  const src = cfg.sources.find((s) => s.id === id);
  if (!src) throw new RangeError(`no source "${id}" in this file`);
  if (src.adapter === ADAPTER_OF[home.kind] && home.kind !== 'sweatpals') return { text: swap(text, id, dead, home.url), sources: [id] };
  const entry = entryOf(src.options, dead);
  const sport = src.sport ?? cfg.defaults?.sport ?? 'volleyball';
  let removed = false;
  for (const [k, v] of Object.entries(src.options ?? {})) {
    if (!Array.isArray(v)) continue;
    const kept = v.filter((x) => !JSON.stringify(x).includes(JSON.stringify(dead)));
    if (kept.length !== v.length) { src.options[k] = kept; removed = true; }
  }
  if (!removed) throw new RangeError(`source "${id}" doesn't list ${dead}`);
  const empty = !Object.values(src.options).some((v) => Array.isArray(v) && v.some((x) => isUrl(x) || isUrl(x?.url) || x?.slug));
  if (empty) cfg.sources = cfg.sources.filter((s) => s !== src);
  const mid = `${JSON.stringify(cfg, null, 2)}\n`;
  const done = applyPlan({ type: home.kind, region, sport, slug: home.slug, ...(entry.city ? { city: entry.city } : {}), ...(entry.host ? { name: entry.host } : {}) }, { sources: mid });
  const out = JSON.parse(done.text);
  const target = out.sources.find((s) => JSON.stringify(s.options ?? {}).includes(home.kind === 'sweatpals' ? `"slug":"${home.slug}"` : JSON.stringify(home.url)));
  if (home.kind === 'meetup' && target) {
    const feed = target.options.feeds.find((f) => f.url === home.url);
    Object.assign(feed, place(entry), entry.idPrefix ? { idPrefix: entry.idPrefix } : {});
  }
  return { text: `${JSON.stringify(out, null, 2)}\n`, sources: [...new Set([target?.id, empty ? null : id].filter(Boolean))] };
}

/**
 * The Instagram lookup for findNewHome(), per source: (source) -> { igUserId, token, region, get }
 * (its region's info, so an account is placed in the right city), or null without a token.
 */
export const igLookup = ({ token, igUserId, regions = [], get }) => (source) => {
  const region = regions.find((r) => r.id === source.region);
  return token && igUserId && region ? { token, igUserId, region, get } : null;
};
