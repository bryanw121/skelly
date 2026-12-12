// The live drill for "Skelly fixes its own sources" (scripts/drill-moved.mjs, drill-moved.yml): real
// sources, real network, nothing in the repository changed. Each scenario copies one live source
// into a temporary config that is wrong on purpose, runs the same code the scrape runs, and checks
// it finds its way back and that the match report passes:
//
//   address   a Meetup feed at a renamed group's address (404), with the group's page as `site`:
//             the moved check must find the real feed again (and record it the canary's way)
//   api       a DaySmart source whose `options.api` points at /v0 (404): the version bump must find /v1
//   reader    the same DaySmart source read by a deliberately broken reader (its answer's `start`
//             renamed): it must be a reader break, saved as a cassette; the broken reader must fail
//             that cassette and the real reader (standing in for the fix) must pass it
//   platform  a Reclub club configured as a Meetup feed that closed (404), with the club left out of
//             its region's Reclub source: the organizer lookup must find the club on Reclub
//
// `fetch` is the polite one (lib/canary.js politeFetch: robots.txt, 1 s per host, a budget); the
// tests pass a replay. Returns [{ scenario, source, ok, found, report, note }].
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyFix, applyOption, recover, upcoming } from './moved.js';
import { applyHomeFix } from './moved-platform.js';
import { saveReaderBreak } from './moved-job.js';
import { recordFix } from './moved-act.js';
import { READER_CASSETTES, checkReaderFix, prepareRepair } from './reader-fix.js';
import { today } from './time.js';

/** Requests the whole drill may make (robots.txt included). */
export const DRILL_BUDGET = 400;

