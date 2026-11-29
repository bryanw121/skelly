// The chip over the map when it opens around the viewer (#239): "Near you · Plano" (tap: back to
// you) and "All of Dallas–Fort Worth" (the whole city). Taps go through data-map-near, handled
// by web/map/view.ts.
import { render } from 'preact';

export type MapNearProps = { town: string | null; all: string };

export function MapNear({ town, all }: MapNearProps) {
  return (
    <>
      <button type="button" class="mn-you" data-map-near="you" aria-label={`Show what's near you${town ? ` in ${town}` : ''}`}>
        <span class="mn-dot" aria-hidden="true" />Near you{town ? ` · ${town}` : ''}
      </button>
      <button type="button" class="mn-all" data-map-near="all">All of {all}</button>
    </>
  );
}

export const drawMapNear = (el: HTMLElement, p: MapNearProps | null) => render(p ? <MapNear {...p} /> : null, el);

/** The Map tab's switch over the map (#249): Events, or the sport picked on Sports. */
export type MapSwitchProps = { events: boolean; sport: string; pick: (events: boolean) => void };
export const drawMapSwitch = (el: HTMLElement, p: MapSwitchProps | null) => render(p ? (
  <div class="map-switch" role="group" aria-label="Show on the map">
    <button type="button" aria-pressed={p.events} onClick={() => p.pick(true)}>Events</button>
    <button type="button" aria-pressed={!p.events} onClick={() => p.pick(false)}>{p.sport}</button>
  </div>
) : null, el);
