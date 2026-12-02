// Sports' When chips (#280): which of this week's seven days "This weekend" means, and the map's
// places for more than one day. Pure, tested in node (test/sport-days.test.mjs).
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

/** Places of several days in one list, each place once (the first day's copy is kept). */
export function mergePlaces(lists) {
  const seen = new Set();
  return lists.flat().filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));
}
