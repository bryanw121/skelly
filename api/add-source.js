// POST /api/add-source { input, target, region } -> checks, right then, whether Schelagg can read
// what someone named (lib/add-source.js) and answers { status: 'have' | 'ok' | 'no', title, detail, found }.
//
// When it can ('ok'), the source is saved by opening a GitHub issue labelled "add-source" with
// GITHUB_FEEDBACK_TOKEN (the same token as api/feedback.js: Issues read and write on this
// repository). The "Add a source" workflow acts only on such issues opened by the repository's
// owner (which is who that token is), runs the same check again on GitHub's side, and commits the
// config change. Without the token nothing can be saved: the answer says so (saved: false).
// A source that can't be read yet but looks worth a reader is filed as a "source-request" issue.
//
// Names and Instagram accounts for Events need Meta's API, whose token only the workflow has: the
// check answers 'later', the request is filed as the same "add-source" issue, and the answer
// carries its number as `ticket`. GET /api/add-source?ticket=<n> then answers 'later' until the
// workflow has commented its result (a JSON line in an HTML comment, from github-actions[bot]
// only), and then that result.
import { get } from '../lib/http.js';
import { checkSource, MAX_INPUT } from '../lib/add-source.js';
import { loadAddConfig } from '../lib/add-source-config.js';
import { throttle } from '../lib/add-source-throttle.js';
import { lazyDb } from '../lib/db.js';
import { clientIp, gateSecret, netId, networkOf } from '../lib/gate.js';

const REPO = 'bryanw121/skelly';
const PER_MINUTE = 6;
const POLLS_PER_MINUTE = 120;
const BOT = 'github-actions[bot]';
const RESULT = /<!-- skelly-result (\{.*\}) -->/;
/** The workflow's answer from an issue's comments, or null while there is none. */
export function resultFromComments(comments) {
  for (const c of [...(comments ?? [])].reverse()) {
    if (c?.user?.login !== BOT) continue;
    const m = RESULT.exec(c.body ?? '');
    if (!m) continue;
    try {
      const r = JSON.parse(m[1]);
      const pick = ({ status, title, detail, found, upcoming, needsLink }) => ({ status: ['ok', 'have', 'no'].includes(status) ? status : 'no', title: String(title ?? '').slice(0, 160), detail: String(detail ?? '').slice(0, 400), found: Number(found) || 0, ...(Array.isArray(upcoming) ? { upcoming: upcoming.slice(0, 3) } : {}), ...(needsLink ? { needsLink: true } : {}) });
      return pick(r);
    } catch { /* not ours */ }
  }
  return null;
}
const readBody = async (req) => {
  if (req.body !== undefined) return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body;
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > 8000) throw new Error('too long'); }
  return JSON.parse(raw || '{}');
};

