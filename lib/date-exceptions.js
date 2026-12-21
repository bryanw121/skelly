// A weekly session's days that differ from the rest of its season (#504): `exceptions` maps a date to
// other hours, { start, end }, or to null when it's closed that day. Dec 21 2026: a rink's note said
// "Closed Christmas Day; closes at 6pm Christmas Eve", and the list still showed it open 11am to 9pm
// on both, because nothing but the note could say so. Both places that lay a week out on dates read
// it here (lib/occurrences.js, web/day-sessions.ts). Pure.

/** The session with its hours on that date, or null when it's closed then. */
export function onDate(s, iso) {
  const other = s.exceptions?.[iso];
  return other === undefined ? s : other === null ? null : { ...s, start: other.start, end: other.end };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/, TIME = /^\d{2}:\d{2}$/;

/** What's wrong with a session's `exceptions` ([] when nothing is). A typo must not quietly show the usual hours. */
export function exceptionProblems(s) {
  if (s.exceptions == null) return [];
  if (typeof s.exceptions !== 'object' || Array.isArray(s.exceptions)) return ['exceptions must map a date to hours, or to null'];
  if (s.date) return ['exceptions are for weekly sessions'];
  return Object.entries(s.exceptions).flatMap(([d, h]) => {
    if (!DATE.test(d) || Number.isNaN(Date.parse(d)) || new Date(d).toISOString().slice(0, 10) !== d) return [`bad exception date "${d}"`];
    if ((s.startsOn && d < s.startsOn) || (s.validUntil && d > s.validUntil)) return [`exception ${d} is outside the season`];
    return h === null || (TIME.test(h?.start) && TIME.test(h?.end) && h.end > h.start) ? [] : [`bad exception hours on ${d}`];
  });
}
