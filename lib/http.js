// Plain HTTP for adapters that read a public API or server-rendered page (no browser).
import { backoffUntil, crawlDelayMs, hostRule, noteOutcome, tally } from './crawl.js';
import { afterRead, conditionalHeaders, isDue, unpack } from './revisit.js';

export const USER_AGENT = 'Mozilla/5.0 (compatible; Schelagg/0.4; +https://github.com/bryanw121/skelly)';

// Politeness across sources (#52): requests to one host go one at a time, at least
// SCHELAGG_HOST_GAP_MS apart (the scrape workflow sets it; 0 in tests and local runs), however
// many regions and sources share that host. Different hosts run in parallel. With a crawl
// session (startCrawl, #231), a host's own gap in config/hosts.json applies when it's longer, a
// host in backoff is skipped, and a host gets at most its `perRun` requests.
const hostQueues = new Map(); // host -> promise of the last request's turn
const envGap = () => Math.max(0, Number(process.env.SCHELAGG_HOST_GAP_MS) || 0);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const blank = () => ({ on: false, config: {}, health: {}, stats: {}, used: new Map(), clock: Date.now, pages: {}, robots: {} });
const session = blank();
// In a crawl session the gap is the longest of the scrape's own, the host's in config/hosts.json and
// the Crawl-delay its robots.txt asks for (#231; read once a day per host, kept in robots-delays.json).
const hostGap = (host) => (envGap() && session.on ? Math.max(envGap(), hostRule(session.config, host).gapMs, session.robots[host]?.delayMs ?? 0) : envGap());
const ROBOTS_TTL_MS = 864e5;

/** A request not sent: its host asked us to slow down (backoff), or this run's requests to it are spent. */
export class HostSkipped extends Error {
  constructor(message) { super(message); this.name = 'HostSkipped'; }
}

/**
 * Start a crawl session (the scrape and events scripts, through lib/crawl-run.js): `config` is
 * config/hosts.json, `health` the last run's host-health.json. Until then, requests behave as before.
 */
export function startCrawl({ config = {}, health = {}, clock = Date.now, pages = {}, robots = {} } = {}) {
  Object.assign(session, { ...blank(), on: true, config, health: { ...health }, clock, pages: { ...pages }, robots: { ...robots } });
}
/** End the session: the hosts' health, this run's per-host stats, the kept pages and the robots delays to save. */
export function endCrawl() {
  const out = { health: session.health, stats: session.stats, pages: session.pages, robots: session.robots };
  Object.assign(session, blank());
  return out;
}

/** A host's Crawl-delay, read from its robots.txt once a day in a session (only when the scrape spaces requests at all). */
async function learnDelay(host, f) {
  if (!session.on || !envGap() || !host) return;
  const known = session.robots[host];
  if (known && session.clock() - Date.parse(known.at) < ROBOTS_TTL_MS) return;
  session.robots[host] = { delayMs: known?.delayMs ?? 0, at: new Date(session.clock()).toISOString() }; // once, even if it fails
  try {
    const res = await f(`https://${host}/robots.txt`, { headers: { 'user-agent': USER_AGENT }, redirect: 'follow', signal: AbortSignal.timeout(10000) });
    if (res.ok) session.robots[host].delayMs = crawlDelayMs(await res.text());
  } catch { /* no rules read: the host's own gap stands */ }
}

/** Run `task` when it's this host's turn. Exported for the manual-page watcher and tests. */
export function onHost(url, task) {
  let host = '';
  try { host = new URL(url).hostname; } catch { return task(); }
  const prev = hostQueues.get(host) ?? Promise.resolve();
  const turn = prev.then(task);
  // The next request to this host waits for this one to settle, plus the gap.
  hostQueues.set(host, turn.catch(() => {}).then(() => pause(hostGap(host))));
  return turn;
}

