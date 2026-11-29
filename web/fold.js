// When the Sports head folds into one line on a phone (#255): scrolling down past the day strip
// folds it, scrolling back up a little (or reaching the top) unfolds it. Pure, so the thresholds
// are tested in node (test/fold.test.mjs).
export const FOLD_AT = 320; // px scrolled before it folds: past the day strip and the first card
export const TOP = 40; // this close to the top it is always open
export const UP = 48; // px scrolled up (in one go) that open it again

/**
 * The next fold state for a scroll from `from` to `to`, and where an upward run started.
 * @param {{ folded: boolean, upFrom: number | null }} s
 * @param {number} from
 * @param {number} to
 * @returns {{ folded: boolean, upFrom: number | null }}
 */
export function nextFold(s, from, to) {
  if (to <= TOP) return { folded: false, upFrom: null };
  if (to > from) return { folded: s.folded || to >= FOLD_AT, upFrom: null };
  if (to === from) return s;
  const upFrom = s.upFrom ?? from;
  return upFrom - to >= UP ? { folded: false, upFrom: null } : { folded: s.folded, upFrom };
}
