// Alerts about picks (#416), in the iOS app only: the card on Saved, and the switches the app adds to
// Your taste (components/Taste.tsx). What they say is decided in web/picks-rules.ts.
import { mount } from './mount';

export type Chip = { id: string; label: string };
export type OfferProps = { chips: Chip[]; yes: () => void; no: () => void };
export type RowsProps = { on: boolean; quiet: boolean; lately: { id: string; title: string; what: string }[]; act: { on: (v: boolean) => void; quiet: (v: boolean) => void } };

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

/** The alert switches, and what was sent lately. */
export function AlertRows(p: RowsProps) {
  return (
    <>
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
    </>
  );
}

export const drawOffer = (el: HTMLElement, p: OfferProps | null) => mount(p ? <Offer {...p} /> : null, el);
