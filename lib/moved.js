// A source whose schedule moved to a new address (an organizer renames a Meetup group, a club
// page moves, an ACTIVE listing gets a new id). The scrape keeps serving the last good copy (marked
// "Couldn't recheck"); this finds where the schedule went, checks it is the same schedule, and
// proposes the new address as a config change (lib/moved-act.js tests it on a branch with a fresh
// recording and merges it when the checks pass). It never edits code and flags the source instead
// of guessing.
//
//   1. suspects()       sources that failed with a "gone" kind of error while their last good read
//                       still has sessions coming up. An empty but well-formed answer is not a
//                       move (classes get cancelled), and a 5xx or timeout is an outage.
//   2. deadEndpoints()  which configured addresses now answer 404/410 or redirect to a site's
//                       front page or another site.
//   3. candidates()     links on the source's own sign-up page (`site` in config) that could be the
//                       new address: the same kind of link, or the old address with the page's new
//                       name grafted in (a Meetup group or Reclub club renamed).
//   4. matchReport()    a candidate is accepted only when most of what it lists is the last good
//                       read's sessions (same venue, date and start): MATCH_SHARE of them, and at
//                       least MIN_MATCHES. Two different addresses that both pass are ambiguous.
//   5. applyFix()       the region's sources.json text with the old address swapped for the new
//                       one inside that one source (applyOption: an adapter's endpoint option set).
//
// API sources (an adapter that exports `api`: { option, base, probe(options, ref, timezone) }) are
// checked too, though their endpoint lives in the adapter: probe() is one real request, and a moved
// endpoint is looked for among versions either side of it (/v1 -> /v2, /v3), the adapter's known
// endpoints (`api.known`), and addresses on the organizer's page and in its own scripts (robots.txt
// obeyed). The fix sets the adapter's option (`options.api`), still a config change.
//
// A reader that broke (diagnose()): every address answers, but the reader fails to parse the answer
// or finds nothing in an answer that is well-formed and not empty, while the last good read had
// sessions coming up. That is neither an outage (5xx, timeouts, a block) nor a quiet source (an
// empty answer): it is a format change only a code change can follow. It comes back as 'reader'
// with the answers it saw, so lib/moved-job.js can save them as a cassette for the repair job.
//
// Everything that reads the network takes `fetch`, so tests replay recordings
// (test/cassettes/moved/*) and the live callers (scripts/find-moved.mjs, the canary) pass their own.
import { robotsAllows } from './robots.js';
import { onHost, USER_AGENT } from './http.js';
import { shapeOf } from './health.js';
import { findNewHome } from './moved-platform.js';

/** Share of a candidate's sessions that must be ones the last good read had. */
export const MATCH_SHARE = 0.6;
/** ...and at least this many of them (fewer when the last good read had fewer). */
export const MIN_MATCHES = 2;
/** Addresses checked per source, and candidate addresses tried per dead one. */
export const MAX_ENDPOINTS = 6;
export const MAX_CANDIDATES = 4;
/** Candidate endpoints tried for a moved API (versions either side, known ones, ones on the page). */
export const MAX_API_CANDIDATES = 6;
/** The organizer's own scripts read for endpoints, at most. */
export const MAX_SCRIPTS = 2;
/** A source is looked at again for the same dead addresses only after this long. */
export const RETRY_HOURS = 24;

/**
 * An adapter that sees the site deliberately serve automated visitors a stub (an empty shell, a
 * "bots get nothing" page) throws an error starting "blocked:". That is a block, like a 403: no
 * reader can fix it, so it is never sent to the repair job (Dec 18 2026: Sweatpals' bot stub
 * opened a "Reader broke" issue and a no-op repair run every day for five days).
 */
