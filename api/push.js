// POST /api/push { token, remind, remindMinutes, changes, saved } -> 204: a phone turns push
// notifications on, changes its switches, or saves/unsaves something (the whole Saved list is
// sent each time). DELETE /api/push { token } -> 204: everything about that phone is deleted.
// `picks` (#416): what the phone's saves add up to, only while "Picked for you" is on; off deletes it.
// #376. Needs DATABASE_URL_READONLY, whose role may write push_devices, push_saves and push_picks only
// (db/grants.sql); without it every call answers 503 so the app can try again later.
import { lazyDb, redact } from '../lib/db.js';
import { pushRequest, pushToken, registerDevice, forgetDevice } from '../lib/push.js';

const LIMIT = 200_000;
const readBody = async (req) => {
  if (req.body !== undefined) return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body;
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > LIMIT) throw new Error('too long'); }
  return JSON.parse(raw || '{}');
};

export function createHandler({ db, log = console.warn } = {}) {
  const getDb = lazyDb(db);
  return async function handler(req, res) {
    res.setHeader('cache-control', 'no-store');
    const end = (status) => { res.statusCode = status; res.end(); };
    if (req.method !== 'POST' && req.method !== 'DELETE') { res.setHeader('allow', 'POST, DELETE'); return end(405); }
    let body;
    try { body = await readBody(req); } catch { return end(400); }
    const conn = await getDb().catch(() => null);
    if (!conn) return end(503);
    try {
      if (req.method === 'DELETE') {
        const token = pushToken(body?.token);
        if (!token) return end(400);
        await forgetDevice(conn, token);
        return end(204);
      }
      const r = pushRequest(body);
      if (r.error) return end(400);
      await registerDevice(conn, r);
      return end(204);
    } catch (e) {
      log(`api/push: ${redact(e.message)}`);
      return end(503);
    }
  };
}

export default createHandler();
