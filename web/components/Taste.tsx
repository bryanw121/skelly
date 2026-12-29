// Been to, Your taste and Picked for you (Dec 28 2026), drawn into the places the page leaves for them.
// web/taste.ts decides what they say.
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { SkellyEvent } from '../types';
import { fmtMi } from '../home.js';
import { eventIcon } from '../search.js';
import { eventKind } from '../events-ui.js';
import { EventVisual } from './EventCard';
import { Heart } from './Heart';
import { Icon, ICON } from './Icons';
import { mount } from './mount';
import { Rail } from './Rail';

type Ev = SkellyEvent & { avatar?: string };
export type Kind = { id: string; label: string; icon: string; path: string };
type Ask = { title: string; day: string; yes: () => void; no: () => void };
type From = (from?: Element | null) => void;
export type TopProps = {
  ask: Ask | null; added: { see: () => void } | null;
  start: { kinds: (Kind & { on: boolean })[]; flip: (id: string) => void; close: () => void } | null;
  picks: { id: string; ev: Ev; ready: boolean; day: string; miles: number | null; free: boolean }[];
  dataBase: string; open: (id: string, from?: Element | null) => void; taste: From;
};
export type BeenRow = {
  id: string; title: string; avatar: string | null; icon: string; path: string; day: string; place: string;
  next: { day: string; saved: boolean; save: () => void } | null; open: (from: Element) => void;
};
export type BeenProps = { kinds: Kind[]; taste: From; asks: (Ask & { id: string })[]; months: { month: string; rows: BeenRow[] }[]; dataBase: string };
export type OneProps = BeenRow & { vote: -1 | 0 | 1; more: () => void; nope: () => void; didnt: () => void };
type Chip = { id: string; label: string };
export type SheetProps = { kinds: (Kind & { went: number; saved: number })[]; facts: Chip[]; addable: Chip[]; ready: boolean; flip: (id: string) => void; forget: () => void; more: ComponentChildren };
export type NoteProps = { why: string; vote: -1 | 0 | 1; more: () => void; nope: () => void; taste: From };

const NEXT = 'M9 6l6 6-6 6';
/** A kind's line drawing (web/search.js EVENT_ICONS). */
const Line = ({ path, size }: { path: string; size: number }) => <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" dangerouslySetInnerHTML={{ __html: path }} />;
const Badge = ({ icon, path }: { icon: string; path: string }) => <span class={`ev-ic ic-${icon}`} style="--s:48px"><Line path={path} size={26} /></span>;

function AskCard({ a }: { a: Ask }) {
  return (
    <section class="ts-ask" aria-label={`Did you go to ${a.title}?`}>
      <span class="ts-ask-t"><b>Did you go?</b><span>{a.title}</span><span>{a.day}</span></span>
      <button type="button" class="ts-no" onClick={a.no}>No</button>
      <button type="button" class="ts-yes" onClick={a.yes}>Yes</button>
    </section>
  );
}

