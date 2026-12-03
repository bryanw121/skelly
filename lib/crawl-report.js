// The weekly crawl report (#231, step 6): per site, how much we asked and how much of it was saved
// (not due, or unchanged), per events source how many events were read and survived into the feed,
// consecutive empty runs, skipped Instagram handles, and sports source / venue link freshness.
// Pure; scripts/crawl-report.mjs reads public/data/* and config/regions/* and posts it.
const sum = (rows, k) => rows.reduce((a, r) => a + (r[k] ?? 0), 0);

export const STALE_EMPTY_RUNS = 3;
export const EXPIRING_SOON_DAYS = 14;

const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/**
 * Audit sports schedules and venue/source review deadlines across regions. Pure.
 * Returns { failing: [...], empty: [...], expired: [...], expiring: [...], coverage: [...] }.
 */
export function auditSportsHealth({ schedules = {}, venuesByRegion = {}, sourcesByRegion = {}, courtsByRegion = {}, today } = {}) {
  const failing = [], empty = [], expired = [], expiring = [], coverage = [];
  const soon = today ? addDays(today, EXPIRING_SOON_DAYS) : null;

  const checkDeadline = (region, item, kind, date) => {
    if (!date || !today) return;
    if (date < today) expired.push({ region, item, kind, date });
    else if (date <= soon) expiring.push({ region, item, kind, date });
  };

  for (const [region, sched] of Object.entries(schedules)) {
    for (const s of sched?.sources ?? []) {
      const sport = s.sport ?? 'volleyball';
      if (!s.ok) failing.push({ region, sport, id: s.id, error: s.error ?? 'failed' });
      else if (!s.count) empty.push({ region, sport, id: s.id });
    }
  }

  for (const [region, cfg] of Object.entries(sourcesByRegion)) {
    for (const s of cfg?.sources ?? []) {
      if (s.paused) continue;
      checkDeadline(region, s.id, 'reviewedThrough', s.options?.reviewedThrough);
      for (const v of s.options?.venues ?? []) {
        checkDeadline(region, `${s.id}/${v.slug ?? v.id ?? v.name}`, 'openPlayRate', v.openPlayRate?.reviewBy);
      }
    }
  }

  for (const [region, cfg] of Object.entries(venuesByRegion)) {
    const liveIds = new Set();
    for (const cv of courtsByRegion[region]?.venues ?? []) {
      for (const f of cv.facilities ?? []) if (f.venueId) liveIds.add(f.venueId);
    }
    const bySport = {};
    for (const v of cfg?.venues ?? []) {
      const booking = v.bookingLink;
      const cal = v.calendarLink;
      checkDeadline(region, v.name ?? v.id, 'bookingLink', booking?.reviewBy);
      checkDeadline(region, v.name ?? v.id, 'calendarLink', cal?.reviewBy);
      const sport = booking?.sport ?? cal?.sport ?? v.sports?.[0];
      if (!sport || (!booking && !cal && !liveIds.has(v.id))) continue;
      const row = (bySport[sport] ??= { region, sport, venues: 0, liveCourts: 0, bookingLinks: 0, openPlayLinks: 0 });
      row.venues++;
      if (liveIds.has(v.id)) row.liveCourts++;
      if (booking?.url) row.bookingLinks++;
      if (cal?.url) row.openPlayLinks++;
    }
    for (const row of Object.values(bySport)) coverage.push(row);
  }

  return { failing, empty, expired, expiring, coverage };
}

