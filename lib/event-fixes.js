// Listed days kept in config (config/event-days.json), applied to every published feed (Dec 4,
// 2026). They were first added by editing the data branch, and the next refresh, which had
// started before the edit, pushed its own copy over it: a hand edit of the jobs' files doesn't last. These
// are applied by the events job after its merge and again by the deploy (scripts/split-events.mjs),
// so no writer can drop them. Matched by the event's link, which doesn't change. Pure.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { repoPath } from './paths.js';
import { tidyDates } from './event-sources.js';
import { goodEnd } from './end-time.js';
import { tidyTimes } from './event-times.js';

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

// Events checked by hand from their own page, per city: config/regions/<id>/checked-events.json
// (Dec 16 2026). For a big event that no source Skelly may read lists, such as Luminations at the
// Wildflower Center: its calendar is behind Cloudflare, which refuses automated readers, and no
// listing site has it. A person-like read of the public page, written down here, like the ACES
// open plays in manual.json. Added by the events job and again at deploy, so no writer drops it;
// each day leaves once it has passed. Remove an entry once its last day is over.
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Every city's checked events, validated: [{ ...entry, region }]. Throws on a malformed one. */
export function readCheckedEvents(dir = repoPath('config/regions')) {
  const out = [];
  for (const id of readdirSync(dir).sort()) {
    const file = join(dir, id, 'checked-events.json');
    if (!existsSync(file)) continue;
    (JSON.parse(readFileSync(file, 'utf8')).events ?? []).forEach((x, i) => {
      const at = `${id}/checked-events.json #${i} (${x?.title ?? 'no title'})`;
      if (!x?.title || !x.venue) throw new Error(`${at}: needs a title and a venue`);
      if (!/^https:\/\//.test(x.sourceUrl ?? '')) throw new Error(`${at}: sourceUrl must be an https link`);
      if (!Array.isArray(x.dates) || !x.dates.length || !x.dates.every((d, j) => ISO.test(d) && (!j || d > x.dates[j - 1]))) throw new Error(`${at}: dates must be sorted YYYY-MM-DD days`);
      if (!ISO.test(x.checkedAt ?? '')) throw new Error(`${at}: checkedAt (YYYY-MM-DD) says when the page was read`);
      for (const k of ['startTime', 'endTime']) if (x[k] != null && !HHMM.test(x[k])) throw new Error(`${at}: ${k} must be HH:MM`);
      if (x.endTime && !goodEnd(x.startTime, x.endTime)) throw new Error(`${at}: endTime must close startTime`);
      if (!Number.isFinite(x.lat) || !Number.isFinite(x.lng)) throw new Error(`${at}: needs lat and lng for the map`);
      out.push({ ...x, region: id });
    });
  }
  return out;
}

/** The feed with each checked event's upcoming days added (unless already there): { events, added: [title] }. */
export function addCheckedEvents(events, checked, today) {
  const have = new Set((events ?? []).map((e) => e.id));
  const added = [];
  const out = [...(events ?? [])];
  for (const c of checked ?? []) {
    const days = c.dates.filter((d) => d >= today);
    const id = `evt-${createHash('sha256').update(`${c.sourceUrl}|checked`).digest('hex').slice(0, 16)}`;
    if (!days.length || have.has(id)) continue;
    const kind = c.kind ?? 'seasonal';
    out.push(tidyTimes(tidyDates({
      id, category: kind, kind, tags: c.tags ?? [], title: c.title, venue: c.venue, city: c.city ?? null,
      startDate: days[0], ...(days.length > 1 ? { endDate: days[days.length - 1], dates: days } : {}),
      ...(c.startTime ? { startTime: c.startTime } : {}), ...(c.endTime ? { endTime: c.endTime } : {}),
      ...(c.price ? { price: c.price } : {}),
      sourceUrl: c.sourceUrl, source: c.source ?? c.venue.split(',')[0], sourceId: 'checked',
      ...(c.description ? { description: c.description } : {}),
      region: c.region, lat: c.lat, lng: c.lng, located: 'source',
    })));
    added.push(c.title);
  }
  return { events: out, added };
}

/** What config/instagram.json says about where posts are: the accounts listed by hand, and the city given to the rest. */
export function readInstagramAccounts(file = repoPath('config/instagram.json')) {
  const c = JSON.parse(readFileSync(file, 'utf8'));
  return { accounts: (c.accounts ?? []).map((a) => a.handle), defaultRegion: c.region ?? null };
}
