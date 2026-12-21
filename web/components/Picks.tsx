// Picked for you (#416), in the iOS app only: the card on Saved, the "Picked for you" part of an
// event opened from its alert, and the Edit picks sheet. What they say is decided in web/picks-rules.ts.
import { useState } from 'preact/hooks';
import { mount } from './mount';
import { Icon, ICON } from './Icons';

export type Chip = { id: string; label: string };
export type OfferProps = { chips: Chip[]; yes: () => void; no: () => void };
export type NoteProps = { why: string | null; vote: -1 | 0 | 1; more: () => void; nope: () => void; edit: (from: Element) => void };
export type SheetProps = {
  chips: Chip[]; addable: Chip[]; on: boolean; quiet: boolean; ready: boolean; lately: { id: string; title: string; what: string }[];
  act: { drop: (id: string) => void; add: (id: string) => void; on: (v: boolean) => void; quiet: (v: boolean) => void; forget: () => void };
};

function Offer(p: OfferProps) {
  return (
    <section class="pick-offer" aria-labelledby="pickOfferT">
      <b id="pickOfferT">Hear about events like these?</b>
      <span>When a new one shows up, Skelly can tell you. At most 2 a week.</span>
      <div class="pick-chips">{p.chips.map((c) => <span key={c.id} class="pick-chip">{c.label}</span>)}</div>
      <div class="push-acts"><button type="button" class="go-btn" onClick={p.yes}>Tell me</button><button type="button" class="push-no" onClick={p.no}>Not now</button></div>
    </section>
  );
}

function Note(p: NoteProps) {
  return (
    <section class="pick-note" aria-label="Why you're seeing this">
      <b>Why you're seeing this</b>
      <span>{p.why ?? 'It fit your picks when it was sent.'}</span>
      <div class="pick-chips">
        <button type="button" class="pick-btn" aria-pressed={p.vote === 1} onClick={p.more}>More like this</button>
        <button type="button" class="pick-btn" aria-pressed={p.vote === -1} onClick={p.nope}>Not for me</button>
        <button type="button" class="pick-btn link" onClick={(e) => p.edit(e.currentTarget)}>Edit picks</button>
      </div>
    </section>
  );
}

function PicksSheet(p: SheetProps) {
  const [adding, setAdding] = useState(false);
  return (
    <>
      <div class="sheet-head"><h2 id="picksTitle">Picked for you</h2><button type="button" class="sheet-x" data-close aria-label="Close"><Icon d={ICON.close} size={18} sw={2.4} /></button></div>
      <p class="pick-lead">Built from what you save on this phone. Tap one to drop it.</p>
      <div class="push-group pick-pad">
        <span class="push-cap">What you like</span>
        <div class="pick-chips">
          {p.chips.map((c) => <button key={c.id} type="button" class="pick-chip" aria-label={`Drop ${c.label}`} onClick={() => p.act.drop(c.id)}>{c.label} <span aria-hidden="true">✕</span></button>)}
          <button type="button" class="pick-chip add" aria-expanded={adding} onClick={() => setAdding(!adding)}>{adding ? 'Done' : '+ Add'}</button>
        </div>
        {adding ? <div class="pick-chips pick-more">{p.addable.map((c) => <button key={c.id} type="button" class="pick-chip add" aria-label={`Add ${c.label}`} onClick={() => p.act.add(c.id)}>{c.label}</button>)}</div> : null}
        {p.ready ? null : <p class="pick-lead" role="status">Add a kind of event, or save a few you like, to get picks.</p>}
      </div>
      <div class="push-group">
        <label class="push-row"><span><b>Tell me about new picks</b><small>At most 2 a week</small></span><input type="checkbox" role="switch" checked={p.on} onChange={(e) => p.act.on(e.currentTarget.checked)} /></label>
        <label class="push-row"><span><b>Quiet hours</b><small>No picks 9 PM – 8 AM</small></span><input type="checkbox" role="switch" checked={p.quiet} onChange={(e) => p.act.quiet(e.currentTarget.checked)} /></label>
      </div>
      {p.lately.length ? (
        <div class="push-group pick-pad">
          <span class="push-cap">Lately</span>
          {p.lately.map((x) => <span key={x.id} class="pick-late">{x.title}{x.what ? <> · <b>{x.what}</b></> : null}</span>)}
        </div>
      ) : null}
      <button type="button" class="pick-forget" onClick={p.act.forget}>Forget my picks</button>
    </>
  );
}

export const drawOffer = (el: HTMLElement, p: OfferProps | null) => mount(p ? <Offer {...p} /> : null, el);
export const drawTag = (el: HTMLElement, on: boolean) => mount(on ? <span class="pick-chip pick-tag">Picked for you</span> : null, el);
export const drawNote = (el: HTMLElement, p: NoteProps | null) => mount(p ? <Note {...p} /> : null, el);
export const drawPicksSheet = (el: HTMLElement, p: SheetProps) => mount(<PicksSheet {...p} />, el);
