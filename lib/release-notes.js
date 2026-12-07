// What a TestFlight build changed, in plain words (Dec 7 2026, Bryan: "the skelly build keeps
// changing but I have no idea what changes have been made"). From the merged PR titles since the
// last build: the behind-the-scenes ones (CI, tests, refactors, recordings) are left out, and the
// PR numbers dropped. Pure; scripts/testflight-notes.mjs sends it to App Store Connect.

/** Titles that change nothing a tester sees. */
const BEHIND = /^(ci\b|ci:|canary|tests?\b|docs?\b|simulator check|ios app ci|app\.js → modules|refactor|chore|build:|deps?\b|bump\b)/i;
export const MAX_NOTES = 4000; // App Store Connect's limit for "What to Test"

/** One line per change, newest first. */
export function releaseNotes(titles, { max = MAX_NOTES } = {}) {
  const lines = [];
  const seen = new Set();
  for (const raw of titles) {
    const t = String(raw ?? '').replace(/\s*\(#\d+\)/g, '').replace(/\s*\(#\d+\)\s*$/, '').trim();
    if (!t || BEHIND.test(t) || /^Merge /.test(t) || seen.has(t)) continue;
    seen.add(t);
    lines.push(`• ${t}`);
  }
  if (!lines.length) return 'Behind-the-scenes changes only: nothing new to test.';
  let out = 'New in this build:\n';
  for (const l of lines) {
    if ((out + l + '\n').length > max - 20) { out += '• …and more'; break; }
    out += `${l}\n`;
  }
  return out.trim();
}
