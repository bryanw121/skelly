// The search box (#249), moved out of web/app.js (#191). The header's 🔍 opens it under the header;
// on Events it searches events (with tags to tap while the box is open), on open play the day's
// sessions. It is never redrawn while someone types; only its placeholder, ✕ and tags change.
import { drawTopicChips } from './components/Controls';
import { searchTagLabel, tagCounts } from './search.js';
import { track } from './usage.js';

export type SearchCtx = {
  st: { section: string; view: string; sport: string; evQ: string; evTopic: string | null; spQ: string };
  hasSchedule: () => boolean;
  sportLabel: () => string;
  region: () => string | undefined;
  changed: () => void; // the search changed: forget the map's pick and redraw
  /** The box opened on Events: a word search reads every event's words. */
  words: () => void;
  toEvents: () => void; // 🔍 on Saved goes to Events first
};
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export function createSearch(ctx: SearchCtx) {
  const st = ctx.st;
  let shown = false; // 🔍 opened the box
  let open = false; // the box has focus: Events shows its tags
  let upcoming: unknown[] | null = null; // what the tags count, kept for opening the box without a redraw
  let timer: ReturnType<typeof setTimeout> | undefined;
  const box = $<HTMLInputElement>('search');

  /** Usage: a search once typing pauses (1.5 s), with how many results it found. */
  function note(q: string) {
    clearTimeout(timer);
    if (!q || q.trim().length < 2) return;
    timer = setTimeout(() => track('search', { q, tab: st.section, sport: st.section === 'sports' ? st.sport : undefined, region: ctx.region(), results: document.querySelectorAll(st.section === 'events' ? '#events .hm-row, #events .hm-tile' : '#list .row').length }), 1500);
  }
  function render(list: unknown[] | null = null) {
    upcoming = list;
    const ev = st.section === 'events';
    const q0 = ev ? st.evQ || st.evTopic : st.spQ;
    const on = (ev ? !!list : st.view === 'openplay' && ctx.hasSchedule()) && (shown || !!q0);
    $('searchWrap').hidden = !on;
    $('searchBtn').setAttribute('aria-expanded', String(on));
    const q = ev ? st.evQ : st.spQ; // each section keeps its own search
    if (box.value !== q && document.activeElement !== box) box.value = q;
    if (!on) return;
    const what = ev ? 'Search events' : `Search ${ctx.sportLabel().toLowerCase()} open play`;
    box.placeholder = what; box.setAttribute('aria-label', what);
    $('searchClear').hidden = !q;
    const tags = ev && open ? (tagCounts(list) as { id: string; label: string; n: number }[]) : [];
    $('searchTags').hidden = !tags.length;
    drawTopicChips($('searchTags'), tags.map((t) => ({ id: t.id, label: t.label, n: t.n, on: st.evTopic === t.id })), (id) => { open = false; topic(id); $('searchClear').focus(); });
  }
  /** Set the open section's search and redraw (the box itself is left alone while it has focus). */
  function set(q: string, { fill = false, topic = null }: { fill?: boolean; topic?: string | null } = {}) {
    if (st.section === 'events') { st.evQ = q; st.evTopic = topic; } else st.spQ = q; // typing is a word search; a tag is exactly its events
    if (fill) box.value = q;
    ctx.changed();
    if (topic) track('filter', { tab: st.section, what: 'topic', value: topic, region: ctx.region() }); else note(q);
  }

  /** Show only the events with this tag (a tag under the box, or on an event's card). */
  function topic(id: string) { set(searchTagLabel(id) as string, { fill: true, topic: id }); }

  $('searchBtn').addEventListener('click', () => {
    shown = !shown || !!(st.section === 'events' ? st.evQ || st.evTopic : st.spQ);
    if (st.section === 'saved') ctx.toEvents(); else ctx.changed();
    if (shown) box.focus();
  });
  $('searchClear').addEventListener('click', () => { set('', { fill: true }); box.focus(); });
  box.addEventListener('input', () => set(box.value.slice(0, 80)));
  // Opening and leaving the box only shows and hides the tags: a full redraw here would rebuild the
  // button a finger is already on (the box loses focus as the finger goes down) and swallow the tap.
  box.addEventListener('focus', () => { open = true; if (st.section === 'events') ctx.words(); render(upcoming); });
  // Tags stay while focus is inside the search area (a tap on a tag moves focus to it), and go once it leaves.
  $('searchWrap').addEventListener('focusout', () => setTimeout(() => { if (open && !$('searchWrap').contains(document.activeElement)) { open = false; $('searchTags').hidden = true; } }, 0));
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter') box.blur(); else if (e.key === 'Escape' && box.value) { e.preventDefault(); set('', { fill: true }); } });

  return { render, topic };
}
