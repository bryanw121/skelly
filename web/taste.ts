// Been to, Your taste and Picked for you on Events (Dec 28 2026). Loaded after the first screen has
// drawn (web/events-tab.tsx), so none of it is in the site's first download: it fills the empty places
// the page leaves (web/slots.ts). What it says is decided in web/been.ts and web/picks-rules.ts;
// components/Taste.tsx draws it. Everything stays on this device.
import { factsOf, hits, whyLine } from '../lib/picks.js';
import { drawBeen, drawBeenSheet, drawNote, drawTag, drawTasteSheet, drawTop, type BeenRow, type Kind } from './components/Taste';
import { again, answer, ASK_DAYS, been, byMonth, collect, nearby, readBeen, toAsk, writeBeen, type Been } from './been.ts';
import { nextOn } from './events-ui.js';
import { addDays, dayName, whenDays } from './home.js';
import { add, addable, canPick, catchUp, counts, drop, forget, pickEvents, setSaved, setWent, starters, taste, traitLabel, vote, voteOn, wentLike } from './picks-rules.ts';
import { load } from './saved.js';
import { EVENT_ICONS, eventIcon } from './search.js';
import { openSheet } from './sheets';
import { fillSlots, refill } from './slots.ts';
import { appRows, onPicks, picksState, setPicks } from './taste-store.ts';
import type { SkellyEvent } from './types';
import css from './taste.css?inline'; // in the code, not a second download (web/components/DayPicker.tsx)

type Ev = SkellyEvent & { avatar?: string };
export type TasteCtx = {
  events: () => Ev[]; // the city's, still on
  pool: () => Ev[] | null; // what the filters leave, whatever the day; null while a search is up
  full: (ev: Ev) => Ev | null;
  need: (ids: string[]) => Promise<void>;
  when: () => string;
  today: () => string;
  region: () => string | null;
  milesOf: (ev: { lat?: number | null; lng?: number | null }) => number | null;
  isSaved: (ev: { id: string }) => boolean;
  save: (ev: Ev) => void;
  open: (id: string, from?: Element | null) => void;
  toBeen: () => void;
  dataBase: string;
  redraw: () => void; // the map's pins and the counts, after what is picked changed
};
export type Taste = { picks: () => Ev[]; beenCount: () => number };
/** Events looks this far ahead for picks while no day is picked. */
const AHEAD = 14;

const iconOf = (id: string) => (EVENT_ICONS as Record<string, string>)[id] ?? EVENT_ICONS.popup;
const kindOf = (id: string): Kind => ({ id, label: traitLabel({ id }), icon: id.slice(6) in EVENT_ICONS ? id.slice(6) : 'popup', path: iconOf(id.slice(6)) });

