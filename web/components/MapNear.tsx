// The chip over the map when it opens around the viewer (#239): "Near you · Plano" (tap: back to
// you) and "All of Dallas–Fort Worth" (the whole city).
import { mount } from './mount';
import { ICON } from './Icons';

export type MapNearProps = { town: string | null; all: string; toYou: () => void; toAll: () => void };

export function MapNear({ town, all, toYou, toAll }: MapNearProps) {
  return (
    <>
      <button type="button" class="mn-you" data-map-near="you" onClick={toYou} aria-label={`Show what's near you${town ? ` in ${town}` : ''}`}>
        <span class="mn-dot" aria-hidden="true" />Near you{town ? ` · ${town}` : ''}
      </button>
      <button type="button" class="mn-all" data-map-near="all" onClick={toAll}>All of {all}</button>
    </>
  );
}

export const drawMapNear = (el: HTMLElement, p: MapNearProps | null) => mount(p ? <MapNear {...p} /> : null, el);

/**
 * 📍 on the map itself (Dec 2: on a phone the map showed no dot and nothing said why). Off: tap to
 * use your location (the map then frames around you). On: tap to go back to your dot. When you're
 * outside this city's map it says so instead of leaving the dot silently off the edge.
 */
export type MapLocateProps = { on: boolean; outside: string | null; tap: () => void };
export const drawMapLocate = (el: HTMLElement, p: MapLocateProps) => mount(
  <>
    <button type="button" class={`map-locate${p.on ? ' on' : ''}`} data-map-locate onClick={p.tap} aria-pressed={p.on} aria-label={p.on ? 'Show where I am' : 'Use my location'}>
      <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d={ICON.locate} /></svg>
    </button>
    {p.outside ? <p class="map-outside" role="status">You're outside the {p.outside} map</p> : null}
  </>, el);

/** The Map tab's switch over the map (#249): Events and each of the city's sports, picked right
 * here (Dec 2; before, only the sport last picked on Sports); and ☰ List (#253), bottom centre,
 * back to the list you came from. A sport picked here is the Sports tab's sport too. */
export type MapSwitchProps = { events: boolean; sports: { id: string; label: string }[]; sport: string; pick: (id: string) => void; list: () => void };
export const drawMapSwitch = (el: HTMLElement, p: MapSwitchProps | null) => mount(p ? (
  <>
    <div class="map-switch" role="group" aria-label="Show on the map">
      <button type="button" aria-pressed={p.events} data-mapsw="events" onClick={() => p.pick('events')}>Events</button>
      {p.sports.map((s) => <button key={s.id} type="button" aria-pressed={!p.events && p.sport === s.id} data-mapsw={s.id} onClick={() => p.pick(s.id)}>{s.label}</button>)}
    </div>
    <button type="button" class="map-list" id="mapList" onClick={p.list}><span aria-hidden="true">☰</span> List</button>
  </>
) : null, el);
