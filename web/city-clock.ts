// The open city's clock (moved out of web/app.js, #191): its time zone, "now" there, and the week from
// today. Everything date- and time-like on the page reads it, so the times are the city's wherever the
// viewer is. Before a city is open it is the viewer's own clock. test/open-city.test.mjs.
import { addDays } from './dates.ts';
import { regionNow, type RegionNow } from './clock.ts';

export function createCityClock(now: (tz: string) => RegionNow = regionNow, own = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  let tz = own, at = now(tz), week: string[] = [];
  function set() { at = now(tz); week = Array.from({ length: 7 }, (_, i) => addDays(at.iso, i)); }
  set();
  return {
    tz: () => tz,
    /** "Now" as of the last `set`: the lists, the chart and the counts of one draw agree. */
    now: () => at,
    today: () => at.iso,
    /** Seven days, today first. */
    week: () => week,
    /** "Now" this moment. */
    live: () => now(tz),
    /** Time has passed, or another city is open (its time zone). */
    set(zone?: string) { tz = zone ?? tz; set(); },
  };
}
export type CityClock = ReturnType<typeof createCityClock>;
