// GET /api/check?session=<id> -> is this session still on, right now, at its source?
// For consumers to re-check one session when someone taps "Sign up". Runs as a Vercel
// serverless function; also mounted by server.js for local dev. See README "Live API".
import { loadSources } from '../lib/registry.js';
import { CHECK_TIMEOUT_MS, SESSION_ID, runCheck } from '../lib/check.js';
import { lazyDb, readSession, redact } from '../lib/db.js';

/** How long the database may take. The source gets CHECK_TIMEOUT_MS after it, and a function 10 s in all. */
export const DB_WAIT_MS = 2000;
/** After the database failed, this instance doesn't ask it again for this long. */
const DOWN_MS = 30_000;

const within = (promise, ms) => {
  let timer;
  return Promise.race([promise, new Promise((_, no) => { timer = setTimeout(() => no(new Error(`no answer in ${ms} ms`)), ms); })]).finally(() => clearTimeout(timer));
};

/**
 * Build a handler; tests pass stub sources / published sessions (a Map), or `db` (a lib/db.js handle;
 * null for none) to read the published session from. Without either, DATABASE_URL_READONLY decides.
 */
export function createHandler({ sources, published, db, timeoutMs = CHECK_TIMEOUT_MS, dbWaitMs = DB_WAIT_MS, fetch, now, log = console.warn } = {}) {
  let cfg = sources ?? null;
  let downUntil = 0;
  const getSources = () => (cfg ??= loadSources().sources);
  const getDb = lazyDb(db);
  /** What was published under this id, by id; null when that can't be read (no database, or it failed). */
  const publishedAs = async (id) => {
    if (published) return published;
    if (!SESSION_ID.test(id ?? '')) return new Map(); // refused by runCheck
    if (downUntil > Date.now()) return null;
    try {
      const row = await within((async () => { const conn = await getDb(); return conn && { session: await readSession(conn, id) }; })(), dbWaitMs);
      return row && new Map(row.session ? [[id, row.session]] : []);
    } catch (e) {
      log(`api/check: database read failed, asking the source alone: ${redact(e?.message ?? e)}`);
      downUntil = Date.now() + DOWN_MS;
      return null;
    }
  };

  return async function handler(req, res) {
    res.setHeader('access-control-allow-origin', '*');
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.setHeader('access-control-allow-methods', 'GET');
      res.setHeader('access-control-max-age', '86400');
      return res.end();
    }
    res.setHeader('content-type', 'application/json; charset=utf-8');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405;
      res.setHeader('allow', 'GET');
      return res.end(JSON.stringify({ error: 'GET only' }));
    }
    const url = new URL(req.url, 'http://local');
    const id = url.searchParams.get('session');
    const { httpStatus, body } = await runCheck(id, {
      sources: getSources(), published: await publishedAs(id), timeoutMs, fetch, now: now?.() ?? new Date(),
    });
    res.statusCode = httpStatus;
    // CDN shares a result for a minute. A failed or timed-out check is only cached briefly.
    res.setHeader('cache-control', body.error && httpStatus === 200
      ? 'public, s-maxage=5'
      : 'public, s-maxage=60, stale-while-revalidate=120');
    res.end(req.method === 'HEAD' ? undefined : JSON.stringify(body));
  };
}

export default createHandler();
