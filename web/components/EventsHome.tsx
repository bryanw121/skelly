// The Events tab (#249): On now near you (tiles), Today · Tomorrow · This weekend · Filters, then
// the picked day's events as compact rows, nearest first. A row opens the event sheet; ♡ saves it.
// Drawn live by Preact from web/events-tab.tsx, which decides what it shows.
import { mount } from './mount';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Market, SkellyEvent } from '../types';
import { EventVisual } from './EventCard';
import { Icon, ICON } from './Icons';
import { Rail } from './Rail';
import { eventIcon } from '../search.js';
import { eventKind } from '../events-ui.js';
import { kicker, rowMeta, tileWhen, fmtMi } from '../home.js';

type Ev = SkellyEvent & { avatar?: string };
export type Section = { key: string; label: string; events: Ev[] };
export type HomeActions = {
  open: (ev: Ev) => void;
  save: (ev: Ev) => void;
  when: (w: string) => void;
  /** The 📅 chip: the calendar sheet. */
  pickDay: (opener: HTMLElement) => void;
  filters: (opener: HTMLElement) => void;
  clear: () => void;
};
export type HomeProps =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'away'; regionName: string; toSports: () => void }
  | {
    status: 'list';
    today: string;
    when: string; // normalWhen's
    near: boolean; // distances are known: lists are nearest first
    railTotal: number;
    whenLabel: string; // "Sat, Dec 5", "This weekend": what the 📅 chip says once a day is picked
    rail: Ev[];
    sections: Section[];
    /** A row without its words yet (only when, where and what kind) came near the screen: ask for them (#330). */
    need: (ev: Ev) => void;
    /** Today had nothing left, so the list is tomorrow's (homeView). */
    rolled?: boolean;
    filtersOn: number; // how many filters are set (the chip's count)
    narrowed: string; // "Results for “matcha”" / "Pop-ups · within 10 mi", or ''
    next: { label: string; when: string }[]; // what to look at after the list
    markets: Market[]; // Markets picked: the weekly markets whose hours aren't listed, linked to where they are
    dataBase: string;
    milesOf: (ev: Ev) => number | null;
    saved: (ev: Ev) => boolean;
    href: (ev: Ev) => string;
    act: HomeActions;
  };

