// The "did a source's schedule move?" run (lib/moved.js), after each scrape
// (.github/workflows/scrape.yml → scripts/find-moved.mjs). It reads the run's schedule.json, checks
// each suspect source once per RETRY_HOURS for the same dead addresses, and returns what the
// workflow acts on: a config fix to propose as a pull request, or a flag to raise as an issue.
// Requests are capped per run (MAX_REQUESTS) and go through the same per-host queue as the scrape.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { suspects, recover, applyFix, applyOption, triedRecently, describe } from './moved.js';
import { applyHomeFix, entryOf, organizerNames } from './moved-platform.js';
import { sanitizeFor } from './canary.js';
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
 * One run. `schedule` is the scrape's schedule.json, `before` the one from the run before (for a
 * source that answered but read nothing), `sources` the resolved sources (lib/registry.js),
 * `readConfig(regionId)` the region's sources.json text, `memory` data/moved.json.
 * Returns { memory, outcomes: [{ id, region, status, outcome, body, fix?: { file, text } }], requests }.
 * A 'reader' outcome (the reader broke) carries what the source answered, for saveReaderBreak().
 */
export async function runMoved({ schedule, before = {}, sources, readConfig, memory = {}, fetch, now = new Date(), log = () => {}, ig = null, search = {}, only = null }) {
  const byId = new Map(sources.map((s) => [s.id, s]));
  const net = capped(fetch);
  const next = {};
  const outcomes = [];
  const found = suspects({ results: schedule.sources ?? [], sessions: schedule.sessions ?? [], before: before.sessions ?? [], ref: today(now) });
  for (const sus of found) {
    const source = byId.get(sus.id);
    if (!source) continue;
    if (only && !only.includes(sus.id)) continue;
    if (!only && triedRecently(memory, sus.id, memory[sus.id]?.dead ?? [], now)) { next[sus.id] = memory[sus.id]; log(`skip  ${sus.id}: checked at ${memory[sus.id].at}`); continue; }
    let regionConfig = null;
    try { regionConfig = JSON.parse(readConfig(source.region)); } catch { /* no config to place a new home in */ }
    const outcome = await recover(source, { fetch: net, lastGood: sus.lastGood, ref: today(now, source.timezone), regionConfig, ig: ig?.(source) ?? null, searchUrls: search[sus.id] ?? [] });
    log(`${outcome.status.padEnd(5)} ${sus.id}: ${outcome.status === 'fix' ? outcome.url : outcome.reason}`);
    next[sus.id] = { at: now.toISOString(), dead: (outcome.dead ?? []).map((d) => d.url), status: outcome.status };
    if (outcome.status === 'fine') continue;
    const row = { id: sus.id, name: source.name ?? sus.id, region: source.region, status: outcome.status, outcome, body: describe(source, outcome) };
    // No new home found without a web search: the moved job can search for the organizer and ask again.
    if (outcome.searchable) Object.assign(row, { searchable: true, lastGood: sus.lastGood, names: organizerNames(source, entryOf(source.options, outcome.dead?.[0]?.url ?? '')) });
    if (outcome.status === 'fix') {
      const file = `config/regions/${source.region}/sources.json`;
      try {
        const text = readConfig(source.region);
        if (outcome.home) {
          const moved = applyHomeFix(text, { id: sus.id, dead: outcome.dead[0].url, home: outcome.home, region: source.region, swap: applyFix });
          row.fix = { file, text: moved.text, sources: moved.sources };
        } else {
          row.fix = { file, text: outcome.option ? applyOption(text, sus.id, outcome.option, outcome.url) : applyFix(text, sus.id, outcome.dead[0].url, outcome.url) };
        }
      }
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

/**
 * Save what a broken reader got, for the repair job: `dir`/<id>/cassette/ (a cassette in
 * test/support/cassette.mjs's format, bodies cleaned by the canary's sanitizeFor), last-good.json
 * (the sessions the fixed reader must find again) and about.json (what broke). Returns the folder.
 */
export function saveReaderBreak(dir, row, { now = new Date() } = {}) {
  const o = row.outcome;
  const folder = join(dir, row.id);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(join(folder, 'cassette'), { recursive: true });
  const ext = (t) => (/json/.test(t) ? 'json' : /html/.test(t) ? 'html' : /calendar/.test(t) ? 'ics' : 'txt');
  const requests = (o.responses ?? []).map((r, i) => {
    const body = `${i}-${createHash('sha256').update(`${r.method} ${r.url}`).digest('hex').slice(0, 8)}.${ext(r.contentType)}`;
    writeFileSync(join(folder, 'cassette', body), sanitizeFor(r.url, r.text, { shrink: false }));
    return { method: r.method, url: r.url, ...(r.finalUrl ? { finalUrl: r.finalUrl } : {}), status: r.status, contentType: String(r.contentType).split(';')[0], body };
  });
  writeFileSync(join(folder, 'cassette', 'cassette.json'), `${JSON.stringify({ recordedAt: now.toISOString(), meta: { unit: `schedule:${row.id}`, now: now.toISOString(), note: `${row.id}'s reader broke: ${o.error}` }, requests }, null, 1)}\n`);
  const lastGood = (o.lastGood ?? []).map(({ sourceId, ...s }) => s);
  writeFileSync(join(folder, 'last-good.json'), `${JSON.stringify(lastGood, null, 1)}\n`);
  writeFileSync(join(folder, 'about.json'), `${JSON.stringify({ id: row.id, region: row.region, name: row.name, error: o.error, form: o.form, missing: o.missing ?? [], at: now.toISOString() }, null, 1)}\n`);
  return folder;
}

/**
 * The moved job's second look (scripts/moved-search.mjs): sources nothing was found for, asked again
 * with what a web search found for their organizer (`search`: { [id]: [urls] }). `saved` is
 * moved-fixes/search/<id>.json ({ lastGood }) per id. Returns runMoved()'s answer for those ids.
 */
export async function searchAgain({ saved, search, sources, readConfig, fetch, now = new Date(), log }) {
  // Only https addresses, a few per source: what a search found is data, checked like any link.
  const clean = Object.fromEntries(Object.entries(search ?? {}).map(([id, urls]) => [id, (Array.isArray(urls) ? urls : []).filter((u) => typeof u === 'string' && /^https:\/\/[^\s]{4,300}$/.test(u)).slice(0, 10)]));
  const ids = Object.keys(saved).filter((id) => clean[id]?.length && saved[id]?.lastGood?.length);
  const schedule = { sources: ids.map((id) => ({ id, ok: false, error: 'moved' })), sessions: ids.flatMap((id) => saved[id].lastGood.map((s) => ({ ...s, sourceId: id }))) };
  if (!ids.length) return { outcomes: [], requests: 0, memory: {} };
  return runMoved({ schedule, sources, readConfig, fetch, now, log, search: clean, only: ids });
}

/** Put what the search found into the run's report: a fix replaces that source's flag. Returns the new rows. */
export function mergeSearch(dir, outcomes) {
  const fixes = outcomes.filter((o) => o.status === 'fix' && o.fix);
  if (!fixes.length) return [];
  const report = join(dir, 'moved-report.json');
  const rows = JSON.parse(readFileSync(report, 'utf8'));
  const fresh = fixes.map(({ fix, outcome, lastGood, ...o }) => {
    writeFileSync(join(dir, `moved-fixes/${o.id}.json`), JSON.stringify(fix));
    return { ...o, searchable: false, url: outcome.url ?? null, hasFix: true };
  });
  const byId = new Map(fresh.map((r) => [r.id, r]));
  writeFileSync(report, `${JSON.stringify(rows.map((r) => byId.get(r.id) ?? r), null, 1)}\n`);
  return fresh;
}

/**
 * Write one run's findings into `dir` for the moved job: moved-report.json (the rows, without the
 * raw outcome), moved-fixes/<id>.json (each config change), moved-fixes/readers/<id>/ (each broken
 * reader's answer) and moved-fixes/search/<id>.json (the last good sessions of a source to search
 * the web for).
 */
export function writeReport(dir, outcomes, { now = new Date() } = {}) {
  mkdirSync(join(dir, 'moved-fixes/readers'), { recursive: true });
  mkdirSync(join(dir, 'moved-fixes/search'), { recursive: true });
  for (const o of outcomes) {
    if (o.fix) writeFileSync(join(dir, `moved-fixes/${o.id}.json`), JSON.stringify(o.fix));
    if (o.status === 'reader') saveReaderBreak(join(dir, 'moved-fixes/readers'), o, { now });
    if (o.searchable) writeFileSync(join(dir, `moved-fixes/search/${o.id}.json`), JSON.stringify({ name: o.name, names: o.names, region: o.region, lastGood: o.lastGood }));
  }
  const rows = outcomes.map(({ fix, outcome, lastGood, ...o }) => ({ ...o, url: outcome.url ?? null, hasFix: !!fix }));
  writeFileSync(join(dir, 'moved-report.json'), `${JSON.stringify(rows, null, 1)}\n`);
  return rows;
}