export const BLOCKED = /(^|: |; )blocked:/i;
const OUTAGE = /\bHTTP 5\d\d\b|\b5\d\d\b|timeout|timed out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|fetch failed|no browser|aborted|slow down|requests are spent|budget/i;
const ASSET = /\.(?:css|js|mjs|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|mp4|pdf)(?:$|\?)/i;
const isUrl = (v) => typeof v === 'string' && /^https?:\/\//i.test(v);
const norm = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '');
const segments = (u) => u.pathname.split('/').filter(Boolean);
const tokens = (u) => new Set(`${u.hostname} ${u.pathname} ${[...u.searchParams.keys()].join(' ')}`.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1));

/** Option keys that hold links shown to people, never addresses a reader reads (a DaySmart calendar link has `{date}` in it). */
export const DISPLAY_KEYS = new Set(['signup', 'source', 'discover']);

/** Every address the reader reads in a source's options, in order (skipping `_doc`-style notes and DISPLAY_KEYS). */
export function endpointUrls(options, out = []) {
  if (isUrl(options)) { if (!out.includes(options)) out.push(options); return out; }
  if (Array.isArray(options)) { for (const x of options) endpointUrls(x, out); return out; }
  if (options && typeof options === 'object') {
    for (const [k, v] of Object.entries(options)) if (!k.startsWith('_') && !DISPLAY_KEYS.has(k)) endpointUrls(v, out);
  }
  return out;
}

/** A source's sessions from the last run that are still coming up (`ref` = today, YYYY-MM-DD). */
export const upcoming = (sessions, sourceId, ref) => (sessions ?? []).filter((s) => s.sourceId === sourceId && (!s.date || s.date >= ref));

/**
 * Sources worth checking for a move or a broken reader, with their last good sessions still to come.
 * `results` are this run's per-source results (schedule.json), `sessions` this run's sessions (a
 * failed source keeps its last good ones there), `before` the sessions of the run before (a source
 * that answered but read nothing has none left in `sessions`).
 *   - failed with an error that isn't an outage: a suspect.
 *   - answered with no sessions while the run before had some coming up: a suspect (`empty`).
 */
export function suspects({ results = [], sessions = [], before = [], ref }) {
  const out = [];
  for (const r of results) {
    if (r.skipped) continue;
    if (r.ok === false) {
      if (OUTAGE.test(String(r.error ?? ''))) continue;
      const kept = upcoming(sessions, r.id, ref);
      const lastGood = kept.length ? kept : upcoming(before, r.id, ref);
      if (lastGood.length) out.push({ id: r.id, error: r.error, lastGood });
    } else if (r.count === 0) {
      const lastGood = upcoming(before, r.id, ref);
      if (lastGood.length) out.push({ id: r.id, error: 'read no sessions', empty: true, lastGood });
    }
  }
  return out;
}

/** Is an answer a sign the address moved? 404/410, or a redirect to another site or a site's front page. */
export function looksMoved(url, { status, finalUrl }) {
  if (status === 404 || status === 410) return true;
  if (!finalUrl || finalUrl === url) return false;
  const a = new URL(url), b = new URL(finalUrl);
  return a.hostname.replace(/^www\./, '') !== b.hostname.replace(/^www\./, '') || (segments(b).length === 0 && segments(a).length > 0);
}

/** GET an address politely and say what came back: { status, finalUrl, text }. Never throws. */
export async function probe(url, fetch) {
  try {
    const res = await onHost(url, () => fetch(url, { headers: { 'user-agent': USER_AGENT }, redirect: 'follow', signal: AbortSignal.timeout(20000) }));
    return { status: res.status, finalUrl: res.url || url, text: await res.text() };
  } catch (e) {
    return { status: 0, error: e?.message ?? String(e) };
  }
}

/** The configured addresses that look moved, with what they answered: [{ url, status, finalUrl }]. */
export async function deadEndpoints(urls, fetch) {
  const dead = [];
  for (const url of urls.slice(0, MAX_ENDPOINTS)) {
    const p = await probe(url, fetch);
    if (p.status && looksMoved(url, p)) dead.push({ url, status: p.status, finalUrl: p.finalUrl !== url ? p.finalUrl : undefined });
  }
  return dead;
}

