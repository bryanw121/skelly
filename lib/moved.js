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
//                       one inside that one source.
//
// Everything that reads the network takes `fetch`, so tests replay recordings
// (test/cassettes/moved/*) and the live callers (scripts/find-moved.mjs, the canary) pass their own.
import { robotsAllows } from './robots.js';
import { onHost, USER_AGENT } from './http.js';

/** Share of a candidate's sessions that must be ones the last good read had. */
export const MATCH_SHARE = 0.6;
/** ...and at least this many of them (fewer when the last good read had fewer). */
export const MIN_MATCHES = 2;
/** Addresses checked per source, and candidate addresses tried per dead one. */
export const MAX_ENDPOINTS = 6;
export const MAX_CANDIDATES = 4;
/** A source is looked at again for the same dead addresses only after this long. */
export const RETRY_HOURS = 24;

const OUTAGE = /\bHTTP 5\d\d\b|\b5\d\d\b|timeout|timed out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|fetch failed|no browser|aborted|slow down|requests are spent|budget/i;
const ASSET = /\.(?:css|js|mjs|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|mp4|pdf)(?:$|\?)/i;
const isUrl = (v) => typeof v === 'string' && /^https?:\/\//i.test(v);
const norm = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '');
const segments = (u) => u.pathname.split('/').filter(Boolean);
const tokens = (u) => new Set(`${u.hostname} ${u.pathname} ${[...u.searchParams.keys()].join(' ')}`.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1));

/** Every address in a source's options, in order (skipping `_doc`-style notes and `discover`). */
export function endpointUrls(options, out = []) {
  if (isUrl(options)) { if (!out.includes(options)) out.push(options); return out; }
  if (Array.isArray(options)) { for (const x of options) endpointUrls(x, out); return out; }
  if (options && typeof options === 'object') {
    for (const [k, v] of Object.entries(options)) if (!k.startsWith('_') && k !== 'discover') endpointUrls(v, out);
  }
  return out;
}

/** A source's sessions from the last run that are still coming up (`ref` = today, YYYY-MM-DD). */
export const upcoming = (sessions, sourceId, ref) => (sessions ?? []).filter((s) => s.sourceId === sourceId && (!s.date || s.date >= ref));

/**
 * Sources worth checking for a move: this run failed with an error that isn't an outage, and the
 * last good read still has sessions coming up. `results` are schedule.json's per-source results.
 */
