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

// The calendar's range (#350), pure so node tests it (test/day-grid.test.mjs).
const ISO = /^\d{4}-\d{2}-\d{2}$/;
/**
 * The start and end a value names (end null for one day).
 * @param {string} on
 * @param {string} today
 * @returns {{ from: string, to: string | null }}
 */
export function pickedRange(on, today) {
  const [a, b] = on.split('..');
  if (ISO.test(a) && b && ISO.test(b)) return a <= b ? { from: a, to: b } : { from: b, to: a };
  return { from: ISO.test(a) ? a : today, to: null };
}
/**
 * The next range after a tap: a first tap starts it; a second ends it (swapped when earlier); a tap after a range starts over.
 * @param {{ from: string | null, to: string | null }} r
 * @param {string} iso
 * @returns {{ from: string, to: string | null }}
 */
export function tapDay(r, iso) {
  if (!r.from || r.to) return { from: iso, to: null };
  if (iso === r.from) return { from: iso, to: null };
  return iso < r.from ? { from: iso, to: r.from } : { from: r.from, to: iso };
}

