// The organizers' pictures (public/data/avatars) live in GitHub's Actions cache, which GitHub may empty
// (#330). The published site holds the same pictures, so a job that finds the cache empty takes them from
// there: a deploy without them would publish none, and reading them all again from Instagram takes days.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FILE = /^[a-z0-9._]{1,30}\.(jpg|png|webp)$/;
const AT_ONCE = 8, TRIES = 3;

/**
 * Write the published pictures and their index into `dir`. One the site no longer has is left out of the
 * index, so it is read again. Any other failure throws with no index written: the caller must not go on
 * with half of them. Returns how many there are; 0 when the site has none yet (no index there).
 */
export async function fetchPublishedAvatars({ site, dir, fetch: f = globalThis.fetch, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const base = `${site.replace(/\/$/, '')}/data/avatars/`;
  /** The response's bytes, or null for a 404. */
  const get = async (name) => {
    for (let i = 1; ; i++) {
      try {
        const res = await f(base + name, { signal: AbortSignal.timeout(20000) });
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return Buffer.from(await res.arrayBuffer());
      } catch (e) {
        if (i === TRIES) throw new Error(`${name}: ${e?.message ?? e}`);
        await wait(1000 * i);
      }
    }
  };
  const published = await get('index.json');
  if (!published) return 0;
  const todo = Object.entries(JSON.parse(published.toString('utf8'))).filter(([, a]) => FILE.test(a?.file ?? '') && !a.file.includes('..'));
  const have = new Set();
  mkdirSync(dir, { recursive: true });
  const queue = [...todo];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const body = await get(next[1].file);
      if (body?.length) { writeFileSync(join(dir, next[1].file), body); have.add(next[0]); }
    }
  }));
  writeFileSync(join(dir, 'index.json'), `${JSON.stringify(Object.fromEntries(todo.filter(([h]) => have.has(h))), null, 1)}\n`);
  return have.size;
}
