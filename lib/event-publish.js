// The events as Skelly publishes them (Dec 19 2026, #330), whatever wrote the feed: days and events
// kept by hand in config (lib/event-fixes.js), each event under the city it's in
// (lib/event-region.js), Instagram posts cleaned up (lib/event-posts.js), each once. The deploy (scripts/split-events.mjs) and the database load
// (scripts/load-events.mjs, which /v1 and the push alerts read) both go through it, so the site and
// the API can't list different events. Pure.
import { addCheckedEvents, applyEventDays } from './event-fixes.js';
import { tidyPosts } from './event-posts.js';
import { placeEvents } from './event-region.js';

/** How sure a copy's place is: its street address matched (or placed by hand), a pin from its source or a twin, none. */
const pinRank = (e) => (!Number.isFinite(e.lat) ? 0 : e.located === 'address' || e.located === 'manual' ? 2 : 1);

/**
 * Each event once. An id is the event's link and day (lib/events.js eventId), so two copies with
 * one id are one event, but the merge (lib/event-sources.js sameEvent) keeps both when their pins
 * or cities differ: on Dec 19 2026 a Houston market and a Fort Worth one were listed twice, and
 * the Manor Holiday Festival was in Austin and in Dallas. The copy whose place is surest stays;
 * then the one in the city most of its account's events are in; then the first. It keeps its own
 * facts and takes the hours and the day it was first seen from the other when it has none.
 * Returns { events, dropped: ["title: why"] }.
 */
export function oneEach(events) {
  const list = events ?? [];
  const perCity = new Map();
  const home = (e) => `${e.account ?? e.source}|${e.region}`;
  for (const e of list) perCity.set(home(e), (perCity.get(home(e)) ?? 0) + 1);
  const better = (a, b) => pinRank(a) - pinRank(b) || perCity.get(home(a)) - perCity.get(home(b));
  const at = new Map(), out = [], dropped = [];
  for (const e of list) {
    if (e.id == null || !at.has(e.id)) { if (e.id != null) at.set(e.id, out.length); out.push(e); continue; }
    const i = at.get(e.id);
    const [keep, other] = better(e, out[i]) > 0 ? [e, out[i]] : [out[i], e];
    out[i] = {
      ...keep,
      ...(!keep.startTime && other.startTime ? { startTime: other.startTime, ...(other.endTime ? { endTime: other.endTime } : {}) } : {}),
      ...(!keep.firstSeen && other.firstSeen ? { firstSeen: other.firstSeen } : {}),
    };
    dropped.push(`${keep.title}: listed twice, kept ${keep.region ?? 'the first'}${other.region === keep.region ? '' : ` over ${other.region}`}`);
  }
  return { events: out, dropped };
}

/** { events, log: [line] }: `instagram` is readInstagramAccounts()'s answer (lib/event-fixes.js). What the site and the database both get from a feed's events. */
export function publishedEvents(events, { eventDays = [], checked = [], regions, today, instagram }) {
  const days = applyEventDays(events, eventDays);
  const added = addCheckedEvents(days.events, checked, today);
  const placed = placeEvents(added.events, regions);
  const posts = tidyPosts(placed.events, { regions, ...instagram });
  const once = oneEach(posts.events);
  return {
    events: once.events,
    log: [
      ...days.applied.map((t) => `listed days: ${t}`), ...added.added.map((t) => `checked by hand: ${t}`),
      ...placed.changes.map((c) => `placed: ${c}`), ...posts.changes.map((c) => `post: ${c}`), ...once.dropped.map((d) => `once: ${d}`),
    ],
  };
}
