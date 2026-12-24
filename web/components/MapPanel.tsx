// What goes with the map, drawn live by Preact: the list of places under it (#mapPanel) and the
// place sheet over it (#placeSheet). For Events: places grouped like the list (On now, This week…)
// and, for a picked place, the same event cards as the list. For Sports: the day's places nearest
// first and, for a picked one, its sessions, a Book button or a free court's directions.
// map-panels.ts decides what each says; map-tab.ts draws them.
import { Fragment } from 'preact';
import { mount } from './mount';
import type { SkellyEvent } from '../types';
import { EventCard, EventFacts, EventKicker, EventVisual, Directions, hasFacts, type CardContext } from './EventCard';
import { Heart } from './Heart';
import { Location, type Place } from './SportsPanels';
import { useSeen } from './seen';
import type { Signup } from './SessionsList';

export type EventPlaceRow = { id: string; on: boolean; lead: SkellyEvent | null; holder: { avatar?: string }; title: string; more: number; at: string; status: string; hours: string; /** Its name is on its way: ask for it as it comes into sight (#330). */ need: (() => void) | null };
export type SportPlaceRow = { id: string; on: boolean; dim: boolean; name: string; at: string; status: string };
export type SessionItem = { key: string; past: boolean; time: string; day?: string; what: string; price: string; signup: Signup; calendar: ((opener: Element) => void) | null; save: (() => void) | null; saved: boolean; title: string };
/** A row's tap: opens that place's day, or closes it. */
type Pick = (id: string) => void;

export type MapPanelProps =
  | { kind: 'event-places'; count: number; groups: { key: string; label: string; sub: string; rows: EventPlaceRow[] }[]; today: string; dataBase: string; pick: Pick }
  | { kind: 'event-place-wait'; text: string }
  | { kind: 'event-place'; name: string; sub: string; events: SkellyEvent[]; ctx: CardContext }
  | { kind: 'sport-places'; hint: { bold: string; text: string }[]; rows: SportPlaceRow[]; pick: Pick }
  | { kind: 'court'; status: string; park: string; sub: string; note: string; place: Place }
  | { kind: 'venue'; status: string | null; name: string; sub: string; price: { text: string | null; none: string } | null; book: { url: string; name: string } | null; sessions: SessionItem[]; emptyNote: string; place: Place };

export function SignupLinks({ s }: { s: Signup }) {
  if (s.kind === 'link') return <a class="signup" href={s.url} target="_blank" rel="noopener">{s.label} ↗</a>;
  if (s.kind === 'dropin') return <><span class="dropin">{s.label}</span>{s.url ? <a class="src" href={s.url} target="_blank" rel="noopener">Details ↗</a> : null}</>;
  return null;
}

function EventPlaceItem({ x, today, dataBase, pick }: { x: EventPlaceRow; today: string; dataBase: string; pick: Pick }) {
  const ref = useSeen<HTMLLIElement>(x.id, x.need);
  return (
    <li ref={ref}>
      <button type="button" class={`place-row${x.on ? ' on' : ''}${x.need ? ' wait' : ''}`} data-pin={x.id} onClick={() => pick(x.id)} aria-pressed={x.on} aria-busy={x.need ? 'true' : undefined}>
        <EventVisual ev={x.lead} size={40} holder={x.holder} dataBase={dataBase} />
        <span class="pr-name">{x.lead ? <EventKicker ev={x.lead} /> : null}<span class="pr-title">{x.need ? <span class="pr-bar" role="img" aria-label="Loading event">&nbsp;</span> : x.title}</span>{x.more ? <> <span class="pr-more">+{x.more} more</span></> : null}<small class="pr-at">{x.at || '\u00a0'}</small></span>
        <span class="pr-status">{x.status}{x.hours ? ` · ${x.hours}` : ''}{x.lead && hasFacts(x.lead, today, false) ? <> <span class="pr-facts"><EventFacts ev={x.lead} today={today} price={false} /></span></> : null}</span>
        <span class="pr-go" aria-hidden="true">›</span>
      </button>
    </li>
  );
}

