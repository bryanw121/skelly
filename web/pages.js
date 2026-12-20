// Where the published data and map files are. The site's own addresses (skellyevents.com,
// *.vercel.app) serve only the pages; data/ and maps/ are on GitHub Pages, whose address follows
// the repository's name. The repository was renamed schelagg -> skelly on Nov 19, 2026, which moved
// it with no redirect and took the site down; both names are tried (the current one first) and
// the one that answers is remembered for the visit.
const BASES = ['https://bryanw121.github.io/skelly/', 'https://bryanw121.github.io/schelagg/'];
const here = typeof location !== 'undefined' ? location.hostname : 'localhost';
/**
 * Whether data/ and maps/ are elsewhere (on GitHub Pages) rather than next to the page. A page not
 * served over http(s) is the iOS app, which holds the code only (vite.config.js leaves data and
 * maps out): before Dec 6 2026 it counted as a local copy, so the app asked itself for its map and
 * pictures and showed neither.
 */
export const offPages = (loc) => (!!loc?.protocol && !/^https?:$/.test(loc.protocol)) || !/(^|\.)github\.io$|^localhost$|^127\.0\.0\.1$/.test(loc?.hostname ?? 'localhost');
export const OFF_PAGES = offPages(typeof location !== 'undefined' ? location : undefined);
/** The site's own addresses, where vercel.json passes /data/* through to GitHub Pages (#258). */
export const OWN_HOST = /(^|\.)skellyevents\.com$|\.vercel\.app$/;

/**
 * Where to read data/ from (#258): on the site's own addresses, the same address (vercel.json
 * forwards /data/* to GitHub Pages), so a phone opens no second connection and makes no check
 * first; elsewhere, `pages` (GitHub Pages or a local copy).
 */
export const dataBase = (pages, host = here) => (OWN_HOST.test(host) ? '' : pages);

/** The first base whose maps/maps.json answers (the maps stay published, data/ goes: #330); the first one when none does. */
export async function firstUp(bases, { fetch: f = globalThis.fetch, timeoutMs = 6000 } = {}) {
  for (const base of bases) {
    try { const r = await f(`${base}maps/maps.json`, { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) }); if (r.ok) return base; } catch { /* try the next */ }
  }
  return bases[0];
}

/** '' on GitHub Pages or a local copy (files sit next to the page); otherwise the Pages address that works. */
export async function pagesBase() {
  if (!OFF_PAGES) return '';
  if (OWN_HOST.test(here)) return BASES[0]; // only the map files come from here; data/ is same-address (dataBase)
  // Remembered for a day on this device (#258): a return visit skips the check's round trip.
  try { const saved = JSON.parse(localStorage.getItem('skelly.pages') || 'null'); if (BASES.includes(saved?.base) && Date.now() - saved.at < 864e5) return saved.base; } catch { /* private mode */ }
  const base = await firstUp(BASES);
  try { localStorage.setItem('skelly.pages', JSON.stringify({ base, at: Date.now() })); } catch { /* fine */ }
  return base;
}
