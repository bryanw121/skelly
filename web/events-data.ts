// The events feed (moved out of web/app.js, #191; per city since #258). A visitor whose city is
// known loads only that city's file (data/regions/<id>/events.json, about a third of the whole
// feed) and a small summary that counts what's on in the other cities (the city list, the map's
// bubbles). A first visit, or a city without its own file yet, loads the whole feed as before.
import { upcomingIn } from '../lib/events-split.js';

type Feed = { events: { region?: string; startDate: string; endDate?: string }[]; region?: string; generatedAt: string; markets?: unknown[] };
type Summary = { regions: Record<string, { ends: string[] }> };
export type EventsDataCtx = {
  base: string;
  getJson: (url: string) => Promise<unknown>;
  /** The feed arrived (or failed: error set). */
  loaded: (feed: Feed | null, error: string | null) => void;
};

export function createEventsData(ctx: EventsDataCtx) {
  let feed: Feed | null = null, scope: string | null = null; // 'all', a city id, or nothing yet
  let summary: Summary | null = null, pending: string | null = null;
  const all = () => ctx.getJson(`${ctx.base}events.json`).then((d) => { feed = d as Feed; scope = 'all'; ctx.loaded(feed, null); }, (e: Error) => { if (!feed) ctx.loaded(null, e.message); });

  /** Make sure `region`'s events are here (null: the whole feed). */
  async function load(region: string | null) {
    if (feed && (scope === 'all' || scope === region)) return;
    const want = region ?? 'all';
    if (pending === want) return;
    pending = want;
    if (!region) { await all(); pending = null; return; }
    if (feed) { feed = null; scope = null; ctx.loaded(null, null); } // another city: its list loads, not the last city's
    if (!summary) ctx.getJson(`${ctx.base}events-summary.json`).then((s) => { summary = s as Summary; if (feed) ctx.loaded(feed, null); }, () => {});
    try {
      const d = (await ctx.getJson(`${ctx.base}regions/${region}/events.json`)) as Feed;
      if (pending === want) { feed = d; scope = region; ctx.loaded(feed, null); }
    } catch { if (pending === want) await all(); } // not split yet (an older deploy, a local copy): the whole feed
    if (pending === want) pending = null;
  }
  /** How many of a city's events are on or after `today`: from the feed when it has that city, else the summary. */
  function upcoming(id: string, today: string) {
    if (feed && (scope === 'all' || scope === id)) return feed.events.filter((e) => (e.region ?? feed!.region ?? 'austin') === id && (e.endDate ?? e.startDate) >= today).length;
    return upcomingIn(summary, id, today);
  }
  return { load, upcoming };
}
