// The frame around every screen (#249): the one-line header's place button ("Near Plano ▾"), the
// sections bar (at the bottom on a phone, in the header on a computer: Events, Sports, Saved), the
// floating Map button over a phone's list, and the "Where?" sheet the place button opens. web/shell.ts says what's current and does the switching.
import { useEffect, useState } from 'preact/hooks';
import { mount } from './mount';
import { Icon, ICON } from './Icons';

export type Tab = 'events' | 'sports' | 'map' | 'saved';
export type TabsProps = { current: Tab; saved: number; usage: boolean; go: (t: Tab) => void; tip?: boolean };

/** First visit on a phone (#254): one line above the bar for 4 s, never again once the bar is tapped. */
export const TIP_KEY = 'skelly.tabsSeen';
const seen = () => { try { return !!localStorage.getItem(TIP_KEY); } catch { return true; } };
const markSeen = () => { try { localStorage.setItem(TIP_KEY, '1'); } catch { /* storage off */ } };

let tipNow = !seen(); // this visit shows the tip (once; a tap on the bar ends it)
function Tip() {
  const [on, setOn] = useState(true);
  useEffect(() => { markSeen(); const t = setTimeout(() => { tipNow = false; setOn(false); }, 4000); return () => clearTimeout(t); }, []);
  return on ? <p class="tb-tip" role="status">Events, Sports and Saved are down here</p> : null;
}

/** The sections. Map isn't one: it's another way to see Events or Sports, opened from the list (the Map
 *  button on a phone; beside the list on a computer), the way Airbnb, Zillow and Yelp do it. */
const TABS: [Exclude<Tab, 'map'>, string, string][] = [['events', 'Events', ICON.events], ['sports', 'Sports', ICON.sports], ['saved', 'Saved', ICON.heart]];

export function Tabs(p: TabsProps) {
  return (
    <>
      {TABS.map(([t, label, d]) => (
        <a key={t} href={`?view=${t}`} class="tb" data-tab-go={t} aria-current={p.current === t ? 'page' : undefined} onClick={(e) => { e.preventDefault(); tipNow = false; p.go(t); }}>
          <Icon d={d} size={24} fill={t === 'saved' && p.current === t} />
          {t === 'saved' && p.saved && p.tip !== undefined ? <span class="tb-badge" aria-hidden="true">{p.saved > 99 ? '99+' : p.saved}</span> : null}
          <span class="tb-l">{label}{t === 'saved' && p.saved ? <span class="tb-n"> · {p.saved}</span> : null}</span>
        </a>
      ))}
      {p.usage ? <a class="tb tb-usage" href="usage.html">Usage</a> : null}
      {p.tip && tipNow ? <Tip /> : null}
    </>
  );
}
export const drawTabs = (el: HTMLElement, p: TabsProps) => mount(<Tabs {...p} />, el);

/** Map, floating over a phone's Events or Sports list: the same results, day and filters on the map,
 *  where ☰ List brings them back. Hidden on a computer, where the map is already beside the list. */
export const drawMapButton = (el: HTMLElement, p: { show: boolean; go: () => void }) => mount(
  p.show ? <button type="button" class="map-list map-fab" data-tab-go="map" onClick={p.go}><Icon d={ICON.map} size={18} sw={2.2} />Map</button> : null, el);

/** The header's place button's inside: a pin, "Near Plano" (or the city), ▾. */
export const drawPlace = (el: HTMLElement, label: string) => mount(
  <><Icon d={ICON.pin} size={16} sw={2.2} /><span class="pl-l">{label}</span><Icon d={ICON.caret} size={14} sw={2.4} /></>, el);

/** Inside the "Use my location" button of the Where? sheet (#nearest; main.ts handles the tap). */
export const drawLocate = (el: HTMLElement, p: { here: boolean; town: string | null }) => mount(
  <>
    <Icon d={ICON.locate} size={20} />
    <span>{p.here ? <>Using your location<small>{p.town ? `Near ${p.town} · ` : ''}tap to stop</small></> : <>Use my location<small>Nearest first, in the city you're in</small></>}</span>
  </>, el);

/** The cities, one tap each: links to their pages (skellyevents.com/<city>), so Google can follow them and one can open in a new tab. */
export const drawCities = (el: HTMLElement, cities: { id: string; name: string; on: boolean }[], pick: (id: string) => void) => mount(
  <>{cities.map((c) => <a key={c.id} href={`/${c.id}`} class="tab opt" aria-current={c.on ? 'true' : undefined} data-city={c.id} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); pick(c.id); }}><span class="lbl">{c.name}</span></a>)}</>, el);
