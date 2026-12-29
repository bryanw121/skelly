// Been to (Dec 28 2026): the events someone saved that are over, and whether they went. Kept on this
// device only (localStorage), like Saved, and never sent anywhere. Pure but for load/store.
// test/been.test.mjs. What it adds up to for their taste is web/picks-rules.ts.
import type { SavedItem } from './components/Saved';

/** went: true once they said so; null while it's still to ask. */
export type Been = {
  id: string; title: string; venue: string; city: string; region: string | null;
  day: string; // its last day, or the last of its listed days
  lat: number | null; lng: number | null; url: string; avatar: string | null; went: true | null;
};
/** no: the ones they said no to (or took off), so they aren't asked about again. */
export type BeenState = { items: Been[]; no: string[] };
const KEY = 'skelly.been';
export const EMPTY: BeenState = { items: [], no: [] };
const MAX = 500;
/** How long after an event Skelly still asks: on Events, and in Been to. */
export const ASK_DAYS = 7, KEEP_DAYS = 30;

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const lastDay = (x: SavedItem) => x.endDate ?? x.date;

export function readBeen(storage: Pick<Storage, 'getItem'> = localStorage): BeenState {
  try {
    const v = JSON.parse(storage.getItem(KEY) || '{}');
    return { items: Array.isArray(v.items) ? v.items.filter((x: Been) => x && typeof x.id === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.day)) : [], no: Array.isArray(v.no) ? v.no.filter((x: unknown) => typeof x === 'string') : [] };
  } catch { return EMPTY; }
}
export function writeBeen(s: BeenState, storage: Pick<Storage, 'setItem'> = localStorage) { try { storage.setItem(KEY, JSON.stringify(s)); } catch { /* storage off */ } }

/** Saved events that are over join the list, to be asked about; what nobody answered in KEEP_DAYS goes. The same object when nothing changed. */
export function collect(s: BeenState, saved: SavedItem[], today: string): BeenState {
  const known = new Set([...s.items.map((x) => x.id), ...s.no]), from = addDays(today, -KEEP_DAYS);
  const over = saved.filter((x) => x.kind === 'event' && lastDay(x) < today && lastDay(x) >= from && !known.has(x.id)).map((x): Been => {
    const y = x as SavedItem & { region?: string | null; lat?: number | null; lng?: number | null };
    return { id: x.id, title: x.title, venue: x.venue ?? '', city: x.city ?? '', region: y.region ?? null, day: lastDay(x), lat: y.lat ?? null, lng: y.lng ?? null, url: x.url ?? '', avatar: x.avatar ?? null, went: null };
  });
  const kept = s.items.filter((x) => x.went || x.day >= from);
  if (!over.length && kept.length === s.items.length) return s;
  return { ...s, items: [...kept, ...over].sort((a, b) => a.day.localeCompare(b.day)).slice(-MAX) };
}
/** "Did you go?" Yes keeps it; No, or "I didn't go" later, takes it off for good. */
export const answer = (s: BeenState, id: string, went: boolean): BeenState => (went
  ? { ...s, items: s.items.map((x) => (x.id === id ? { ...x, went: true } : x)) }
  : { items: s.items.filter((x) => x.id !== id), no: [...s.no.filter((x) => x !== id), id].slice(-MAX) });

export const been = (s: BeenState) => s.items.filter((x) => x.went);
/** Still to ask about, the latest first. */
export const toAsk = (s: BeenState, today: string, days = KEEP_DAYS) => s.items.filter((x) => !x.went && x.day < today && x.day >= addDays(today, -days)).reverse();

/** By month, the latest first: [{ month: "December 2026", items }]. */
export function byMonth(list: Been[]) {
  const out: { month: string; items: Been[] }[] = [];
  for (const x of [...list].sort((a, b) => b.day.localeCompare(a.day))) {
    const month = new Date(`${x.day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    if (out.at(-1)?.month !== month) out.push({ month, items: [] });
    out.at(-1)!.items.push(x);
  }
  return out;
}

/** A title without what changes from one time to the next: "Holiday Market 2026!" and "holiday market" are one. */
const same = (t: string | undefined) => (t ?? '').toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}]+/gu, ' ').trim();
/** Whether an upcoming event is this one again: the same name (dates and years aside), in the same city. */
export const again = (x: Been, ev: { id: string; title?: string; region?: string }) => ev.id !== x.id && !!same(x.title) && same(ev.title) === same(x.title) && (!ev.region || !x.region || ev.region === x.region);
/** Close enough to where it was to be it again, so its words are worth asking for (an index row has no title). */
export const nearby = (x: Been, ev: { lat?: number | null; lng?: number | null }) => x.lat != null && x.lng != null && ev.lat != null && ev.lng != null && Math.abs(x.lat - ev.lat) < 0.01 && Math.abs(x.lng - ev.lng) < 0.01;
