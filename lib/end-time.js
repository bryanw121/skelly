// When an event's listed end can be true, shared by the feed (lib/event-times.js) and the site
// (web/home.js hoursOf, web/calendar.js) so both read "8 PM–2 PM" the same way (Dec 16 2026).
// Tiny and import-free on purpose: the site's first load is budgeted (web/perf-budget.json).

/** An end at or before this, earlier than the start, is after midnight ("9 PM–2 AM"). */
export const NIGHT_END = '06:00';
/** Whether an end earlier than the start means the next morning (not a mistake). */
export const endsNextDay = (start, end) => !!start && !!end && end < start && end <= NIGHT_END;
/** Whether `end` can close something that starts at `start`. */
export const goodEnd = (start, end) => !!start && !!end && (end > start || endsNextDay(start, end));
