// Sports' rows and their sheet (#280), the same as Events': a compact row (the sport's icon in its
// court colour, a kicker, the title, time · place · distance, ♡) that opens one sheet
// (components/SessionSheetView.tsx, loaded on the first tap). Phone: a sheet from the bottom;
// computer: docked over the map (the event sheet's styles).
import { mount } from './mount';
import { Highlight } from './EventCard';
import { Icon, ICON } from './Icons';
import { createImport } from '../retry.ts';
import type { SessionView } from './SessionsList';

const $ = (id: string) => document.getElementById(id)!;
const wide = () => matchMedia('(min-width: 1000px)').matches;
const sportIcon = (sport: string) => (ICON as Record<string, string>)[sport] ?? ICON.sports;
export const hoursOf = (x: Pick<SessionView, 'start' | 'end'>) => `${x.start}${x.end ? `–${x.end.replace(/^to /, '')}` : ''}`;
export const kickerOf = (x: Pick<SessionView, 'surface' | 'chips' | 'price'>) => [x.surface.label, ...x.chips, x.price].filter(Boolean).join(' · ');

export function Tile({ sport, c }: { sport: string; c: string }) {
  return <span class="sx-ic" style={`--c:${c}`} aria-hidden="true"><Icon d={sportIcon(sport)} size={26} /></span>;
}

/** One row of the day list. */
export function SessionRow({ x, sport, day }: { x: SessionView; sport: string; day: string }) {
  return (
    <div class={`hm-row sx-row${x.dim ? ' dim' : ''}${x.unsure ? ' unsure' : ''}${x.past ? ' past' : ''}`} data-sx={x.key}>
      <button type="button" class="hm-open" onClick={(e) => openSession(x, sport, day, e.currentTarget)}>
        <Tile sport={sport} c={x.surface.color} />
        <span class="hm-txt">
          <span class="hm-kick" style={`color:${x.surface.color}`}>{kickerOf(x)}</span>
          <span class="hm-t sx-title"><Highlight text={x.title} query={x.query} /></span>
          <span class="hm-m">{[hoursOf(x), x.venue, x.city, x.miles].filter(Boolean).join(' · ')}</span>
          {x.live || x.unsure || x.dim || x.moved || x.fit || x.capacity ? <span class={`sx-flag ${x.pill.cls}`}>{x.live ? x.pill.label : x.moved ? `Moved from ${x.moved}` : x.fit || (x.capacity?.text.replace(/^· /, '') ?? x.pill.label)}</span> : null}
        </span>
      </button>
      {x.save ? <button type="button" class={`hm-heart${x.saved ? ' on' : ''}`} data-ssave onClick={x.save} aria-pressed={x.saved} aria-label={`${x.saved ? 'Saved' : 'Save'}: ${x.title}`}><Icon d={ICON.heart} size={22} fill={x.saved} /></button> : null}
    </div>
  );
}

/** A tile in Sports' "On now near you". */
export function SessionTile({ x, sport, day }: { x: SessionView; sport: string; day: string }) {
  return (
    <button type="button" class="hm-tile sx-tile" style={`--c:${x.surface.color}`} onClick={(e) => openSession(x, sport, day, e.currentTarget)}>
      <Tile sport={sport} c={x.surface.color} />
      <span class="hm-tile-t">{x.title}</span>
      <span class="hm-tile-m">{[x.miles, x.end ? `til ${x.end.replace(/^to /, '')}` : ''].filter(Boolean).join(' · ')}</span>
    </button>
  );
}

const sheetCode = createImport(() => import('./SessionSheetView'));
/** The sheet's content; false when its code didn't download: the next tap asks again. */
const draw = (x: SessionView, sport: string, day: string) => sheetCode().then(({ Sheet }) => { mount(<Sheet x={x} sport={sport} day={day} />, $('sessionSheetIn')); return true; }, () => false);

let shown: { key: string; sport: string; day: string } | null = null;

/** Open a session's sheet (from a row or a tile). */
export async function openSession(x: SessionView, sport: string, day: string, opener?: Element | null) {
  shown = { key: x.key, sport, day };
  if (!(await draw(x, sport, day))) return;
  const d = $('sessionSheet') as HTMLDialogElement & { returnTo?: Element | null };
  d.returnTo = opener ?? document.activeElement;
  d.classList.toggle('docked', wide());
  if (!d.open) { if (wide()) d.show(); else d.showModal(); }
  (d.querySelector('.es-x') as HTMLElement | null)?.focus({ preventScroll: true });
}

/** After the list redraws (♡ tapped, a new check): the open sheet shows the new copy, or closes if it's gone. */
export async function refreshSession(all: SessionView[]) {
  const d = document.getElementById('sessionSheet') as HTMLDialogElement | null;
  if (!shown || !d?.open) return;
  const at = shown, x = all.find((y) => y.key === at.key);
  if (!x) return;
  await draw(x, at.sport, at.day);
}

if (typeof document !== 'undefined') {
  document.getElementById('sessionSheet')?.addEventListener('close', () => { shown = null; mount(null, $('sessionSheetIn')); });
  // Docked on a computer it isn't modal: Esc closes it wherever focus is.
  document.addEventListener('keydown', (e) => { const d = document.getElementById('sessionSheet') as HTMLDialogElement | null; if (e.key === 'Escape' && d?.open && !d.matches(':modal')) d.close(); });
}
