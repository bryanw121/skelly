// The Sports head on a phone (moved out of web/app.js, #191): the sport chips, day strip,
// Open play · Courts · Leagues and the pills fold into one line that says what is chosen
// ("Sun 29 · Open play · Sand  Change ▾"). It folds on the Sports map (so the map gets the
// screen) and while scrolling the list (#255, rules in web/fold.js); a tap opens it, scrolling
// up opens it too. Also keeps --hdr (the header's height) current for the map's layout.
import { mount } from './components/mount';
import { nextFold } from './fold.js';

export type HeadFoldCtx = {
  st: { section: string; layout: string; di: number; view: string };
  /** "Today", "Tomorrow", "Sun 29": the picked day. */
  day: () => string;
  /** The day-based view's filter label ("Sand"), or ''. */
  tab: () => string;
  /** The time window ("After 5 PM"), or ''. */
  win: () => string;
  programView: () => boolean;
  resizeMap: () => void;
};
const VIEWS: Record<string, string> = { openplay: 'Open play', booking: 'Court bookings', leagues: 'Leagues', tournaments: 'Tournaments' };
const PHONE = '(max-width: 699px)';

export function createHeadFold(ctx: HeadFoldCtx) {
  const b = document.getElementById('filtersSummary') as HTMLButtonElement;
  const header = document.querySelector('header') as HTMLElement;
  let open = false; // tapped open
  let scroll = { folded: false, upFrom: null as number | null };
  let lastY = scrollY;
  let settleUntil = 0; // a fold changes the page's height; ignore the scroll that causes

  const phone = () => matchMedia(PHONE).matches;
  const listFold = () => ctx.st.section === 'sports' && ctx.st.layout !== 'map' && phone();

  function fit() { document.documentElement.style.setProperty('--hdr', `${header.offsetHeight}px`); }

  function render() {
    b.hidden = ctx.st.section !== 'sports';
    document.body.classList.toggle('head-fold', listFold() && scroll.folded);
    document.body.classList.toggle('filters-open', open);
    if (b.hidden) { mount(null, b); return; }
    const dayView = !ctx.programView();
    const parts = [dayView ? ctx.day() : '', VIEWS[ctx.st.view] ?? '', dayView ? ctx.tab() : '', ctx.st.view === 'openplay' ? ctx.win() : ''].filter(Boolean);
    const isOpen = open;
    mount(<><span class="fs-t">{parts.join(' · ')}</span><span class="fs-a">{isOpen ? 'Done' : 'Change'} <span class="caret" aria-hidden="true">{isOpen ? '▴' : '▾'}</span></span></>, b);
    b.setAttribute('aria-expanded', String(isOpen));
    b.setAttribute('aria-label', `${parts.join(', ')}. ${isOpen ? 'Hide' : 'Change'} day and filters`);
  }

  b.addEventListener('click', () => {
    if (listFold() && scroll.folded) { scroll = { folded: false, upFrom: null }; open = false; }
    else open = !open;
    settle();
    render(); fit(); ctx.resizeMap();
  });
  // Scrolls while the fold slides are ignored (it moves the page), so once it has settled the page
  // is looked at again: a flick back to the top inside those 320 ms used to leave it folded at the
  // top for good, with no scroll left to open it (Dec 6 2026; the #255 e2e timed out on it in CI).
  let recheck: ReturnType<typeof setTimeout> | undefined;
  const settle = () => { settleUntil = performance.now() + 320; clearTimeout(recheck); recheck = setTimeout(onScroll, 340); }; // the fold slides for .26s (styles.css)
  function onScroll() {
    const y = scrollY;
    if (!listFold() || performance.now() < settleUntil) { lastY = y; return; }
    const next = nextFold(scroll, lastY, y);
    lastY = y;
    if (next.folded === scroll.folded) { scroll = next; return; }
    scroll = next; open = false;
    settle();
    render(); fit();
  }
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', fit);
  // The fold slides: keep --hdr (the map's layout) current as it moves, and once it has settled.
  header.addEventListener('transitionend', (e) => { if ((e.target as HTMLElement).matches('#filters, .sp-chips')) { fit(); ctx.resizeMap(); } });
  return { render, fit };
}