export function MapPanel(p: MapPanelProps) {
  switch (p.kind) {
    case 'event-places':
      return (
        <>
          <p class="map-hint"><b>{p.count} place{p.count === 1 ? "" : "s"} with events</b> · tap a pin, or swipe up for the list</p>
          {p.groups.map((g) => (
            <section class="place-group" data-group={g.key} key={g.key}>
              <h3 class="ev-day">{g.label}<small>{g.sub}</small></h3>
              <ul class="place-list">
                {g.rows.map((x) => <EventPlaceItem key={x.id} x={x} today={p.today} dataBase={p.dataBase} pick={p.pick} />)}
              </ul>
            </section>
          ))}
        </>
      );
    case 'event-place-wait':
      return <p class="note" role="status">{p.text}</p>;
    case 'event-place':
      return (
        <div class="map-place">
          <div class="g-venue"><span class="v-name">{p.name}<small>{p.sub}</small></span></div>
          <div class="ev-group map-cards">{p.events.map((ev) => <EventCard key={ev.id} ev={ev} ctx={p.ctx} />)}</div>
          <div class="location"><div class="actions"><Directions ev={p.events[0]} /></div></div>
        </div>
      );
    case 'sport-places':
      return (
        <>
          <p class="map-hint">{p.hint.map((h) => <Fragment key={h.bold}><b>{h.bold}</b>{h.text}</Fragment>)}</p>
          <ul class="place-list">
            {p.rows.map((x) => (
              <li key={x.id}>
                <button type="button" class={`place-row${x.dim ? ' dim' : ''}${x.on ? ' on' : ''}`} data-pin={x.id} onClick={() => p.pick(x.id)} aria-pressed={x.on}>
                  <span class="pr-name">{x.name}<small>{x.at}</small></span><span class="pr-status">{x.status}</span><span class="pr-go" aria-hidden="true">›</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      );
    case 'court':
      return (
        <div class="map-place">
          <p class="map-status">{p.status}</p>
          <div class="g-venue"><span class="v-name">{p.park}<small>{p.sub}</small></span></div>
          {p.note ? <p class="note">{p.note}</p> : null}
          {p.place ? <Location {...p.place} /> : null}
        </div>
      );
    case 'venue':
      return (
        <div class="map-place">
          {p.status != null ? <p class="map-status">{p.status}</p> : null}
          <div class="g-venue">
            <span class="v-name">{p.name}<small>{p.sub}{p.price ? <> · {p.price.text ? <b class="price">{p.price.text}</b> : <span class="noprice" title="We couldn't find a published court price; check with the venue">{p.price.none}</span>}</> : null}</small></span>
            {p.book ? <a class="signup" href={p.book.url} target="_blank" rel="noopener" aria-label={`Book a court at ${p.book.name}`}>Book ↗</a> : null}
          </div>
          {p.sessions.length ? (
            <div class="g-pop map-sessions">
              {p.sessions.map((x) => (
                <div class={`pop-item${x.past ? ' past' : ''}`} key={x.key}>
                  <span class="pop-t">{x.day ? <small>{x.day}</small> : null}{x.time}</span>
                  <span class="pop-w">{x.what}{x.price ? <small>{x.price}</small> : null}</span>
                  <span class="pop-a"><SignupLinks s={x.signup} />{x.calendar ? <button type="button" class="cal-add" data-cal onClick={(e) => x.calendar!(e.currentTarget)} aria-haspopup="dialog" aria-label={`Add ${x.title} to your calendar`}><span aria-hidden="true">＋</span> Calendar</button> : null}</span>
                  {x.save ? <Heart on={x.saved} title={x.title} onClick={x.save} /> : null}
                </div>
              ))}
            </div>
          ) : <p class="note">{p.emptyNote}</p>}
          {p.place ? <Location {...p.place} /> : null}
        </div>
      );
  }
}

/** The list under the map; `failed`: the map's code didn't download, said once over the list. */
export const drawMapPanel = (el: HTMLElement, p: MapPanelProps, failed = false) => mount(<>{failed ? <p class="note">The map could not load. Trying again…</p> : null}<MapPanel {...p} /></>, el);

/** The place sheet: a handle, ✕ and the picked place (or nothing). */
export const drawPlaceSheet = (el: HTMLElement, s: { id: string; name: string; panel: MapPanelProps; close: () => void } | null) => mount(s ? (
  <>
    <div class="ps-grab" aria-hidden="true" />
    <button type="button" class="ps-x" onClick={s.close} aria-label={`Close ${s.name}`}>✕</button>
    <div class="ps-body"><MapPanel {...s.panel} /></div>
  </>
) : null, el);
