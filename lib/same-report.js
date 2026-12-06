// A report issue is commented on only when what it says changes (scrape.yml). Reports carry the
// day they were written ("Sources that failed on 2026-12-06"), so comparing text as-is posted the
// same Georgetown failure every day for a month (#53, Nov 5 to Dec 6, 2026). Compare without
// dates and times. Pure.
const DATES = /\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?Z?)?\b/g;

export const reportKey = (text) => String(text ?? '').replace(DATES, '<date>').replace(/\s+/g, ' ').trim();

/** True when two reports say the same thing apart from their dates. */
export const sameReport = (a, b) => reportKey(a) === reportKey(b);
