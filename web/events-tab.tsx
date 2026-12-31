// The Events tab, its sheets and Saved (#249), moved out of web/app.js (#191). main.ts passes the
// data, the city, the location and the URL; this decides what the Events home, the event sheet,
// the Filters sheet and Saved show, and handles their taps.
import type { Market, SkellyEvent } from './types';
import { drawEventsHome, drawMapWhen, ROWS_SHOWN, type HomeProps } from './components/EventsHome';
import type { EventSheetProps } from './components/EventSheet';
// The event sheet (and the Instagram post in it, #300) loads with its first open, not with the page.
const sheetCode = createImport(() => import('./components/EventSheet'));
/** False when its code didn't download: the next tap asks again. */
const drawEventSheet = (el: HTMLElement, p: EventSheetProps | null) => sheetCode().then((m) => { m.drawEventSheet(el, p); return true; }, () => false);
// Been to, Your taste and Picked for you: after the first screen (web/taste.ts).
const tasteCode = createImport(() => import('./taste.ts'));
import type { Taste } from './taste.ts';
import { drawFiltersSheet } from './components/FiltersSheet';
import { drawSaved, type SavedItem } from './components/Saved';
import { ICON } from './components/Icons';
import { WHATS, homeView, narrow, normalWhen, whenLabel, countFor, addDays, dayName, fmtMi, stillOn } from './home.js';
import { load, store, toggle, prune, byDay, savedEvent, savedSession } from './saved.js';
import { icsAll, icsName } from './calendar.js';
import { EVENT_ICONS, eventIcon, searchTagLabel } from './search.js';
import { eventKind, avatarPath, isOnDay, lastDay, checkedOn } from './events-ui.js';
import { milesBetween } from '../lib/near.js';
import { tasteRoom } from './taste-room.ts';
import type { Search } from './events-part';
import { track } from './usage.js';
import { createImport } from './retry.ts';
import { openDayPicker } from './day-picker.ts';
import { windowLabel } from './when.js';

type Ev = SkellyEvent & { avatar?: string };
/** The parts of the page's state (web/view-state.ts) this reads and writes. */
export type HomeState = {
  section: string; layout: string; region: string | null;
  evWhen: string; evWhat: string[]; evFar: number | null; evFree: boolean;
  evLink: boolean; // the filters on screen came from a link: saved only once changed here (web/link-filters.js)
  evQ: string; evTopic: string | null; win: { from: number; to: number } | null;
  been: boolean; // Saved: Been to
};
export type HomeCtx = {
  st: HomeState;
  events: () => Ev[] | null; // this city's, or null before the feed lands
  markets: () => Market[]; // this city's weekly markets without hours
  /** Its words (title, place, link), or null when only its index row is here (web/events-part.ts, #330). */
  full: (ev: Ev) => Ev | null;
  /** Have the words of these here; settles when they came or couldn't. */
  need: (ids: string[]) => Promise<void>;
  /** What /v1 found for the words searched for (and whether that is still the last search's answer), or null: the words are here to look in. */
  search: () => Search | null;
  /** The search can't be drawn yet. */
  waiting: () => boolean;
  error: () => string | null;
  regionName: () => string;
  generatedAt: () => string | null;
  today: () => string;
  nowMin: () => number;
  here: () => { lat: number; lng: number } | null;
  town: () => string | null; // "Plano" when the viewer is inside the city
  dataBase: string;
  tz: () => string;
  calendar: (ev: Ev, opener: Element) => void; // opens Add to calendar
  toSports: () => void; // a city without events yet: see its open play
  redraw: () => void; // what's saved changed: draw everything again, whatever is open stays open
  changed: () => void; // a filter changed: save, redraw everything, update the URL
  syncUrl: () => void;
  locate: () => void; // the Where? sheet's "Use my location"
  ios: boolean;
  inApp: boolean; // an app that can notify (html.app-push, web/native-app.js): push notifications (#376)
  usageRegion: () => string | undefined; // the city usage events name
};

const $ = (id: string) => document.getElementById(id)!;
/** The words asked for with each draw: a phone's first screens. The rest are asked for as they scroll in (components/EventsHome.tsx). */
const FIRST = 40;
const wide = () => matchMedia('(min-width: 1000px)').matches;

