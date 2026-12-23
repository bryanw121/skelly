// When the iOS app may ask for an App Store rating (Dec 23 2026), apart from the page so
// test/rate.test.mjs runs it in Node. Asked right after a save, from someone who keeps using Skelly:
// the third thing they saved, saved on two or more different days, and at most every 120 days.
// Apple shows its own rating box at most three times a year, and may show nothing at all, so
// nothing on the page says it was asked. Everything stays on the phone.
export type RateState = { keys: string[]; days: string[]; askedAt: string | null };
const KEY = 'skelly.rate';
export const SAVES = 3, DAYS = 2, EVERY_DAYS = 120;
export const NONE: RateState = { keys: [], days: [], askedAt: null };

export function readRate(storage: Storage = localStorage): RateState {
  try { return { ...NONE, ...JSON.parse(storage.getItem(KEY) || '{}') }; } catch { return { ...NONE }; }
}
export function writeRate(s: RateState, storage: Storage = localStorage) { try { storage.setItem(KEY, JSON.stringify(s)); } catch { /* storage off */ } }

/** One more thing saved today. The same one again, off and on, counts once. */
export function counted(s: RateState, key: string, today: string): RateState {
  const add = (list: string[], x: string, max: number) => (list.includes(x) ? list : [...list, x].slice(-max));
  return { ...s, keys: add(s.keys, key, SAVES), days: add(s.days, today, DAYS) };
}
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
export const due = (s: RateState, today: string) => s.keys.length >= SAVES && s.days.length >= DAYS && (!s.askedAt || daysBetween(s.askedAt, today) >= EVERY_DAYS);
/** Asked today: the counting starts over. */
export const asked = (today: string): RateState => ({ ...NONE, askedAt: today });
