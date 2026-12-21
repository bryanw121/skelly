// Picked for you (#416) in the iOS app: loaded with web/push.ts, never on the website. It remembers
// on the phone what is saved, offers alerts for new events like those, and draws the parts of the
// page about them. The rules are web/picks-rules.ts and lib/picks.js; the sender is lib/picks-job.js.
import { factsOf, hits, whyLine } from '../lib/picks.js';
import { drawNote, drawOffer, drawPicksSheet, drawTag } from './components/Picks';
import { add, addable, canPick, catchUp, drop, forget, outcome, picksBody as bodyOf, readPicks, setSaved, shouldOffer, tapped, taste, traitLabel, vote, voteOn, writePicks, type PicksState } from './picks-rules.ts';
import { load } from './saved.js';
import { openSheet } from './sheets';
import { fillSlots, refill } from './slots.ts';
import type { SkellyEvent } from './types';
// Its looks (picks.css) come with web/push.ts's: one chunk, one stylesheet.

let state = readPicks();
let on: { turnOn: () => Promise<boolean>; changed: () => void } = { turnOn: async () => false, changed: () => {} };
const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };
const city = () => new URLSearchParams(location.search).get('region');
const cityOf = (id: string) => load().find((x: { id: string; region?: string }) => x.id === id)?.region ?? city();
const chips = (list: Parameters<typeof traitLabel>[0][]) => list.map((t) => ({ id: t.id, label: traitLabel(t) }));

function set(next: PicksState) { state = next; writePicks(state); refill(); drawSheet(); on.changed(); }

export const picksOn = () => state.on;
export const picksBody = () => bodyOf(state, city());
export function picksTapped(query: string | null, title?: string) { const next = tapped(state, query, title); if (next) { state = next; writePicks(state); } }
export function picksSaved(added: boolean, item: unknown) {
  const ev = item as (SkellyEvent & { kind?: string }) | undefined;
  if (ev?.id && ev.title && ev.kind !== 'session') set(setSaved(state, ev, cityOf(ev.id), today(), added));
}

/** On asks iOS first when it has to; a no leaves picks off. */
function turn(v: boolean) { set({ ...state, on: v, asked: true }); if (v) void on.turnOn().then((ok) => { if (!ok) set({ ...state, on: false }); }); }
function drawSheet() {
  const d = document.getElementById('picksSheet') as HTMLDialogElement | null;
  if (!d?.open) return;
  const traits = taste(state);
  drawPicksSheet(document.getElementById('picksIn')!, {
    chips: chips(traits), addable: chips(addable(state)), on: state.on, quiet: state.quiet, ready: canPick(traits),
    lately: state.lately.map((x) => ({ ...x, what: outcome(state, x.id) })),
    act: { drop: (id) => set(drop(state, id)), add: (id) => set(add(state, id)), on: turn, quiet: (quiet) => set({ ...state, quiet }), forget: () => { set(forget(load())); d.close(); } },
  });
}
export function openPicks(from?: Element | null) { openSheet('picksSheet', from ?? null); drawSheet(); }

export function initPicks(ctx: typeof on) {
  document.body.insertAdjacentHTML('beforeend', '<dialog class="sheet" id="picksSheet" aria-labelledby="picksTitle"><div class="sheet-in" id="picksIn"></div></dialog>');
  const d = document.getElementById('picksSheet') as HTMLDialogElement;
  d.addEventListener('click', (e) => { if ((e.target as Element).closest('[data-close]') || e.target === d) d.close(); });
  state = catchUp(state, load(), today()); writePicks(state);
  on = ctx;
  const picked = (ev?: SkellyEvent) => !!ev && state.lately.some((x) => x.id === ev.id);
  fillSlots({
    saved: (el) => drawOffer(el, shouldOffer(state) ? { chips: chips(taste(state)), yes: () => turn(true), no: () => set({ ...state, asked: true }) } : null),
    'pick-tag': (el, ev) => drawTag(el, picked(ev)),
    pick: (el, ev) => drawNote(el, picked(ev) && ev ? {
      why: whyLine(hits(taste(state), factsOf(ev, today()))), vote: voteOn(state, ev.id),
      more: () => set(vote(state, ev, cityOf(ev.id), today(), 1)), nope: () => set(vote(state, ev, cityOf(ev.id), today(), -1)), edit: openPicks,
    } : null),
  });
}
