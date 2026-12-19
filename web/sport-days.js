// Sports' When chips (#280): which of this week's seven days "This weekend" means, and the days a
// range picks. Pure, tested in node (test/sport-days.test.mjs).
const dow = (iso) => new Date(`${iso}T12:00:00Z`).getUTCDay();

/**
 * The indexes into `week` (today first) of the coming Saturday and Sunday: on a Saturday, today and
 * tomorrow; on a Sunday, today alone.
 * @param {string[]} week
 * @returns {number[]}
 */
export function weekendOf(week) {
  const sat = week.findIndex((iso) => dow(iso) === 6);
  if (dow(week[0]) === 0) return [0];
  return [sat, sat + 1].filter((i) => i >= 0 && i < week.length);
}

/**
 * Sports' picked days (#350): `di` to `to` (indexes into `week`), one day when `to` isn't past `di`.
 * @param {{ di: number, to: number }} st
 * @param {string[]} week
 */
export const sportDays = (st, week) => week.slice(st.di, Math.max(st.di, st.to) + 1);

/**
 * Set Sports' days from the calendar or a link: 'today', a date, 'a..b', or an old link's 'weekend'.
 * Days outside the week are clamped to it; a range wholly outside it is today.
 * @param {{ di: number, to: number }} st
 * @param {string} v
 * @param {string[]} week
 */
export function setSportDays(st, v, week) {
  const at = (iso) => { const i = week.indexOf(iso); return i >= 0 ? i : iso > week[week.length - 1] ? week.length - 1 : 0; };
  let a = 0, b = 0;
  if (v === 'weekend') { const w = weekendOf(week); a = w[0] ?? 0; b = w[w.length - 1] ?? a; }
  else if (/^\d{4}-\d{2}-\d{2}\.\.\d{4}-\d{2}-\d{2}$/.test(v ?? '')) {
    const [x, y] = v.split('..').sort();
    if (y >= week[0] && x <= week[week.length - 1]) { a = at(x < week[0] ? week[0] : x); b = at(y); }
  } else if (week.includes(v)) a = b = week.indexOf(v);
  st.di = a; st.to = b;
}

/** The calendar's value for Sports' days: 'today', a date or 'a..b'. */
export const sportWhen = (st, week) => (st.to > st.di ? `${week[st.di]}..${week[st.to]}` : st.di === 0 ? 'today' : week[st.di]);
