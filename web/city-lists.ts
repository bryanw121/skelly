// The open city's court calendars (Court bookings) and its leagues and tournaments (#330), from
// /v1/courts and /v1/programs. The published files, which hold every city's, stand in where there is
// no /v1, and when it is slow or doesn't answer; the copy kept on this device when nothing does.
// Loaded with the first Sports screen (web/sports-data.ts). test/city-lists.test.mjs.
import type { CourtVenue } from './court-day.ts';
import type { Program, ProgramsFeed } from './types';

export type Courts = { fetchedAt: string; venues?: (CourtVenue & { sport?: string; region?: string })[]; errors?: unknown[] };
type Answer<T> = { head: { generatedAt: string | null; errors?: unknown[] }; rows: T[] };
export type ListsCtx = {
  base: string;
  getJson: (url: string) => Promise<unknown>;
  /** /v1 on this page (web/v1.ts), or null where there is none. */
  v1?: () => { whole: <T>(path: string) => Promise<Answer<T>> } | null;
  store?: Pick<Storage, 'getItem' | 'setItem'> | null;
  /** How long /v1 may take before the file is asked too. */
  slowMs: number;
};

export function createCityLists({ base, getJson, v1, store, slowMs }: ListsCtx) {
  const files = new Map<string, Promise<unknown>>(); // one file has every city: read once, unless it failed
  const once = <T>(name: string, read: () => Promise<unknown>) => {
    if (!files.has(name)) files.set(name, read().catch((e) => { files.delete(name); throw e; }));
    return files.get(name) as Promise<T>;
  };
  async function ask<T>(route: string, city: string): Promise<{ at: string; rows: T[]; errors: unknown[] }> {
    const { head, rows } = await v1!()!.whole<T>(`${route}?city=${city}`);
    if (!head.generatedAt) throw new Error(`/v1/${route}: not written yet`);
    return { at: head.generatedAt, rows, errors: head.errors ?? [] };
  }
  /** /v1's answer; past `slowMs`, or when it has none, whichever of it and the file comes first; else the last copy of this city's. */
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
  return {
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
