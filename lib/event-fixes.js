// Listed days kept in config (config/event-days.json), applied to every published feed (Dec 4,
// 2026). They were first added by editing the data branch, and the next refresh, which had
// started before the edit, pushed its own copy over it: a hand edit there doesn't last. These
// are applied by the events job after its merge and again by the deploy (scripts/split-events.mjs),
// so no writer can drop them. Matched by the event's link, which doesn't change. Pure.
import { readFileSync } from 'node:fs';
import { repoPath } from './paths.js';
import { tidyDates } from './event-sources.js';

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** The config's entries, checked: [{ sourceUrl, dates }]. Throws on a malformed one. */
export function readEventDays(file = repoPath('config/event-days.json')) {
  const cfg = JSON.parse(readFileSync(file, 'utf8'));
  const list = cfg.events ?? [];
  list.forEach((x, i) => {
    if (!/^https:\/\//.test(x?.sourceUrl ?? '')) throw new Error(`event-days #${i}: sourceUrl must be an https link`);
    if (!Array.isArray(x.dates) || x.dates.length < 2 || !x.dates.every((d) => ISO.test(d))) throw new Error(`event-days #${i} (${x.title ?? x.sourceUrl}): dates must be 2+ YYYY-MM-DD days`);
  });
  return list;
}

/** The feed with each listed event's days set: { events, applied: [title] }. */
export function applyEventDays(events, fixes) {
  const by = new Map((fixes ?? []).map((f) => [f.sourceUrl, f]));
  const applied = [];
  const out = (events ?? []).map((e) => {
    const f = by.get(e.sourceUrl);
    if (!f) return e;
    applied.push(e.title);
    return tidyDates({ ...e, dates: f.dates });
  });
  return { events: out, applied };
}
