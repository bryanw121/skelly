// The page's clock: "now" in the city, and a redraw when it moves on.
//
// Dec 15 2026 (Bryan): Skelly kept showing events after they were over. The lists already drop what
// has ended, but only when they're drawn, and nothing redrew the page as time passed: a page (or the
// iOS app, which stays in memory) opened at 2 PM still listed a 2–4 PM event at 6 PM, and across
// midnight "today" stayed yesterday. watchClock redraws every few minutes while the page is on
// screen and as soon as it comes back, so what's listed always matches the time.
// test/clock.test.mjs holds this.

export type RegionNow = { iso: string; minutes: number };

/** "Now" in the city's time zone, wherever the viewer is: its day (YYYY-MM-DD) and minutes since midnight. */
export function regionNow(tz: string, at: Date = new Date()): RegionNow {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(at).map((p) => [p.type, p.value]));
  return { iso: `${parts.year}-${parts.month}-${parts.day}`, minutes: +parts.hour * 60 + +parts.minute };
}

/** While on screen, redraw at least this often (an event's end is never more than this out of date). */
export const REDRAW_MIN = 5;

type ClockEnv = {
  doc?: Pick<Document, 'addEventListener' | 'visibilityState'>;
  win?: Pick<Window, 'addEventListener'>;
  setInterval?: (fn: () => void, ms: number) => unknown;
};

/**
 * Calls `redraw` when the city's clock has moved on: at once when the day changes, every REDRAW_MIN
 * minutes while the page is visible, and on coming back to the page (tab switch, app resumed). Never
 * redraws when nothing changed, so an idle page isn't redrawn under someone's finger.
 * Returns `check`, for tests.
 */
export function watchClock(now: () => RegionNow, redraw: () => void, env: ClockEnv = {}) {
  const doc = env.doc ?? (typeof document !== 'undefined' ? document : undefined);
  const win = env.win ?? (typeof window !== 'undefined' ? window : undefined);
  const every = env.setInterval ?? ((fn: () => void, ms: number) => setInterval(fn, ms));
  let last = now();
  const check = (returning = false) => {
    if (doc && doc.visibilityState === 'hidden') return false;
    const n = now();
    const moved = n.iso !== last.iso ? true
      : returning ? n.minutes !== last.minutes
        : n.minutes - last.minutes >= REDRAW_MIN;
    if (!moved) return false;
    last = n;
    redraw();
    return true;
  };
  every(() => check(false), 60_000);
  doc?.addEventListener('visibilitychange', () => { check(true); });
  win?.addEventListener('pageshow', () => { check(true); });
  win?.addEventListener('focus', () => { check(true); });
  return check;
}
