// Usage (web/usage.js): the page opening, then each change of tab, sport, view, city or list/map, one
// event per change (moved out of web/app.js, #191). test/usage-view.test.mjs.
import { normalWhen } from './home.js';
import { startPings, track } from './usage.js';
import type { ViewState } from './view-state.ts';

export type UsageViewCtx = {
  st: Pick<ViewState, 'section' | 'sport' | 'layout' | 'view' | 'evWhen' | 'region'>;
  /** The city the page is showing, once the cities are here. */
  open: () => { id: string } | null;
  /** The cities are here, so the first event can say which one is open. */
  ready: () => boolean;
  today: () => string;
  env?: { track: (name: string, props: Record<string, unknown>) => void; startPings: (props: () => Record<string, unknown>) => void; sinceOpen: () => number; later: (fn: () => void, ms: number) => void };
};
/** The site someone came from, or nothing (typed in, a bookmark, our own page). */
const cameFrom = () => { try { const host = new URL(document.referrer).host; return host !== location.host ? host : undefined; } catch { return undefined; } };

export function createUsageView({ st, env = { track, startPings, sinceOpen: () => performance.now(), later: (fn, ms) => { setTimeout(fn, ms); } }, ...ctx }: UsageViewCtx) {
  let last: string | null = null;
  /** The city: the open one, else the saved or linked one. Not known yet: nothing, never a guess (until Dec 19 2026 it said Austin). */
  const region = () => ctx.open()?.id ?? st.region ?? undefined;
  function note() {
    // Wait (up to 3 s) for the city, so the first event says where; then record it either way.
    if (!ctx.ready() && env.sinceOpen() < 3000) { env.later(note, 300); return; }
    const sports = st.section === 'sports';
    const w = { tab: st.section, sport: sports ? st.sport : undefined, region: region(), layout: st.layout, how: sports ? st.view : st.section === 'events' ? normalWhen(st.evWhen, ctx.today()) : undefined };
    const key = JSON.stringify(w);
    if (key === last) return;
    const first = last === null;
    last = key;
    if (!first) { env.track('view', w); return; }
    env.track('open', { ...w, ref: typeof document === 'undefined' ? undefined : cameFrom() });
    env.startPings(() => ({ tab: st.section, region: region() }));
  }
  return { note, region };
}
