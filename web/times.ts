// Clock times as the Sports tab writes them (moved out of web/app.js, #191). Times come from the
// feeds as "HH:MM"; the chart and the map count in minutes from midnight.
const pad = (n: number) => String(n).padStart(2, '0');
/** "19:30" -> 1170. */
export const mins = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
/** 1170 -> "19:30". */
export const hhmm = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
/** When something ends, in minutes: midnight ("00:00") is the end of the day, not its start. */
export const endMins = (t: string) => mins(t) || 1440;

type Hours = { start?: string | null; end?: string | null };
/** When a session ends, in minutes from its own day's midnight: an end at or before its start ("10pm–midnight", "9pm–1am") is after midnight. */
const endOf = (x: Hours) => { const e = endMins(x.end!); return x.start && e <= mins(x.start) ? e + 1440 : e; };
/** Over by `now` (minutes, on its day). No end listed: never. */
export const hasEnded = (x: Hours, now: number) => !!x.end && endOf(x) <= now;
/** Going on at `now`. */
export const isLive = (x: Hours, now: number) => !!x.start && !!x.end && mins(x.start) <= now && now < endOf(x);

const parts = (t: string) => { const [h24, m] = t.split(':').map(Number); const h = h24 % 24; return { t: `${h % 12 || 12}${m ? `:${pad(m)}` : ''}`, pm: h >= 12 }; };
/** "19:30" -> "7:30pm"; no time -> "TBD". */
export function fmtT(t: string | null | undefined) {
  if (!t) return 'TBD';
  const p = parts(t);
  return `${p.t}${p.pm ? 'pm' : 'am'}`;
}
/** The same from minutes. */
export const fmtMin = (m: number) => fmtT(hhmm(m));
/** Minutes, as short as a chart or pin has room for: "8p", "9:30a". */
export const shortMin = (m: number) => fmtMin(m).replace(/m$/, '');
/** Compact range for chart bars: "8–10p", "9–11:30p", "10:30a–1:30p" (the full range is in the tooltip). */
export function fmtRange(a: number, b: number) {
  const s = parts(hhmm(a)), e = parts(hhmm(b));
  return `${s.t}${s.pm === e.pm ? '' : s.pm ? 'p' : 'a'}–${e.t}${e.pm ? 'p' : 'a'}`;
}
/** An event's hours ("11am", "5pm–10pm"), or '' when its source gave none. */
export const eventHours = (ev: { startTime?: string; endTime?: string }, fmt: (t: string) => string = fmtT) => (ev.startTime ? `${fmt(ev.startTime)}${ev.endTime ? `–${fmt(ev.endTime)}` : ''}` : '');
