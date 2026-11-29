// The weekly crawl report (#231, step 6): per site, how much we asked and how much of it was saved
// (not due, or unchanged), and per source, how many events it gave. Pure; scripts/crawl-report.mjs
// reads public/data/crawl-stats.json and events.json and posts it (crawl-report.yml).
const sum = (rows, k) => rows.reduce((a, r) => a + (r[k] ?? 0), 0);

/** The report as Markdown, for the runs since `since` (ms). */
export function crawlReport({ runs = [] } = {}, feed = null, since = 0) {
  const recent = runs.filter((r) => Date.parse(r.at) >= since);
  const hosts = {};
  for (const r of recent) for (const [h, s] of Object.entries(r.hosts ?? {})) (hosts[h] ??= []).push(s);
  const rows = Object.entries(hosts).map(([h, ss]) => ({ h, requests: sum(ss, 'requests'), ok: sum(ss, 'ok'), unchanged: sum(ss, 'unchanged'), cached: sum(ss, 'cached'), strikes: sum(ss, 'strikes'), failed: sum(ss, 'failed'), skipped: sum(ss, 'skipped') }))
    .sort((a, b) => b.requests - a.requests || a.h.localeCompare(b.h));
  const saved = (r) => (r.requests + r.cached ? Math.round((100 * (r.cached + r.unchanged)) / (r.requests + r.cached)) : 0);
  const out = [`**${recent.length} runs** this week.`, '', '### Per site', '', '| Site | Requests | Unchanged (304) | Not due (kept copy) | Saved | Slow down | Failed | Skipped |', '|---|---:|---:|---:|---:|---:|---:|---:|',
    ...rows.map((r) => `| ${r.h} | ${r.requests} | ${r.unchanged} | ${r.cached} | ${saved(r)}% | ${r.strikes} | ${r.failed} | ${r.skipped} |`)];
  const sources = feed?.sources ?? [];
  if (sources.length) {
    out.push('', '### Per events source (last run)', '', '| Source | Events | Status |', '|---|---:|---|', ...sources.map((s) => `| ${s.id} | ${s.count} | ${s.ok ? 'ok' : `**${s.error ?? 'failed'}**`} |`));
    const gaps = sources.filter((s) => !s.ok || !s.count);
    out.push('', gaps.length ? `**Gaps:** ${gaps.map((s) => s.id).join(', ')} gave nothing or failed.` : 'Every source gave events.');
  }
  const unconfirmed = (feed?.events ?? []).filter((e) => e.unconfirmedSince).length;
  if (feed) out.push('', `${feed.events?.length ?? 0} events in the feed; ${unconfirmed} no longer listed by their source (kept for the grace period).`);
  return out.join('\n');
}
