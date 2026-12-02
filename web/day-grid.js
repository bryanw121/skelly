// The 📅 calendar sheet's month (#280 follow-up: Today, then a calendar, on Events and Sports).
// Pure, tested in node (test/day-grid.test.mjs).
const pad = (n) => String(n).padStart(2, '0');

/** "2026-12" for a date. */
export const monthOf = (iso) => iso.slice(0, 7);
/** The month `n` months after `ym` ("2026-12", 1 → "2027-01"). */
export function addMonths(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`;
}
/**
 * The month as weeks of seven (Sunday first), each day its date or null outside the month.
 * @param {string} ym  "2026-12"
 * @returns {(string|null)[][]}
 */
export function monthGrid(ym) {
  const [y, m] = ym.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => `${ym}-${pad(i + 1)}`)];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
}