/** Before a request in a session: throw HostSkipped when the host is backing off or spent. */
function admit(host) {
  if (!session.on || !host) return;
  const until = backoffUntil(session.health, host, session.clock());
  const rule = hostRule(session.config, host);
  const used = session.used.get(host) ?? 0;
  const why = until ? `${host} asked us to slow down; next try after ${until}` : used >= rule.perRun ? `${host}: this run's ${rule.perRun} requests are spent` : null;
  if (why) { tally(session.stats, host, { skipped: true }); throw new HostSkipped(why); }
  session.used.set(host, used + 1);
}
/** After a request in a session: count it, and note whether the host wants us to slow down. */
function settle(host, outcome, started) {
  if (!session.on || !host) return;
  tally(session.stats, host, { ...outcome, ms: session.clock() - started });
  session.health = noteOutcome(session.health, host, outcome, session.clock());
}

/** Redirects followed before giving up, as browsers and fetch do. */
export const MAX_REDIRECTS = 20;

/**
 * Fetch, following redirects ourselves and keeping the cookies they set, as a browser does. Some
 * sites set a cookie on the first answer and redirect to themselves until it comes back: fetch's
 * own redirect: 'follow' drops it, so it looped until "redirect count exceeded" (LeagueApps,
 * Volleyball Austin's open plays, Dec 2026). The cookies live for this one request only.
 */
export async function followRedirects(f, url, { headers = {}, signal } = {}) {
  const jar = new Map();
  let target = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await f(target, { headers: cookie ? { ...headers, cookie } : headers, redirect: 'manual', signal });
    const head = typeof res.headers?.get === 'function' ? res.headers : null;
    const location = res.status >= 300 && res.status < 400 ? head?.get('location') : null;
    if (!location) return res;
    const set = head.getSetCookie?.() ?? [head.get('set-cookie')].filter(Boolean);
    for (const c of set) { const [pair] = c.split(';'); const i = pair.indexOf('='); if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim()); }
    target = new URL(location, target).href;
  }
  throw new TypeError('fetch failed', { cause: new Error('redirect count exceeded') });
}

/**
 * GET a URL and return { status, ok, text, headers }. `fetch` can be swapped in tests; `signal`
 * lets a caller (the live check API) cut the request short; otherwise `timeoutMs` applies.
 * Requests to the same host are queued (onHost).
 */
export async function get(url, { fetch: f = globalThis.fetch, signal, timeoutMs = 30000, headers = {}, revisit = false } = {}) {
  let host = '';
  try { host = new URL(url).hostname; } catch { /* the fetch says what's wrong */ }
  // A listing page read with { revisit: true } in a session (#231): answered from the kept copy until it's due.
  const kept = revisit && session.on ? session.pages[url] : null;
  if (kept && !isDue(kept, session.clock())) {
    kept.usedAt = new Date(session.clock()).toISOString();
    tally(session.stats, host, { cached: true });
    return { status: 200, ok: true, text: unpack(kept.body), headers: {}, cached: true };
  }
  await learnDelay(host, f);
  return onHost(url, async () => {
    admit(host);
    const started = session.clock();
    const timeout = AbortSignal.timeout(timeoutMs);
    let res;
    try {
      res = await followRedirects(f, url, {
        headers: { 'user-agent': USER_AGENT, ...(kept ? conditionalHeaders(kept) : {}), ...headers },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (e) {
      settle(host, { ok: false, error: e?.name === 'TimeoutError' ? 'timeout' : e?.message }, started);
      throw e;
    }
    const head = typeof res.headers?.get === 'function' ? res.headers : null;
    const notModified = res.status === 304 && !!kept;
    settle(host, { status: res.status, ok: res.ok || notModified, retryAfter: head?.get('retry-after') ?? null, notModified }, started);
    const text = notModified ? unpack(kept.body) : await res.text();
    const out = { status: notModified ? 200 : res.status, ok: res.ok || notModified, text, headers: head && typeof head.entries === 'function' ? Object.fromEntries(head.entries()) : {}, ...(notModified ? { notModified: true } : {}) };
    if (revisit && session.on && (out.ok)) {
      const entry = afterRead(kept, { status: notModified ? 304 : 200, text, headers: out.headers }, { rule: hostRule(session.config, host), now: session.clock() });
      if (entry) session.pages[url] = entry; else delete session.pages[url];
    }
    return out;
  });
}
