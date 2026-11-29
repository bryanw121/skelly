// Politeness per site (#231, steps 1 and 5): how far apart and how many requests one host gets in a
// run (config/hosts.json), and what it told us last time. A 429 or 503, a Retry-After, or a timeout
// puts the host in backoff (public/data/host-health.json): it's skipped whole until then, and its
// sources keep their last good answer, as for any failed read. Pure; lib/http.js applies it.

export const HOST_DEFAULTS = { gapMs: 1000, perRun: 150 };
/** Waits after the 1st, 2nd, 3rd and later strikes in a row, when the host didn't say how long. */
export const BACKOFF_MS = [30 * 60e3, 2 * 3600e3, 8 * 3600e3, 24 * 3600e3];
const MAX_RETRY_AFTER_MS = 2 * 864e5;

/** The rules for `host`: its own entry in config/hosts.json, or a parent domain's ("allevents.in" for "www.allevents.in"), over the defaults. */
export function hostRule(config, host) {
  const hosts = config?.hosts ?? {};
  let h = String(host ?? '').toLowerCase();
  while (h) {
    if (hosts[h]) return { ...HOST_DEFAULTS, ...(config?.defaults ?? {}), ...hosts[h] };
    const dot = h.indexOf('.');
    if (dot < 0) break;
    h = h.slice(dot + 1);
  }
  return { ...HOST_DEFAULTS, ...(config?.defaults ?? {}) };
}

/** Retry-After (seconds, or an HTTP date) as milliseconds from `now`, capped at two days; null when absent or unreadable. */
export function retryAfterMs(value, now) {
  if (value == null || value === '') return null;
  const s = String(value).trim();
  const ms = /^\d+$/.test(s) ? Number(s) * 1000 : Date.parse(s) - now;
  return Number.isFinite(ms) ? Math.max(0, Math.min(ms, MAX_RETRY_AFTER_MS)) : null;
}

/** Whether a request's outcome says the host wants us to slow down: 429, 503, or a timeout. */
export const isStrike = ({ status, error }) => status === 429 || status === 503 || /timeout|timed out|aborted/i.test(String(error ?? ''));

/**
 * The host's record after one request: a strike adds to its count and sets `notBefore` (its
 * Retry-After, else 30 min, 2 h, 8 h, then 24 h); any answer that isn't a strike clears it.
 * Returns a new health object ({ [host]: { strikes, notBefore, last } }).
 */
export function noteOutcome(health, host, outcome, now) {
  const next = { ...health };
  if (!isStrike(outcome)) { delete next[host]; return next; }
  const strikes = (health[host]?.strikes ?? 0) + 1;
  const wait = retryAfterMs(outcome.retryAfter, now) ?? BACKOFF_MS[Math.min(strikes, BACKOFF_MS.length) - 1];
  next[host] = { strikes, notBefore: new Date(now + wait).toISOString(), last: outcome.status ? `HTTP ${outcome.status}` : 'timeout' };
  return next;
}

/** When the host may be asked again (an ISO time), or null when it may be asked now. */
export function backoffUntil(health, host, now) {
  const at = health?.[host]?.notBefore;
  return at && Date.parse(at) > now ? at : null;
}

/** robots.txt's Crawl-delay for `User-agent: *`, in milliseconds (capped at a minute), or 0. */
export function crawlDelayMs(text) {
  let inStar = false, lastWasAgent = false;
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(raw.replace(/#.*/, '').trim());
    if (!m) continue;
    const key = m[1].toLowerCase(), value = m[2].trim();
    if (key === 'user-agent') { inStar = lastWasAgent ? inStar || value === '*' : value === '*'; lastWasAgent = true; continue; }
    lastWasAgent = false;
    if (inStar && key === 'crawl-delay' && Number.isFinite(Number(value))) return Math.min(60e3, Math.max(0, Number(value) * 1000));
  }
  return 0;
}

/** Add one request to a run's per-host stats ({ [host]: { requests, ok, strikes, failed, skipped, ms } }). */
export function tally(stats, host, { status, ok, error, ms = 0, skipped = false, cached = false, notModified = false }) {
  const s = stats[host] ??= { requests: 0, ok: 0, strikes: 0, failed: 0, skipped: 0, ms: 0 };
  if (skipped) { s.skipped++; return stats; }
  // #231: a page answered from the kept copy (not due) costs the site nothing; a 304 almost nothing.
  if (cached) { s.cached = (s.cached ?? 0) + 1; return stats; }
  if (notModified) s.unchanged = (s.unchanged ?? 0) + 1;
  s.requests++; s.ms += Math.round(ms);
  if (ok) s.ok++;
  else if (isStrike({ status, error })) s.strikes++;
  else s.failed++;
  return stats;
}

/** The run's stats as a Markdown table for the job summary, busiest host first. */
export function statsTable(stats, health = {}, now = Date.now()) {
  const rows = Object.entries(stats).sort((a, b) => b[1].requests - a[1].requests || a[0].localeCompare(b[0]));
  if (!rows.length) return '';
  const lines = ['| Host | Requests | OK | Unchanged (304) | Not due (kept copy) | Slow down (429/503/timeout) | Other failures | Skipped | Avg ms | Backoff until |', '|---|---|---|---|---|---|---|---|---|---|'];
  for (const [h, s] of rows) lines.push(`| ${h} | ${s.requests} | ${s.ok} | ${s.unchanged ?? 0} | ${s.cached ?? 0} | ${s.strikes} | ${s.failed} | ${s.skipped} | ${s.requests ? Math.round(s.ms / s.requests) : 0} | ${backoffUntil(health, h, now) ?? ''} |`);
  return lines.join('\n');
}
