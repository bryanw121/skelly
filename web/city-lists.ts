// What Sports shows of the open city (#330): the open sport's week (/v1/sessions) with the city's
// venues, free courts and sources, its court calendars (/v1/courts) and its leagues and tournaments
// (/v1/programs). The published files stand in where there is no /v1, and when it is slow or doesn't
// answer; the copy kept on this device when nothing does.
// Loaded with the first Sports screen (web/sports-data.ts). test/city-lists.test.mjs.
import type { CourtVenue } from './court-day.ts';
import { sessionFromRow, type SessionRow } from './session-from-row.ts';
import type { Program, ProgramsFeed, Schedule } from './types';

export type Courts = { fetchedAt: string; venues?: (CourtVenue & { sport?: string; region?: string })[]; errors?: unknown[] };
/** `every`: the published file, with every sport and day; else one sport's week. `calendars`: what comes before `<sport>.ics` in the address of a calendar to subscribe to. */
export type CitySchedule = Schedule & { every?: boolean; calendars?: string };
type Answer<T> = { head: { generatedAt: string | null; errors?: unknown[]; courtsNote?: string | null }; rows: T[] };
type Place = { kind: string };
export type ListsCtx = {
  base: string;
  getJson: (url: string) => Promise<unknown>;
  /** /v1 on this page (web/v1.ts), or null where there is none. */
  v1?: () => { base?: string; whole: <T>(path: string) => Promise<Answer<T>> } | null;
  store?: Pick<Storage, 'getItem' | 'setItem'> | null;
  /** How long /v1 may take before the file is asked too. */
  slowMs: number;
};

export function createCityLists({ base, getJson, v1, store, slowMs }: ListsCtx) {
  const files = new Map<string, Promise<unknown>>(); // what was read already, unless it failed: a file with every city, a sport's week
  const once = <T>(name: string, read: () => Promise<unknown>) => {
    if (!files.has(name)) files.set(name, read().catch((e) => { files.delete(name); throw e; }));
    return files.get(name) as Promise<T>;
  };
  async function ask<T>(route: string, city: string, more = ''): Promise<{ at: string; rows: T[]; errors: unknown[]; note: string | null }> {
    const { head, rows } = await v1!()!.whole<T>(`${route}?city=${city}${more}`);
    if (!head.generatedAt) throw new Error(`/v1/${route}: not written yet`);
    return { at: head.generatedAt, rows, errors: head.errors ?? [], note: head.courtsNote ?? null };
  }
  /** A sport's sessions on the days `from` to `to`, and what the city has whatever the sport (read once). */
  async function week(city: string, sport: string, from: string, to: string): Promise<CitySchedule> {
    const [on, places, sources] = await Promise.all([ask<SessionRow>('sessions', city, `&sport=${sport}&from=${from}&to=${to}`),
      once<{ rows: Place[]; note: string | null }>(`places ${city}`, () => ask<Place>('places', city)), once<{ rows: { feeds: string }[] }>(`sources ${city}`, () => ask('sources', city))]);
    const of = (kind: string) => places.rows.filter((p) => p.kind === kind) as unknown[];
    return { schemaVersion: 2, region: city, generatedAt: on.at, sources: sources.rows.filter((s) => s.feeds === 'sessions') as unknown as Schedule['sources'],
      sessions: [...on.rows.map(sessionFromRow), ...of('hours')] as Schedule['sessions'], venues: of('venue') as Schedule['venues'],
      publicCourts: { note: places.note ?? undefined, courts: of('court') as NonNullable<Schedule['publicCourts']>['courts'] } };
  }
  /** /v1's answer; past `slowMs`, or when it has none, whichever of it and the file comes first; else the last copy of this `city`'s (and sport's). */
  async function first<T>(name: string, city: string, fresh: () => Promise<T>, file: () => Promise<T>): Promise<T> {
    if (!city || !v1?.()) return file();
    const key = `skelly.${name}`;
    const got = fresh().then((d) => {
      try { store?.setItem(key, JSON.stringify({ city, d })); } catch { /* storage off or full */ }
      return d;
    });
    const slow = new Promise<never>((_, no) => { setTimeout(no, slowMs); });
    try { return await Promise.race([got, slow]); } catch { /* the file, then */ }
    const read = file();
    try { return await Promise.any([got, read]); } catch {
      try {
        const k = JSON.parse(store?.getItem(key) ?? 'null') as { city: string; d: T } | null;
        if (k?.city === city) return k.d;
      } catch { /* storage off, or a copy that doesn't read */ }
      return read; // why it failed
    }
  }
  /** Where the city's files are; data/ itself without an index. */
  const folder = (city: string) => (city ? `${base}regions/${city}/` : base);
  /** /v1's calendars wherever there is a /v1, even while its lists are slow: someone's calendar app keeps the address for good. */
  const calendars = (city: string) => { const api = city && v1?.()?.base; return api ? `${api}calendar/${city}/` : folder(city); };
  return {
    schedule: async (city: string, sport: string, from: string, to: string): Promise<CitySchedule> => ({ ...await first<CitySchedule>('schedule', city && `${city} ${sport}`,
      () => once(`week ${city} ${sport} ${from}`, () => week(city, sport, from, to)),
      () => once(`file ${city}`, async () => ({ ...((await getJson(`${folder(city)}schedule.json`)) as Schedule), every: true }))), calendars: calendars(city) }),
    courts: (city: string) => first<Courts>('courts', city,
      async () => { const { at, rows, errors } = await ask<CourtVenue>('courts', city); return { fetchedAt: at, venues: rows, errors }; },
      // The pre-built file, or the live API (server.js, or a file that didn't load).
      () => once('courts', () => getJson(`${base}courts.json`).catch(() => getJson('api/courts?days=7')))),
    programs: (city: string) => first<ProgramsFeed>('programs', city,
      async () => { const { at, rows, errors } = await ask<Program>('programs', city); return { generatedAt: at, programs: rows, sources: (errors as { id: string; name: string }[]).map((s) => ({ ...s, ok: false })) }; },
      () => once('programs', () => getJson(`${base}programs.json`))),
  };
}
export type CityLists = ReturnType<typeof createCityLists>;