const read = async (source, fetch, ref, options = source.options) => (await source.adapter.scrape({ browser: null, ref, options, timezone: source.timezone, fetch })).sessions.map((s) => ({ ...s, sourceId: source.id }));
const row = (scenario, source, ok, found, report, note) => ({ scenario, source, ok, found, report: report ? `${report.matched} of ${report.total}` : '', note });
const words = (slug) => slug.split(/[-_.]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');

/** A live Meetup feed with sessions coming up: its source, the feed, and its last good read. */
async function liveFeed(sources, fetch, now) {
  for (const s of sources.filter((x) => x.adapter.id === 'ical')) {
    for (const feed of s.options.feeds ?? []) {
      const m = /^https:\/\/www\.meetup\.com\/([A-Za-z0-9-]+)\/events\/ical\/$/.exec(feed.url ?? '');
      if (!m) continue;
      const ref = today(now, s.timezone);
      const good = await read(s, fetch, ref, { ...s.options, feeds: [feed] }).catch(() => []);
      if (upcoming(good, s.id, ref).length) return { source: s, feed, slug: m[1], ref, lastGood: upcoming(good, s.id, ref) };
    }
  }
  return null;
}

export async function drillAddress({ sources, fetch, now, gapMs }) {
  const live = await liveFeed(sources, fetch, now);
  if (!live) return row('address', '-', false, '', null, 'no Meetup feed has sessions coming up today');
  const { source, feed, slug, ref, lastGood } = live;
  const dead = `https://www.meetup.com/${slug}-drill-renamed/events/ical/`;
  const wrong = { ...source, site: `https://www.meetup.com/${slug}/`, options: { ...source.options, feeds: [{ ...feed, url: dead }] } };
  const out = await recover(wrong, { fetch, lastGood, ref });
  const ok = out.status === 'fix' && out.url === feed.url && out.report.ok;
  let note = out.reason ?? '';
  if (ok) {
    const text = applyFix(JSON.stringify({ sources: [{ id: source.id, adapter: 'ical', options: wrong.options }] }), source.id, dead, out.url);
    const dir = mkdtempSync(join(tmpdir(), 'drill-'));
    const rec = await recordFix({ ...wrong, options: JSON.parse(text).sources[0].options }, { fetch, now, dir, gapMs });
    rmSync(dir, { recursive: true, force: true });
    note = rec.ok ? `recorded the new address the canary's way (${rec.count} sessions)` : `recording failed: ${rec.error}`;
    if (!rec.ok) return row('address', source.id, false, out.url, out.report, note);
  }
  return row('address', `${source.id} (${slug})`, ok, out.url ?? out.status, out.report, note);
}

/** A live API source with a versioned endpoint (DaySmart's /v1/) and sessions coming up, and its last good read. */
async function liveApi(sources, fetch, now) {
  for (const s of sources.filter((x) => /\/v\d+\//.test(x.adapter.api?.base ?? ''))) {
    const ref = today(now, s.timezone);
    const good = await read(s, fetch, ref).catch(() => []);
    if (upcoming(good, s.id, ref).length >= 2) return { source: s, ref, lastGood: upcoming(good, s.id, ref) };
  }
  return null;
}

export async function drillApi({ sources, fetch, now }) {
  const live = await liveApi(sources, fetch, now);
  if (!live) return row('api', '-', false, '', null, 'no API source has sessions coming up today');
  const { source, ref, lastGood } = live;
  const base = source.adapter.api.base;
  const wrongBase = base.replace(/\/v\d+\//, '/v0/');
  const out = await recover({ ...source, options: { ...source.options, api: wrongBase } }, { fetch, lastGood, ref });
  const ok = out.status === 'fix' && out.option === 'api' && out.url === base && out.report.ok;
  if (ok) applyOption(JSON.stringify({ sources: [{ id: source.id, options: source.options }] }), source.id, 'api', out.url);
  return row('api', source.id, ok, out.url ?? out.status, out.report, ok ? `${wrongBase} answered ${out.dead[0].status}; found ${out.url} by a version bump` : out.reason);
}

/** A reader that reads `start` from a field the source renamed: what a format change does to a reader. */
export const brokenReader = (adapter) => ({
  ...adapter,
  scrape: (a) => adapter.scrape({ ...a, fetch: async (u, i) => {
    const r = await a.fetch(u, i);
    const t = (await r.text()).replace(/"start":/g, '"start_renamed":');
    return { ok: r.ok, status: r.status, url: r.url, headers: r.headers, text: async () => t, json: async () => JSON.parse(t) };
  } }),
});

export async function drillReader({ sources, fetch, now }) {
  const live = await liveApi(sources, fetch, now);
  if (!live) return row('reader', '-', false, '', null, 'no API source has sessions coming up today');
  const { source, ref, lastGood } = live;
  const out = await recover({ ...source, adapter: brokenReader(source.adapter) }, { fetch, lastGood, ref });
  if (out.status !== 'reader') return row('reader', source.id, false, out.status, null, out.reason);
  const dir = mkdtempSync(join(tmpdir(), 'drill-'));
  try {
    saveReaderBreak(join(dir, 'readers'), { id: source.id, region: source.region, name: source.name, outcome: out }, { now });
    prepareRepair({ work: dir, readers: join(dir, 'readers') });
    const cassettes = join(dir, READER_CASSETTES);
    const broken = await checkReaderFix({ dir: cassettes, id: source.id, source: { ...source, adapter: brokenReader(source.adapter) } });
    const fixed = await checkReaderFix({ dir: cassettes, id: source.id, source });
    const ok = !broken.ok && fixed.ok;
    return row('reader', source.id, ok, `reader break (${out.form}; missing ${out.missing.join(', ') || 'nothing'})`, fixed.report, `saved the answer as a cassette; the broken reader ${broken.ok ? 'PASSED it (wrong)' : 'fails it'}, the real reader ${fixed.ok ? 'passes it' : `fails it${fixed.error ? ` (${fixed.error})` : ''}`}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function drillPlatform({ sources, fetch, now, regionConfig }) {
  for (const s of sources.filter((x) => x.adapter.id === 'reclub')) {
    const cfg = regionConfig(s.region);
    const ref = today(now, s.timezone);
    for (const club of s.options.clubs ?? []) {
      const slug = /\/clubs\/@([A-Za-z0-9_.-]+)/.exec(club)?.[1];
      if (!slug) continue;
      const good = upcoming(await read(s, fetch, ref, { ...s.options, clubs: [club] }).catch(() => []), s.id, ref).map((x) => ({ ...x, sourceId: 'drill-closed-meetup' }));
      if (good.length < 2) continue;
      const dead = `https://www.meetup.com/${slug.replace(/[_.]/g, '-')}-drill-closed/events/ical/`;
      const fake = { id: 'drill-closed-meetup', name: `Meetup · ${words(slug)}`, adapter: 'ical', sport: s.sport, options: { feeds: [{ url: dead, idPrefix: 'meetup-drill', host: words(slug) }] } };
      // The region as if the club had never been on Reclub: the club out of its Reclub source, the Meetup feed in.
      const region = { ...cfg, sources: [...cfg.sources.map((x) => (x.id === s.id ? { ...x, options: { ...x.options, clubs: x.options.clubs.filter((c) => c !== club) } } : x)), fake] };
      const ical = sources.find((x) => x.adapter.id === 'ical')?.adapter;
      const out = await recover({ ...fake, region: s.region, timezone: s.timezone, adapter: ical }, { fetch, lastGood: good, ref, regionConfig: region });
      const ok = out.status === 'fix' && out.url?.toLowerCase() === club.toLowerCase() && out.report.ok;
      let note = out.reason ?? '';
      if (ok) {
        const fixed = JSON.parse(applyHomeFix(`${JSON.stringify(region, null, 2)}\n`, { id: fake.id, dead, home: out.home, region: s.region, swap: applyFix }).text);
        const back = fixed.sources.find((x) => x.id === s.id)?.options.clubs.includes(out.url) && !fixed.sources.some((x) => x.id === fake.id);
        note = back ? `found by the organizer lookup after ${out.tried.length} tries; the config change puts the club back in ${s.id}` : 'the config change did not put the club back';
        return row('platform', `${s.id} (@${slug})`, back, out.url, out.report, note);
      }
      return row('platform', `${s.id} (@${slug})`, false, out.url ?? out.status, out.report, note);
    }
  }
  return row('platform', '-', false, '', null, 'no Reclub club has two sessions coming up today');
}

/** Every scenario, one after another (each is independent). */
export async function drill(ctx) {
  const out = [];
  for (const run of [drillAddress, drillApi, drillReader, drillPlatform]) {
    try { out.push(await run(ctx)); } catch (e) { out.push(row(run.name.replace(/^drill/, '').toLowerCase(), '-', false, '', null, `threw: ${e?.message ?? e}`)); }
  }
  return out;
}

export const drillMarkdown = (rows, { requests } = {}) => [
  '## Moved-source drill', '',
  `${rows.filter((r) => r.ok).length} of ${rows.length} passed${requests != null ? ` · ${requests} requests` : ''}. Nothing in the repository was changed.`, '',
  '| Scenario | Source | Result | Found | Match | Note |', '| --- | --- | --- | --- | --- | --- |',
  ...rows.map((r) => `| ${r.scenario} | ${r.source} | ${r.ok ? 'pass' : '**fail**'} | ${r.found ?? ''} | ${r.report} | ${String(r.note ?? '').replace(/\|/g, '\\|')} |`),
].join('\n') + '\n';
