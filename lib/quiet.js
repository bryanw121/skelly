// Sources that went quiet (Dec 2, 2026). A source can keep answering "ok" and list nothing: the
// city pickleball schedule after its review date passed, Holy Pickle's empty calendar. A failed
// read opens an issue already; an empty one never did, so a city could lose a source and nobody
// would know. This keeps, per source of every feed and every region, when it was first seen and
// when it last listed something (public/data/source-yield.json), and lists:
//   - went quiet: listed things before, has listed nothing for QUIET_H hours;
//   - never listed: has listed nothing since it was first seen, QUIET_NEW_H hours ago;
//   - fell sharply: lists under DROP_RATIO of its usual count (and had at least DROP_MIN).
// A source read in turns (Instagram: as many accounts as Meta's allowance and the time let it) marks
// a read that stopped early `partial`. Its count is compared with nothing, and only QUIET_NEW_H hours
// without a single event is quiet: on Dec 19, 2026, 14 events from 15 accounts read as "usually 57" (#464).
// New cities and sources are covered as soon as they appear in a feed; nothing to register.
// A source that is empty on purpose (a seasonal one, a club between seasons) sets
// `"quietUntil": "YYYY-MM-DD"` and a `_quiet` reason in its config: it isn't reported until that
// day passes, so nobody forgets it (quietOnPurpose; there's no "quiet forever"). Pure.

export const QUIET_H = 12;
export const QUIET_NEW_H = 48;
export const DROP_RATIO = 0.3;
export const DROP_MIN = 10;
const FORGET_MS = 30 * 864e5; // a source no feed has listed for 30 days is forgotten

const hoursSince = (iso, now) => (now - Date.parse(iso)) / 3600e3;

/**
 * The yield state after this run's feeds.
 * @param {Record<string, any>} state  previous state ({ [key]: entry }), keys "feed:id"
 * @param {{ feed: string, region?: string, id: string, name?: string, ok: boolean, count: number, partial?: boolean }[]} rows
 * @param {number} now
 */
export function nextYield(state, rows, now) {
  const at = new Date(now).toISOString();
  const out = {};
  for (const [k, e] of Object.entries(state ?? {})) if (e?.lastSeen && now - Date.parse(e.lastSeen) < FORGET_MS) out[k] = e;
  for (const r of rows) {
    const key = `${r.feed}:${r.id}`;
    const prev = out[key];
    const e = { firstSeen: prev?.firstSeen ?? at, lastSeen: at, lastNonzero: prev?.lastNonzero ?? null, peak: prev?.peak ?? 0, usual: prev?.usual ?? null };
    if (r.ok && r.count > 0) {
      e.lastNonzero = at;
      e.lastCount = r.count;
      // A slow average of the counts its whole reads listed (so one big week doesn't make every normal one a "drop").
      if (!r.partial) e.usual = e.usual == null ? r.count : Math.round((e.usual * 0.9 + r.count * 0.1) * 10) / 10;
      e.peak = Math.max(e.peak, r.count);
    } else if (prev?.lastCount != null) e.lastCount = prev.lastCount;
    out[key] = e;
  }
  return out;
}

/**
 * The quiet sources: [{ feed, region, id, name, why, count, since }].
 * @param {Record<string, any>} state  the state from nextYield (this run included)
 * @param {{ feed: string, region?: string, id: string, name?: string, ok: boolean, count: number, partial?: boolean }[]} rows
 * @param {number} now
 * @param {Set<string>} [skip]  source ids that are empty on purpose (quietOk, paused)
 */
export function quietSources(state, rows, now, skip = new Set()) {
  const out = [];
  for (const r of rows) {
    if (skip.has(r.id) || !r.ok) continue; // a failing read has its own issue
    const e = state[`${r.feed}:${r.id}`];
    if (!e) continue;
    const base = { feed: r.feed, region: r.region ?? null, id: r.id, name: r.name ?? r.id, count: r.count };
    if (r.count === 0) {
      if (e.lastNonzero && hoursSince(e.lastNonzero, now) >= (r.partial ? QUIET_NEW_H : QUIET_H)) out.push({ ...base, why: 'quiet', since: e.lastNonzero, had: e.lastCount ?? null });
      else if (!e.lastNonzero && hoursSince(e.firstSeen, now) >= QUIET_NEW_H) out.push({ ...base, why: 'never', since: e.firstSeen });
    } else if (!r.partial && e.usual != null && e.usual >= DROP_MIN && r.count < e.usual * DROP_RATIO) out.push({ ...base, why: 'drop', usual: e.usual });
  }
  return out.sort((a, b) => `${a.region}${a.feed}${a.id}`.localeCompare(`${b.region}${b.feed}${b.id}`));
}

const day = (iso) => new Date(iso).toLocaleDateString('en-US', { timeZone: 'America/Chicago', weekday: 'short', month: 'short', day: 'numeric' });

/** The issue body ('' when every source lists something). */
export function quietReport(rows) {
  if (!rows.length) return '';
  const line = (r) => {
    const where = [r.region, r.feed].filter(Boolean).join(', ');
    const what = r.why === 'quiet' ? `lists **nothing** since ${day(r.since)}${r.had ? ` (had ${r.had})` : ''}`
      : r.why === 'never' ? `has listed **nothing** since tracking began (${day(r.since)})`
        : `lists ${r.count}, usually about ${Math.round(r.usual)}`;
    return `- **${r.name}** (\`${r.id}\`, ${where}): ${what}`;
  };
  return `These sources answer without errors but list nothing (or far less than usual), so the site quietly lost them. For each: open its page, then fix the reader, renew its review, or, if it's empty on purpose, set \`"quietOk": true\` on it in its config.\n\n${rows.map(line).join('\n')}\n`;
}

/** Longest hold a source may take (test/quiet-config.test.mjs): a quiet source comes back for a look. */
export const QUIET_HOLD_DAYS = 120;

/** True when a source is empty on purpose on `today` (YYYY-MM-DD): paused, or held by quietUntil. */
export function quietOnPurpose(source, today) {
  if (!source) return false;
  if (source.paused) return true;
  const until = source.quietUntil ?? source.options?.quietUntil;
  return typeof until === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(until) && today <= until;
}
