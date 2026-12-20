// What the sources page shows of a city (#330): its sources with what each lists there, its court
// calendars and its venues' booking links, from /v1. The published files stand in where there is no
// /v1, and when it is slow or doesn't answer: they give the same rows (lib/source-lists.js).
// test/sources-data.test.mjs.
import { programSources, stateOf, withEvents, withSessions } from '../lib/source-lists.js';
import { today } from '../lib/time.js';
import type { Venue } from './booking.ts';
import type { Courts } from './city-lists.ts';
import type { EventsFeed, ProgramsFeed, Region, RegionIndex, Schedule } from './types';

export type Lists = { sessions: number; weekly: number } | { events: number } | { leagues: number; tournaments: number; statewide?: boolean };
/** A /v1/sources row. */
export type SourceRow = {
  id: string; name?: string; sport?: string; ok?: boolean; feeds: 'sessions' | 'events' | 'programs'; lists: Lists;
  checkedAt?: string; failingSince?: string; failedAt?: string; error?: string; kept?: number; count?: number;
  kind?: string | null; site?: string | null; links?: { name: string; url: string }[]; regions?: string[]; emptyRuns?: number; skipped?: string[];
};
export type CitySources = {
  regions: Region[]; region: Region; sources: SourceRow[];
  /** `venuesAt`, `courtsAt`: when they were written. */
  venues: Venue[]; venuesAt: string | null; calendars: NonNullable<Courts['venues']>; courtsAt: string | null; errors: { venue: string; message: string }[];
};
type V1 = { whole: <T>(path: string) => Promise<{ head: { generatedAt: string | null; errors?: unknown[] }; rows: T[] }> };
type Ctx = { v1: V1 | null; getJson: (path: string) => Promise<unknown>; slowMs?: number };
/** How long /v1 may take before the files are asked too: they are much bigger than its answers. */
const SLOW_MS = 4000;

const pick = (regions: Region[], wanted: string | null) => regions.find((r) => r.id === wanted) ?? regions[0];

async function fromV1(v1: V1, wanted: string | null): Promise<CitySources> {
  const regions = (await v1.whole<Region>('cities')).rows, region = pick(regions, wanted);
  const [sources, venues, courts] = await Promise.all([v1.whole<SourceRow>(`sources?city=${region.id}`), v1.whole<Venue>(`places?city=${region.id}&kind=venue`), v1.whole<CitySources['calendars'][number]>(`courts?city=${region.id}`)]);
  // A new city before its first refresh, or rows from before they said what each source lists.
  if (!sources.head.generatedAt || !sources.rows.every((s) => s.lists)) throw new Error('/v1/sources: not written yet');
  return { regions, region, sources: sources.rows, venues: venues.rows, venuesAt: venues.head.generatedAt,
    calendars: courts.rows, courtsAt: courts.head.generatedAt, errors: (courts.head.errors ?? []) as CitySources['errors'] };
}

type Row = Omit<SourceRow, 'feeds' | 'lists'>;
async function fromFiles(getJson: Ctx['getJson'], wanted: string | null): Promise<CitySources> {
  const { regions } = (await getJson(`data/index.json`)) as RegionIndex, region = pick(regions, wanted), { id } = region;
  const maybe = <T>(path: string) => (getJson(path) as Promise<T>).catch(() => null);
  const [schedule, events, programs, courts] = await Promise.all([getJson(`data/regions/${id}/schedule.json`) as Promise<Schedule>,
    maybe<EventsFeed>(`data/regions/${id}/events.json`), maybe<ProgramsFeed>(`data/programs.json`), maybe<Courts>(`data/courts.json`)]);
  const here = new Set((events?.events ?? []).map((e) => e.sourceId));
  // The file lists every city's event sources and not whose each is: the ones listing something here, or named after it.
  const listing = ((events?.sources ?? []) as Row[]).filter((s) => here.has(s.id) || s.id.includes(id)).map((s) => ({ ...s, checkedAt: s.checkedAt ?? events!.listingsAt ?? events!.generatedAt }));
  const rows = (feeds: SourceRow['feeds'], list: unknown) => (list as SourceRow[]).map((s) => ({ ...s, feeds }));
  return {
    regions, region, venues: schedule.venues ?? [], venuesAt: schedule.generatedAt,
    sources: [
      ...rows('sessions', withSessions(schedule.sources ?? [], schedule.sessions ?? [], today(new Date(schedule.generatedAt), region.timezone))),
      ...rows('events', withEvents(listing, events?.events ?? [])),
      ...rows('programs', programSources(programs ?? {}, { id, state: stateOf(region) })),
    ],
    calendars: (courts?.venues ?? []).filter((v) => v.region === id), courtsAt: courts?.fetchedAt ?? null, errors: (courts?.errors ?? []) as CitySources['errors'],
  };
}

/** The `wanted` city's sources, or the first city's. */
export async function loadSources({ v1, getJson, slowMs = SLOW_MS }: Ctx, wanted: string | null): Promise<CitySources> {
  if (!v1) return fromFiles(getJson, wanted);
  const got = fromV1(v1, wanted);
  const slow = new Promise<never>((_, no) => { setTimeout(no, slowMs); });
  try { return await Promise.race([got, slow]); } catch { /* the files, then */ }
  const files = fromFiles(getJson, wanted);
  return Promise.any([got, files]).catch(() => files); // why they failed
}
