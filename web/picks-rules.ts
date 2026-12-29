// The rules of someone's taste (#416; on the website too since Dec 28 2026), apart from the page, so
// test/picks-web.test.mjs runs them in Node: what this device remembers of the events they saved and
// went to, what that adds up to (lib/picks.js), and which coming events fit it. It stays on the
// device; the server gets the traits only from the iPhone app, and only while alerts are on (picksBody).
import { canPick, factsOf, hits, isTopic, tasteOf, TOPICS, traitLabel, type Facts, type Trait } from '../lib/picks.js';
import type { SkellyEvent } from './types';

/** An event that was saved, or that got a "More like this" (1) or "Not for me" (-1). */
export type Like = Facts & { id: string; title: string; venue: string; region: string | null; saved: boolean; vote: -1 | 0 | 1; went?: boolean };
/** An alert that was opened, newest first. */
export type Late = { id: string; title: string };
export type PicksState = {
  on: boolean; asked: boolean; quiet: boolean;
  likes: Like[]; dropped: string[]; added: string[]; lately: Late[];
  noStart?: boolean; // "What are you into?" was closed
  forgot: string[]; // saved when "Forget my picks" was tapped: not counted again
};
const KEY = 'skelly.picks';
const MAX_LIKES = 60, MAX_LATELY = 5;
export const NONE: PicksState = { on: false, asked: false, quiet: true, likes: [], dropped: [], added: [], lately: [], forgot: [] };

export function readPicks(storage: Storage = localStorage): PicksState {
  try { return { ...NONE, ...JSON.parse(storage.getItem(KEY) || '{}') }; } catch { return { ...NONE }; }
}
export function writePicks(s: PicksState, storage: Storage = localStorage) { try { storage.setItem(KEY, JSON.stringify(s)); } catch { /* storage off */ } }

type Saved = { kind?: string; id: string; title: string; venue?: string; region?: string | null; date?: string; endDate?: string; dates?: string[] };
const eventOf = (x: Saved) => ({ ...x, startDate: x.date }) as unknown as SkellyEvent;

function put(s: PicksState, ev: SkellyEvent, region: string | null, today: string, change: Partial<Pick<Like, 'saved' | 'vote' | 'went'>>): PicksState {
  const old = s.likes.find((x) => x.id === ev.id);
  const like: Like = { ...(old ?? { ...factsOf(ev, today), id: ev.id, title: ev.title, venue: ev.venue ?? '', region, saved: false, vote: 0 }), ...change };
  const rest = s.likes.filter((x) => x.id !== ev.id);
  return { ...s, likes: like.saved || like.vote || like.went ? [...rest, like].slice(-MAX_LIKES) : rest };
}
/** ♡ on or off. */
export const setSaved = (s: PicksState, ev: SkellyEvent, region: string | null, today: string, saved: boolean) =>
  put(saved ? { ...s, forgot: s.forgot.filter((id) => id !== ev.id) } : s, ev, region, today, { saved });
/** "Did you go?": yes counts on top of the save; "I didn't go" takes it back. */
export const setWent = (s: PicksState, x: Saved, region: string | null, went: boolean) => put(went ? { ...s, forgot: s.forgot.filter((id) => id !== x.id) } : s, eventOf(x), region, x.date ?? '', { went });
/** "More like this" (1) or "Not for me" (-1); the same one again takes it back. */
export function vote(s: PicksState, ev: SkellyEvent, region: string | null, today: string, v: -1 | 1): PicksState {
  return put(s, ev, region, today, { vote: voteOn(s, ev.id) === v ? 0 : v });
}
export const voteOn = (s: PicksState, id: string) => s.likes.find((x) => x.id === id)?.vote ?? 0;

/** What is on the Saved list but not remembered yet (saved before this existed): from its short copy. */
export function catchUp(s: PicksState, saved: Saved[], today: string): PicksState {
  return saved.filter((x) => x.kind === 'event' && !s.forgot.includes(x.id) && !s.likes.some((y) => y.id === x.id))
    .reduce((acc, x) => put(acc, eventOf(x), x.region ?? null, today, { saved: true }), s);
}

export const taste = (s: PicksState): Trait[] =>
  tasteOf(s.likes.map((x) => ({ ...x, n: x.vote < 0 ? -1 : (x.saved ? 1 : 0) + (x.went ? 1 : 0) + x.vote })), s);
/** The card on Saved: once, when two or more saves have a kind of event and something else in common. */
export const shouldOffer = (s: PicksState) => { const t = taste(s); return !s.on && !s.asked && t.length >= 2 && canPick(t); };

