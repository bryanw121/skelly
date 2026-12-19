// Days as the Sports tab counts and writes them (moved out of web/app.js, #191). A day is
// "YYYY-MM-DD" in the city's own calendar, so none of this depends on the viewer's time zone.
const parts = (iso: string) => iso.split('-').map(Number) as [number, number, number];
export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const addDays = (iso: string, n: number) => { const [y, m, d] = parts(iso); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
/** 0 (Sunday) to 6. */
export const dowOf = (iso: string) => { const [y, m, d] = parts(iso); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
/** Whole days from one day to another (negative when `to` is earlier). */
export const daysBetween = (from: string, to: string) => { const at = (iso: string) => { const [y, m, d] = parts(iso); return Date.UTC(y, m - 1, d); }; return Math.round((at(to) - at(from)) / 864e5); };
/** A date always says its day of the week ("Fri, Nov 20"), unless the caller asks for another shape (a month, a year). */
export const fmtDate = (iso: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' }) => { const [y, m, d] = parts(iso); return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' }); };
