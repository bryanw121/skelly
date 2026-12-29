// Picked for you (#416): what someone tends to save, as a few traits (kinds of event, weekends or
// weekdays, free, near a place they save at), and which new event fits them. The phone works its
// traits out itself from what is saved on it (web/picks-rules.ts); the sender (lib/picks-job.js)
// only gets the traits. Pure. test/picks.test.mjs.
import { milesBetween } from './near.js';
import { eventTopics, searchTags, SEARCH_TAGS } from '../web/search.js';
import { eventTags, EVENT_TAGS } from '../web/events-ui.js';

/** @typedef {{ id: string, label?: string, lat?: number, lng?: number }} Trait */
/** @typedef {{ topics: string[], days: string[], free: boolean, lat: number | null, lng: number | null }} Facts */

/** A trait counts from this many saves. */
export const MIN_SAVES = 2;
/** "Near" a saved place, in miles. */
export const NEAR_MI = 4;
/** An event has to fit this many traits (all of them, for someone who has fewer). */
export const FITS = 3;
/** Nearly every December event has it, so alone it doesn't make an event someone's kind. */
const BROAD = new Set(['holiday']);
export const TOPICS = [...SEARCH_TAGS.filter((t) => t.id !== 'free'), ...EVENT_TAGS].map((t) => ({ id: `topic:${t.id}`, label: t.label }));
const FIXED = [...TOPICS, { id: 'when:weekend', label: 'Weekends' }, { id: 'when:weekday', label: 'Weekdays' }, { id: 'free', label: 'Free' }];
const LABEL = new Map(FIXED.map((t) => [t.id, t.label]));
export const traitLabel = (/** @type {Trait} */ t) => LABEL.get(t.id) ?? (t.id === 'near' && t.label ? `Near ${t.label}` : t.id);
/** Whether a phone may send this trait. */
export const isTrait = (/** @type {unknown} */ id) => id === 'near' || LABEL.has(/** @type {string} */ (id));
export const isTopic = (/** @type {string} */ id) => id.startsWith('topic:');

const DAY_MS = 86_400_000;
const at = (d) => Date.parse(`${d}T12:00:00Z`);
/** The days an event is on from `from` on (a long run: its next two weeks). */
export function daysOn(ev, from) {
  if (ev.dates?.length) return ev.dates.filter((d) => d >= from).sort();
  const last = ev.endDate && ev.endDate > ev.startDate ? ev.endDate : ev.startDate;
  const out = [];
  for (let t = at(ev.startDate > from ? ev.startDate : from); t <= at(last) && out.length < 14; t += DAY_MS) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/**
 * What an event is, for the traits. `from`: the day to look from (today).
 * @returns {Facts}
 */
export function factsOf(ev, from) {
  const days = new Set(daysOn(ev, from).map((d) => ([0, 6].includes(new Date(at(d)).getUTCDay()) ? 'weekend' : 'weekday')));
  const has = Number.isFinite(ev.lat) && Number.isFinite(ev.lng);
  return { topics: [...new Set([...eventTopics(ev), ...eventTags(ev)])], days: [...days], free: searchTags(ev).includes('free'), lat: has ? ev.lat : null, lng: has ? ev.lng : null };
}

/**
 * The traits a phone's saves add up to, strongest first. likes: [{ n, venue, ...Facts }], n below 0
 * for "Not for me". A kind of event counts from MIN_SAVES; days, free and near also have to hold for
 * at least half of what was saved, or they'd be chance. dropped / added: chosen by hand in Edit picks.
 * @param {any[]} likes
 * @param {{ dropped?: string[], added?: string[] }} [byHand]
 * @returns {Trait[]}
 */
export function tasteOf(likes, { dropped = [], added = [] } = {}) {
  const score = (has) => likes.reduce((s, x) => s + (has(x) ? x.n : 0), 0);
  const total = likes.reduce((s, x) => s + Math.max(0, x.n), 0);
  // Two different events, not one that was saved and gone to: one market is no pattern of days or places.
  const events = (has) => likes.filter((x) => x.n > 0 && has(x)).length;
  const common = (n, has) => n >= MIN_SAVES && n * 2 >= total && events(has) >= MIN_SAVES;
  const topics = TOPICS.map((t) => ({ id: t.id, n: score((x) => x.topics.includes(t.id.slice(6))) }))
    .filter((t) => t.n >= MIN_SAVES).sort((a, b) => b.n - a.n).slice(0, 5);
  /** @type {Trait[]} */
  const out = topics.map((t) => ({ id: t.id }));
  // A run that covers both says nothing about which days suit someone.
  const only = (d) => (x) => x.days.length === 1 && x.days[0] === d;
  const [end, week] = ['weekend', 'weekday'].map((d) => score(only(d)));
  if (common(end, only('weekend')) && end > week) out.push({ id: 'when:weekend' });
  else if (common(week, only('weekday')) && week > end) out.push({ id: 'when:weekday' });
  const placed = likes.filter((x) => x.n > 0 && x.lat != null && x.lng != null);
  let best = null;
  for (const x of placed) {
    const n = placed.reduce((s, y) => s + (milesBetween([x.lat, x.lng], [y.lat, y.lng]) <= NEAR_MI ? y.n : 0), 0);
    if (x.venue && (!best || n > best.n)) best = { n, x };
  }
  if (best && common(best.n, (y) => y.lat != null && y.lng != null && milesBetween([best.x.lat, best.x.lng], [y.lat, y.lng]) <= NEAR_MI)) out.push({ id: 'near', label: best.x.venue.split(',')[0].trim().slice(0, 60), lat: best.x.lat, lng: best.x.lng });
  if (common(score((x) => x.free), (x) => x.free)) out.push({ id: 'free' });
  const kept = out.filter((t) => !dropped.includes(t.id));
  return [...kept, ...added.filter((id) => LABEL.has(id) && !kept.some((t) => t.id === id)).map((id) => ({ id }))];
}

/** Whether there is enough to pick by: days, price and place alone would fit half a city. */
export const canPick = (/** @type {Trait[]} */ traits) => traits.some((t) => isTopic(t.id));

/** The traits an event has. */
export function hits(/** @type {Trait[]} */ traits, /** @type {Facts} */ f) {
  return traits.filter((t) => (isTopic(t.id) ? f.topics.includes(t.id.slice(6))
    : t.id === 'free' ? f.free
      : t.id === 'near' ? f.lat != null && f.lng != null && t.lat != null && t.lng != null && milesBetween([t.lat, t.lng], [f.lat, f.lng]) <= NEAR_MI
        : f.days.includes(t.id.slice(5))));
}

/** How well an event fits, or null when it doesn't: the traits it has, and a number to compare by. */
export function fit(/** @type {Trait[]} */ traits, /** @type {Facts} */ f) {
  const got = hits(traits, f);
  const narrow = traits.some((t) => isTopic(t.id) && !BROAD.has(t.id.slice(6)));
  const kinds = got.filter((t) => isTopic(t.id) && (!narrow || !BROAD.has(t.id.slice(6))));
  if (!kinds.length || got.length < Math.min(FITS, traits.length)) return null;
  return { traits: got, score: got.length + kinds.length };
}

/** "Fits your picks: Vintage, Weekends, Free", from the traits it has (or null). */
export const whyLine = (/** @type {Trait[]} */ got) => (got.length ? `Fits your picks: ${got.map(traitLabel).join(', ')}` : null);
