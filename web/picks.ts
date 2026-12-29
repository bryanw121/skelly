// Alerts about picks (#416) in the iOS app: loaded with web/push.ts, never on the website. It offers
// alerts for new events like the ones saved, and adds their switches to Your taste (web/taste.ts, which
// the website has too). The rules are web/picks-rules.ts and lib/picks.js; what is remembered is in
// web/taste-store.ts; the sender is lib/picks-job.js.
import { h } from 'preact';
import { AlertRows, drawOffer } from './components/Picks';
import { catchUp, outcome, picksBody as bodyOf, setSaved, shouldOffer, tapped, taste, traitLabel } from './picks-rules.ts';
import { load } from './saved.js';
import { fillSlots } from './slots.ts';
import { onPicks, picksState, setAppRows, setPicks } from './taste-store.ts';
import type { SkellyEvent } from './types';
// Its looks (picks.css) come with web/push.ts's: one chunk, one stylesheet.

let on: { turnOn: () => Promise<boolean>; changed: () => void } = { turnOn: async () => false, changed: () => {} };
const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };
const city = () => new URLSearchParams(location.search).get('region');
const cityOf = (id: string) => load().find((x: { id: string; region?: string }) => x.id === id)?.region ?? city();

export const picksOn = () => picksState().on;
export const picksBody = () => bodyOf(picksState(), city());
export function picksTapped(query: string | null, title?: string) { const next = tapped(picksState(), query, title); if (next) setPicks(next); }
export function picksSaved(added: boolean, item: unknown) {
  const ev = item as (SkellyEvent & { kind?: string }) | undefined;
  if (ev?.id && ev.title && ev.kind !== 'session') setPicks(setSaved(picksState(), ev, cityOf(ev.id), today(), added));
}

/** On asks iOS first when it has to; a no leaves picks off. */
function turn(v: boolean) { setPicks({ ...picksState(), on: v, asked: true }); if (v) void on.turnOn().then((ok) => { if (!ok) setPicks({ ...picksState(), on: false }); }); }
export function openPicks(from?: Element | null) { document.dispatchEvent(new CustomEvent('skelly:taste', { detail: { from } })); }

export function initPicks(ctx: typeof on) {
  setPicks(catchUp(picksState(), load(), today()));
  on = ctx;
  setAppRows(() => { const s = picksState(); return h(AlertRows, { on: s.on, quiet: s.quiet, lately: s.lately.map((x) => ({ ...x, what: outcome(s, x.id) })), act: { on: turn, quiet: (quiet) => setPicks({ ...picksState(), quiet }) } }); });
  onPicks(() => on.changed());
  fillSlots({
    saved: (el) => { const s = picksState(); drawOffer(el, shouldOffer(s) ? { chips: taste(s).map((t) => ({ id: t.id, label: traitLabel(t) })), yes: () => turn(true), no: () => setPicks({ ...picksState(), asked: true }) } : null); },
  });
}