export const ROWS_SHOWN = 30;
const fmtMarketMi = (mi: number | null) => (mi != null && Number.isFinite(mi) ? fmtMi(mi) : '');
const marketLink = (m: Market) => m.url ?? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([m.name, m.city].filter(Boolean).join(', '))}`;

/** Weekly markets with no hours anyone publishes (OpenStreetMap): each linked to where its hours are. */
function MarketsUnlisted({ markets, miles, dataBase }: { markets: Market[]; miles: (m: Market) => number | null; dataBase: string }) {
  const n = markets.length;
  return (
    <section class="hm-sec mk-unlisted" data-group="unlisted">
      <h2 class="hm-day">Hours not listed · {n} more weekly market{n === 1 ? '' : 's'}</h2>
      <div class="hm-rows">
        {markets.map((m) => (
          <div class="hm-row mk-row" key={m.id}>
            <EventVisual ev={{ title: `${m.name} farmers market` } as SkellyEvent} size={48} dataBase={dataBase} />
            <span class="hm-txt"><span class="hm-t mk-name">{m.name}</span><span class="hm-m">{[m.city, fmtMarketMi(miles(m))].filter(Boolean).join(' · ')}</span></span>
            <a class="mk-go" href={marketLink(m)} target="_blank" rel="noopener">{m.url ? 'Hours on their site' : 'Hours on Google Maps'} ↗</a>
          </div>
        ))}
      </div>
    </section>
  );
}
const iconOf = (ev: Ev) => (eventIcon as (e: unknown, k?: string | null) => string)(ev, eventKind(ev) as string | null);

function Heart({ on, title, onClick }: { on: boolean; title: string; onClick: () => void }) {
  return (
    <button type="button" class={`hm-heart${on ? ' on' : ''}`} aria-pressed={on} aria-label={`${on ? 'Saved' : 'Save'}: ${title}`} onClick={onClick}>
      <Icon d={ICON.heart} size={22} fill={on} />
    </button>
  );
}

function Tile({ ev, p }: { ev: Ev; p: Extract<HomeProps, { status: 'list' }> }) {
  const mi = fmtMi(p.milesOf(ev));
  if (!ev.title) {
    return (
      <span class={`hm-tile hm-wait ic-${iconOf(ev)}`} data-ev={ev.id} aria-busy="true">
        <EventVisual ev={ev} size={44} dataBase={p.dataBase} />
        <span class="hm-tile-t" role="img" aria-label="Loading event">&nbsp;</span>
        <span class="hm-tile-m">{[mi, tileWhen(ev, p.today)].filter(Boolean).join(' · ')}</span>
      </span>
    );
  }
  return (
    <a class={`hm-tile ic-${iconOf(ev)}`} href={p.href(ev)} data-ev={ev.id} onClick={(e) => { e.preventDefault(); p.act.open(ev); }}>
      <EventVisual ev={ev} size={44} dataBase={p.dataBase} />
      <span class="hm-tile-t">{ev.title}</span>
      <span class="hm-tile-m">{[mi, tileWhen(ev, p.today)].filter(Boolean).join(' · ')}</span>
    </a>
  );
}

export function Row({ ev, day, p }: { ev: Ev; day: string | null; p: Pick<Extract<HomeProps, { status: 'list' }>, 'dataBase' | 'milesOf' | 'saved' | 'href' | 'act' | 'today'> }) {
  const k = kicker(ev);
  return (
    <div class="hm-row" data-ev={ev.id}>
      <a class="hm-open" href={p.href(ev)} onClick={(e) => { e.preventDefault(); p.act.open(ev); }}>
        <EventVisual ev={ev} size={48} dataBase={p.dataBase} />
        <span class="hm-txt">
          {k ? <span class={`hm-kick ic-${iconOf(ev)}`}>{k}</span> : null}
          <span class="hm-t">{ev.title}</span>
          <span class="hm-m">{rowMeta(ev, { day, miles: p.milesOf(ev), today: p.today })}</span>
        </span>
      </a>
      <Heart on={p.saved(ev)} title={ev.title} onClick={() => p.act.save(ev)} />
    </div>
  );
}

/** A row whose words are still on their way: its icon, topic, hours and distance, and a grey bar for its name. */
function RowWait({ ev, day, p }: { ev: Ev; day: string | null; p: ListProps }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const seen = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { seen.disconnect(); p.need(ev); } }, { rootMargin: '800px 0px' });
    seen.observe(ref.current!);
    return () => seen.disconnect();
  }, [ev.id]);
  const k = kicker(ev);
  return (
    <div class="hm-row hm-wait" data-ev={ev.id} ref={ref} aria-busy="true">
      <span class="hm-open">
        <EventVisual ev={ev} size={48} dataBase={p.dataBase} />
        <span class="hm-txt">
          {k ? <span class={`hm-kick ic-${iconOf(ev)}`}>{k}</span> : null}
          <span class="hm-t" role="img" aria-label="Loading event">&nbsp;</span>
          <span class="hm-m">{rowMeta(ev, { day, miles: p.milesOf(ev), today: p.today }) || '\u00a0'}</span>
        </span>
      </span>
    </div>
  );
}

function Rows({ s, p }: { s: Section; p: Extract<HomeProps, { status: 'list' }> }) {
  const [all, setAll] = useState(false);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(s.key) ? s.key : p.today;
  const rest = s.events.length - ROWS_SHOWN;
  return (
    <section class="hm-sec" data-group={s.key}>
      <h2 class="hm-day">{s.label}{p.near ? ' · nearest first' : ''}</h2>
      <div class="hm-rows">
        {(all ? s.events : s.events.slice(0, ROWS_SHOWN)).map((ev) => (ev.title ? <Row key={ev.id} ev={ev} day={day} p={p} /> : <RowWait key={ev.id} ev={ev} day={day} p={p} />))}
      </div>
      {rest > 0 && !all ? <button type="button" class="hm-more" onClick={() => setAll(true)}>Show {rest} more</button> : null}
    </section>
  );
}

/**
 * 📅 Pick a day, on Events and Sports (Dec 3: no Today chip; today is what shows until you pick).
 * Once a day is picked it says which, with ✕ back to today.
 */
export function DayChip({ label, onClick, clear }: { label: string; onClick: (e: { currentTarget: HTMLElement }) => void; clear: () => void }) {
  const pick = (
    <button type="button" class="hm-chip hm-daypick" aria-pressed={!!label} aria-haspopup="dialog" aria-label={label ? `${label}. Pick another day` : 'Pick a day'} data-daypick onClick={(e) => onClick(e as unknown as { currentTarget: HTMLElement })}>
      <Icon d={ICON.calendar} size={16} sw={2.2} /><span>{label || 'Pick a day'}</span>
    </button>
  );
  // One wrapper either way, so the chip stays the same element (focus comes back to it after a pick).
  return (
    <span class={`hm-daypick-w${label ? ' on' : ''}`}>
      {pick}
      {label ? <button type="button" class="hm-dayclear" aria-label="Back to today" data-dayclear onClick={clear}>✕</button> : null}
    </span>
  );
}

type ListProps = Extract<HomeProps, { status: 'list' }>;

/** Pick a day and Filters: at the top of the Events list, and at the top of the Events map, so the
 *  day and filters are where you left them whichever way you look (Dec 7). */
export function WhenChips({ p, id }: { p: Pick<ListProps, 'when' | 'whenLabel' | 'filtersOn' | 'act'>; id?: string }) {
  return (
    <div class="hm-chips" role="group" aria-label="When">
      <DayChip label={p.when === 'today' ? '' : p.whenLabel} onClick={(e) => p.act.pickDay(e.currentTarget)} clear={() => p.act.when('today')} />
      <button type="button" class={`hm-chip hm-filt${p.filtersOn ? ' on' : ''}`} aria-haspopup="dialog" id={id} onClick={(e) => p.act.filters(e.currentTarget)}>
        <Icon d={ICON.filters} size={16} sw={2.2} /><span class="hm-filt-l">Filters</span>{p.filtersOn ? <span class="hm-n">{p.filtersOn}</span> : null}
      </button>
    </div>
  );
}

/** The Events map's copy of the list's Pick a day and Filters (nothing while the list is loading). */
export const drawMapWhen = (el: HTMLElement, p: ListProps | null) => mount(p ? <WhenChips p={p} /> : null, el);

export function EventsHome(p: HomeProps) {
  if (p.status === 'loading') return <p class="loading">Loading events…</p>;
  if (p.status === 'error') return <div class="error">Couldn't load events: {p.message}</div>;
  if (p.status === 'away') {
    return (
      <div class="ev-away">
        <h2>No events here yet</h2>
        <p>Pop-ups and seasonal events come to {p.regionName} next. Open play, leagues and tournaments are already here.</p>
        <button type="button" class="signup" data-go-sports onClick={p.toSports}>See open play here →</button>
      </div>
    );
  }
  return (
    <>
      {p.rail.length && p.when !== 'now' ? (
        <section class="hm-rail-sec" aria-labelledby="hmNowH">
          <div class="hm-rail-head">
            <h2 id="hmNowH">{p.near ? 'Happening now near you' : 'Happening now'}</h2>
            {p.railTotal > p.rail.length || p.when !== 'today' ? <button type="button" class="linkish hm-seeall" onClick={() => p.act.when('now')}>See all {p.railTotal}</button> : null}
          </div>
          <Rail label={p.near ? 'Happening now near you' : 'Happening now'}>{p.rail.map((ev) => <Tile key={ev.id} ev={ev} p={p} />)}</Rail>
        </section>
      ) : null}
      <WhenChips p={p} id="filtersBtn" />
      {p.narrowed ? <p class="hm-narrow" role="status">{p.narrowed} · <button type="button" class="linkish" onClick={p.act.clear}>Clear</button></p> : null}
      {p.rolled ? <p class="hm-narrow" role="status">Nothing else on later today. Here's tomorrow.</p> : null}
      {p.sections.length
        ? p.sections.map((s) => <Rows key={`${p.when}|${s.key}`} s={s} p={p} />)
        : <div class="empty hm-empty"><b>Nothing {p.when === 'today' && p.rail.length ? 'else ' : ''}{p.when === 'today' ? 'on later today' : 'on then'}{p.filtersOn || p.narrowed ? ' that matches' : ''}.</b>{p.filtersOn || p.narrowed ? <> <button type="button" class="linkish" onClick={p.act.clear}>Clear filters</button></> : null}</div>}
      {p.markets.length ? <MarketsUnlisted markets={p.markets} miles={(m) => p.milesOf(m as unknown as Ev)} dataBase={p.dataBase} /> : null}
      {p.next.length ? <div class="hm-next">{p.next.map((n) => <button key={n.when} type="button" class="hm-next-btn" onClick={() => { p.act.when(n.when); scrollTo({ top: 0 }); }}>{n.label} →</button>)}</div> : null}
    </>
  );
}

export const drawEventsHome = (el: HTMLElement, p: HomeProps) => mount(<EventsHome {...p} />, el);
