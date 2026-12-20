// The events feed (moved out of web/app.js, #191; per city since #258). Where the site has /v1, a list
// on a phone reads only what is on screen (web/events-part.ts, #330). What needs every event's words
// (the map and its pins, a word search, the markets) still loads the city's published file
// (data/regions/<id>/events.json), which also stands in when /v1 is slow or doesn't answer. A first
// visit, or a city without its own file yet, loads the whole feed. How many are on in the other
// cities (the map's bubbles) is asked of /v1 when the map first needs it.
import type { CityCounts } from './city-counts.ts';
import { createEventsPart, type EventsPart, type PartCtx } from './events-part.ts';
import type { EventsFeed, SkellyEvent } from './types';

type Feed = EventsFeed & { region?: string }; // a city's own file names its city
export type EventsDataCtx = {
  base: string;
  getJson: (url: string) => Promise<unknown>;
  /** The feed arrived, failed (`error` says why) or was dropped for another city's: read `feed` and redraw. */
  loaded: () => void;
  /** Every city's count of events coming up (web/city-counts.ts). */
  cityCounts: (today: string) => Promise<CityCounts>;
  /** /v1 on this page (web/v1.ts), or null where there is none. */
  v1?: () => PartCtx['v1'] | null;
  /** What's open needs every event's words, not only those on screen. */
  everything?: () => boolean;
  store?: PartCtx['store'];
  slowMs?: number;
};
/** How long a first draw waits for /v1 before the published file is asked too. */
const SLOW_MS = 1500;
const AGAIN_MS = 30_000;

export function createEventsData(ctx: EventsDataCtx) {
  let feed: Feed | null = null, error: string | null = null, scope: string | null = null; // 'all', a city id, or nothing yet
  let part: EventsPart | null = null, older = false; // the feed is /v1's index; it is the kept copy, and the new one is on its way
  let filing: Promise<void> | null = null, missed: string | null = null, missedAt = -Infinity; // the file while `part` is on screen
  let counts: CityCounts | null = null, countsFor: string | null = null, noCounts = false, pending: string | null = null;
  const tell = (why: string | null) => { error = why; ctx.loaded(); };
  const everything = () => ctx.everything?.() ?? true;
  const use = (d: Feed, s: string, p: EventsPart | null = null) => { feed = d; scope = s; part = p; older = false; tell(null); };
  const all = () => ctx.getJson(`${ctx.base}events.json`).then((d) => use(d as Feed, 'all'), (e: Error) => { if (!feed) tell(e.message); });
  const file = async (region: string) => (await ctx.getJson(`${ctx.base}regions/${region}/events.json`)) as Feed;

  /** Make sure `region`'s events are here (null: the whole feed). */
  async function load(region: string | null) {
    if (feed && (scope === 'all' || scope === region)) return;
    const want = region ?? 'all';
    if (pending === want) return;
    pending = want;
    if (!region) { await all(); if (pending === want) pending = null; return; }
    if (feed) { feed = null; scope = null; part = null; tell(null); } // another city: its list loads, not the last city's
    if (noCounts) { noCounts = false; countsFor = null; } // they didn't load: another city's map may ask again
    const v1 = everything() ? null : ctx.v1?.();
    const p: EventsPart | null = v1 ? createEventsPart({
      v1, region, store: ctx.store ?? null,
      changed: () => { if (part === p) { feed = p!.feed; tell(null); } },
      failed: async () => { if (part === p) await whole(); },
    }) : null;
    /** Still wanted, and the file hasn't come in meanwhile (`whole`). */
    const open = () => pending === want && !(feed && !part);
    let got: Promise<boolean> | null = null;
    if (p) {
      if (p.kept()) { use(p.feed, region, p); older = true; }
      got = p.load().then(() => true, () => false);
      const slow = new Promise<boolean>((r) => setTimeout(r, ctx.slowMs ?? SLOW_MS, false));
      const first = older ? await got : await Promise.race([got, slow]);
      if (first && open()) use(p.feed, region, p);
      older = false;
      if (!first) void got.then((ok) => { if (ok && open() && !part) use(p.feed, region, p); }); // whichever comes first
    }
    /** /v1 didn't have it, or hasn't answered yet. */
    const still = async () => open() && (!part || !(await got));
    if (await still()) {
      try {
        const d = await file(region);
        if (await still()) use(d, region);
      } catch {
        // No connection, or not split yet (an older deploy, a local copy).
        if (p && ((await got) || p.kept(true))) { if (open()) use(p.feed, region, p); } else if (open()) await all();
      }
    }
    if (pending === want) pending = null;
  }
  /** Every event's words: the city's file in place of the rows on screen. */
  function whole(): Promise<void> {
    const region = scope;
    if (!part || !region || Date.now() - missedAt < AGAIN_MS) return filing ?? Promise.resolve();
    return (filing ??= file(region).then((d) => { if (part && scope === region) use(d, region); missed = null; },
      (e: Error) => { missed = e.message; missedAt = Date.now(); }).then(() => { filing = null; if (missed) ctx.loaded(); }));
  }
  /** How many of a city's events are on or after `today`: from the feed when it has that city, else asked for once a day, then drawn. */
  function upcoming(id: string, today: string) {
    if (feed && (scope === 'all' || scope === id)) return feed.events.filter((e) => (e.region ?? feed!.region ?? 'austin') === id && (e.endDate ?? e.startDate) >= today).length;
    if (countsFor !== today) {
      countsFor = today;
      ctx.cityCounts(today).then((c) => { if (countsFor !== today) return; counts = c; if (feed) tell(null); }, () => { noCounts = true; });
    }
    return counts?.[id] ?? 0;
  }
  return {
    load, upcoming, whole,
    /** An event with its words, or null when only its index row is here. */
    full: <E extends SkellyEvent>(ev: E): E | null => (part ? (part.full(ev.id) as E | null) : ev),
    /** Have the words of these here. */
    need: (ids: string[]) => part?.need(ids) ?? Promise.resolve(),
    /** Something open needs every event's words and they aren't here yet (asks for them). */
    waiting() { if (!part || !everything()) return false; void whole(); return true; },
    get feed() { return feed; }, get error() { return error ?? missed; },
    get older() { return older; },
  };
}