/** Edit picks: ✕ on a trait, or one from "+ Add". */
export const drop = (s: PicksState, id: string): PicksState => ({ ...s, added: s.added.filter((x) => x !== id), dropped: [...s.dropped.filter((x) => x !== id), id] });
export const add = (s: PicksState, id: string): PicksState => ({ ...s, dropped: s.dropped.filter((x) => x !== id), added: id === 'near' ? s.added : [...s.added.filter((x) => x !== id), id] });
/** What "+ Add" offers: every kind and day not on already, and the dropped place. */
export function addable(s: PicksState): Trait[] {
  const on = new Set(taste(s).map((t) => t.id));
  const near = taste({ ...s, dropped: s.dropped.filter((x) => x !== 'near') }).filter((t) => t.id === 'near');
  return [...TOPICS.map((t) => ({ id: t.id })), { id: 'when:weekend' }, { id: 'when:weekday' }, ...near, { id: 'free' }].filter((t) => !on.has(t.id));
}
/** Everything forgotten, and off. What is on the Saved list stays there, uncounted. */
export const forget = (saved: Saved[]): PicksState => ({ ...NONE, asked: true, forgot: saved.map((x) => x.id) });

/** An alert was tapped: `query` is its page (web/push-rules.ts tapTarget). Null when it wasn't a pick. */
export function tapped(s: PicksState, query: string | null, title = ''): PicksState | null {
  const q = new URLSearchParams(query?.split('?')[1] ?? ''), id = q.get('event');
  if (!id || q.get('pick') !== '1') return null;
  return { ...s, lately: [{ id, title: title.replace(/^New: /, '') }, ...s.lately.filter((x) => x.id !== id)].slice(0, MAX_LATELY) };
}
/** What became of an alert, for "Lately". */
export function outcome(s: PicksState, id: string): string {
  const x = s.likes.find((y) => y.id === id);
  return x?.vote === -1 ? 'you said not for me' : x?.saved ? 'you saved it' : x?.vote === 1 ? 'you asked for more like it' : '';
}

/** What the server is sent (POST /api/push `picks`), or null while picks are off. here: the city on screen. */
export function picksBody(s: PicksState, here: string | null) {
  if (!s.on) return null;
  const count = new Map<string, number>();
  for (const x of s.likes) if (x.region && x.vote >= 0) count.set(x.region, (count.get(x.region) ?? 0) + 1);
  const regions = [...count].sort((a, b) => b[1] - a[1]).map(([r]) => r).slice(0, 5);
  return { on: true, quiet: s.quiet, regions: regions.length || !here ? regions : [here], traits: taste(s) };
}

/** How often someone went to, and only saved, events of a kind: what Your taste says under it. */
export function counts(s: PicksState, id: string) {
  const mine = s.likes.filter((x) => x.vote >= 0 && x.topics.includes(id.slice(6)));
  return { went: mine.filter((x) => x.went).length, saved: mine.filter((x) => x.saved && !x.went).length };
}
/** How many events like this one they've been to (a kind in common). */
export const wentLike = (s: PicksState, f: Facts, id: string) => s.likes.filter((x) => x.went && x.id !== id && x.topics.some((t) => f.topics.includes(t))).length;

/**
 * The coming events that fit someone, best first, for the row on Events: a kind they like, then how
 * many of the rest it has (weekends, near, free), then the soonest, then the nearest. An alert has to
 * fit more than that (lib/picks.js fit); this is only a place on a page. Leaves out `skip` (saved,
 * been to) and "Not for me".
 */
export function pickEvents<T extends { id: string; startDate: string }>(s: PicksState, events: T[], { from, dayOf, skip, milesOf, max = 10 }: { from: string; dayOf: (ev: T) => string | null; skip: (ev: T) => boolean; milesOf: (ev: T) => number | null; max?: number }): T[] {
  const traits = taste(s);
  if (!canPick(traits)) return [];
  // Nearly every December event is "Holiday": alone it picks only for someone who likes nothing narrower.
  const kinds = traits.filter((t) => isTopic(t.id)), narrow = kinds.filter((t) => t.id !== 'topic:holiday'), by = new Set((narrow.length ? narrow : kinds).map((t) => t.id));
  return events.flatMap((ev) => {
    const day = dayOf(ev);
    if (!day || skip(ev) || voteOn(s, ev.id) < 0) return [];
    const got = hits(traits, factsOf(ev as never, from)), kind = got.filter((t) => by.has(t.id)).length;
    return kind ? [{ ev, day, score: got.length + kind, mi: milesOf(ev) ?? Infinity }] : [];
  }).sort((a, b) => b.score - a.score || a.day.localeCompare(b.day) || (a.mi === b.mi ? 0 : a.mi - b.mi)).slice(0, max).map((x) => x.ev);
}

/** What "What are you into?" offers: the kinds this city has most of coming up. Empty when there's too little to choose from. */
export function starters(events: SkellyEvent[], today: string, max = 6): Trait[] {
  const n = new Map<string, number>();
  for (const ev of events) for (const t of factsOf(ev, today).topics) n.set(t, (n.get(t) ?? 0) + 1);
  const out = TOPICS.map((t) => ({ id: t.id, n: n.get(t.id.slice(6)) ?? 0 })).filter((t) => t.n && t.id !== 'topic:holiday').sort((a, b) => b.n - a.n).slice(0, max);
  return out.length >= 3 ? out.map(({ id }) => ({ id })) : [];
}
export { canPick, traitLabel };
