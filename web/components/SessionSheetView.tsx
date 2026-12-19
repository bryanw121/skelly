// A session's sheet (#280), loaded on the first tap (components/SessionSheet.tsx opens it), so the
// first load of the page doesn't carry it: the day and hours, the place, price and level, notes,
// the sign-up link, then Directions · Calendar · Save, and the address and source folded away.
import { Icon, ICON } from './Icons';
import type { SessionView } from './SessionsList';
import { hoursOf, kickerOf, Tile } from './SessionSheet';
import { Location } from './SportsPanels';

const directions = (p: NonNullable<SessionView['place']>) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(p.dest ?? `${p.name}, ${p.address}`)}`;

export function Sheet({ x, sport, day }: { x: SessionView; sport: string; day: string }) {
  const close = () => (document.getElementById('sessionSheet') as HTMLDialogElement).close();
  const s = x.signup;
  return (
    <div class="es">
      <div class="es-grab" aria-hidden="true" />
      <div class="es-head">
        <Tile sport={sport} c={x.surface.color} />
        <div class="es-who">
          <div class="hm-kick" style={`color:${x.surface.color}`}>{kickerOf(x)}</div>
          <h2 class="es-title" id="sessionSheetTitle">{x.title}</h2>
        </div>
        <button type="button" class="es-x" aria-label="Close" onClick={close}><Icon d={ICON.close} size={18} sw={2.4} /></button>
      </div>
      <div class="es-facts">
        <div class="es-fact"><Icon d={ICON.clock} size={20} /><div class="es-f1"><b>{day}</b> · {hoursOf(x)}</div>{x.live ? <span class="es-now">Happening now</span> : null}</div>
        <div class="es-fact"><Icon d={ICON.pin} size={20} /><div class="es-f1"><b>{x.venue}</b><br /><span class="es-sub">{[x.city, x.miles].filter(Boolean).join(' · ')}</span></div></div>
        {x.extras.length || x.capacity ? <div class="es-fact"><span class="es-cost" aria-hidden="true">$</span><div class="es-f1 meta">{x.extras.map((t) => t.replace(/^· /, '')).join(' · ')}{x.capacity ? <span class={x.capacity.cls} title={x.capacity.title}> {x.capacity.text}</span> : null}</div></div> : null}
      </div>
      {x.recheck ? <p class="es-what recheck-note">Its source couldn't be read just now. Last confirmed {x.recheck.last}.{x.recheck.source ? <> <a class="src" href={x.recheck.source} target="_blank" rel="noopener">Check the source ↗</a></> : null}</p> : null}
      {x.moved ? <p class="es-what moved">Moved from {x.moved}</p> : null}
      {x.fit ? <p class="es-what fit">{x.fit}</p> : null}
      {s.kind === 'link' || (s.kind === 'dropin' && s.url) ? <a class="es-go signup" href={s.url} target="_blank" rel="noopener">{s.label} ↗</a>
        : s.kind === 'dropin' ? <p class="es-go es-dropin dropin">{s.label}</p> : null}
      <div class="es-acts sx-acts">
        {x.place ? <a class="es-act" href={directions(x.place)} target="_blank" rel="noopener"><Icon d={ICON.directions} size={22} />Directions</a> : null}
        {x.calendar ? <button type="button" class="es-act" data-cal onClick={(e) => x.calendar!(e.currentTarget)} aria-haspopup="dialog" aria-label={`Add ${x.title} to your calendar`}><Icon d={ICON.calendar} size={22} />Calendar</button> : null}
        {x.save ? <button type="button" class={`es-act${x.saved ? ' on' : ''}`} data-ssave onClick={x.save} aria-pressed={x.saved}><Icon d={ICON.heart} size={22} fill={x.saved} />{x.saved ? 'Saved' : 'Save'}</button> : null}
      </div>
      <details class="more sx-more">
        <summary>Address and source</summary>
        {x.place ? <Location key={x.key} {...x.place} /> : null}
        {x.note ? <div class="note">{x.note}</div> : null}
        <div class="actions">{x.links.map((l) => <a key={`${l.label}|${l.url}`} class={`src${l.also ? ' also' : ''}`} href={l.url} target="_blank" rel="noopener">{l.label} ↗</a>)}</div>
      </details>
      <div class="es-foot"><span class={`pill ${x.pill.cls}`}>{x.pill.label}</span></div>
    </div>
  );
}

