// Filters (#249): everything that narrows Events in one sheet. What (any of them), When, How far
// (once the location is known) and Free only. Each choice applies at once; Show N events closes it.
import { render } from 'preact';
import { EVENT_ICONS } from '../search.js';
import { Icon, ICON } from './Icons';

export type FiltersProps = {
  whats: { id: string; label: string; icon: string; on: boolean }[];
  when: string; // normalWhen's
  today: string;
  far: number | null;
  free: boolean;
  near: boolean; // distances are known
  town: string; // "Plano", or the city's name
  count: number;
  act: {
    what: (id: string) => void;
    when: (w: string) => void;
    far: (mi: number | null) => void;
    free: (on: boolean) => void;
    clear: () => void;
    locate: () => void;
    close: () => void;
  };
};

const WHEN: [string, string][] = [['today', 'Today'], ['tomorrow', 'Tomorrow'], ['weekend', 'This weekend'], ['all', 'Any day']];
const FAR: [number | null, string][] = [[5, '5 mi'], [10, '10 mi'], [15, '15 mi'], [null, 'Any']];

export function FiltersSheet(p: FiltersProps) {
  const dated = /^\d{4}-\d{2}-\d{2}$/.test(p.when);
  return (
    <>
      <div class="sheet-head fs-head">
        <h2 id="filtersSheetTitle">Filters</h2>
        <button type="button" class="linkish fs-clear" onClick={p.act.clear}>Clear all</button>
        <button type="button" class="sheet-x" aria-label="Close" onClick={p.act.close}>✕</button>
      </div>
      <div class="fs-sec">
        <h3 class="fs-h">What</h3>
        <div class="fs-grid" role="group" aria-label="What">
          {p.whats.map((w) => (
            <button key={w.id} type="button" class={`fs-what ic-${w.icon}`} aria-pressed={w.on} data-what={w.id} onClick={() => p.act.what(w.id)}>
              <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" dangerouslySetInnerHTML={{ __html: (EVENT_ICONS as Record<string, string>)[w.icon] ?? EVENT_ICONS.popup }} />
              {w.label}
            </button>
          ))}
        </div>
      </div>
      <div class="fs-sec">
        <h3 class="fs-h">When</h3>
        <div class="fs-row" role="group" aria-label="When">
          {WHEN.map(([id, label]) => <button key={id} type="button" class="fs-opt" aria-pressed={p.when === id} data-fwhen={id} onClick={() => p.act.when(id)}>{label}</button>)}
          <label class={`fs-opt fs-date${dated ? ' on' : ''}`}>
            <span>{dated ? 'Date' : 'Pick a date'}</span>
            <input type="date" min={p.today} value={dated ? p.when : ''} aria-label="Pick a date" onChange={(e) => { const v = (e.currentTarget as HTMLInputElement).value; if (v) p.act.when(v); }} />
          </label>
        </div>
      </div>
      <div class="fs-sec">
        <h3 class="fs-h">How far from {p.town}</h3>
        {p.near ? (
          <div class="fs-row" role="group" aria-label="How far">
            {FAR.map(([mi, label]) => <button key={label} type="button" class="fs-opt" aria-pressed={p.far === mi} data-far={mi ?? 'any'} onClick={() => p.act.far(mi)}>{label}</button>)}
          </div>
        ) : (
          <button type="button" class="fs-opt fs-locate" onClick={p.act.locate}><Icon d={ICON.locate} size={18} />Use my location</button>
        )}
      </div>
      <label class="fs-free">
        Free only
        <input type="checkbox" role="switch" checked={p.free} onChange={(e) => p.act.free((e.currentTarget as HTMLInputElement).checked)} />
      </label>
      <button type="button" class="go-btn fs-go" onClick={p.act.close}>Show {p.count} event{p.count === 1 ? '' : 's'}</button>
    </>
  );
}

export const drawFiltersSheet = (el: HTMLElement, p: FiltersProps | null) => render(p ? <FiltersSheet {...p} /> : null, el);