function Top(p: TopProps) {
  return (
    <>
      {p.ask ? <AskCard a={p.ask} /> : null}
      {p.added ? <div class="ts-added" role="status"><span>Added to Been to</span><button type="button" onClick={p.added.see}>See it</button></div> : null}
      {p.start ? (
        <section class="ts-start" aria-labelledby="tsStartH">
          <div class="ts-start-h"><h2 id="tsStartH">What are you into?</h2><button type="button" class="ts-x" aria-label="Close" onClick={p.start.close}><Icon d={ICON.close} size={18} sw={2.2} /></button></div>
          <div class="ts-kinds">{p.start.kinds.map((k) => <button key={k.id} type="button" class={`ts-kind ic-${k.icon}`} aria-pressed={k.on} onClick={() => p.start!.flip(k.id)}><Line path={k.path} size={22} /><span>{k.label}</span></button>)}</div>
        </section>
      ) : null}
      {p.picks.length ? (
        <section class="hm-rail-sec ts-picks" aria-labelledby="tsPicksH">
          <div class="hm-rail-head"><h2 id="tsPicksH">Picked for you</h2><button type="button" class="linkish hm-seeall ts-open" onClick={(e) => p.taste(e.currentTarget)}>Your taste</button></div>
          <Rail label="Picked for you">{p.picks.map((x) => <Pick key={x.id} x={x} p={p} />)}</Rail>
        </section>
      ) : null}
    </>
  );
}
function Pick({ x, p }: { x: TopProps['picks'][number]; p: TopProps }) {
  const icon = (eventIcon as (e: unknown, k?: string | null) => string)(x.ev, eventKind(x.ev) as string | null);
  const line = [fmtMi(x.miles), x.free ? 'Free' : ''].filter(Boolean).join(' · ');
  return (
    <button type="button" class={`hm-tile ic-${icon}${x.ready ? '' : ' hm-wait'}`} data-pick={x.id} aria-busy={x.ready ? undefined : 'true'} onClick={(e) => p.open(x.id, e.currentTarget)}>
      <EventVisual ev={x.ev} size={44} dataBase={p.dataBase} />
      <span class="ts-tile"><span class="hm-tile-t">{x.ready ? x.ev.title : '\u00a0'}</span><span class="hm-tile-m">{x.day}</span>{line ? <span class="hm-tile-m">{line}</span> : null}</span>
    </button>
  );
}