export function createHandler({ token = process.env.GITHUB_FEEDBACK_TOKEN, fetch = globalThis.fetch, config, check = checkSource, now = Date.now, log = console.warn, db, env = process.env } = {}) {
  let recent = [], polls = [];
  const getDb = lazyDb(db);
  const secret = gateSecret(env);
  /**
   * Shared limits (lib/add-source-throttle.js) when the database is there; else this instance's
   * own per-minute ones. A database error never blocks: it falls back the same way.
   */
  const limited = async (req, kind) => {
    const t = now();
    try {
      const conn = await getDb();
      if (conn && secret) {
        const net = netId(secret, networkOf(clientIp(req.headers ?? {})) ?? 'unknown');
        const r = await throttle(conn, kind, net, t);
        return r.ok ? null : r;
      }
    } catch (e) { log(`api/add-source: throttle: ${String(e?.message ?? e).slice(0, 120)}`); }
    const list = kind === 'poll' ? polls : recent;
    const max = kind === 'poll' ? POLLS_PER_MINUTE : PER_MINUTE;
    if (kind === 'lookup') return null; // counted as a check already
    const kept = list.filter((x) => t - x < 60e3);
    if (kind === 'poll') polls = kept; else recent = kept;
    if (kept.length >= max) return { retryAfter: 60, message: 'Too many at once. Try again in a minute.' };
    kept.push(t);
    return null;
  };
  /** A lookup of the same thing asked in the last hour: its ticket, so it isn't looked up twice. */
  const sameAsk = async (title) => {
    try {
      const r = await fetch(`https://api.github.com/repos/${REPO}/issues?labels=add-source&state=all&per_page=30&sort=created`, { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'skelly-add-source' } });
      if (!r.ok) return null;
      const hit = (await r.json()).find((i) => i.title === title && now() - Date.parse(i.created_at) < 3600e3);
      return hit?.number ?? null;
    } catch { return null; }
  };
  let cfg = config ?? null;
  const issue = async (title, body, label) => {
    const r = await fetch(`https://api.github.com/repos/${REPO}/issues`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'skelly-add-source' },
      body: JSON.stringify({ title, body, labels: [label] }),
    });
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
  };
  return async function handler(req, res) {
    const send = (status, body) => { res.statusCode = status; res.setHeader('content-type', 'application/json; charset=utf-8'); res.setHeader('cache-control', 'no-store'); res.end(JSON.stringify(body)); };
    if (req.method === 'GET') {
      const ticket = Number(new URL(req.url ?? '/', 'http://x').searchParams.get('ticket'));
      if (!Number.isInteger(ticket) || ticket < 1) return send(400, { error: 'Ask with ?ticket=<number>.' });
      const slow = await limited(req, 'poll');
      if (slow) { res.setHeader('retry-after', String(slow.retryAfter)); return send(429, { error: slow.message }); }
      try {
        const r = await fetch(`https://api.github.com/repos/${REPO}/issues/${ticket}/comments?per_page=20`, { headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), accept: 'application/vnd.github+json', 'user-agent': 'skelly-add-source' } });
        if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
        return send(200, resultFromComments(await r.json()) ?? { status: 'later' });
      } catch (e) { log(`api/add-source: ${e.message}`); return send(200, { status: 'later' }); }
    }
    if (req.method !== 'POST') { res.setHeader('allow', 'GET, POST'); return send(405, { error: 'GET or POST only' }); }
    let body;
    try { body = await readBody(req); } catch { return send(400, { error: 'Send JSON: { "input": "...", "target": "events", "region": "austin" }' }); }
    const input = typeof body?.input === 'string' ? body.input.trim().slice(0, MAX_INPUT + 1) : '';
    const target = typeof body?.target === 'string' ? body.target : '';
    const region = typeof body?.region === 'string' ? body.region : '';
    if (body?.website) return send(200, { status: 'no', title: "Couldn't add it.", detail: 'Try again later.', found: 0 });
    const slow = await limited(req, 'check');
    if (slow) { res.setHeader('retry-after', String(slow.retryAfter)); return send(429, { error: slow.message }); }
    let result;
    try { result = await check({ input, target, region }, { get: (url, o) => get(url, { ...o, fetch }), config: (cfg ??= loadAddConfig()) }); }
    catch (e) { log(`api/add-source: ${String(e?.message ?? e).slice(0, 160)}`); return send(502, { error: "Couldn't finish checking it just now. Try again in a minute." }); }
    const { plan, plans, wanted, ...answer } = result;
    if (result.status === 'later') {
      if (!token) return send(200, { status: 'no', title: "Couldn't look it up from here.", detail: 'Paste a link to its Instagram or website instead.', found: 0, needsLink: true });
      const title = `Add source: ${input}`.slice(0, 120);
      const again = await sameAsk(title);
      if (again) return send(200, { ...answer, ticket: again });
      const busy = await limited(req, 'lookup');
      if (busy) return send(200, { status: 'no', title: "Couldn't look it up right now.", detail: busy.message, found: 0, needsLink: true });
      try {
        const r = await fetch(`https://api.github.com/repos/${REPO}/issues`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'skelly-add-source' },
          body: JSON.stringify({ title, body: `Look up from the site.\n\n\`\`\`json\n${JSON.stringify({ input, target, region })}\n\`\`\``, labels: ['add-source'] }),
        });
        if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
        const made = await r.json();
        return send(200, { ...answer, ticket: made.number });
      } catch (e) { log(`api/add-source: ${e.message}`); return send(200, { status: 'no', title: "Couldn't look it up just now.", detail: 'Paste a link to its Instagram or website instead, or try again in a minute.', found: 0, needsLink: true }); }
    }
    if (result.status === 'ok') {
      answer.saved = false;
      if (token) {
        try {
          // The workflow reads only this JSON line, checks it all again, and derives the change itself.
          await issue(`Add source: ${result.label}`.slice(0, 120), `Checked from the site: ${result.title}\n\n\`\`\`json\n${JSON.stringify({ input, target, region })}\n\`\`\``, 'add-source');
          answer.saved = true;
        } catch (e) { log(`api/add-source: ${e.message}`); }
      }
      if (!answer.saved) { answer.title = `It checks out: ${result.found} found.`; answer.detail = "But it couldn't be saved from here just now. Send it as feedback and it will be added."; }
    } else if (wanted && token) {
      try { await issue(`Source request: ${input}`.slice(0, 120), `Someone asked for this source and no reader fits yet.\n\n- For: ${target} in ${region}\n- ${result.detail}\n\n\`\`\`\n${input}\n\`\`\``, 'source-request'); } catch (e) { log(`api/add-source: ${e.message}`); }
    }
    return send(200, answer);
  };
}

export default createHandler();
