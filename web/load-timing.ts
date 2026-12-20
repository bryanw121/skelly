// How long the first screen takes on people's devices (#258): once per page, when the open tab's
// first rows are on screen, one anonymous `load` usage event (lib/usage.js): ms since the page
// started, how long the tab's data file took to download, and the connection type. The Usage page
// shows the typical and slowest-10% times per tab and device against the budget.
import { track } from './usage.js';

const FIRST: Record<string, string> = {
  events: '#events .hm-row:not(.hm-wait), #events .hm-tile:not(.hm-wait), #events .empty, #events .ev-away',
  sports: '#list .row, #list .empty, #programs .prog, #programs .empty',
  saved: '#savedPanel .sv-day, #savedPanel .empty',
};
const DATA: Record<string, RegExp> = { events: /\/events\.json(\?|$)|\/v1\/events\?/, sports: /\/schedule\.json(\?|$)|\/v1\/sessions\?/ };

export function watchFirstScreen(tab: () => string, region: () => string | null) {
  if (typeof MutationObserver === 'undefined' || document.visibilityState === 'hidden') return; // a background tab's times aren't a wait anyone sat through
  const obs = new MutationObserver(check);
  function check() {
    const k = tab(), sel = FIRST[k];
    if (!sel || !document.querySelector(sel)) return;
    obs.disconnect();
    const file = DATA[k] && (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).find((e) => DATA[k].test(e.name));
    const net = (navigator as Navigator & { connection?: { effectiveType?: string } }).connection?.effectiveType;
    track('load', { tab: k, ms: Math.round(performance.now()), ...(file ? { data_ms: Math.round(file.duration) } : {}), ...(net ? { net } : {}), ...(region() ? { region: region()! } : {}) });
  }
  obs.observe(document.body, { childList: true, subtree: true });
  check();
  setTimeout(() => obs.disconnect(), 60e3);
  document.addEventListener('visibilitychange', () => obs.disconnect(), { once: true }); // left before it drew: not counted
}