/** The report as Markdown, for the runs since `since` (ms). */
export function crawlReport({ runs = [] } = {}, feed = null, since = 0, extra = {}) {
  const recent = runs.filter((r) => Date.parse(r.at) >= since);
  const hosts = {};
  for (const r of recent) for (const [h, s] of Object.entries(r.hosts ?? {})) (hosts[h] ??= []).push(s);
  const rows = Object.entries(hosts).map(([h, ss]) => ({ h, requests: sum(ss, 'requests'), ok: sum(ss, 'ok'), unchanged: sum(ss, 'unchanged'), cached: sum(ss, 'cached'), strikes: sum(ss, 'strikes'), failed: sum(ss, 'failed'), skipped: sum(ss, 'skipped') }))
    .sort((a, b) => b.requests - a.requests || a.h.localeCompare(b.h));
  const saved = (r) => (r.requests + r.cached ? Math.round((100 * (r.cached + r.unchanged)) / (r.requests + r.cached)) : 0);
  const out = [`**${recent.length} runs** this week.`, '', '### Per site', '', '| Site | Requests | Unchanged (304) | Not due (kept copy) | Saved | Slow down | Failed | Skipped |', '|---|---:|---:|---:|---:|---:|---:|---:|',
    ...rows.map((r) => `| ${r.h} | ${r.requests} | ${r.unchanged} | ${r.cached} | ${saved(r)}% | ${r.strikes} | ${r.failed} | ${r.skipped} |`)];

  const sources = feed?.sources ?? [];
  const inFeedBySource = new Map();
  for (const e of feed?.events ?? []) {
    if (e.sourceId) inFeedBySource.set(e.sourceId, (inFeedBySource.get(e.sourceId) ?? 0) + 1);
  }

  if (sources.length) {
    out.push('', '### Per events source (last run)', '', '| Source | Read | In feed | Status |', '|---|---:|---:|---|',
      ...sources.map((s) => {
        const inFeed = inFeedBySource.get(s.id) ?? 0;
        const stale = s.ok && !s.count && (s.emptyRuns ?? 0) >= STALE_EMPTY_RUNS;
        const status = !s.ok ? `**${s.error ?? 'failed'}**` : stale ? `**empty ${s.emptyRuns} runs**` : 'ok';
        return `| ${s.id} | ${s.count} | ${inFeed} | ${status} |`;
      }));
    const gaps = sources.filter((s) => !s.ok || !s.count);
    out.push('', gaps.length ? `**Gaps:** ${gaps.map((s) => s.id).join(', ')} gave nothing or failed.` : 'Every source gave events.');
    const staleEmpty = sources.filter((s) => s.ok && (s.emptyRuns ?? 0) >= STALE_EMPTY_RUNS);
    if (staleEmpty.length) {
      out.push(`**Consecutive empty sources (≥${STALE_EMPTY_RUNS} runs):** ${staleEmpty.map((s) => `${s.id} (${s.emptyRuns} runs)`).join(', ')}.`);
    }
  }

  const skippedIg = new Set([
    ...sources.flatMap((s) => s.skipped ?? []),
    ...Object.entries(extra.instagramReads ?? {}).filter(([, v]) => v?.skipped).map(([h]) => h),
  ]);
  if (skippedIg.size) {
    out.push('', '### Skipped Instagram accounts', '', `Couldn't read (personal, private, or renamed): ${[...skippedIg].sort().map((h) => `@${h}`).join(', ')}.`);
  }

  const unconfirmed = (feed?.events ?? []).filter((e) => e.unconfirmedSince).length;
  if (feed) out.push('', `${feed.events?.length ?? 0} events in the feed; ${unconfirmed} no longer listed by their source (kept for the grace period).`);

  const sports = extra.sports ? auditSportsHealth(extra.sports) : null;
  if (sports) {
    if (sports.coverage.length) {
      out.push('', '### Sports venues & booking coverage', '', '| Region | Sport | Venues | Live courts | Booking links | OpenPlay links |', '|---|---|---:|---:|---:|---:|',
        ...sports.coverage.map((c) => `| ${c.region} | ${c.sport} | ${c.venues} | ${c.liveCourts} | ${c.bookingLinks} | ${c.openPlayLinks} |`));
    }
    if (sports.failing.length) {
      out.push('', `**Failing sports sources:** ${sports.failing.map((f) => `${f.region}/${f.id} (${f.error})`).join(', ')}.`);
    }
    if (sports.empty.length) {
      out.push('', `**Empty sports sources (0 sessions):** ${sports.empty.map((e) => `${e.region}/${e.id}`).join(', ')}.`);
    }
    if (sports.expired.length) {
      out.push('', `**Expired review deadlines:** ${sports.expired.map((d) => `${d.region} ${d.item} (${d.kind}, ${d.date})`).join(', ')}.`);
    }
    if (sports.expiring.length) {
      out.push('', `**Review deadlines expiring within ${EXPIRING_SOON_DAYS}d:** ${sports.expiring.map((d) => `${d.region} ${d.item} (${d.kind}, ${d.date})`).join(', ')}.`);
    }
  }

  return out.join('\n');
}
