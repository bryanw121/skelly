// The site's door to its data (#330): /v1 with a visitor token (lib/gate.js), one city at a time,
// counted and limited. Published files (data/) go away one by one as their readers move here
// (test/published-reads.test.mjs).
import { OWN_HOST } from './pages.js';

type Token = { token: string; expiresAt: string };
type Page = { data: unknown[]; next: string | null; total: number; generatedAt: string | null; errors?: unknown[]; courtsNote?: string | null };
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const KEY = 'skelly.v1.token';
const EARLY_MS = 30_000; // a token about to run out is renewed first
const WAIT_MS = 8000;    // longer than /v1 waits for its own database
const MAX_PAGES = 40;

/**
 * Where /v1 answers this page: on the site's own addresses and in the iOS app (a page not served
 * over http(s), which asks skellyevents.com: every page of it, also those without web/native-app.js).
 * Null on GitHub Pages and local copies, which have no functions; tests turn it on with `pref`.
 */
export const v1Base = (loc: { protocol: string; hostname: string }, pref: string | null = null) =>
  (!/^(https?|file):$/.test(loc.protocol) ? 'https://skellyevents.com/v1/' : pref === 'on' || OWN_HOST.test(loc.hostname) ? '/v1/' : null);

export function createV1({ base, fetch: f = (u, o) => fetch(u, o), store = null, now = Date.now }: {
  base: string; fetch?: (url: string, init?: RequestInit) => Promise<Response>; store?: Store | null; now?: () => number;
}) {
  let token: Token | null = null, asking: Promise<Token> | null = null;
  const good = (t: Token | null) => !!t && Date.parse(t.expiresAt) - now() > EARLY_MS;
  const ask = (path: string, headers: Record<string, string> = {}) => f(`${base}${path}`, { headers, cache: 'no-store', signal: AbortSignal.timeout(WAIT_MS) });
  const failed = (path: string, r: Response) => new Error(`/v1/${path.split('?')[0]}: HTTP ${r.status}`);

  /** The token kept on this device while it lasts (15 minutes), else a new one; calls at the same time share it. */
  async function pass(): Promise<Token> {
    if (!good(token)) try { token = JSON.parse(store?.getItem(KEY) ?? 'null') as Token | null; } catch { token = null; }
    if (good(token)) return token!;
    asking ??= (async () => {
      const r = await ask('token');
      if (!r.ok) throw failed('token', r);
      token = (await r.json()) as Token;
      try { store?.setItem(KEY, JSON.stringify(token)); } catch { /* storage off: kept for this page */ }
      return token;
    })().finally(() => { asking = null; });
    return asking;
  }
  function drop(old: Token) {
    if (token?.token !== old.token) return; // another call already has a newer one
    token = null;
    try { store?.removeItem(KEY); } catch { /* storage off */ }
  }

  /** One answer. A token /v1 no longer takes (it ran out, or the phone changed networks) is replaced, and a refused call asked once more. */
  async function get(path: string, again = true): Promise<unknown> {
    const t = await pass();
    const r = await ask(path, { 'x-skelly-visitor': t.token });
    if (r.headers.get('x-skelly-visitor') === 'refresh') {
      drop(t);
      if (!r.ok && again) return get(path, false);
    }
    if (!r.ok) throw failed(path, r);
    return r.json();
  }
  /** A whole list: its rows, and what the first answer says about it (`generatedAt`, `errors`). The pages after the first are asked for side by side. */
  async function whole<T>(path: string): Promise<{ head: Page; rows: T[] }> {
    const head = (await get(path)) as Page, size = head.data.length, pages = head.next ? Math.ceil(head.total / size) : 1;
    const wrong = (why: string) => new Error(`/v1/${path.split('?')[0]}: ${why}`); // never a list that is quietly short
    if (!(pages <= MAX_PAGES)) throw wrong(`more than ${MAX_PAGES} pages`);
    const more = await Promise.all(Array.from({ length: pages - 1 }, (_, i) => get(`${path}${path.includes('?') ? '&' : '?'}cursor=o${(i + 1) * size}`) as Promise<Page>));
    const rows = [head, ...more].flatMap((p) => p.data as T[]);
    if (head.next && rows.length !== head.total) throw wrong('it changed while it was read');
    return { head, rows };
  }
  return { base, get, whole, list: async <T>(path: string) => (await whole<T>(path)).rows };
}

let shared: ReturnType<typeof createV1> | null | undefined;
/** This page's /v1, or null where there is none (read the published file then). */
export function siteV1() {
  if (shared !== undefined) return shared;
  let store: Storage | null = null, pref: string | null = null;
  try { store = localStorage; pref = store.getItem('skelly.v1'); } catch { /* storage off */ }
  const base = v1Base(location, pref);
  return (shared = base ? createV1({ base, store }) : null);
}