export function createHome(ctx: HomeCtx) {
  let saved: SavedItem[] = load();
  let openId: string | null = null;
  let shared = '';
  let taste: Taste | null = null;
  const st = ctx.st;
  const note = (what: string, value: string) => track('filter', { tab: 'events', what, value: value.slice(0, 40), region: ctx.usageRegion() });

  const milesOf = (ev: { lat?: number | null; lng?: number | null }) => {
    const h = ctx.here();
    return h && Number.isFinite(ev.lat) && Number.isFinite(ev.lng) ? milesBetween([h.lat, h.lng], [ev.lat as number, ev.lng as number]) : null;
  };
  const upcoming = () => (ctx.events() ?? []).filter((e) => stillOn(e, ctx.today(), ctx.nowMin()));
  const when = () => normalWhen(st.evWhen, ctx.today());
  const narrowOpts = () => { const s = ctx.search(); return { whats: st.evWhat, far: ctx.here() ? st.evFar : null, free: st.evFree, window: st.win, q: s || st.evTopic ? '' : st.evQ.trim(), found: s?.ids ?? null, topic: st.evTopic }; };
  const narrowed = () => narrow(upcoming(), narrowOpts(), milesOf);
  const view = () => homeView(narrowed(), { when: when(), today: ctx.today(), nowMin: ctx.nowMin(), milesOf });
  const isSaved = (ev: { id: string }) => saved.some((x) => x.key === `ev:${ev.id}`);
  const filtersOn = () => st.evWhat.length + (st.evFar && ctx.here() ? 1 : 0) + (st.evFree ? 1 : 0) + (st.win ? 1 : 0);
  const href = (ev: Ev) => { const u = new URL(location.href); u.search = ''; u.searchParams.set('view', 'events'); if (st.region) u.searchParams.set('region', st.region); u.searchParams.set('event', ev.id); return u.href; };

  /** What ended stays on the device a month, out of every list, so Been to can ask about it (web/been.ts). */
  const keep = (list: SavedItem[]) => prune(list, addDays(ctx.today(), -30)) as SavedItem[];
  function setSaved(next: SavedItem[], item?: Ev | SavedItem) {
    const added = next.length > saved.length;
    saved = keep(next); store(saved); ctx.redraw(); // not changed(): that closes the place open on the map
    document.dispatchEvent(new CustomEvent('skelly:saved', { detail: { added, item } })); // web/push.ts (#376), web/picks.ts (#416)
  }
  function saveEv(ev: Ev) { setSaved(toggle(saved, savedEvent(ev, st.region)) as SavedItem[], ev); }

  function setWhen(w: string) { note('when', w); st.evWhen = normalWhen(w, ctx.today()); ctx.changed(); if ($('filtersSheet').hasAttribute('open')) drawFilters(); }
  function clear() { st.evLink = false; st.evWhat = []; st.evFar = null; st.evFree = false; st.evQ = ''; st.evTopic = null; st.win = null; const s = document.getElementById('search') as HTMLInputElement | null; if (s) s.value = ''; ctx.changed(); if ($('filtersSheet').hasAttribute('open')) drawFilters(); }

  /** What's narrowing the list, in words (shown over it with Clear), or ''. */
  function narrowedLine() {
    const bits = [];
    if (st.evTopic) bits.push(`Tagged ${searchTagLabel(st.evTopic)}`);
    else if (st.evQ.trim()) bits.push(ctx.search()?.looking ? `Searching for “${st.evQ.trim()}”…` : `Results for “${st.evQ.trim()}”`);
    const whats = WHATS.filter((w) => st.evWhat.includes(w.id)).map((w) => w.label);
    if (whats.length) bits.push(whats.join(', '));
    if (st.evFar && ctx.here()) bits.push(`within ${st.evFar} mi`);
    if (st.evFree) bits.push('free');
    if (st.win) bits.push(windowLabel(st.win) as string);
    return bits.join(' · ');
  }

  /** What to look at after the list: the next day, the weekend, everything coming up. */
  function nextLinks(list: Ev[]) {
    const t = ctx.today(), w = when();
    const n = (x: string) => countFor(list, { when: x, today: t, nowMin: ctx.nowMin(), milesOf });
    const out: { label: string; when: string }[] = [];
    // A late Today already lists tomorrow (homeView's rolled): offer the weekend instead.
    const rolled = w === 'today' && homeView(list, { when: 'today', today: t, nowMin: ctx.nowMin(), milesOf }).rolled;
    if (rolled) { const k = n('weekend'); if (k) out.push({ label: `This weekend · ${k} event${k === 1 ? '' : 's'}`, when: 'weekend' }); }
    if (w === 'today' && !rolled) { const k = n('tomorrow'); if (k) out.push({ label: `Tomorrow · ${dayName(addDays(t, 1))} · ${k} event${k === 1 ? '' : 's'}`, when: 'tomorrow' }); }
    if (w === 'tomorrow') { const k = n('weekend'); if (k) out.push({ label: `This weekend · ${k} event${k === 1 ? '' : 's'}`, when: 'weekend' }); }
    if (w !== 'all') out.push({ label: 'Everything coming up', when: 'all' });
    return out;
  }

  function render() {
    const el = $('events');
    const events = ctx.events();
    if (!events || ctx.waiting()) { drawMapWhen($('mapWhen'), null); drawEventsHome(el, ctx.error() ? { status: 'error', message: ctx.error()! } : { status: 'loading' }); return; }
    if (!events.length) { drawMapWhen($('mapWhen'), null); drawEventsHome(el, { status: 'away', regionName: ctx.regionName(), toSports: ctx.toSports }); return; }
    const v = view();
    // Rows sort and count by their index row; what they say comes with their words.
    const words = (list: Ev[]) => list.map((e) => ctx.full(e) ?? e);
    const first = [...v.rail.events, ...v.sections.flatMap((s) => s.events.slice(0, ROWS_SHOWN))].slice(0, FIRST);
    void ctx.need(first.map((e) => e.id));
    if (ctx.error() && first.length && !first.some((e) => ctx.full(e))) { drawMapWhen($('mapWhen'), null); drawEventsHome(el, { status: 'error', message: ctx.error()! }); return; }
    const props: HomeProps = {
      status: 'list', today: ctx.today(), when: when(), whenLabel: whenLabel(when(), ctx.today()), near: !!ctx.here(), railTotal: v.rail.total, rail: words(v.rail.events), sections: v.sections.map((s) => ({ ...s, events: words(s.events) })), need: (ev) => void ctx.need([ev.id]), rolled: v.rolled,
      filtersOn: filtersOn(), narrowed: narrowedLine(), next: nextLinks(narrowed()), top: when() === 'now' || narrowedLine() ? null : tasteRoom(),
      markets: st.evWhat.includes('markets') && !st.evQ.trim() && !st.evTopic ? [...ctx.markets()].sort((a, b) => (milesOf(a) ?? 0) - (milesOf(b) ?? 0) || a.name.localeCompare(b.name)) : [], dataBase: ctx.dataBase, milesOf, saved: isSaved, href,
      act: { open: (ev) => open(ev.id), save: saveEv, when: setWhen, pickDay, filters: openFilters, clear },
    };
    drawEventsHome(el, props);
    needTaste();
    drawMapWhen($('mapWhen'), props);
    if (openId) void drawSheet();
    if ($('filtersSheet').hasAttribute('open')) drawFilters();
  }

  /** The events the list shows (tiles too): what the map pins, with the words that are here. */
  function shown(): Ev[] {
    const v = view(), rank = new Map((ctx.events() ?? []).map((e, i) => [e.id, i]));
    return [...new Set([...(taste?.picks() ?? []), ...(when() === 'today' ? v.rail.events : []), ...v.sections.flatMap((s) => s.events)])]
      .map((e) => { const f = ctx.full(e); return f === e ? e : { ...(f ?? e), rank: rank.get(e.id) }; });
  }

  // ---------- the event sheet ----------
  function drawSheet() {
    const row = (ctx.events() ?? []).find((e) => e.id === openId), ev = row && ctx.full(row);
    if (!ev) return drawEventSheet($('eventSheetIn'), null);
    const gen = ctx.generatedAt();
    const day = checkedOn(gen, ctx.tz());
    const checked = day ? (day === ctx.today() ? 'today' : dayName(day)) : 'recently';
    return drawEventSheet($('eventSheetIn'), {
      ev, today: ctx.today(), nowMin: ctx.nowMin(), miles: milesOf(ev), dataBase: ctx.dataBase, saved: isSaved(ev), calendar: (opener) => ctx.calendar(ev, opener), checked,
      close, save: () => saveEv(ev), share: () => share(ev), shared,
    });
  }
  function open(id: string, opener?: Element | null) {
    const here = () => { const row = (ctx.events() ?? []).find((e) => e.id === id); return row ? ctx.full(row) : null; };
    if (!(ctx.events() ?? []).some((e) => e.id === id)) return false;
    openId = id; shared = '';
    const from = opener ?? document.activeElement;
    if (here()) show(id, here()!, from);
    // From a link or Saved: its words come first. An event taken down meanwhile opens nothing.
    else void ctx.need([id]).then(() => { if (openId !== id) return; if (here()) show(id, here()!, from); else { openId = null; ctx.syncUrl(); } });
    ctx.syncUrl();
    return true;
  }
  function show(id: string, ev: Ev, from: Element | null) {
    track('detail', { tab: 'events', kind: 'event', source: ev.source?.slice(0, 40), region: ctx.usageRegion() });
    const d = $('eventSheet') as HTMLDialogElement & { returnTo?: Element | null };
    d.returnTo = from;
    void drawSheet().then((drawn) => {
      if (!drawn || openId !== id) return; // its code didn't download; or closed or another opened meanwhile
      d.classList.toggle('docked', wide());
      if (!d.open) { if (wide()) d.show(); else d.showModal(); }
      (d.querySelector('.es-x') as HTMLElement | null)?.focus({ preventScroll: true });
    });
  }
  function close() { const d = $('eventSheet') as HTMLDialogElement; if (d.open) d.close(); openId = null; ctx.syncUrl(); } // the close event comes a moment later
  $('eventSheet').addEventListener('close', () => { openId = null; drawEventSheet($('eventSheetIn'), null); ctx.syncUrl(); });
  // Esc closes it wherever focus is (docked on a computer it isn't modal, so focus may be on the list).
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ($('eventSheet') as HTMLDialogElement).open && !document.querySelector('dialog.sheet[open]:not(#eventSheet)')) close(); });
  async function share(ev: Ev) {
    const url = href(ev);
    try {
      if (navigator.share && !wide()) { await navigator.share({ title: ev.title, url }); return; }
      await navigator.clipboard.writeText(url); shared = 'Link copied';
    } catch { shared = shared || ''; }
    void drawSheet();
  }

  // ---------- 📅 Pick a day ----------
  function pickDay(opener: HTMLElement) {
    const list = narrowed(), today = ctx.today();
    const last = list.reduce((m, e) => { const d = lastDay(e); return d > m ? d : m; }, today);
    openDayPicker({
      today, on: when(), last: last < addDays(today, 120) ? last : addDays(today, 120),
      has: (iso) => list.some((e) => isOnDay(e, iso)),
      count: (w) => countFor(list, { when: normalWhen(w, today), today, nowMin: ctx.nowMin(), milesOf }), noun: ['event', 'events'],
      pick: setWhen,
    }, opener);
  }

  // ---------- Filters ----------
  function drawFilters() {
    const list = narrow(upcoming(), { ...narrowOpts() }, milesOf);
    drawFiltersSheet($('filtersIn'), {
      whats: WHATS.map((w) => ({ id: w.id, label: w.label, icon: w.icon, on: st.evWhat.includes(w.id) })),
      when: when(), today: ctx.today(), far: st.evFar, free: st.evFree, near: !!ctx.here(), town: ctx.town() ?? 'you',
      count: countFor(list, { when: when(), today: ctx.today(), nowMin: ctx.nowMin(), milesOf }),
      act: {
        what: (id) => { note('what', id); st.evLink = false; st.evWhat = st.evWhat.includes(id) ? st.evWhat.filter((x) => x !== id) : [...st.evWhat, id]; ctx.changed(); drawFilters(); },
        when: setWhen,
        far: (mi) => { note('far', String(mi ?? 'any')); st.evLink = false; st.evFar = mi; ctx.changed(); drawFilters(); },
        free: (on) => { note('free', String(on)); st.evLink = false; st.evFree = on; ctx.changed(); drawFilters(); },
        clear,
        locate: () => { ($('filtersSheet') as HTMLDialogElement).close(); ctx.locate(); },
        close: () => ($('filtersSheet') as HTMLDialogElement).close(),
      },
    });
  }
  function openFilters(opener: HTMLElement) {
    drawFilters();
    const d = $('filtersSheet') as HTMLDialogElement & { returnTo?: Element | null };
    d.returnTo = opener;
    if (!d.open) d.showModal();
    (d.querySelector('.fs-what') as HTMLElement | null)?.focus();
  }

  // ---------- Saved ----------
  const savedIcon = (x: SavedItem) => {
    if (x.kind === 'session') return { cls: 'sv-sport', path: (ICON as Record<string, string>)[x.sport ?? 'volleyball'] ?? ICON.sports, raw: false };
    const ev = (ctx.events() ?? []).find((e) => e.id === x.id) ?? ({ title: x.title } as Ev);
    const icon = (eventIcon as (e: unknown, k?: string | null) => string)(ev, eventKind(ev) as string | null);
    return { cls: `ic-${icon}`, path: (EVENT_ICONS as Record<string, string>)[icon] ?? EVENT_ICONS.popup, raw: true };
  };
  /** Its code, once something it fills is on screen: after that screen has drawn. A failed download is asked for again at the next draw. */
  let asking = false, tasteFailed = false;
  function needTaste() {
    if (taste || asking) return;
    asking = true; tasteFailed = false;
    const idle = window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 200));
    idle(() => void tasteCode().then((m) => {
      taste ??= m.createTaste({
        events: upcoming, pool: () => (st.evQ.trim() || st.evTopic || ctx.waiting() ? null : narrowed()), full: ctx.full, need: ctx.need, when, today: ctx.today, region: () => st.region, milesOf, isSaved, save: saveEv,
        open: (id, from) => { open(id, from); }, toBeen: () => { st.section = 'saved'; showBeen(true); }, dataBase: ctx.dataBase, redraw: ctx.redraw,
      });
      asking = false;
      ctx.redraw();
    }, () => { asking = false; tasteFailed = true; if (st.section === 'saved' && st.been) renderSaved(false); }));
  }
  function showBeen(on: boolean) { st.been = on; ctx.changed(); scrollTo({ top: 0 }); }

  function renderSaved(ask = true) {
    saved = keep(load());
    if (ask) needTaste();
    const items = (prune(saved, ctx.today()) as SavedItem[]).filter((x) => !st.region || !(x as SavedItem & { region?: string }).region || (x as SavedItem & { region?: string }).region === st.region);
    drawSaved($('savedPanel'), {
      been: st.been, failed: tasteFailed && !taste,
      days: byDay(items, ctx.today()) as { day: string; items: SavedItem[] }[], today: ctx.today(), nowMin: ctx.nowMin(), dataBase: ctx.dataBase,
      miles: (x) => fmtMi(milesOf(x as unknown as { lat: number; lng: number })), icon: savedIcon,
      act: {
        been: showBeen, again: () => renderSaved(),
        open: (x) => { if (x.kind === 'event' && open(x.id)) return; if (/^https:\/\//.test(x.url)) window.open(x.url, '_blank', 'noopener'); },
        remove: (x) => setSaved(saved.filter((y) => y.key !== x.key), x),
        bell: ctx.inApp ? (from) => document.dispatchEvent(new CustomEvent('skelly:push-settings', { detail: { from } })) : null,
        addAll: () => addAll(items),
      },
    });
  }
  function addAll(items: SavedItem[]) {
    // A listed-days pop-up goes in once per day it's on, not as one block across the weeks between.
    const ics = icsAll(items.flatMap((x) => (x.dates?.length ? x.dates.filter((d) => d >= ctx.today()).map((d) => ({ ...x, key: `${x.key}:${d}`, date: d, endDate: d })) : [x])).map((x) => ({ uid: x.key, title: x.title, date: x.date, endDate: x.endDate, start: x.start ?? undefined, end: x.end ?? undefined, tz: ctx.tz(), location: [x.venue, x.city].filter(Boolean).join(', '), url: x.url })));
    const a = document.createElement('a');
    a.href = ctx.ios ? `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}` : URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
    if (!ctx.ios) a.download = icsName('skelly-saved');
    document.body.append(a); a.click(); a.remove();
  }

  return {
    render, renderSaved, shown, open, openId: () => openId, when,
    savedCount: () => prune(saved, ctx.today()).filter((x) => !st.region || !(x as { region?: string }).region || (x as { region?: string }).region === st.region).length,
    /** Events: ♡ on the map's cards (events-panel.ts). */
    isSaved, save: saveEv,
    /** Sessions: ♡ on a Sports card (day-sessions.ts passes the session and its day). */
    isSessionSaved: (key: string) => saved.some((x) => x.key === key),
    toggleSession: (x: Parameters<typeof savedSession>[0], date: string) => setSaved(toggle(saved, savedSession(x, date, st.region)) as SavedItem[]),
    hasAvatar: (ev: Ev) => !!avatarPath(ev),
    label: () => whenLabel(when(), ctx.today()),
  };
}
export type Home = ReturnType<typeof createHome>;
