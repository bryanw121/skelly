// The events feed (moved out of web/app.js, #191; per city since #258). A visitor whose city is
// known loads only that city's file (data/regions/<id>/events.json, about a third of the whole
// feed). How many are on in the other cities (the map's bubbles) is asked of /v1 when the map first
// needs it (#330). A first visit, or a city without its own file yet, loads the whole feed as before.
import type { CityCounts } from './city-counts.ts';
import type { EventsFeed } from './types';

type Feed = EventsFeed & { region?: string }; // a city's own file names its city
export type EventsDataCtx = {
  base: string;
  getJson: (url: string) => Promise<unknown>;
  /** The feed arrived, failed (`error` says why) or was dropped for another city's: read `feed` and redraw. */
  loaded: () => void;
  /** Every city's count of events coming up (web/city-counts.ts). */
  cityCounts: (today: string) => Promise<CityCounts>;
};

export function createEventsData(ctx: EventsDataCtx) {
  let feed: Feed | null = null, error: string | null = null, scope: string | null = null; // 'all', a city id, or nothing yet
  let counts: CityCounts | null = null, countsFor: string | null = null, noCounts = false, pending: string | null = null;
  const tell = (why: string | null) => { error = why; ctx.loaded(); };
  const all = () => ctx.getJson(`${ctx.base}events.json`).then((d) => { feed = d as Feed; scope = 'all'; tell(null); }, (e: Error) => { if (!feed) tell(e.message); });

  /** Make sure `region`'s events are here (null: the whole feed). */
  async function load(region: string | null) {
    if (feed && (scope === 'all' || scope === region)) return;
    const want = region ?? 'all';
    if (pending === want) return;
    pending = want;
    if (!region) { await all(); pending = null; return; }
    if (feed) { feed = null; scope = null; tell(null); } // another city: its list loads, not the last city's
    if (noCounts) { noCounts = false; countsFor = null; } // they didn't load: another city's map may ask again
    try {
      const d = (await ctx.getJson(`${ctx.base}regions/${region}/events.json`)) as Feed;
      if (pending === want) { feed = d; scope = region; tell(null); }
    } catch { if (pending === want) await all(); } // not split yet (an older deploy, a local copy): the whole feed
    if (pending === want) pending = null;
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
  return { load, upcoming, get feed() { return feed; }, get error() { return error; } };
}
