// Coming back to the iOS app shows what was open (Dec 6 2026, Bryan: he opened an Instagram post
// from Skelly and came back to the Events front page). Leaving the app lets iOS reload the page:
// the over-the-air update switches bundles the next time the app comes to the front
// (web/live-update.js), and iOS can drop a backgrounded web view. Either way the page restarted at
// its bare address. Everything on screen is in the address (the view, day, filters, the open event
// or place), so the app keeps it whenever it leaves the front and puts it back when it restarts
// without an address of its own. Pure; web/native-app.js wires it up (test/resume-view.test.mjs).

export const RESUME_KEY = 'skelly.resume';
/** Older than this, a restart is a fresh start (the app was put away, not just left for a moment). */
export const RESUME_MAX_AGE_MS = 30 * 60 * 1000;

/** Keep the address the app is leaving on. */
export function saveView(loc, storage, now = Date.now()) {
  try { storage.setItem(RESUME_KEY, JSON.stringify({ search: loc.search, at: now })); } catch {}
}

/** The address to put back on a restart, or null: only when the app opened bare and left recently. */
export function resumeSearch(loc, storage, now = Date.now()) {
  if (loc.search) return null; // opened with its own address (a link, the widget): that wins
  try {
    const s = JSON.parse(storage.getItem(RESUME_KEY) ?? 'null');
    if (!s || typeof s.search !== 'string' || !s.search.startsWith('?') || !(now - s.at < RESUME_MAX_AGE_MS && now >= s.at)) return null;
    return s.search;
  } catch { return null; }
}
