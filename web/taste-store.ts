// What this device knows of someone's taste (web/picks-rules.ts), held once: the page's part
// (web/taste.ts) and the iPhone app's alerts (web/picks.ts) are separate downloads that both change it,
// and two copies in memory would write over each other.
import type { ComponentChildren } from 'preact';
import { readPicks, writePicks, type PicksState } from './picks-rules.ts';

let state = readPicks();
const told = new Set<() => void>();
export const picksState = () => state;
export function setPicks(next: PicksState) { if (next === state) return; state = next; writePicks(state); for (const f of told) f(); }
/** Called after every change. */
export const onPicks = (f: () => void) => { told.add(f); };

/** What the app adds to Your taste (its alert switches); the website has none. */
let more: (() => ComponentChildren) | null = null;
export const appRows = () => more?.() ?? null;
export function setAppRows(f: () => ComponentChildren) { more = f; }
