// The "did a source's schedule move?" run (lib/moved.js), after each scrape
// (.github/workflows/scrape.yml → scripts/find-moved.mjs). It reads the run's schedule.json, checks
// each suspect source once per RETRY_HOURS for the same dead addresses, and returns what the
// workflow acts on: a config fix to propose as a pull request, or a flag to raise as an issue.
// Requests are capped per run (MAX_REQUESTS) and go through the same per-host queue as the scrape.
import { suspects, recover, applyFix, triedRecently, describe } from './moved.js';
import { today } from './time.js';

/** Requests one run may make across every suspect source. */
export const MAX_REQUESTS = 40;

/** A fetch that stops after `max` requests (throws, so a reader reports it as a failed candidate). */
export function capped(fetch, max = MAX_REQUESTS) {
  let used = 0;
  const f = (input, init) => {
    if (used >= max) return Promise.reject(new Error(`moved-endpoint check: this run's ${max} requests are spent`));
    used++;
    return fetch(input, init);
  };
  return Object.assign(f, { used: () => used });
}

/**
 * One run. `schedule` is the scrape's schedule.json, `sources` the resolved sources
 * (lib/registry.js), `readConfig(regionId)` the region's sources.json text, `memory` data/moved.json.
 * Returns { memory, outcomes: [{ id, region, status, outcome, body, fix?: { file, text } }], requests }.
 */
export async function runMoved({ schedule, sources, readConfig, memory = {}, fetch, now = new Date(), log = () => {} }) {
  const byId = new Map(sources.map((s) => [s.id, s]));
  const net = capped(fetch);
  const next = {};
  const outcomes = [];
  const found = suspects({ results: schedule.sources ?? [], sessions: schedule.sessions ?? [], ref: today(now) });
  for (const sus of found) {
    const source = byId.get(sus.id);
    if (!source) continue;
    if (triedRecently(memory, sus.id, memory[sus.id]?.dead ?? [], now)) { next[sus.id] = memory[sus.id]; log(`skip  ${sus.id}: checked at ${memory[sus.id].at}`); continue; }
    const outcome = await recover(source, { fetch: net, lastGood: sus.lastGood, ref: today(now, source.timezone) });
    log(`${outcome.status.padEnd(5)} ${sus.id}: ${outcome.status === 'fix' ? outcome.url : outcome.reason}`);
    next[sus.id] = { at: now.toISOString(), dead: (outcome.dead ?? []).map((d) => d.url), status: outcome.status };
    if (outcome.status === 'fine') continue;
    const row = { id: sus.id, name: source.name ?? sus.id, region: source.region, status: outcome.status, outcome, body: describe(source, outcome) };
    if (outcome.status === 'fix') {
      const file = `config/regions/${source.region}/sources.json`;
      try { row.fix = { file, text: applyFix(readConfig(source.region), sus.id, outcome.dead[0].url, outcome.url) }; }
      catch (e) { row.status = 'flag'; row.body = describe(source, { ...outcome, status: 'flag', reason: `the config couldn't be changed automatically (${e.message})` }); }
    }
    outcomes.push(row);
  }
  return { memory: next, outcomes, requests: net.used() };
}

/**
 * The canary's check (scripts/canary.mjs): for each schedule unit that failed to record today, did
 * its schedule move? `lastGoodFor(id)` reads the unit's last good recording (its sessions), `fetch`
 * is the canary's polite, budgeted fetch. Returns { [sourceId]: outcome } for the failure reports.
 */
export async function canaryMoved({ failedIds, sources, fetch, lastGoodFor, now = new Date() }) {
  const out = {};
  for (const id of failedIds) {
    const source = sources.find((s) => s.id === id);
    if (!source) continue;
    let lastGood = [];
    try { lastGood = upcomingOf(await lastGoodFor(id), today(now, source.timezone)); } catch { /* no recording to compare with */ }
    if (!lastGood.length) { out[id] = { status: 'flag', reason: 'there is no earlier recording with sessions coming up to compare a new address with' }; continue; }
    out[id] = await recover(source, { fetch, lastGood, ref: today(now, source.timezone) });
  }
  return out;
}
const upcomingOf = (sessions, ref) => (sessions ?? []).filter((s) => !s.date || s.date >= ref);
