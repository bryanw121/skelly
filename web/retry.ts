// Trying again by itself after a download failed (the map's code and its files): soon at first, then
// less and less often, and at once when the connection comes back. It imports nothing
// of the site, so the unit tests run it under plain node with a clock of their own.

export type Retry = {
  /** It failed: `run` is called again after a wait. Said many times during one wait, it is one try. */
  failed: () => void;
  /** It worked (or is no longer wanted): nothing is tried again, and the next failure starts over. */
  worked: () => void;
};
export type RetryOptions = { first?: number; most?: number; /** How many tries before only a new connection starts one. */ tries?: number };

export function createRetry(run: () => void, { first = 2000, most = 60_000, tries = Infinity }: RetryOptions = {}): Retry {
  let wait = first, left = tries, down = false, timer: ReturnType<typeof setTimeout> | undefined;
  const reset = () => { clearTimeout(timer); down = false; wait = first; left = tries; };
  globalThis.addEventListener?.('online', () => { if (down) { reset(); run(); } });
  return {
    failed() {
      if (down) return;
      down = true;
      if (left-- > 0) timer = setTimeout(() => { down = false; wait = Math.min(wait * 2, most); run(); }, wait);
    },
    worked: reset,
  };
}

/**
 * A part of the site loaded when needed (`ask`: its import()): kept once it is here, and asked for again
 * after it failed. Every import() in web/ goes through this (test/retry.test.mjs). Some browsers (Chrome
 * 130, seen in CI) remember a failed import and refuse it for the rest of the visit, so later tries use
 * the address the error names, made new with a query; one copy is kept, or each use would be another.
 */
export function createImport<T>(ask: () => Promise<T>, from: (address: string) => Promise<T> = (a) => import(/* @vite-ignore */ a)): () => Promise<T> {
  let address = '', n = 0, got: Promise<T> | null = null;
  return () => (got ??= (address ? from(`${address}?again=${++n}`) : ask()).catch((e) => {
    got = null;
    address ||= /https?:\S+?\.js/.exec(String(e))?.[0] ?? '';
    throw e;
  }));
}
