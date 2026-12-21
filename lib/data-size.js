// The published files' sizes, run to run (#258): a file that suddenly grows makes every visit
// slower, so the scrape reports it (scrape.yml opens an issue; publishing goes ahead).
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const GROWTH = 1.25; // more than 25% bigger than what the run started from
export const MIN_BYTES = 50_000; // files under 50 KB can grow freely

/**
 * Files nobody downloads on a visit, kept in the Actions cache (#330), not with the published data: loaded
 * separately, so what the run started from may be an old copy of them.
 */
const NOT_COMPARED = /^public\/data\/(page-cache\.json$|avatars\/)/;
export const isCompared = (path) => !NOT_COMPARED.test(path);

/** The size in bytes of each compared JSON file under `root`'s public/data, by its path in the repo. */
export function dataSizes(root) {
  const files = (dir) => readdirSync(join(root, dir), { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : e.name.endsWith('.json') ? [`${dir}/${e.name}`] : []));
  return new Map(files('public/data').filter(isCompared).map((f) => [f, statSync(join(root, f)).size]));
}

/**
 * The files that grew past the limit: [{ file, before, after }] (sizes in bytes), biggest jump first.
 * @param {Map<string, number>} before sizes when the run started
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
