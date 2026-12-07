// The Sports tab's "Last updated" line, sources link, court note, source status and footer
// (moved out of web/app.js, #191). metaLine() is pure: app.js passes what's loaded and writes the
// result into the page.
type Source = { id: string; name?: string; sport?: string; ok?: boolean };
type CourtVenue = { note?: string; facilities: { name: string }[] };
export type MetaInput = {
  schedule: { generatedAt: string; sources: Source[]; sessions?: { sourceId?: string; sport?: string }[] };
  courts: { fetchedAt: string } | null;
  sport: string;
  sportLabel: string;
  sportFooter: string;
  regionId: string | null;
  regionCourts: CourtVenue[];
  now: number;
  /** "Sources" link base (the page's own sources.html). */
  sourcesPage: string;
  ago: (iso: string) => string;
  clock: (iso: string) => string;
};

/** "a, b and c". */
export const listWords = (items: string[]) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

export function metaLine(m: MetaInput) {
  const { schedule, courts } = m;
  const mine = schedule.sources.filter((s) => (s.sport ?? 'volleyball') === m.sport);
  // The older of the two refreshes, so "last updated" never overstates how fresh the page is.
  const stamps = [schedule.generatedAt, courts?.fetchedAt].filter((x): x is string => !!x);
  const oldest = stamps.reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b));
  const courtAge = courts ? Math.round((m.now - Date.parse(courts.fetchedAt)) / 60000) : null;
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
      ? `Blue is a public session on those courts: tap it to sign up. Booked time is rentals and the venue's own programs; only times are shown, never who booked.${notes.length ? ` ${notes.join(' ')}` : ''}${courtAge != null ? ` Checked ${courtAge < 2 ? 'just now' : `${courtAge} min ago`}.` : ''}`
      : '',
    sourceStatus: bad.length
      ? `Last check couldn't read: ${bad.map((s) => s.id).join(', ')}. Their sessions show "Couldn't recheck".`
      : mine.length ? `Last check read all ${mine.length} scraped ${m.sportLabel.toLowerCase()} source${mine.length === 1 ? '' : 's'}.`
      : 'Schedules are hand-checked against published pages; live availability is not tracked.',
    footer: `${names.length || handChecked ? `Sources: ${listWords([...names, ...(handChecked ? ['hand-checked pages'] : [])])}. ` : ''}${m.sportFooter}`,
  };
}