/** Every link in a page (href/src attributes and bare URLs in its scripts and data), made absolute. */
export function pageLinks(html, base) {
  const raw = [
    ...[...String(html).matchAll(/\b(?:href|src|data-src|action)\s*=\s*["']([^"'#][^"']*)["']/gi)].map((m) => m[1]),
    ...[...String(html).matchAll(/https?:(?:\\?\/){2}(?:[^\s"'<>)\\]|\\\/)+/g)].map((m) => m[0].replace(/\\\//g, '/')),
  ];
  const out = new Set();
  for (const r of raw) {
    try {
      const u = new URL(r.replace(/&amp;/g, '&'), base);
      if (u.protocol === 'https:' || u.protocol === 'http:') { u.hash = ''; out.add(u.href); }
    } catch { /* not a link */ }
  }
  return [...out];
}

/** The old address with the link's first differing path segment put in its place (a renamed group or club). */
export function graft(dead, link) {
  const a = new URL(dead), b = new URL(link);
  if (a.hostname !== b.hostname) return null;
  const sa = segments(a), sb = segments(b);
  if (sa.length < 2 || !sb.length) return null;
  const i = sa.findIndex((s, j) => s !== sb[j]);
  if (i < 0 || i >= sb.length || sa[i] === sb[i]) return null;
  const next = [...sa]; next[i] = sb[i];
  const u = new URL(dead);
  u.pathname = `/${next.join('/')}${a.pathname.endsWith('/') ? '/' : ''}`;
  return u.href;
}

/**
 * Candidate new addresses for `dead`, best first, at most MAX_CANDIDATES: links on the page on
 * the same site as the old address (or its redirect target), with the old address's file type,
 * ranked by how much of the old address they share, plus grafted versions of them.
 */
export function candidates(dead, links, { finalUrl } = {}) {
  const old = new URL(dead);
  const oldTokens = tokens(old);
  const ext = (u) => (/\.([a-z0-9]{2,5})$/i.exec(u.pathname)?.[1] ?? '').toLowerCase();
  const site = (h) => h.replace(/^www\./, '').split('.').slice(-2).join('.');
  const pool = new Map();
  const consider = (href, bonus = 0) => {
    if (!href || href === dead) return;
    let u; try { u = new URL(href); } catch { return; }
    if (ASSET.test(u.pathname) && ext(u) !== ext(old)) return;
    if (site(u.hostname) !== site(old.hostname) || ext(u) !== ext(old) || !segments(u).length) return;
    const shared = [...tokens(u)].filter((t) => oldTokens.has(t)).length;
    pool.set(u.href, Math.max(pool.get(u.href) ?? -Infinity, shared + bonus));
  };
  if (finalUrl && finalUrl !== dead && segments(new URL(finalUrl)).length) consider(finalUrl, 2);
  for (const v of versionBumps(dead)) consider(v, 3);
  for (const link of links) {
    consider(link);
    consider(graft(dead, link), 1);
  }
  return [...pool].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, MAX_CANDIDATES).map(([u]) => u);
}

/**
 * The same address one or two versions on, and one back: /v1/ -> /v2/, /v3/; /api/2/ -> /api/3/,
 * /api/4/, /api/1/; ?version=1 -> 2, 3. Nearest first.
 */
export function versionBumps(url) {
  let u;
  try { u = new URL(url); } catch { return []; }
  const out = [];
  const segs = u.pathname.split('/');
  segs.forEach((seg, i) => {
    const m = /^(v)(\d{1,2})$/i.exec(seg) ?? (/^api$/i.test(segs[i - 1] ?? '') ? /^()(\d{1,2})$/.exec(seg) : null);
    if (!m) return;
    const n = Number(m[2]);
    for (const k of [n + 1, n + 2, n - 1]) {
      if (k < 1) continue;
      const v = new URL(url);
      v.pathname = segs.map((x, j) => (j === i ? `${m[1]}${k}` : x)).join('/');
      out.push(v.href);
    }
  });
  for (const key of ['version', 'v', 'api_version', 'apiVersion']) {
    const val = u.searchParams.get(key);
    if (!val || !/^\d{1,2}$/.test(val)) continue;
    for (const k of [Number(val) + 1, Number(val) + 2, Number(val) - 1]) {
      if (k < 1) continue;
      const v = new URL(url); v.searchParams.set(key, String(k)); out.push(v.href);
    }
  }
  return [...new Set(out)].filter((x) => x !== url);
}

/**
 * Links in the organizer's own scripts (the `<script src>` files on its page, same origin only, at
 * most MAX_SCRIPTS, robots.txt obeyed): where a page's code keeps the endpoints it calls.
 * `rules` is the site's robots.txt text ('' when it has none).
 */
export async function scriptLinks(html, page, { fetch, rules = '' }) {
  const home = new URL(page);
  const srcs = [...String(html).matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)]
    .map((m) => { try { return new URL(m[1].replace(/&amp;/g, '&'), page); } catch { return null; } })
    .filter((u) => u && u.origin === home.origin && robotsAllows(rules, u.pathname + u.search));
  const out = [];
  for (const u of srcs.slice(0, MAX_SCRIPTS)) {
    const p = await probe(u.href, fetch);
    if (p.status === 200) out.push(...pageLinks(p.text, u.href));
  }
  return [...new Set(out)];
}

/**
 * Candidate new endpoints for a moved API at `base`, best first: versions either side, the
 * adapter's known endpoints, then API-looking addresses on the organizer's page and scripts that
 * end like the old one (".../events", ".../schedule").
 */
export function apiCandidates(base, { links = [], known = [] } = {}) {
  const b = new URL(base);
  const tail = segments(b).at(-1) ?? '';
  const pool = [...versionBumps(base), ...known];
  for (const l of links) {
    let u; try { u = new URL(l); } catch { continue; }
    if (ASSET.test(u.pathname) || l === base) continue;
    if (/(^|\/)(api|v\d+|graphql|wp-json)(\/|$)/i.test(u.pathname) || /(^|\.)api\./i.test(u.hostname)) {
      if (!tail || segments(u).at(-1) === tail) { u.search = ''; pool.push(u.href); }
    }
  }
  return [...new Set(pool)].filter((x) => x !== base).slice(0, MAX_API_CANDIDATES);
}

/** The source's options with `dead` swapped for `url`, narrowed to the list item that held it (so a trial reads one feed, not all). */
export function swapUrl(options, dead, url) {
  const has = (v) => JSON.stringify(v).includes(JSON.stringify(dead));
  const walk = (v) => {
    if (v === dead) return url;
    if (Array.isArray(v)) { const hit = v.filter(has); return (hit.length ? hit : v).map(walk); }
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(options);
}

const key = (s) => `${s.date ?? (s.days ?? []).join(',')}|${s.start ?? ''}|${norm(s.venue)}`;
/** How much of a candidate's read is the last good read: { matched, total, share, ok }. */
export function matchReport(found, lastGood) {
  const had = new Set(lastGood.map(key));
  const total = found.length;
  const matched = found.filter((s) => had.has(key(s))).length;
  const need = Math.min(MIN_MATCHES, lastGood.length);
  const share = total ? Math.round((matched / total) * 100) / 100 : 0;
  return { matched, total, share, ok: total > 0 && matched >= need && share >= MATCH_SHARE };
}

/** Run the source's reader on each candidate (`optionsFor(url)` its options there); { tried, passed }. */
async function trial(source, list, optionsFor, { fetch, lastGood, ref }) {
  const tried = [], passed = [];
  for (const url of list) {
    let report;
    try {
      const r = await source.adapter.scrape({ browser: null, ref, options: optionsFor(url), timezone: source.timezone, fetch });
      report = matchReport(r.sessions ?? [], lastGood);
    } catch (e) {
      report = { matched: 0, total: 0, share: 0, ok: false, error: e?.message ?? String(e) };
    }
    tried.push({ url, ...report });
    if (report.ok) passed.push({ url, report });
  }
  return { tried, passed };
}

/** One passing candidate is a fix; several, or none, a flag. */
function verdict(dead, { tried, passed }, extra = {}, where = 'its sign-up page') {
  if (passed.length === 1) return { status: 'fix', dead, url: passed[0].url, report: passed[0].report, tried, ...extra };
  if (passed.length > 1) return { status: 'flag', dead, tried, reason: `${passed.length} new addresses on ${where} read the same schedule (${passed.map((p) => p.url).join(', ')}), so it needs a person to pick` };
  return { status: 'flag', dead, tried, reason: tried.length ? `none of the ${tried.length} addresses tried from ${where} read the same schedule` : `${where} has no link that could be the new address` };
}

/** The organizer's page, if robots.txt lets it be read: { page, text, rules } or { reason }. */
async function readSite(page, fetch) {
  const origin = new URL(page).origin;
  const robots = await probe(`${origin}/robots.txt`, fetch);
  const rules = robots.status === 200 ? robots.text : '';
  if (!robotsAllows(rules, new URL(page).pathname + new URL(page).search)) return { reason: `${new URL(page).hostname} asks not to be read automatically, so its sign-up page wasn't checked` };
  const read = await probe(page, fetch);
  if (read.status !== 200) return { reason: `its sign-up page answered ${read.status || read.error}` };
  return { page, text: read.text, rules };
}

/**
 * Look for where one source's schedule went, or why it stopped reading. `source` is a resolved
 * source (lib/registry.js), `lastGood` its upcoming sessions from the last good read, `ref` today
 * in its zone. Returns { status, ... }:
 *   'fix'    { dead, url, report, option? }  one new address reads the same schedule: propose it
 *                                            (`option`: set that adapter option to `url`)
 *   'flag'   { dead?, reason, tried }        something moved but no single new address was found
 *   'reader' { error, form, missing, responses }  every address answers, but the reader can't
 *                                            read the answer: a format change (diagnose())
 *   'fine'   { reason }                     nothing moved or broke: an outage, a block, a quiet source
 */
export async function recover(source, { fetch, lastGood, ref, regionConfig = null, ig = null, searchUrls = [] }) {
  const options = source.options ?? {};
  const api = source.adapter?.api;
  // An adapter's endpoint option is checked by its own probe below, not as a page address.
  const urls = endpointUrls(api ? { ...options, [api.option]: undefined } : options);
  const dead = await deadEndpoints(urls, fetch);
  if (dead.length) return followAddress(source, dead, { fetch, lastGood, ref, regionConfig, ig, searchUrls });
  if (api) {
    const at = options[api.option] ?? api.base;
    const probeUrl = api.probe(options, ref, source.timezone);
    const p = await probe(probeUrl, fetch);
    if (p.status && looksMoved(probeUrl, p)) return followApi(source, { url: at, status: p.status, ...(p.finalUrl !== probeUrl ? { finalUrl: p.finalUrl } : {}) }, { fetch, lastGood, ref });
  }
  const d = await diagnose(source, { fetch, lastGood, ref });
  if (d.status === 'fine' && !urls.length && !api) return { status: 'flag', reason: 'its address is in the adapter, not in its config, so only a code change can follow it' };
  return d;
}

async function followAddress(source, dead, { fetch, lastGood, ref, regionConfig, ig, searchUrls }) {
  const d = dead[0];
  // Nothing on its own page reads the same schedule: has it moved to another platform? (lib/moved-platform.js)
  const elsewhere = async (flag, links = []) => {
    if (!regionConfig) return flag;
    const home = await findNewHome(source, { dead: d.url, links, fetch, probe, lastGood, ref, regionConfig, ig, searchUrls, matchReport });
    const tried = [...(flag.tried ?? []), ...home.tried];
    return home.status === 'fix' ? { ...home, dead, tried } : { ...flag, tried, reason: `${flag.reason}; and ${home.reason}`, searchable: !searchUrls.length };
  };
  const page = isUrl(source.site) && source.site !== d.url ? source.site : d.finalUrl && segments(new URL(d.finalUrl)).length ? d.finalUrl : null;
  if (!page) return elsewhere({ status: 'flag', dead, reason: `${d.url} answered ${d.status}, and its config has no sign-up page (\`site\`) to look for the new address on` });
  const site = await readSite(page, fetch);
  if (site.reason) return elsewhere({ status: 'flag', dead, reason: site.reason.startsWith('its sign-up') ? `${d.url} answered ${d.status}, and ${site.reason}` : site.reason });
  const links = pageLinks(site.text, page);
  const list = candidates(d.url, links, { finalUrl: d.finalUrl });
  const out = verdict(dead, await trial(source, list, (url) => swapUrl(source.options, d.url, url), { fetch, lastGood, ref }));
  // Two that pass is a person's call; none, and the organizer may have moved platforms.
  return out.status === 'flag' && !out.tried.some((t) => t.ok) ? elsewhere(out, links) : out;
}

/** An API endpoint (in the adapter, or its option) that answers 404/410 or is sent elsewhere. */
async function followApi(source, d, { fetch, lastGood, ref }) {
  const api = source.adapter.api;
  let links = [];
  if (isUrl(source.site)) {
    const site = await readSite(source.site, fetch);
    if (site.text) links = [...pageLinks(site.text, site.page), ...await scriptLinks(site.text, site.page, { fetch, rules: site.rules })];
  }
  const list = apiCandidates(d.url, { links, known: api.known ?? [] });
  const optionsFor = (url) => ({ ...source.options, [api.option]: url });
  return verdict([d], await trial(source, list, optionsFor, { fetch, lastGood, ref }), { option: api.option }, `its API's other versions${links.length ? ' and its sign-up page' : ''}`);
}

/**
 * What a source's answers are, judged from the bodies a reader got (2xx only):
 *   'malformed'  JSON that doesn't parse
 *   'content'    records: a non-empty list in JSON, an event in a calendar
 *   'page'       some other page with text (whether it lists anything can't be told from here)
 *   'empty'      nothing: empty lists, a calendar with no events, an empty body
 */
export function answerForm(responses = []) {
  const forms = responses.filter((r) => r.status >= 200 && r.status < 300).map((r) => {
    const t = String(r.text ?? '').trim();
    if (!t) return 'empty';
    if (/json/.test(r.contentType ?? '') || /^[[{]/.test(t)) {
      let v;
      try { v = JSON.parse(t); } catch { return 'malformed'; }
      const hasItems = (x, depth = 0) => depth < 4 && x && typeof x === 'object' && (Array.isArray(x) ? x.length > 0 : Object.values(x).some((y) => hasItems(y, depth + 1)));
      return hasItems(v) ? 'content' : 'empty';
    }
    if (/^BEGIN:VCALENDAR/.test(t)) return /BEGIN:VEVENT/.test(t) ? 'content' : 'empty';
    return 'page';
  });
  for (const f of ['malformed', 'content', 'page']) if (forms.includes(f)) return f;
  return forms.length ? 'empty' : 'none';
}

/** Keys the adapter reads (`reads`) that appear nowhere in the JSON it got: the schema changed. */
export function missingReads(reads = [], responses = []) {
  const paths = new Set();
  for (const r of responses) { try { for (const p of shapeOf(JSON.parse(r.text))) paths.add(p.replace(/\[\]/g, '')); } catch { /* not JSON */ } }
  if (!paths.size) return [];
  const has = (k) => [...paths].some((p) => p === k || p.endsWith(`.${k}`));
  return reads.map((k) => k.replace(/\[\]/g, '')).filter((k) => !has(k));
}

/**
 * Every address answers: did the reader break? Reads the source once more, keeping what it got.
 * A reader break is a parse or schema error, or nothing read from an answer that is well-formed
 * and not empty. Outages (5xx, timeouts), blocks (4xx) and genuinely empty answers are 'fine'.
 */
export async function diagnose(source, { fetch, lastGood, ref }) {
  const responses = [];
  const keep = async (input, init) => {
    const res = await fetch(input, init);
    const text = await res.text();
    const url = typeof input === 'string' ? input : input.url ?? String(input);
    responses.push({ url, method: (init?.method || 'GET').toUpperCase(), status: res.status, contentType: res.headers?.get?.('content-type') ?? 'text/plain', text, ...(res.url && res.url !== url ? { finalUrl: res.url } : {}) });
    return { ok: res.ok, status: res.status, url: res.url || url, headers: res.headers, redirected: res.redirected, text: async () => text, json: async () => JSON.parse(text), clone() { return this; } };
  };
  let sessions = null, error = null;
  try { sessions = (await source.adapter.scrape({ browser: null, ref, options: source.options ?? {}, timezone: source.timezone, fetch: keep })).sessions ?? []; }
  catch (e) { error = e?.message ?? String(e); }
  if (error && BLOCKED.test(error)) return { status: 'fine', reason: `the site serves automated visitors an empty page: blocked, not a format change (${error.slice(0, 80)})` };
  if (error && OUTAGE.test(error)) return { status: 'fine', reason: `an outage (${error.slice(0, 80)})` };
  const refused = responses.find((r) => r.status >= 400);
  if (refused) return { status: 'fine', reason: `${refused.url} answered ${refused.status}: blocked or down, not a format change` };
  if (sessions?.length) return { status: 'fine', reason: `it reads ${sessions.length} sessions again` };
  const form = answerForm(responses);
  const missing = form === 'content' ? missingReads(source.adapter.reads, responses) : [];
  const broke = form === 'malformed' || form === 'content' || (form === 'page' && error);
  if (!broke) return { status: 'fine', reason: form === 'empty' ? 'it answers with an empty schedule (cancellations or a quiet spell), not a format change' : 'its page answers but lists nothing the reader finds, and a quiet page can\'t be told from a changed one' };
  return {
    status: 'reader', form, missing, responses, lastGood,
    error: error ?? `read no sessions from a ${form === 'content' ? 'non-empty' : form} answer`,
    reason: `every address answers, but the reader ${error ? `fails: ${error.slice(0, 120)}` : 'finds nothing in it'}${missing.length ? ` (the answer no longer has ${missing.map((k) => `\`${k}\``).join(', ')})` : ''}`,
  };
}

/** The region's sources.json text with source `id` changed by `edit(source)`, keeping the file's layout. */
function editSource(text, id, edit) {
  const cfg = JSON.parse(text);
  const src = (cfg.sources ?? []).find((s) => s.id === id);
  if (!src) throw new RangeError(`no source "${id}" in this file`);
  const before = JSON.stringify(src, null, 2);
  const changed = edit(src);
  const after = JSON.stringify(changed, null, 2);
  // Keep the file's own layout: swap the one source's block when it's written the standard way.
  const indent = (s) => s.split('\n').map((l, i) => (i ? `    ${l}` : l)).join('\n');
  if (text.split(indent(before)).length === 2) return text.replace(indent(before), indent(after));
  cfg.sources = cfg.sources.map((s) => (s.id === id ? changed : s));
  return `${JSON.stringify(cfg, null, 2)}\n`;
}

/** The region's sources.json text with `dead` replaced by `url` inside source `id` only. */
export function applyFix(text, id, dead, url) {
  if (!/^https:\/\//.test(url)) throw new RangeError('the new address must be https');
  const swap = (v) => (v === dead ? url : Array.isArray(v) ? v.map(swap) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x)])) : v);
  return editSource(text, id, (src) => {
    if (!JSON.stringify(src).includes(JSON.stringify(dead))) throw new RangeError(`source "${id}" doesn't read ${dead}`);
    return swap(src);
  });
}

/** The region's sources.json text with source `id`'s adapter option `key` (its API endpoint) set to `url`. */
export function applyOption(text, id, key, url) {
  if (!/^https:\/\//.test(url)) throw new RangeError('the new address must be https');
  if (!/^[a-z][A-Za-z0-9]{0,30}$/.test(key)) throw new RangeError(`not an option name: ${key}`);
  return editSource(text, id, (src) => ({ ...src, options: { ...(src.options ?? {}), [key]: url } }));
}

/** Whether a source was already checked for these dead addresses recently (memory: data/moved.json). */
export function triedRecently(memory, id, deadUrls, now) {
  const m = memory?.[id];
  if (!m?.at || now - Date.parse(m.at) > RETRY_HOURS * 3_600_000) return false;
  return JSON.stringify([...(m.dead ?? [])].sort()) === JSON.stringify([...deadUrls].sort()) || !deadUrls.length;
}

/** The issue / pull request text for one outcome. */
export function describe(source, outcome, { prUrl } = {}) {
  const name = source.name ?? source.id;
  const d = outcome.dead?.[0];
  if (outcome.status === 'reader') {
    const lines = [
      `**${name}** (\`${source.id}\`) still answers, but its reader can't read the answer any more: ${outcome.reason}. Its last good sessions are still shown, marked "Couldn't recheck".`, '',
      `- What the reader said: ${outcome.error}`,
      `- The answer: ${{ malformed: "JSON that doesn't parse", content: 'well-formed and not empty', page: 'a page with text', empty: 'empty', none: 'no request made' }[outcome.form] ?? outcome.form}`,
      ...(outcome.missing?.length ? [`- Keys the reader uses that are gone: ${outcome.missing.map((k) => `\`${k}\``).join(', ')}`] : []),
      `- The last good read had ${outcome.lastGood?.length ?? 0} sessions coming up.`,
    ];
    return `${lines.join('\n')}\n`;
  }
  const what = outcome.option ? `its API at ${d?.url}` : d?.url;
  const head = d ? `**${name}** (\`${source.id}\`) stopped answering at ${what} (${d.status}${d.finalUrl ? `, sent to ${d.finalUrl}` : ''}). Its last good sessions are still shown, marked "Couldn't recheck".` : `**${name}** (\`${source.id}\`) is failing.`;
  const lines = [head, ''];
  if (outcome.status === 'fix') {
    const KIND = { reclub: 'Reclub', meetup: 'Meetup', sweatpals: 'Sweatpals' };
    lines.push(outcome.home
      ? `It moved to ${KIND[outcome.home.kind]}: ${outcome.url} lists the same schedule (${outcome.report.matched} of ${outcome.report.total} sessions match the last good read). The fix reads it there instead.`
      : outcome.option
      ? `Its API now answers at ${outcome.url}, which lists the same schedule (${outcome.report.matched} of ${outcome.report.total} sessions match the last good read). The fix sets \`options.${outcome.option}\`.`
      : `Its sign-up page now points to ${outcome.url}, which lists the same schedule (${outcome.report.matched} of ${outcome.report.total} sessions match the last good read).`);
    if (prUrl) lines.push('', `A fix is waiting: ${prUrl}`);
  } else {
    lines.push(`No new address was proposed: ${outcome.reason}.`);
  }
  if (outcome.tried?.length) {
    lines.push('', '| Tried | Matched | Of |', '| --- | ---: | ---: |', ...outcome.tried.map((t) => `| ${t.url} | ${t.matched} | ${t.total}${t.error ? ` (${t.error.slice(0, 60)})` : ''} |`));
  }
  return `${lines.join('\n')}\n`;
}
