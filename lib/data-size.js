// The published files' sizes, run to run (#258): a file that suddenly grows makes every visit
// slower, so the scrape reports it (scrape.yml opens an issue; publishing goes ahead). Pure.
export const GROWTH = 1.25; // more than 25% bigger than the published copy
export const MIN_BYTES = 50_000; // files under 50 KB can grow freely

/**
 * Files nobody downloads on a visit, whose copy on the data branch no longer changes (they live in the
 * Actions cache, #330): compared with that old copy they would be reported on every run once 25% past it.
 */
const NOT_COMPARED = /^public\/data\/(page-cache\.json$|avatars\/)/;
export const isCompared = (path) => !NOT_COMPARED.test(path);

/**
 * The files that grew past the limit: [{ file, before, after }] (sizes in bytes), biggest jump first.
 * @param {Map<string, number>} before published sizes
 * @param {Map<string, number>} after this run's sizes
 */
export function grown(before, after, { growth = GROWTH, minBytes = MIN_BYTES } = {}) {
  const out = [];
  for (const [file, size] of after) {
    const was = before.get(file);
    if (was == null || size < minBytes || size <= was * growth) continue;
    out.push({ file, before: was, after: size });
  }
  return out.sort((a, b) => b.after / b.before - a.after / a.before);
}

/** The issue body: one line per file. */
export const grownReport = (rows) => (rows.length ? `These published files grew more than ${Math.round((GROWTH - 1) * 100)}% in one refresh, which slows every visit (#258). Published anyway; check what's new in them:\n\n${rows.map((r) => `- \`${r.file}\`: ${Math.round(r.before / 1024)} KB → ${Math.round(r.after / 1024)} KB (+${Math.round((r.after / r.before - 1) * 100)}%)`).join('\n')}\n` : '');
