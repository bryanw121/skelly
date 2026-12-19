// Links out to a venue (moved out of web/app.js, #191): its booking or sign-up page opened on the
// chosen day, and what a session's sign-up says. Pure, tested in test/out-links.test.mjs.
import type { Signup } from './components/SessionsList';

export const NO_PRICE = 'Price not listed'; // a venue whose price we couldn't find says so rather than showing nothing

/**
 * The same booking or sign-up page, opened on the chosen day, for the systems whose links carry a date
 * (checked against each site: it shows that day). Anything else comes back unchanged, so it opens
 * wherever the venue's own page starts. OpenCourt, Arketa, CourtReserve and PlayByPoint links don't take one.
 */
export function onDay<T extends string | null | undefined>(url: T, iso: string | null | undefined): T | string {
  if (!url || !iso) return url;
  let u: URL;
  try { u = new URL(url); } catch { return url; }
  // PodPlay: /book/<area> -> /book/<area>/<date> (its own day links keep ?pod=)
  if (/\.podplay\.app$/.test(u.hostname) && /^\/book\/[^/]+(\/\d{4}-\d{2}-\d{2})?\/?$/.test(u.pathname)) {
    u.pathname = `${u.pathname.replace(/\/(\d{4}-\d{2}-\d{2})?\/?$/, '').replace(/\/\d{4}-\d{2}-\d{2}$/, '')}/${iso}`;
    return u.href;
  }
  // USTA PlayTennis "Book by date": the date rides in the hash.
  if (u.hostname === 'playtennis.usta.com' && /\/Booking\/BookByDate$/i.test(u.pathname)) return `${u.origin}${u.pathname}#?date=${iso}&role=guest`;
  // DaySmart (Dash) calendars: one day is start = end.
  if (u.hostname === 'apps.daysmartrecreation.com' && /calendar/.test(u.hash || u.pathname)) {
    const [path, q = ''] = (u.hash || '').split('?');
    const p = new URLSearchParams(q);
    p.set('start', iso); p.set('end', iso); p.delete('date');
    if (u.hash) { u.hash = `${path}?${p}`; return u.href; }
    for (const [k, v] of p) u.searchParams.set(k, v);
    return u.href;
  }
  return url;
}

/** A venue's booking calendar opened on `iso` when its platform supports it. */
export const calendarOn = (venue: { calendar?: string; calendarDay?: string }, iso: string) =>
  (venue.calendarDay && iso ? venue.calendarDay.replace('{date}', iso) : onDay(venue.calendar, iso)) ?? '';

type Signable = { date?: string | null; on?: string; f?: { k?: string }; signup?: { url?: string | null; label?: string; dropIn?: boolean } | null };
/** A session's sign-up: a link (opened on the session's day), just show up, or nothing once it's off. */
export function signupOf(x: Signable): Signup {
  if (x.f?.k === 'expired' || x.f?.k === 'canceled') return { kind: 'none' };
  const s = x.signup ?? {}, url = onDay(s.url, x.date || x.on);
  if (url && !s.dropIn) return { kind: 'link', url, label: s.label || 'Sign up' };
  if (url) return { kind: 'dropin', label: s.label || 'Drop in', url };
  return s.label ? { kind: 'dropin', label: s.label } : { kind: 'none' };
}