export function createTaste(ctx: TasteCtx): Taste {
  let history = collect(readBeen(), load(), ctx.today());
  let starting: boolean | null = null; // "What are you into?" stays up while kinds are tapped
  let added: string | null = null; // the event just answered Yes to: "Added to Been to"
  let openBeen: string | null = null;
  let picked: Ev[] = [];

  document.head.append(Object.assign(document.createElement('style'), { textContent: css }));
  document.body.insertAdjacentHTML('beforeend', '<dialog class="sheet" id="tasteSheet" aria-labelledby="tasteTitle"><div class="sheet-in" id="tasteIn"></div></dialog><dialog class="sheet" id="beenSheet" aria-labelledby="beenTitle"><div class="sheet-in" id="beenIn"></div></dialog>');
  for (const id of ['tasteSheet', 'beenSheet']) {
    const d = document.getElementById(id) as HTMLDialogElement & { returnTo?: HTMLElement | null };
    d.addEventListener('click', (e) => { if ((e.target as Element).closest('[data-close]') || e.target === d) d.close(); });
    d.addEventListener('close', () => { openBeen = null; if (d.returnTo?.isConnected) d.returnTo.focus(); d.returnTo = null; });
  }
  const isOpen = (id: string) => (document.getElementById(id) as HTMLDialogElement).open;

  setPicks(catchUp(picksState(), load(), ctx.today()));
  const topics = () => taste(picksState()).filter((t) => t.id.startsWith('topic:'));

  /** Its next time, when it's a series: the same name again among what's coming up. */
  function nextOf(x: Been): Ev | null {
    let best: Ev | null = null;
    for (const row of ctx.events()) {
      const ev = ctx.full(row);
      if (!ev?.title || !again(x, ev)) continue;
      if (!best || (nextOn(ev, ctx.today()) ?? '') < (nextOn(best, ctx.today()) ?? '')) best = ev;
    }
    return best;
  }
  /** Rows without their words near a place they've been: ask for those, to know what's back. */
  const asked = new Set<string>();
  function findNext() {
    const mine = been(history), rows = ctx.events().filter((ev) => !ctx.full(ev) && !asked.has(ev.id) && mine.some((x) => nearby(x, ev))).slice(0, 50);
    if (!rows.length) return;
    for (const r of rows) asked.add(r.id);
    void ctx.need(rows.map((r) => r.id)).then(refill);
  }

  const days = (): { from: string; to: string } => { const w = ctx.when(), today = ctx.today(); return w === 'today' ? { from: today, to: addDays(today, AHEAD) } : whenDays(w, today) ?? { from: today, to: '9999' }; };
  /** The row's events, best first: from the days on screen, or the next two weeks while none is picked. */
  function pick() {
    const pool = ctx.pool(), { from, to } = days();
    if (!pool || ctx.when() === 'now') { picked = []; return picked; }
    const gone = new Set(history.items.map((x) => x.id));
    picked = pickEvents(picksState(), pool, { from, dayOf: (ev) => { const d = nextOn(ev, from); return d && d <= to ? d : null; }, skip: (ev) => ctx.isSaved(ev) || gone.has(ev.id), milesOf: ctx.milesOf });
    const words = picked.filter((ev) => !ctx.full(ev)).map((ev) => ev.id);
    if (words.length) void ctx.need(words);
    return picked;
  }

  function say(next: typeof history) { if (next === history) return; history = next; writeBeen(history); refill(); }
  function went(x: Been, yes: boolean) {
    const s = picksState(), item = load().find((y: { id: string }) => y.id === x.id) ?? { ...x, date: x.day };
    say(answer(history, x.id, yes));
    setPicks(setWent(s, item, x.region, yes));
    ctx.redraw();
  }
  const ask = (x: Been) => ({ title: x.title, day: dayName(x.day), yes: () => { added = x.id; went(x, true); }, no: () => went(x, false) });
  const flip = (id: string) => { const s = picksState(); setPicks(taste(s).some((t) => t.id === id) ? drop(s, id) : add(s, id)); };

  function drawEventsTop(el: HTMLElement) {
    const now = toAsk(history, ctx.today(), ASK_DAYS)[0], kinds = topics(), list = pick();
    const offer = !kinds.length && !picksState().noStart && !picksState().likes.length;
    starting ??= offer;
    const on = new Set(kinds.map((t) => t.id)), start = starting && !picksState().noStart && ctx.pool() ? starters(ctx.events(), ctx.today()) : [];
    drawTop(el, {
      ask: now ? ask(now) : null,
      added: !now && added ? { see: () => { added = null; ctx.toBeen(); } } : null,
      start: start.length ? { kinds: start.map((t) => ({ ...kindOf(t.id), on: on.has(t.id) })), flip, close: () => { starting = false; setPicks({ ...picksState(), noStart: true }); } } : null,
      picks: list.map((ev) => { const f = ctx.full(ev); return { id: ev.id, ev: f ?? ev, ready: !!f?.title, day: dayName(nextOn(ev, days().from) ?? ev.startDate), miles: ctx.milesOf(ev), free: factsOf(ev, ctx.today()).free }; }),
      dataBase: ctx.dataBase, open: ctx.open, taste: openTaste,
    });
  }

  function drawBeenTab(el: HTMLElement) {
    findNext();
    const mine = been(history);
    drawBeen(el, {
      kinds: topics().slice(0, 3).map((t) => kindOf(t.id)), taste: openTaste,
      asks: toAsk(history, ctx.today()).map((x) => ({ id: x.id, ...ask(x) })),
      months: byMonth(mine).map((m) => ({ month: m.month, rows: m.items.map(row) })), dataBase: ctx.dataBase,
    });
  }
  function row(x: Been): BeenRow {
    const next = nextOf(x), icon = (eventIcon as (e: unknown) => string)({ title: x.title, topics: picksState().likes.find((y) => y.id === x.id)?.topics });
    return {
      id: x.id, title: x.title, avatar: x.avatar, icon, path: iconOf(icon), day: dayName(x.day), place: x.venue.split(',')[0],
      next: next ? { day: dayName(nextOn(next, ctx.today()) ?? next.startDate), saved: ctx.isSaved(next), save: () => ctx.save(next) } : null,
      open: (from) => { openBeen = x.id; drawOne(); openSheet('beenSheet', from); },
    };
  }
  function drawOne() {
    const x = history.items.find((y) => y.id === openBeen);
    if (!x) { (document.getElementById('beenSheet') as HTMLDialogElement).close(); return; }
    const like = picksState().likes.find((y) => y.id === x.id);
    const v = (n: -1 | 1) => () => setPicks(vote(picksState(), { ...x, startDate: x.day } as unknown as SkellyEvent, x.region, x.day, n));
    drawBeenSheet(document.getElementById('beenIn')!, { ...row(x), vote: like?.vote ?? 0, more: v(1), nope: v(-1), didnt: () => went(x, false) });
  }

  function openTaste(from?: Element | null) { openSheet('tasteSheet', from ?? null); drawSheet(); }
  function drawSheet() {
    const s = picksState(), all = taste(s);
    drawTasteSheet(document.getElementById('tasteIn')!, {
      kinds: topics().map((t) => ({ ...kindOf(t.id), ...counts(s, t.id) })),
      facts: all.filter((t) => !t.id.startsWith('topic:')).map((t) => ({ id: t.id, label: traitLabel(t) })),
      addable: addable(s).map((t) => ({ id: t.id, label: traitLabel(t) })), ready: canPick(all),
      flip, forget: () => { setPicks(forget([...load(), ...history.items])); starting = null; (document.getElementById('tasteSheet') as HTMLDialogElement).close(); }, more: appRows(),
    });
  }

  document.addEventListener('skelly:saved', (e) => {
    const { added: on = false, item } = (e as CustomEvent<{ added?: boolean; item?: SkellyEvent & { kind?: string } }>).detail ?? {};
    if (item?.id && item.title && item.kind !== 'session') setPicks(setSaved(picksState(), item, load().find((x: { id: string; region?: string }) => x.id === item.id)?.region ?? ctx.region(), ctx.today(), on));
  });
  document.addEventListener('skelly:taste', (e) => openTaste((e as CustomEvent<{ from?: Element }>).detail?.from));
  onPicks(() => { refill(); if (isOpen('tasteSheet')) drawSheet(); if (openBeen) drawOne(); ctx.redraw(); });

  const isPick = (ev?: SkellyEvent) => !!ev && (picked.some((x) => x.id === ev.id) || picksState().lately.some((x) => x.id === ev.id));
  fillSlots({
    'events-top': (el) => { say(collect(history, load(), ctx.today())); drawEventsTop(el); },
    been: drawBeenTab,
    'pick-tag': (el, ev) => drawTag(el, isPick(ev)),
    pick: (el, ev) => {
      const s = picksState(), f = ev && factsOf(ev, ctx.today()), n = ev && f ? wentLike(s, f, ev.id) : 0;
      drawNote(el, ev && f && (isPick(ev) || voteOn(s, ev.id)) ? {
        why: n > 1 ? `You've been to ${n} like it.` : n ? "You've been to one like it." : whyLine(hits(taste(s), f)) ?? 'It fit your taste.', vote: voteOn(s, ev.id),
        more: () => setPicks(vote(s, ev, ctx.region(), ctx.today(), 1)), nope: () => setPicks(vote(s, ev, ctx.region(), ctx.today(), -1)), taste: openTaste,
      } : null);
    },
  });
  return { picks: () => picked.map((ev) => ctx.full(ev) ?? ev), beenCount: () => been(history).length };
}
