// Where the published data and map files are. The site's own addresses (skellyevents.com,
// *.vercel.app) serve only the pages; data/ and maps/ are on GitHub Pages, whose address follows
// the repository's name. The repository was renamed schelagg -> skelly on Nov 19, 2026, which moved
// it with no redirect and took the site down; both names are tried (the current one first) and
// the one that answers is remembered for the visit.
const BASES = ['https://bryanw121.github.io/skelly/', 'https://bryanw121.github.io/schelagg/'];
const here = typeof location !== 'undefined' ? location.hostname : 'localhost';
export const OFF_PAGES = !/(^|\.)github\.io$|^localhost$|^127\.0\.0\.1$/.test(here);

/** The first base whose data/index.json answers; the first one when none does (its error is then shown as usual). */
export async function firstUp(bases, { fetch: f = globalThis.fetch, timeoutMs = 6000 } = {}) {
  for (const base of bases) {
    try { const r = await f(`${base}data/index.json`, { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) }); if (r.ok) return base; } catch { /* try the next */ }
  }
  return bases[0];
}

/** '' on GitHub Pages or a local copy (files sit next to the page); otherwise the Pages address that works. */
export async function pagesBase() {
  if (!OFF_PAGES) return '';
  // Remembered for a day on this device (#258): a return visit skips the check's round trip.
  try { const saved = JSON.parse(localStorage.getItem('skelly.pages') || 'null'); if (BASES.includes(saved?.base) && Date.now() - saved.at < 864e5) return saved.base; } catch { /* private mode */ }
  const base = await firstUp(BASES);
  try { localStorage.setItem('skelly.pages', JSON.stringify({ base, at: Date.now() })); } catch { /* fine */ }
  return base;
}
