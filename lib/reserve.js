// The reserve copy behind /v1 (Dec 19 2026, #330). Every /v1 call is counted in the database, so when
// the day's budget is spent (lib/gate.js BUDGET) or the database is down, the gate turns everyone but
// partner keys away. The site is about to read /v1 instead of published files, so it needs something
// to show then: the last whole copy of each city, kept in Vercel's Runtime Cache. Only this project's
// functions can read that cache and it has no address, so the data still leaves only through /v1,
// counted (per function instance, createLocalGate) and limited like any other answer.
//
// api/v1.js saves a city's copy in the background of a normal answer, at most every KEEP_HOURS. vteam's
// import asks for every city through the day, so each copy is renewed even when nobody visits.
import { gunzipSync, gzipSync } from 'node:zlib';
import { getCache, waitUntil } from '@vercel/functions';

export const KEEP_HOURS = 6;      // about 1.3 MB for all four cities (Dec 19 2026): 5 MB a day of the budget's 100
export const LAST_DAYS = 7;       // how long a copy may be used when no newer one could be saved
export const RETRY_MINUTES = 10;  // after a copy that couldn't be saved
const HOUR = 3_600_000;

const pack = (v) => gzipSync(JSON.stringify(v)).toString('base64');
const unpack = (s) => JSON.parse(gunzipSync(Buffer.from(s, 'base64')).toString('utf8'));

/**
 * `open()` gives the store ({ get(key), set(key, value, { ttl }) }), or null where there is none.
 * Nothing here throws: without a store, or when it fails, there is just no copy.
 */
export function createReserve({ open, log = console.warn } = {}) {
  const saved = new Map(), tried = new Map(), busy = new Set(), used = new Map();
  const fetchCopy = async (id) => {
    const raw = await (await open())?.get(id);
    return raw?.data ? { at: raw.at, parts: unpack(raw.data) } : null;
  };
  return {
    /** When the copy this instance knows of was made (ISO), or null. */
    savedAt: (id) => (saved.has(id) ? new Date(saved.get(id)).toISOString() : null),

    /** The last copy of `id`: { at, parts }, or null. Kept in memory a minute, so a busy spell doesn't unpack it each call. */
    async read(id, now) {
      const hit = used.get(id);
      if (hit && now - hit.read < 60_000) return hit.copy;
      let copy = null;
      try { copy = await fetchCopy(id); } catch (e) { log(`reserve: ${id} not read: ${e?.message ?? e}`); }
      if (copy && now - copy.at > LAST_DAYS * 24 * HOUR) copy = null;
      if (copy) used.set(id, { read: now, copy });
      return copy;
    },

    /** Save `id` again when its copy is older than KEEP_HOURS; `load()` reads its parts. True when it saved. */
    async keep(id, now, load) {
      const fresh = (at) => at != null && now - at < KEEP_HOURS * HOUR;
      if (busy.has(id) || fresh(saved.get(id)) || now - (tried.get(id) ?? -Infinity) < RETRY_MINUTES * 60_000) return false;
      busy.add(id);
      tried.set(id, now);
      try {
        const store = await open();
        if (!store) return false;
        const there = (await store.get(id))?.at; // another instance may have saved it
        if (fresh(there)) { saved.set(id, there); return false; }
        await store.set(id, { at: now, data: pack(await load()) }, { ttl: LAST_DAYS * 24 * 3600 });
        // The cache swallows its own write errors: only a copy that can be read back counts.
        if ((await store.get(id))?.at !== now) { log(`reserve: ${id} was not saved`); return false; }
        saved.set(id, now);
        return true;
      } catch (e) {
        log(`reserve: ${id} not saved: ${e?.message ?? e}`);
        return false;
      } finally { busy.delete(id); }
    },
  };
}

/** Vercel's Runtime Cache, or null outside Vercel, where its package would quietly use this process's memory. */
export function vercelStore(env = process.env, context = globalThis[Symbol.for('@vercel/request-context')]?.get?.()) {
  return context?.cache || (env.RUNTIME_CACHE_ENDPOINT && env.RUNTIME_CACHE_HEADERS) ? getCache({ namespace: 'skelly-reserve' }) : null;
}

/** Let work finish after the answer is sent (a Vercel function is otherwise paused then). */
export const afterAnswer = (promise) => { waitUntil(promise); };
