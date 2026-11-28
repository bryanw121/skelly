// Plain HTTP for adapters that read a public API or server-rendered page (no browser).
import { backoffUntil, hostRule, noteOutcome, tally } from './crawl.js';

export const USER_AGENT = 'Mozilla/5.0 (compatible; Schelagg/0.4; +https://github.com/bryanw121/skelly)';

// Politeness across sources (#52): requests to one host go one at a time, at least
// SCHELAGG_HOST_GAP_MS apart (the scrape workflow sets it; 0 in tests and local runs), however
// many regions and sources share that host. Different hosts run in parallel. With a crawl
// session (startCrawl, #231), a host's own gap in config/hosts.json applies when it's longer, a
// host in backoff is skipped, and a host gets at most its `perRun` requests.
const hostQueues = new Map(); // host -> promise of the last request's turn
const envGap = () => Math.max(0, Number(process.env.SCHELAGG_HOST_GAP_MS) || 0);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const session = { on: false, config: {}, health: {}, stats: {}, used: new Map(), clock: Date.now };
const hostGap = (host) => (envGap() && session.on ? Math.max(envGap(), hostRule(session.config, host).gapMs) : envGap());

/** A request not sent: its host asked us to slow down (backoff), or this run's requests to it are spent. */
export class HostSkipped extends Error {
  constructor(message) { super(message); this.name = 'HostSkipped'; }
}

/**
 * Start a crawl session (the scrape and events scripts, through lib/crawl-run.js): `config` is
 * config/hosts.json, `health` the last run's host-health.json. Until then, requests behave as before.
 */
export function startCrawl({ config = {}, health = {}, clock = Date.now } = {}) {
  Object.assign(session, { on: true, config, health: { ...health }, stats: {}, used: new Map(), clock });
}
/** End the session: the hosts' health to save, and this run's per-host stats. */
export function endCrawl() {
  const out = { health: session.health, stats: session.stats };
  Object.assign(session, { on: false, config: {}, health: {}, stats: {}, used: new Map(), clock: Date.now });
  return out;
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

/**
 * GET a URL and return { status, ok, text, headers }. `fetch` can be swapped in tests; `signal`
 * lets a caller (the live check API) cut the request short; otherwise `timeoutMs` applies.
 * Requests to the same host are queued (onHost).
 */
export async function get(url, { fetch: f = globalThis.fetch, signal, timeoutMs = 30000, headers = {} } = {}) {
  let host = '';
  try { host = new URL(url).hostname; } catch { /* the fetch says what's wrong */ }
  return onHost(url, async () => {
    admit(host);
    const started = session.clock();
    const timeout = AbortSignal.timeout(timeoutMs);
    let res;
    try {
      res = await f(url, {
        headers: { 'user-agent': USER_AGENT, ...headers },
        redirect: 'follow',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (e) {
      settle(host, { ok: false, error: e?.name === 'TimeoutError' ? 'timeout' : e?.message }, started);
      throw e;
    }
    const head = typeof res.headers?.get === 'function' ? res.headers : null;
    settle(host, { status: res.status, ok: res.ok, retryAfter: head?.get('retry-after') ?? null }, started);
    return { status: res.status, ok: res.ok, text: await res.text(), headers: head && typeof head.entries === 'function' ? Object.fromEntries(head.entries()) : {} };
  });
}
