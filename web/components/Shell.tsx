// The frame around every screen (#249): the one-line header's place button ("Near Plano ▾"), the
// sections bar (at the bottom on a phone, in the header on a computer: Events, Sports, Map, Saved)
// and the "Where?" sheet the place button opens. web/app.js says what's current and does the switching.
import { render } from 'preact';
import { Icon, ICON } from './Icons';

export type Tab = 'events' | 'sports' | 'map' | 'saved';
export type TabsProps = { current: Tab; saved: number; map: boolean; usage: boolean; go: (t: Tab) => void };

const TABS: [Tab, string, string][] = [['events', 'Events', ICON.events], ['sports', 'Sports', ICON.sports], ['map', 'Map', ICON.map], ['saved', 'Saved', ICON.heart]];

export function Tabs(p: TabsProps) {
  return (
    <>
      {TABS.filter(([t]) => t !== 'map' || p.map).map(([t, label, d]) => (
        <a key={t} href={`?view=${t}`} class="tb" data-tab-go={t} aria-current={p.current === t ? 'page' : undefined} onClick={(e) => { e.preventDefault(); p.go(t); }}>
          <Icon d={d} size={24} fill={t === 'saved' && p.current === t} />
          <span class="tb-l">{label}{t === 'saved' && p.saved ? <span class="tb-n"> · {p.saved}</span> : null}</span>
        </a>
      ))}
      {p.usage ? <a class="tb tb-usage" href="usage.html">Usage</a> : null}
    </>
  );
}
export const drawTabs = (el: HTMLElement, p: TabsProps) => render(<Tabs {...p} />, el);

/** The header's place button's inside: a pin, "Near Plano" (or the city), ▾. */
export const drawPlace = (el: HTMLElement, label: string) => render(
  <><Icon d={ICON.pin} size={16} sw={2.2} /><span class="pl-l">{label}</span><Icon d={ICON.caret} size={14} sw={2.4} /></>, el);

/** Inside the "Use my location" button of the Where? sheet (#nearest; app.js handles the tap). */
export const drawLocate = (el: HTMLElement, p: { here: boolean; town: string | null }) => render(
  <>
    <Icon d={ICON.locate} size={20} />
    <span>{p.here ? <>Using your location<small>{p.town ? `Near ${p.town} · ` : ''}tap to stop</small></> : <>Use my location<small>Nearest first, in the city you're in</small></>}</span>
  </>, el);

/** The cities, one tap each. */
export const drawCities = (el: HTMLElement, cities: { id: string; name: string; on: boolean }[], pick: (id: string) => void) => render(
  <>{cities.map((c) => <button key={c.id} type="button" class="tab opt" aria-pressed={c.on} data-city={c.id} onClick={() => pick(c.id)}><span class="lbl">{c.name}</span></button>)}</>, el);
