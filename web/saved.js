// Saved (#249): what someone tapped ♡ on, kept on this device only (localStorage), never sent
// anywhere. Each item is a small copy of the event or session, so it still shows if the feed
// drops it; past ones clear themselves the day after. The list helpers are pure (node tests).
const KEY = 'skelly.saved';
const MAX = 200;

/** The copy kept of an event. */
export const savedEvent = (ev, region) => ({
  kind: 'event', key: `ev:${ev.id}`, id: ev.id, region, title: ev.title, venue: ev.venue ?? '', city: ev.city ?? '',
  date: ev.startDate, endDate: ev.dates?.length ? [...ev.dates].sort().pop() : ev.endDate ?? ev.startDate, ...(ev.dates?.length ? { dates: [...ev.dates].sort() } : {}), start: ev.startTime ?? null, end: ev.endTime ?? null,
  url: ev.sourceUrl ?? '', avatar: ev.avatar ?? null, lat: ev.lat ?? null, lng: ev.lng ?? null,
});
/** The copy kept of a session on its day. */
export const savedSession = (x, date, region) => ({
  kind: 'session', key: `s:${x.id}:${date}`, id: x.id, region, sport: x.sport ?? 'volleyball', title: x.title, venue: x.venue ?? '', city: x.city ?? '',
  date, endDate: date, start: x.start ?? null, end: x.end ?? null, url: x.signup?.url || x.source || '',
});

/**
 * Toggle an item in the list (a new list).
 * @param {any[]} list
 * @param {any} item
 * @returns {any[]}
 */
export const toggle = (list, item) => (list.some((x) => x.key === item.key) ? list.filter((x) => x.key !== item.key) : [...list, item].slice(-MAX));
/**
 * Drop what ended before today.
 * @param {any[]} list
 * @param {string} today
 * @returns {any[]}
 */
export const prune = (list, today) => list.filter((x) => (x.endDate ?? x.date) >= today);
/**
 * By the day they're on (a run sits under today while it's on), soonest first: [{ day, items }].
 * @param {any[]} list
 * @param {string} today
 * @returns {{ day: string, items: any[] }[]}
 */
export function byDay(list, today) {
  const days = new Map();
  for (const x of [...list].sort((a, b) => a.date.localeCompare(b.date) || (a.start ?? '').localeCompare(b.start ?? ''))) {
    const d = x.dates?.length ? x.dates.find((y) => y >= today) ?? x.endDate : x.date < today ? today : x.date; // a listed-days pop-up: its next day
    if (!days.has(d)) days.set(d, []);
    days.get(d).push(x);
  }
  return [...days].sort(([a], [b]) => a.localeCompare(b)).map(([day, items]) => ({ day, items }));
}

/** The browser's copy (any failure reads as nothing saved: private mode, storage off). */
export function load(storage = globalThis.localStorage) {
  try { const v = JSON.parse(storage.getItem(KEY) || '[]'); return Array.isArray(v) ? v.filter((x) => x && typeof x.key === 'string' && typeof x.date === 'string') : []; } catch { return []; }
}
export function store(list, storage = globalThis.localStorage) { try { storage.setItem(KEY, JSON.stringify(list)); } catch { /* storage off */ } }
