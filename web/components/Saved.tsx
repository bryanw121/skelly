// Saved (#249): what someone tapped ♡ on, by day, with Add all to calendar (one file with a
// reminder an hour before each). Kept on this device only (web/saved.js).
import { mount } from './mount';
import { Icon, ICON } from './Icons';
import { slot } from '../slots.ts';
import { dayLabel, fmtSpan } from '../home.js';

export type SavedItem = {
  kind: 'event' | 'session'; key: string; id: string; title: string; venue: string; city: string;
  date: string; endDate: string; dates?: string[]; start: string | null; end: string | null; url: string; avatar?: string | null; sport?: string;
};
export type SavedProps = {
  been: boolean; // Been to is showing (web/taste.ts fills it)
  failed: boolean; // its code didn't come
  days: { day: string; items: SavedItem[] }[];
  today: string;
  nowMin: number;
  dataBase: string;
  miles: (x: SavedItem) => string; // "4.1 mi" or ''
  icon: (x: SavedItem) => { cls: string; path: string; raw: boolean }; // its picture when it has no photo
  act: { been: (on: boolean) => void; again: () => void; open: (x: SavedItem) => void; remove: (x: SavedItem) => void; addAll: () => void; bell?: ((from: Element) => void) | null }; // bell: only in the iOS app (#376)
};
const toMin = (t: string | null) => (t ? +t.slice(0, 2) * 60 + +t.slice(3, 5) : null);

/** What to know about it now: "On now", "Starts 4 PM", "Last day", or its day. */
export function status(x: SavedItem, today: string, nowMin: number) {
  const a = toMin(x.start), b = toMin(x.end);
  if (x.dates?.length && !x.dates.includes(today)) return a != null ? `Starts at ${fmtSpan(x.start)}` : 'All day'; // not on today: under its next day
  if (x.date <= today && x.endDate >= today) {
    if (a == null) return x.endDate === today && x.date < today && !x.dates ? 'Last day' : 'On today';
    if (nowMin < a) return `Starts at ${fmtSpan(x.start)}`;
    if (b == null || b <= a || nowMin < b) return 'Happening now';
    return x.endDate > today && !x.dates ? 'Back tomorrow' : 'Ended';
  }
  return a != null ? `Starts at ${fmtSpan(x.start)}` : 'All day';
}

export function Saved(p: SavedProps) {
  const n = p.days.reduce((s, d) => s + d.items.length, 0);
  return (
    <div class="sv">
      <div class="sv-head">
        <h2 class="sv-h">Saved</h2>
        {n && !p.been ? <button type="button" class="sv-all" onClick={p.act.addAll}><Icon d={ICON.events} size={16} />Add all to calendar</button> : null}
        {p.act.bell ? <button type="button" class="sv-bell" aria-label="Notifications" onClick={(e) => p.act.bell?.(e.currentTarget)}><Icon d={ICON.bell} size={20} /></button> : null}
      </div>
      <div class="sv-seg" role="group" aria-label="Saved">
        <button type="button" aria-pressed={!p.been} onClick={() => p.act.been(false)}>Coming up{n ? ` · ${n}` : ''}</button>
        <button type="button" aria-pressed={p.been} onClick={() => p.act.been(true)}>Been to</button>
      </div>
      {p.been && p.failed ? <div key="failed" class="error">Couldn't load what you've been to. Check your connection. <button type="button" class="linkish" onClick={p.act.again}>Try again</button></div>
        : p.been ? <div key="been" class="sv" ref={slot('been')}><p class="loading">Loading…</p></div> : <ComingUp key="up" {...p} n={n} />}
    </div>
  );
}
function ComingUp(p: SavedProps & { n: number }) {
  return (
    <>
      {p.act.bell ? <div class="pick-slot" ref={slot('saved')} /> : null}
      {!p.n ? (
        <div class="empty sv-empty"><Icon d={ICON.heart} size={28} /><b>Nothing saved yet.</b><span>Tap ♡ on an event or a session and it waits here, by day.</span></div>
      ) : p.days.map((d) => (
        <section key={d.day} class="sv-day">
          <h3 class="hm-day">{dayLabel(d.day, p.today)}</h3>
          {d.items.map((x) => {
            const ic = p.icon(x);
            return (
              <div key={x.key} class="sv-row" data-saved={x.key}>
                <a class="hm-open" href={x.url || '#'} onClick={(e) => { e.preventDefault(); p.act.open(x); }}>
                  {x.avatar ? <img class="av" src={`${p.dataBase}${x.avatar}`} alt="" width={48} height={48} loading="lazy" /> : (
                    <span class={`ev-ic ${ic.cls}`} style="--s:48px">
                      {ic.raw ? <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" dangerouslySetInnerHTML={{ __html: ic.path }} /> : <Icon d={ic.path} size={24} />}
                    </span>
                  )}
                  <span class="hm-txt">
                    <span class="hm-t">{x.title}</span>
                    <span class="hm-m">{[fmtSpan(x.start, x.end), p.miles(x), x.venue.split(',')[0]].filter(Boolean).join(' · ')}</span>
                    <span class="sv-st">{status(x, p.today, p.nowMin)}</span>
                  </span>
                </a>
                <button type="button" class="hm-heart on" aria-pressed="true" aria-label={`Remove ${x.title} from saved`} onClick={() => p.act.remove(x)}><Icon d={ICON.heart} size={22} fill /></button>
              </div>
            );
          })}
        </section>
      ))}
      <p class="note sv-note">Saved on this device only. Past events move to Been to.</p>
    </>
  );
}
export const drawSaved = (el: HTMLElement, p: SavedProps) => mount(<Saved {...p} />, el);
