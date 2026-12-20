// The cities Skelly covers (#330): /v1/cities, kept on this device for a day, because they hardly ever
// change and every call counts against the day's budget. The published data/index.json stands in where
// there is no /v1, and when it is slow or doesn't answer; an older copy when nothing does.
// test/cities.test.mjs.
import type { Region } from './types';

type Cities = { regions: Region[] };
export type CitiesCtx = {
  /** /v1 on this page (web/v1.ts), or null where there is none. */
  v1: { whole: <T>(path: string) => Promise<{ head: { generatedAt: string | null }; rows: T[] }> } | null | undefined;
  file: () => Promise<unknown>;
  store?: Pick<Storage, 'getItem' | 'setItem'> | null;
  /** How long /v1 may take before the file is asked too. */
  slowMs: number;
};
const KEY = 'skelly.cities', DAY_MS = 864e5;

/** Every city. `wanted`: a saved or linked one; a copy from before it was covered isn't used, so a link to a new city opens it. */
export async function loadCities({ v1, file, store, slowMs }: CitiesCtx, wanted: string | null = null): Promise<Cities> {
  if (!v1) return (await file()) as Cities;
  let old: (Cities & { at: number }) | null = null;
  try { old = JSON.parse(store?.getItem(KEY) ?? 'null'); } catch { /* storage off, or a copy that doesn't read */ }
  if (!old?.regions?.length) old = null;
  const age = old ? Date.now() - old.at : NaN;
  if (age >= 0 && age < DAY_MS && (!wanted || old!.regions.some((r) => r.id === wanted))) return old!;
  const got = v1.whole<Region>('cities').then(({ head, rows: regions }) => {
    if (!head.generatedAt) throw new Error('/v1/cities: not written yet');
    try { store?.setItem(KEY, JSON.stringify({ at: Date.now(), regions })); } catch { /* storage off or full */ }
    return { regions };
  });
  const slow = new Promise<never>((_, no) => { setTimeout(no, slowMs); });
  try { return await Promise.race([got, slow]); } catch { /* the file, then */ }
  const read = file() as Promise<Cities>;
  return Promise.any([got, read]).catch(() => old ?? read); // read: why it failed
}
