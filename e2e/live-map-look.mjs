// Opening one region's map for live-map.e2e.mjs, and saying what the page showed when it isn't
// right. test/live-map-look.test.mjs.
//
// Dec 20 2026 (#480): the check waited 30 s on one region and said only "Timeout 30000ms exceeded",
// so nobody could tell a broken map from a stuck test browser; the site passed before and after.

/** What the page shows now (runs in the page). `frame`: it still draws frames; a stuck browser doesn't. */
export const pageState = () => new Promise((done) => {
  const state = (frame) => done({
    frame,
    canvas: !!document.querySelector('#map .maplibregl-canvas'),
    hidden: document.querySelector('#mapCard')?.hidden ?? true,
    note: document.querySelector('#mapPanel .note')?.textContent ?? null,
  });
  setTimeout(state, 2000, false);
  requestAnimationFrame(() => state(true));
});

/** Why this page's map isn't up, or null when it is. */
export function notUp(s) {
  if (s.hidden) return 'the map is hidden';
  if (s.note) return `the page says "${s.note}"`;
  if (!s.canvas) return 'the map never appeared';
  if (!s.frame) return 'the page stopped drawing (the test browser, or a script that never ends)';
  return null;
}

/** Ask `state` until the map is up; after `ms`, fail with the reason and the requests that failed. */
export async function untilUp(state, { name, failed = [], ms = 30000, every = 250, now = Date.now, wait = (t) => new Promise((r) => setTimeout(r, t)) }) {
  const end = now() + ms;
  for (;;) {
    // A page whose script never ends doesn't answer at all.
    const why = await Promise.race([state().then(notUp), wait(5000).then(() => 'the page does not answer')]);
    if (!why) return;
    if (now() >= end) throw new Error(`${name}: ${why}${failed.length ? `; failed requests: ${failed.slice(0, 5).join(', ')}` : ''}`);
    await wait(every);
  }
}

/** `work`, or a failure after `ms`: a page whose script never ends leaves a question to it unanswered for good. */
export async function within(work, ms, why) {
  let timer;
  try { return await Promise.race([work, new Promise((_, no) => { timer = setTimeout(() => no(new Error(why)), ms); })]); } finally { clearTimeout(timer); }
}

/** Look once; if that fails, once more from the start (a fresh browser). Only what fails twice fails. */
export async function twice(look, say) {
  try { return await look(); } catch (e) { say(`${e.message}. Looking once more in a fresh browser.`); }
  return look();
}
