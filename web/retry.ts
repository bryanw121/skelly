// Trying again by itself after a download failed (the map's code and its files): soon at first, then
// less and less often, and at once when the connection comes back. No imports, so the unit tests
// run it under plain node with a clock of their own.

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
  addEventListener('online', () => { if (down) { reset(); run(); } });
  return {
    failed() {
      if (down) return;
      down = true;
      if (left-- > 0) timer = setTimeout(() => { down = false; wait = Math.min(wait * 2, most); run(); }, wait);
    },
    worked: reset,
  };
}