export function suspects({ results = [], sessions = [], ref }) {
  const out = [];
  for (const r of results) {
    if (r.ok !== false || OUTAGE.test(String(r.error ?? ''))) continue;
    const lastGood = upcoming(sessions, r.id, ref);
    if (lastGood.length) out.push({ id: r.id, error: r.error, lastGood });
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
  for (const link of links) {
    consider(link);
    consider(graft(dead, link), 1);
  }
  return [...pool].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, MAX_CANDIDATES).map(([u]) => u);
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

/**
 * Look for where one source's schedule went. `source` is a resolved source (lib/registry.js),
 * `lastGood` its upcoming sessions from the last good read, `ref` today in its zone.
 * Returns { status, ... }:
 *   'fix'   { dead, url, report }   one new address reads the same schedule: propose it
 *   'flag'  { dead?, reason, tried } something moved but no single new address was found
 *   'fine'  { reason }               no configured address looks moved (an outage or a format change)
 */
export async function recover(source, { fetch, lastGood, ref }) {
  const urls = endpointUrls(source.options ?? {});
  if (!urls.length) return { status: 'flag', reason: 'its address is in the adapter, not in its config, so only a code change can follow it' };
  const dead = await deadEndpoints(urls, fetch);
  if (!dead.length) return { status: 'fine', reason: 'every configured address still answers' };
  const d = dead[0];
  const page = isUrl(source.site) && source.site !== d.url ? source.site : d.finalUrl && segments(new URL(d.finalUrl)).length ? d.finalUrl : null;
  if (!page) return { status: 'flag', dead, reason: `${d.url} answered ${d.status}, and its config has no sign-up page (\`site\`) to look for the new address on` };
  const origin = new URL(page).origin;
  const robots = await probe(`${origin}/robots.txt`, fetch);
  if (robots.status === 200 && !robotsAllows(robots.text, new URL(page).pathname + new URL(page).search)) {
    return { status: 'flag', dead, reason: `${new URL(page).hostname} asks not to be read automatically, so its sign-up page wasn't checked` };
  }
  const read = await probe(page, fetch);
  if (read.status !== 200) return { status: 'flag', dead, reason: `${d.url} answered ${d.status}, and its sign-up page answered ${read.status || read.error}` };
  const tried = [];
  const passed = [];
  for (const url of candidates(d.url, pageLinks(read.text, page), { finalUrl: d.finalUrl })) {
    let report;
    try {
      const r = await source.adapter.scrape({ browser: null, ref, options: swapUrl(source.options, d.url, url), timezone: source.timezone, fetch });
      report = matchReport(r.sessions ?? [], lastGood);
    } catch (e) {
      report = { matched: 0, total: 0, share: 0, ok: false, error: e?.message ?? String(e) };
    }
    tried.push({ url, ...report });
    if (report.ok) passed.push({ url, report });
  }
  if (passed.length === 1) return { status: 'fix', dead, url: passed[0].url, report: passed[0].report, tried };
  if (passed.length > 1) return { status: 'flag', dead, tried, reason: `${passed.length} new addresses on its sign-up page read the same schedule (${passed.map((p) => p.url).join(', ')}), so it needs a person to pick` };
  return { status: 'flag', dead, tried, reason: tried.length ? `none of the ${tried.length} links on its sign-up page read the same schedule` : 'its sign-up page has no link that could be the new address' };
}

/** The region's sources.json text with `dead` replaced by `url` inside source `id` only. */
export function applyFix(text, id, dead, url) {
  const cfg = JSON.parse(text);
  const src = (cfg.sources ?? []).find((s) => s.id === id);
  if (!src) throw new RangeError(`no source "${id}" in this file`);
  if (!JSON.stringify(src).includes(JSON.stringify(dead))) throw new RangeError(`source "${id}" doesn't read ${dead}`);
  if (!/^https:\/\//.test(url)) throw new RangeError('the new address must be https');
  const swap = (v) => (v === dead ? url : Array.isArray(v) ? v.map(swap) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x)])) : v);
  const before = JSON.stringify(src, null, 2);
  const after = JSON.stringify(swap(src), null, 2);
  // Keep the file's own layout: swap the one source's block when it's written the standard way.
  const indent = (s) => s.split('\n').map((l, i) => (i ? `    ${l}` : l)).join('\n');
  if (text.split(indent(before)).length === 2) return text.replace(indent(before), indent(after));
  cfg.sources = cfg.sources.map((s) => (s.id === id ? swap(s) : s));
  return `${JSON.stringify(cfg, null, 2)}\n`;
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
  const head = d ? `**${name}** (\`${source.id}\`) stopped answering at ${d.url} (${d.status}${d.finalUrl ? `, sent to ${d.finalUrl}` : ''}). Its last good sessions are still shown, marked "Couldn't recheck".` : `**${name}** (\`${source.id}\`) is failing.`;
  const lines = [head, ''];
  if (outcome.status === 'fix') {
    lines.push(`Its sign-up page now points to ${outcome.url}, which lists the same schedule (${outcome.report.matched} of ${outcome.report.total} sessions match the last good read).`);
    if (prUrl) lines.push('', `A fix is waiting: ${prUrl}`);
  } else {
    lines.push(`No new address was proposed: ${outcome.reason}.`);
  }
  if (outcome.tried?.length) {
    lines.push('', '| Tried | Matched | Of |', '| --- | ---: | ---: |', ...outcome.tried.map((t) => `| ${t.url} | ${t.matched} | ${t.total}${t.error ? ` (${t.error.slice(0, 60)})` : ''} |`));
  }
  return `${lines.join('\n')}\n`;
}
