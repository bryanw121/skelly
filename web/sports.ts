// The sports Skelly lists and how each one's sessions are labelled and filtered (moved out of
// web/app.js, #191). Pure: test/sports.test.mjs.
type Tab = { label: string; c?: string; desc?: string };
type Sess = { sport?: string; surface?: string; type?: string; level?: string; title?: string };
export type Sport = {
  label: string; group: string; chart?: string; courts: boolean; noun: string; menu: string;
  by: 'surface' | null; tabs: Record<string, Tab>; color?: string; footer: string; empty?: string;
  filter?: { tabs: Record<string, Tab>; match: (x: Sess, tab: string) => boolean };
};

// Each sport's filter tabs (`by`: the session field they filter on, `tabs`: its values, labels and
// colors; none for a sport that doesn't need them), the glance chart's heading, and whether it has
// court calendars. Volleyball splits by surface. Skating has no tabs: nearly all of it is indoors,
// and the few holiday outdoor rinks are labelled on the session instead.
export const SPORTS: Record<string, Sport> = {
  volleyball: {
    label: 'Volleyball', group: 'Open play & training', courts: true, noun: 'sessions',
    menu: 'Open play, leagues and tournaments',
    by: 'surface',
    tabs: { indoor: { label: 'Indoor', c: 'var(--indoor)' }, sand: { label: 'Sand', c: 'var(--sand)' }, grass: { label: 'Grass', c: 'var(--grass)' } },
    footer: 'Times change; tap “Source” before you drive out.',
  },
  pickleball: {
    label: 'Pickleball', group: 'Open play', courts: false, noun: 'open-play sessions',
    menu: 'Open play, court booking, leagues and tournaments',
    by: 'surface',
    tabs: { indoor: { label: 'Indoor', c: 'var(--indoor)' }, outdoor: { label: 'Outdoor', c: 'var(--grass)' } },
    // Filtered by level, not surface: almost all of it is indoor, and level is what decides a session.
    filter: { tabs: { beginner: { label: 'Beginner', desc: 'Level 1 · DUPR under 3.0' }, intermediate: { label: 'Intermediate', desc: 'Levels 2–3 · DUPR 3.0–3.99' }, advanced: { label: 'Advanced', desc: 'Level 4 · DUPR 4.0 and up' } }, match: (x, tab) => { const b = levelBands(x); return !b.length || b.includes(tab); } },
    footer: 'Confirm times, final prices, skill requirements and availability with the venue before you go. Directory listings and published recurring hours are labeled.',
    empty: 'Try another day or surface. Only source-checked open play is listed; court rentals and general park hours are not scheduled sessions.',
  },
  ice_skating: {
    label: 'Ice skating', group: 'Public skate', chart: 'Public skate calendar', courts: false, noun: 'public skate sessions',
    menu: 'Public sessions and skate rental',
    by: null, tabs: {}, color: 'var(--rink)',
    footer: 'Rinks close for hockey and events; tap “Source” before you drive out.',
    empty: 'Rinks post public skate a week or two ahead; check another day.',
  },
};
export const sportOf = (x: Sess): string => (x.sport && SPORTS[x.sport] ? x.sport : 'volleyball');
export const byOf = (x: Sess) => SPORTS[sportOf(x)].by;
/** How a session is labelled and colored: its tab (e.g. Sand), or for a sport without tabs its type in the sport's color. */
export function tabOf(x: Sess): Tab {
  const sp = SPORTS[sportOf(x)];
  if (x.surface === 'unspecified') return { label: 'Court type unlisted', c: 'var(--muted)' };
  if (!sp.by) return { label: x.type || sp.label, c: sp.color! };
  return sp.tabs[x[sp.by] ?? ''] ?? { label: x[sp.by] || 'Other', c: 'var(--muted)' };
}
/** The filter buttons a sport offers: its level filter if it has one, else its surface tabs. */
export const tabsOf = (sport: string): Record<string, Tab> => SPORTS[sport].filter?.tabs ?? SPORTS[sport].tabs;
/**
 * Pickleball levels, read from the venue's own words, in order: Beginner / Intermediate / Advanced in
 * the title or level; else DUPR-style numbers (under 3.0 beginner, 3.0–3.99 intermediate, 4.0 up
 * advanced; "3.25+" spans upward); else "Level 1" beginner, 2–3 intermediate, 4+ advanced. Venues
 * label levels differently, so this is a best guess, and a session that states no level ([] here)
 * shows under every level.
 */
export function levelBands(x: Sess): string[] {
  const s = `${x.level || ''} ${x.title || ''}`.toLowerCase();
  const out = new Set<string>();
  if (/beginner|novice|intro/.test(s)) out.add('beginner');
  if (/intermediate/.test(s)) out.add('intermediate');
  if (/advanced/.test(s)) out.add('advanced');
  if (!out.size) {
    const nums = [...s.replace(/level \d/g, '').matchAll(/(?<![\d.$])([2-5](?:\.\d{1,2})?)(\+?)(?![\d.])/g)].map((m) => ({ n: +m[1], up: !!m[2] }));
    if (nums.length) {
      const lo = Math.min(...nums.map((m) => m.n)), hi = nums.some((m) => m.up) ? 5.5 : Math.max(...nums.map((m) => m.n));
      const BANDS = ['beginner', 'intermediate', 'advanced'], band = (n: number) => (n < 3 ? 0 : n < 4 ? 1 : 2);
      BANDS.slice(band(lo), band(hi) + 1).forEach((b) => out.add(b));
    }
  }
  if (!out.size) {
    const m = s.match(/level (\d)/);
    if (m) out.add(+m[1] <= 1 ? 'beginner' : +m[1] <= 3 ? 'intermediate' : 'advanced');
  }
  return [...out];
}
