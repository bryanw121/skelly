// A city's events the way the Events list and map need them (#330): a short row for every event from
// /v1/event-index (enough to count, filter and sort on the phone), and the words (title, place, link)
// of the ones on screen from /v1/events?ids=, asked for as they come into view. The last answer stays
// on this device, so a return visit draws at once, and draws at all without a connection.
// web/events-data.ts decides when the list is read this way. test/events-part.test.mjs.
import type { EventsFeed, SkellyEvent } from './types';

type V1 = { get: (path: string) => Promise<unknown> };
type Store = Pick<Storage, 'getItem' | 'setItem'>;
export type PartFeed = EventsFeed & { region: string };
type Kept = { at: number; feed: PartFeed; events: SkellyEvent[] };

const KEY = 'skelly.events';
const AT_ONCE_MS = 24 * 3_600_000; // how old a kept copy may be and still draw first, while the new one is on its way
const KEEP = 120;                  // events kept on the device, the last ones seen
const BATCH = 50;                  // /v1's most ids in one call
const AGAIN_MS = 30_000;           // after a call that failed

export type PartCtx = {
  v1: V1; region: string; store: Store | null;
  /** More is here: draw again. */
  changed: () => void;
  /** The events on screen didn't come: settles once something else was tried. */
  failed: () => Promise<void>;
  now?: () => number;
  later?: (fn: () => void, ms: number) => void;
};

export function createEventsPart({ v1, region, store, changed, failed, now = Date.now, later = (fn, ms) => { setTimeout(fn, ms); } }: PartCtx) {
  let feed: PartFeed | null = null, saving = false, failedAt = -Infinity, flush: Promise<void> | null = null;
  const full = new Map<string, SkellyEvent>();
  const current = new Set<string>(); // full ones as of this index; an older one shows until its new copy is here
  const asking = new Map<string, Promise<void>>(), queue = new Set<string>();

  /** The copy on this device: drawn first when it's from the last day (`old`: however old it is). */
  function kept(old = false) {
    try {
      const k = JSON.parse(store?.getItem(KEY) ?? 'null') as Kept | null;
      if (k?.feed?.region !== region || !Array.isArray(k.feed.events) || (!old && now() - k.at > AT_ONCE_MS)) return false;
      feed = k.feed;
      for (const e of k.events) { full.set(e.id, e); current.add(e.id); }
      return true;
    } catch { return false; } // storage off, or a copy that doesn't read
  }
  function keep() {
    if (saving || !store) return;
    saving = true;
    later(() => {
      saving = false;
      try { store.setItem(KEY, JSON.stringify({ at: now(), feed, events: [...current].slice(-KEEP).map((id) => full.get(id)) })); } catch { /* storage off or full */ }
    }, 1000);
  }
  /** The city's index. Throws when /v1 doesn't have all of it: never a list that is quietly short. */
  async function load() {
    const r = (await v1.get(`event-index?city=${region}`)) as { generatedAt: string | null; next: string | null; data: SkellyEvent[] };
    if (!r.generatedAt || r.next) throw new Error(`/v1/event-index: ${r.next ? 'more than one page' : 'not written yet'}`);
    if (feed?.generatedAt !== r.generatedAt) current.clear();
    feed = { feedVersion: 1, region, generatedAt: r.generatedAt, events: r.data };
    keep();
  }
  async function batch(ids: string[]) {
    const asked = feed;
    try {
      const r = (await v1.get(`events?city=${region}&ids=${ids.join(',')}`)) as { data: SkellyEvent[] };
      for (const e of r.data) { full.set(e.id, e); current.add(e.id); }
      const gone = new Set(ids.filter((id) => !r.data.some((e) => e.id === id)));
      if (gone.size && feed === asked) feed = { ...feed!, events: feed!.events.filter((e) => !gone.has(e.id)) }; // taken down since the index was made
      keep();
    } catch {
      failedAt = now();
      await failed();
    } finally { for (const id of ids) asking.delete(id); }
    changed();
  }
  /** Have these events' words here. Calls made together go out as one; settles when they came or couldn't. */
  function need(ids: string[]): Promise<void> {
    const missing = ids.filter((id) => !current.has(id) && !asking.has(id));
    if (missing.length && now() - failedAt >= AGAIN_MS) {
      for (const id of missing) queue.add(id);
      flush ??= new Promise<void>((done) => later(done, 0)).then(async () => {
        const all = [...queue];
        queue.clear(); flush = null;
        const calls: Promise<void>[] = [];
        for (let i = 0; i < all.length; i += BATCH) calls.push(batch(all.slice(i, i + BATCH)));
        await Promise.all(calls);
      });
      for (const id of missing) asking.set(id, flush);
    }
    return Promise.all(ids.map((id) => asking.get(id))).then(() => {});
  }
  return { kept, load, need, full: (id: string) => full.get(id) ?? null, get feed() { return feed!; } };
}
export type EventsPart = ReturnType<typeof createEventsPart>;
