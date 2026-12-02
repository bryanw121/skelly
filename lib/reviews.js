// Hand-reviewed sources (an `options.reviewedThrough` date: the city and Georgetown pickleball
// schedules) publish nothing once that date passes, so the schedule quietly lost them on Nov 30,
// 2026 (the only notice was a warning nobody saw). This lists the reviews due soon or overdue; the
// scrape turns it into an issue (scrape-failures/reviews.md → "Source reviews due"). Pure.
export const WARN_DAYS = 10;

const days = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);

/** [{ region, id, name, reviewedThrough, daysLeft }] for sources whose review ends within `warn` days (or has). */
export function dueReviews(regions, today, warn = WARN_DAYS) {
  const out = [];
  for (const r of regions) {
    for (const s of r.sources?.sources ?? []) {
      const until = s.options?.reviewedThrough;
      if (!until || s.paused) continue;
      const left = days(today, until);
      if (left <= warn) out.push({ region: r.info?.id ?? '?', id: s.id, name: s.name ?? s.id, reviewedThrough: until, daysLeft: left });
    }
  }
  return out.sort((a, b) => a.daysLeft - b.daysLeft);
}

/** The issue body ('' when nothing is due). */
export function reviewsReport(rows) {
  if (!rows.length) return '';
  const line = (r) => `- **${r.name}** (\`${r.id}\`, ${r.region}): ${r.daysLeft < 0 ? `review ended ${r.reviewedThrough}, so it publishes **nothing** now` : r.daysLeft === 0 ? `review ends today (${r.reviewedThrough})` : `review ends ${r.reviewedThrough}, in ${r.daysLeft} day${r.daysLeft === 1 ? '' : 's'}`}`;
  return `These sources are checked by hand and stop publishing when their review date passes. Re-read each one's pages, confirm the times and the holiday holds, then move \`reviewedThrough\` forward in its \`sources.json\` (see its \`_review\` note).\n\n${rows.map(line).join('\n')}\n`;
}