function BeenTab(p: BeenProps) {
  return (
    <>
      <button type="button" class="ts-card ts-open" onClick={(e) => p.taste(e.currentTarget)}>
        <span class="ts-card-t"><b>Your taste</b>{p.kinds.length ? <span class="ts-chips">{p.kinds.map((k) => <span key={k.id} class={`ts-chip ic-${k.icon}`}><Line path={k.path} size={16} />{k.label}</span>)}</span> : <span class="ts-dim">Pick what you like</span>}</span>
        <Icon d={NEXT} size={18} sw={2.4} />
      </button>
      {p.asks.map((a) => <AskCard key={a.id} a={a} />)}
      {p.months.map((m) => (
        <section key={m.month} class="sv-day">
          <h3 class="hm-day">{m.month}</h3>
          {m.rows.map((r) => (
            <div key={r.id} class="sv-row" data-been={r.id}>
              <button type="button" class="hm-open" onClick={(e) => r.open(e.currentTarget)}>
                {r.avatar ? <img class="av" src={`${p.dataBase}${r.avatar}`} alt="" width={48} height={48} loading="lazy" /> : <Badge {...r} />}
                <span class="hm-txt"><span class="hm-t">{r.title}</span><span class="hm-m">{[r.day, r.place].filter(Boolean).join(' · ')}</span>{r.next ? <span class="sv-st">Back {r.next.day}</span> : null}</span>
              </button>
              {r.next ? <Heart on={r.next.saved} title={`${r.title}, ${r.next.day}`} onClick={r.next.save} /> : null}
            </div>
          ))}
        </section>
      ))}
      {!p.months.length && !p.asks.length ? <div class="empty sv-empty"><Icon d={ICON.clock} size={28} /><b>Nothing here yet.</b><span>The day after an event you saved, say you went and it's kept here.</span></div> : null}
      <p class="note sv-note">Kept on this device only.</p>
    </>
  );
}

function Votes({ vote, more, nope }: { vote: number; more: () => void; nope: () => void }) {
  return <div class="ts-votes"><button type="button" aria-pressed={vote === 1} onClick={more}>More like this</button><button type="button" aria-pressed={vote === -1} onClick={nope}>Not for me</button></div>;
}
const Close = () => <button type="button" class="es-x" data-close aria-label="Close"><Icon d={ICON.close} size={18} sw={2.4} /></button>;

function One(p: OneProps) {
  return (
    <>
      <div class="es-head"><span class={`ev-ic ic-${p.icon}`} style="--s:72px"><Line path={p.path} size={34} /></span><div class="es-who"><h2 class="es-title" id="beenTitle">{p.title}</h2></div><Close /></div>
      <div class="es-facts">
        <div class="es-fact"><Icon d={ICON.clock} size={20} /><div class="es-f1"><b>You went {p.day}</b></div></div>
        {p.place ? <div class="es-fact"><Icon d={ICON.pin} size={20} /><div class="es-f1">{p.place}</div></div> : null}
      </div>
      {p.next ? <div class="ts-back"><span><small>It's back</small><b>{p.next.day}</b></span><button type="button" class="ts-yes" aria-pressed={p.next.saved} onClick={p.next.save}>{p.next.saved ? 'Saved' : 'Save'}</button></div> : null}
      <Votes {...p} />
      <button type="button" class="ts-quiet" onClick={p.didnt}>I didn't go</button>
    </>
  );
}

function Sheet(p: SheetProps) {
  const [adding, setAdding] = useState(false);
  const why = (k: { went: number; saved: number }) => [k.went ? `Went to ${k.went}` : '', k.saved ? `Saved ${k.saved}` : ''].filter(Boolean).join(' · ') || 'You added this';
  return (
    <>
      <div class="sheet-head"><h2 id="tasteTitle">Your taste</h2><Close /></div>
      <p class="ts-dim ts-lead">From what you save and go to.</p>
      <div class="ts-group">
        {p.kinds.map((k) => <div key={k.id} class="ts-row"><Badge {...k} /><span class="ts-row-t"><b>{k.label}</b><span class="ts-dim">{why(k)}</span></span><button type="button" class="ts-x" aria-label={`Drop ${k.label}`} onClick={() => p.flip(k.id)}><Icon d={ICON.close} size={18} sw={2.2} /></button></div>)}
        {p.ready ? null : <p class="ts-dim ts-row" role="status">Add a kind of event to get picks.</p>}
        <button type="button" class="ts-add" aria-expanded={adding} onClick={() => setAdding(!adding)}>{adding ? 'Done' : '+ Add'}</button>
        {adding ? <div class="ts-chips ts-more">{p.addable.map((c) => <button key={c.id} type="button" class="ts-new" aria-label={`Add ${c.label}`} onClick={() => p.flip(c.id)}>{c.label}</button>)}</div> : null}
      </div>
      {p.facts.length ? <div class="ts-group ts-pad"><h3 class="hm-day">When and where</h3><div class="ts-chips">{p.facts.map((c) => <button key={c.id} type="button" class="ts-fact" aria-label={`Drop ${c.label}`} onClick={() => p.flip(c.id)}>{c.label} <span aria-hidden="true">✕</span></button>)}</div></div> : null}
      {p.more}
      <button type="button" class="ts-quiet" onClick={p.forget}>Forget my taste</button>
      <p class="note sv-note">Kept on this device only.</p>
    </>
  );
}

function Note(p: NoteProps) {
  return <section class="ts-note" aria-label="Picked for you"><div class="ts-note-h"><b>Picked for you</b><button type="button" class="linkish" onClick={(e) => p.taste(e.currentTarget)}>Your taste</button></div><span class="ts-dim">{p.why}</span><Votes {...p} /></section>;
}

export const drawTop = (el: HTMLElement, p: TopProps) => mount(p.ask || p.added || p.start || p.picks.length ? <Top {...p} /> : null, el);
export const drawBeen = (el: HTMLElement, p: BeenProps) => mount(<BeenTab {...p} />, el);
export const drawBeenSheet = (el: HTMLElement, p: OneProps) => mount(<One {...p} />, el);
export const drawTasteSheet = (el: HTMLElement, p: SheetProps) => mount(<Sheet {...p} />, el);
export const drawTag = (el: HTMLElement, on: boolean) => mount(on ? <span class="ts-tag">Picked for you</span> : null, el);
export const drawNote = (el: HTMLElement, p: NoteProps | null) => mount(p ? <Note {...p} /> : null, el);
