// The rules of web/push.ts (#376), apart from the plugin, so test/push-web.test.mjs runs them in Node.
export type PushState = { asked: boolean; token: string | null; remind: boolean; minutes: number; changes: boolean };
const KEY = 'skelly.push';
export const MINUTES = [30, 60, 120, 1440];
export const DEFAULTS: PushState = { asked: false, token: null, remind: true, minutes: 60, changes: true };

export function readState(storage: Storage = localStorage): PushState {
  try { return { ...DEFAULTS, ...JSON.parse(storage.getItem(KEY) || '{}') }; } catch { return { ...DEFAULTS }; }
}
export function writeState(s: PushState, storage: Storage = localStorage) { try { storage.setItem(KEY, JSON.stringify(s)); } catch { /* storage off */ } }

/** Whether a save should bring up the ask card: the first save, before anything was asked. */
export const shouldAsk = (s: PushState, added: boolean) => added && !s.asked && !s.token;
/** What the server is sent for this phone. */
export const body = (s: PushState, saved: unknown[]) => ({ token: s.token, remind: s.remind, remindMinutes: s.minutes, changes: s.changes, saved });
/** A tap's page: only a plain query, never another address. */
export const tapTarget = (open: unknown) => (typeof open === 'string' && /^[\w=&%.:-]+$/.test(open) ? `index.html?${open}` : null);

