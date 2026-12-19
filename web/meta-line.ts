// What the page says about its data (moved out of web/app.js, #191): on Sports the "Last updated" line,
// sources link, court note, source status and footer; on Events how many are left and when they were
// checked. Pure: sports-meta.ts and events-panel.ts write it into the page.
import { checkedOn } from './events-ui.js';
import { fmtDate } from './dates.ts';
import { stillOn } from './home.js';
import type { SkellyEvent } from './types';

type Source = { id: string; name?: string; sport?: string; ok?: boolean; checkedAt?: string; count?: number; warnings?: string[] };
type CourtVenue = { note?: string; facilities: { name: string }[] };
export type MetaInput = {
  schedule: { generatedAt: string; sources: Source[]; sessions?: { sourceId?: string; sport?: string }[] };
  courts: { fetchedAt: string } | null;
  sport: string;
  sportLabel: string;
  sportFooter: string;
  regionId: string | null;
  regionCourts: CourtVenue[];
  /** "Sources" link base (the page's own sources.html). */
  sourcesPage: string;
  ago: (iso: string) => string;
  clock: (iso: string) => string;
};

/** "a, b and c". */
export const listWords = (items: string[]) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

const sourcesFor = (sources: Source[] | undefined, sport: string) => (sources ?? []).filter((s) => (s.sport || 'volleyball') === sport);

/** Each source for this sport: name, ok or not, how long ago it was checked, sessions found. */
export const sourceRows = (sources: Source[] | undefined, sport: string, ago: (iso: string) => string) => sourcesFor(sources, sport).map((s) => ({
  key: s.id, ok: !!s.ok, name: s.name || s.id, warnings: s.warnings ?? [],
  line: `${s.ok ? '✓' : '⚠'} ${[s.checkedAt ? `checked ${ago(s.checkedAt)}` : '', s.ok ? `${s.count ?? 0} session${s.count === 1 ? '' : 's'}` : "couldn't read, showing last good copy"].filter(Boolean).join(' · ')}`,
}));

/** "161 events · checked Sat, Dec 19": only what's still on or to come counts, as everywhere on the page (home.js stillOn). */
export function eventsLine(e: { events: SkellyEvent[]; generatedAt: string | null; failed: boolean; now: { iso: string; minutes: number }; tz: string }) {
  if (!e.generatedAt) return e.failed ? '' : 'Loading…';
  const n = e.events.filter((x) => stillOn(x, e.now.iso, e.now.minutes)).length, day = checkedOn(e.generatedAt, e.tz);
  return `${n} event${n === 1 ? '' : 's'}${day ? ` · checked ${fmtDate(day)}` : ''}`;
}

export function metaLine(m: MetaInput) {
  const { schedule, courts } = m;
  const mine = sourcesFor(schedule.sources, m.sport);
  // The older of the two refreshes, so "last updated" never overstates how fresh the page is.
  const stamps = [schedule.generatedAt, courts?.fetchedAt].filter((x): x is string => !!x);
  const oldest = stamps.reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b));
  const places = m.regionCourts.flatMap((v) => v.facilities.map((f) => f.name));
  const notes = m.regionCourts.map((v) => v.note).filter(Boolean);
  const bad = mine.filter((s) => !s.ok);
  const names = mine.map((s) => s.name || s.id);
  const handChecked = (schedule.sessions || []).some((x) => x.sourceId === 'manual' && (x.sport ?? 'volleyball') === m.sport);
  const params = new URLSearchParams();
  if (m.regionId) params.set('region', m.regionId);
  if (m.sport !== 'volleyball') params.set('sport', m.sport);
  return {
    asof: `Last updated ${m.ago(oldest)}`,
    asofTitle: `Sessions ${m.clock(schedule.generatedAt)}${courts ? ` · court calendars ${m.clock(courts.fetchedAt)}` : ''}`,
    sourcesLink: mine.length ? { href: `${m.sourcesPage}${params.size ? `?${params}` : ''}`, text: `${mine.length} source${mine.length === 1 ? '' : 's'}` } : null,
    calNote: places.length
      ? `Blue is a public session on those courts: tap it to sign up. Booked time is rentals and the venue's own programs; only times are shown, never who booked.${notes.length ? ` ${notes.join(' ')}` : ''}${courts ? ` Checked ${m.ago(courts.fetchedAt)}.` : ''}`
      : '',
    sourceStatus: bad.length
      ? `Last check couldn't read: ${bad.map((s) => s.name || s.id).join(', ')}. Their sessions show "Couldn't recheck".`
      : mine.length ? `Last check read all ${mine.length} scraped ${m.sportLabel.toLowerCase()} source${mine.length === 1 ? '' : 's'}.`
      : 'Schedules are hand-checked against published pages; live availability is not tracked.',
    footer: `${names.length || handChecked ? `Sources: ${listWords([...names, ...(handChecked ? ['hand-checked pages'] : [])])}. ` : ''}${m.sportFooter}`,
  };
}
