// The rules of web/picks.ts (#416), apart from the page, so test/picks-web.test.mjs runs them in Node:
// what this phone remembers of the events someone saved, and what that adds up to (lib/picks.js).
// It stays on the phone; the server gets the traits, and only while picks are on (picksBody).
import { canPick, factsOf, tasteOf, TOPICS, traitLabel, type Facts, type Trait } from '../lib/picks.js';
import type { SkellyEvent } from './types';

/** An event that was saved, or that got a "More like this" (1) or "Not for me" (-1). */
export type Like = Facts & { id: string; title: string; venue: string; region: string | null; saved: boolean; vote: -1 | 0 | 1 };
/** An alert that was opened, newest first. */
export type Late = { id: string; title: string };
export type PicksState = {
  on: boolean; asked: boolean; quiet: boolean;
  likes: Like[]; dropped: string[]; added: string[]; lately: Late[];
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

function put(s: PicksState, ev: SkellyEvent, region: string | null, today: string, change: Partial<Pick<Like, 'saved' | 'vote'>>): PicksState {
  const old = s.likes.find((x) => x.id === ev.id);
  const like: Like = { ...(old ?? { ...factsOf(ev, today), id: ev.id, title: ev.title, venue: ev.venue ?? '', region, saved: false, vote: 0 }), ...change };
  const rest = s.likes.filter((x) => x.id !== ev.id);
  return { ...s, likes: like.saved || like.vote ? [...rest, like].slice(-MAX_LIKES) : rest };
}
/** ♡ on or off. */
export const setSaved = (s: PicksState, ev: SkellyEvent, region: string | null, today: string, saved: boolean) =>
  put(saved ? { ...s, forgot: s.forgot.filter((id) => id !== ev.id) } : s, ev, region, today, { saved });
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
  tasteOf(s.likes.map((x) => ({ ...x, n: x.vote < 0 ? -1 : (x.saved ? 1 : 0) + x.vote })), s);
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
export { canPick, traitLabel };
