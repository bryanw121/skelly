// Clock times as the Sports tab writes them (moved out of web/app.js, #191). Times come from the
// feeds as "HH:MM"; the chart and the map count in minutes from midnight.
const pad = (n: number) => String(n).padStart(2, '0');
/** "19:30" -> 1170. */
export const mins = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
/** 1170 -> "19:30". */
export const hhmm = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
/** When something ends, in minutes: midnight ("00:00") is the end of the day, not its start. */
export const endMins = (t: string) => mins(t) || 1440;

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
