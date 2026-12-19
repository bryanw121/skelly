// Usage (web/usage.js): taps out to a source (book, event page, Instagram, map, calendar) and Details
// opened, wherever on the page they are. The only code that listens to the whole page's taps: it
// counts them and never acts on one; what a button does is in its own component (test/taps.test.mjs).
import { track } from './usage.js';

export type UsageTapsCtx = { section: () => string; sport: () => string; region: () => string | undefined };

/** Where a link out goes: Instagram, a map, a sign-up or booking, or a page. */
export function outLink(href: string, signup: boolean): { link: string; source: string } {
  let host = '';
  try { host = new URL(href).hostname.replace(/^www\./, ''); } catch { /* not an address */ }
  const link = /instagram\.com$/.test(host) ? 'instagram'
    : /google\.[a-z.]+$|maps\.apple\.com$|openstreetmap\.org$/.test(host) && /map|dir/i.test(href) ? 'map'
      : signup ? 'book' : 'page';
  return { link, source: host.slice(0, 60) };
}

export function initUsageTaps(ctx: UsageTapsCtx) {
  document.addEventListener('click', (e) => {
    const t = e.target as Element, tab = ctx.section(), region = ctx.region();
    if (t.closest('#calGoogle, [data-ics]')) { track('out', { tab, link: 'calendar', region }); return; }
    const a = t.closest<HTMLAnchorElement>('a[href^="http"]');
    if (a && !a.href.startsWith(location.origin)) track('out', { tab, ...outLink(a.href, a.matches('.signup, .book, .go-btn')), region });
  }, true);
  document.addEventListener('toggle', (e) => {
    const d = e.target as HTMLDetailsElement;
    if (!d.open || !d.matches?.('details.more')) return;
    const row = d.closest('.row'), tab = ctx.section();
    track('detail', { tab, sport: tab === 'sports' ? ctx.sport() : undefined, kind: row?.classList.contains('ev-row') ? 'event' : 'session', source: row?.querySelector('.via')?.textContent?.replace(/^Found via /, '').slice(0, 40), region: ctx.region() });
  }, true);
}
