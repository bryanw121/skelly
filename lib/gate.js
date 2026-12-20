// The gate (Dec 4, 2026): every read of Skelly's data through /v1 passes here. It decides who is
// asking (an API key, the site's short-lived visitor token, or nobody), counts the call against
// that caller, the network it came from and its plan, and answers, asks it to wait, or blocks it.
// Design: the "Skelly data gate" doc. Paid plans sell speed and volume, never data: every caller
// gets the same fields from the same sources (a test holds this).
//
// The counting is one SQL statement per request against Neon (gateStatement), so there is no
// second service to run; the rules around it are pure and tested here.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** What each kind of caller may do. Visitors are people on the site or app; anonymous is neither. */
export const LIMITS = {
  visitor: { minute: 60, hour: 600 },   // per visitor token, and per network for all visitors on it
  anonymous: { minute: 10, hour: 100 }, // no token and no key: a script reading the site's API
  tokens: { hour: 30 },                 // visitor tokens issued per network
};
/** API plans. Every plan gets the same data; plans differ in rate, volume and window only. */
export const PLANS = {
  free: { minute: 10, month: 1000, days: 7, rows: 50 },
  partner: { minute: 60, month: 300000, days: 60, rows: 500 },
};
/**
 * The whole site's budget per UTC day (Dec 5 2026). Skelly's database is on Neon's free plan (100
 * CU-hours and 5 GB of transfer a month; running out of either stops it until the next month), and
 * Bryan doesn't want to pay for Neon, so per-caller limits aren't enough: many callers, or one
 * patient script under its limits, could still use up the month. Once a day's calls, bytes read
 * from the database, or 5-minute stretches the gate kept the database awake pass these, everyone
 * but partner keys is turned away until the next UTC day. Sized so a month stays near 3 GB and 60
 * CU-hours (at the smallest compute, 0.25 CU), with the scrapers' own use on top.
 * scripts/gate-budget.mjs emails the owner at half of any of them.
 */
export const BUDGET = { calls: 3000, bytes: 100_000_000, awakeSlots: 96 };
export const AWAKE_SLOT_MINUTES = 5;
/** Refused calls in an hour before a network or key is blocked for a day. */
export const STRIKES = { refusals: 30, blockHours: 24 };
export const VISITOR_DAYS = 120; // what 📅 on the site covers (Dec 20 2026, #330: at 60 the list would have lost 36 events its file had)
export const VISITOR_ROWS = 50;
export const TOKEN_MINUTES = 15;

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const hmac = (secret, text) => createHmac('sha256', secret).update(text).digest();
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * The secret visitor tokens are signed with: GATE_SECRET when set, else derived from the read-only
 * database URL (already a Vercel secret, so no new one to manage; rotating that password rotates
 * this). Null when neither is set: the gate is then off and /v1 answers 503.
 */
export function gateSecret(env = process.env) {
  const base = env.GATE_SECRET || env.DATABASE_URL_READONLY;
  return base ? createHash('sha256').update(`skelly-gate-v1:${base}`).digest() : null;
}

/** The caller's address. Vercel sets x-real-ip (and rewrites x-forwarded-for), so they can be trusted there. */
export function clientIp(headers = {}) {
  const real = String(headers['x-real-ip'] ?? '').trim();
  if (real) return real;
  return String(headers['x-forwarded-for'] ?? '').split(',')[0].trim() || null;
}

/** The network an address is on: IPv4 /24, IPv6 /48. Counting by network stops address hopping within it. */
export function networkOf(ip) {
  const s = String(ip ?? '').trim().replace(/^::ffff:/i, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) return `${s.split('.').slice(0, 3).join('.')}.0/24`;
  if (/^[0-9a-f:]+$/i.test(s) && s.includes(':')) {
    const [head, tail] = s.split('::');
    const a = head ? head.split(':') : [], b = tail ? tail.split(':') : [];
    const groups = [...a, ...(s.includes('::') ? Array(Math.max(0, 8 - a.length - b.length)).fill('0') : []), ...b];
    return `${groups.slice(0, 3).map((g) => parseInt(g || '0', 16).toString(16)).join(':')}::/48`;
  }
  return 'unknown';
}

/** A network's id in tokens and counters: keyed, so neither shows the address. */
export const netId = (secret, net) => b64u(hmac(secret, `net:${net}`)).slice(0, 16);

/** A visitor token for this network: v1.<expires (s)>.<net id>.<signature>. */
export function issueToken(secret, net, now = Date.now()) {
  const exp = Math.floor(now / 1000) + TOKEN_MINUTES * 60;
  const body = `v1.${exp}.${netId(secret, net)}`;
  return { token: `${body}.${b64u(hmac(secret, body)).slice(0, 32)}`, expiresAt: new Date(exp * 1000).toISOString() };
}

/** 'ok', 'expired', 'other-network' (moved networks: get a new one) or 'bad'. */
export function checkToken(secret, token, net, now = Date.now()) {
  const m = String(token ?? '').match(/^(v1\.(\d{10})\.([\w-]{16}))\.([\w-]{32})$/);
  if (!m || !same(m[4], b64u(hmac(secret, m[1])).slice(0, 32))) return 'bad';
  if (Number(m[2]) * 1000 <= now) return 'expired';
  if (!same(m[3], netId(secret, net))) return 'other-network';
  return 'ok';
}

/** A new API key: shown once; only its hash is stored. */
export function newApiKey() {
  const key = `sk_${b64u(randomBytes(24))}`;
  return { key, hash: keyHash(key), prefix: key.slice(0, 7) };
}
export const keyHash = (key) => createHash('sha256').update(String(key)).digest('hex');
const KEY = /^sk_[\w-]{32}$/;

/**
 * Who is asking. An API key (authorization: Bearer sk_... or x-api-key) wins; then a visitor
 * token (x-skelly-visitor); else anonymous. A token that is expired or from another network is
 * counted as anonymous, and `refresh` tells the site to get a new one.
 */
export function identify(headers = {}, { secret, now = Date.now() }) {
  const net = networkOf(clientIp(headers));
  const nid = netId(secret, net);
  const auth = String(headers.authorization ?? '').replace(/^Bearer\s+/i, '').trim() || String(headers['x-api-key'] ?? '').trim();
  if (auth) {
    if (!KEY.test(auth)) return { kind: 'bad-key', net: nid };
    const hash = keyHash(auth);
    return { kind: 'key', hash, subject: `key:${hash.slice(0, 16)}`, net: nid };
  }
  const token = headers['x-skelly-visitor'];
  if (token) {
    const t = checkToken(secret, token, net, now);
    if (t === 'ok') return { kind: 'visitor', subject: `tok:${String(token).slice(-16)}`, net: nid };
    return { kind: 'anonymous', subject: `anon:${nid}`, net: nid, refresh: true };
  }
  return { kind: 'anonymous', subject: `anon:${nid}`, net: nid };
}

/** The counting windows a moment falls in, each with when its counter can be dropped. */
export function windows(now = Date.now()) {
  const d = new Date(now);
  const iso = d.toISOString();
  const minuteEnd = Math.floor(now / 60000) * 60000 + 60000;
  const hourEnd = Math.floor(now / 3600000) * 3600000 + 3600000;
  const monthEnd = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  const dayEnd = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  return {
    day: { date: iso.slice(0, 10), end: dayEnd, slot: Math.floor((d.getUTCHours() * 60 + d.getUTCMinutes()) / AWAKE_SLOT_MINUTES) },
    minute: { win: `m${iso.slice(0, 16)}`, end: minuteEnd, drop: new Date(minuteEnd + 60000).toISOString() },
    hour: { win: `h${iso.slice(0, 13)}`, end: hourEnd, drop: new Date(hourEnd + 3600000).toISOString() },
    month: { win: `mo${iso.slice(0, 7)}`, end: monthEnd, drop: new Date(monthEnd + 86400000).toISOString() },
  };
}

/** The counters one call adds to: [{ s (subject), w (window), e (drop at), limit name }]. */
export function counters(caller, now = Date.now()) {
  const w = windows(now);
  const row = (s, span, rule) => ({ s, w: w[span].win, e: w[span].drop, span, rule });
  if (caller.kind === 'key') return [row(caller.subject, 'minute', 'plan'), row(caller.subject, 'month', 'plan')];
  if (caller.kind === 'token') return [row(caller.subject, 'hour', 'tokens')];
  if (caller.kind === 'visitor') return [row(caller.subject, 'minute', 'visitor'), row(caller.subject, 'hour', 'visitor'), row(`net:${caller.net}`, 'minute', 'visitor'), row(`net:${caller.net}`, 'hour', 'visitor')];
  return [row(caller.subject, 'minute', 'anonymous'), row(caller.subject, 'hour', 'anonymous')];
}

/** Asking for a visitor token: counted per network, so tokens can't be minted without limit. */
export const tokenCaller = (caller) => ({ kind: 'token', subject: `tokens:${caller.net}`, net: caller.net });

/** What a caller may see: how far ahead and how many rows a call. */
export function allowance(caller, plan) {
  if (caller.kind === 'key') return { days: plan.days, rows: plan.rows };
  return { days: VISITOR_DAYS, rows: VISITOR_ROWS };
}

/**
 * The decision, from what the statement returned. { ok, status, retryAfter, message, remaining,
 * strike (subject to count a refusal against, when refused) }. Blocks win, then the first counter
 * over its limit (a month over its quota says so: waiting a minute won't help).
 */
export function decide(caller, result, now = Date.now()) {
  const w = windows(now);
  const until = (iso) => Math.max(1, Math.ceil((Date.parse(iso) - now) / 1000));
  const block = (result.blocks ?? [])[0];
  if (block) return { ok: false, status: 429, blocked: block.subject, retryAfter: until(block.until), message: 'This network or key is blocked for a day after too many refused requests. Get an API key at skellyevents.com/developers, or write to us.', remaining: 0 };
  if (caller.kind === 'key' && !result.key) return { ok: false, status: 401, message: 'Unknown or revoked API key.' };
  const plan = caller.kind === 'key' ? { ...PLANS[result.key.plan] ?? PLANS.free, ...(result.key.per_minute ? { minute: result.key.per_minute } : {}), ...(result.key.per_month ? { month: result.key.per_month } : {}) } : null;
  const spent = budgetSpent(result.system);
  if (spent && !(caller.kind === 'key' && result.key.plan === 'partner')) {
    return { ok: false, status: 429, retryAfter: Math.ceil((w.day.end - now) / 1000), remaining: 0, plan, system: spent, message: BUSY_MESSAGE };
  }
  let remaining = Infinity;
  for (const c of counters(caller, now)) {
    const n = (result.counts ?? []).find((x) => x.subject === c.s && x.win === c.w)?.n ?? 1;
    const limit = c.rule === 'plan' ? plan[c.span] : LIMITS[c.rule][c.span];
    remaining = Math.min(remaining, limit - n);
    if (n > limit) {
      const monthly = c.span === 'month';
      return {
        ok: false, status: 429, retryAfter: Math.ceil((w[c.span].end - now) / 1000), remaining: 0, plan,
        strike: monthly ? null : (caller.kind === 'visitor' ? `net:${caller.net}` : caller.subject),
        message: monthly ? 'Monthly quota reached for this key.' : caller.kind === 'anonymous' ? 'Too many requests. Wait and try again, or get an API key at skellyevents.com/developers.' : 'Too many requests. Wait and try again.',
      };
    }
  }
  return { ok: true, status: 200, remaining: Math.max(0, remaining), plan };
}

export const BUSY_MESSAGE = 'Skelly is very busy today. Please try again later.';

/** Which part of today's budget is spent ('calls', 'bytes' or 'awake'), or null. */
export function budgetSpent(system, budget = BUDGET) {
  if (!system) return null;
  if (system.calls > budget.calls) return 'calls';
  if (system.bytes > budget.bytes) return 'bytes';
  if (system.awake > budget.awakeSlots) return 'awake';
  return null;
}

/** Who a call is recorded under in api_usage_daily: the key, or visitors / anonymous as a whole. */
export const usageSubject = (caller) => (caller.kind === 'key' ? caller.subject : caller.kind);

/**
 * One round trip: look up the key, read blocks, add to every counter and to today's usage, and
 * return { key, blocks, counts }. $1 key hash (or ''), $2 subjects to check for blocks (jsonb
 * array), $3 counters (jsonb [{s,w,e}]), $4 usage subject.
 */
export const GATE_SQL = `
with k as (select id, plan, per_minute, per_month from api_keys where hash = $1::text and revoked_at is null),
b as (select subject, until from gate_blocks
      where subject in (select jsonb_array_elements_text($2::text::jsonb)) and until > now()),
c as (insert into gate_counters (subject, win, n, expires_at)
      select x.s, x.w, 1, x.e::timestamptz from jsonb_to_recordset($3::text::jsonb) as x(s text, w text, e text)
      on conflict (subject, win) do update set n = gate_counters.n + 1
      returning subject, win, n),
u as (insert into api_usage_daily (day, subject, calls) values ((now() at time zone 'utc')::date, $4::text, 1)
      on conflict (day, subject) do update set calls = api_usage_daily.calls + 1 returning 1),
sc as (insert into api_usage_daily (day, subject, calls) values ($5::text::date, 'system:calls', 1)
       on conflict (day, subject) do update set calls = api_usage_daily.calls + 1 returning calls),
sb as (insert into api_usage_daily (day, subject, calls) values ($5::text::date, 'system:bytes', $7::int)
       on conflict (day, subject) do update set calls = api_usage_daily.calls + excluded.calls returning calls),
aw as (insert into gate_awake (day, slot) values ($5::text::date, $6::int) on conflict do nothing returning 1)
select (select row_to_json(k) from k) as key,
       (select coalesce(json_agg(b), '[]'::json) from b) as blocks,
       (select coalesce(json_agg(c), '[]'::json) from c) as counts,
       (select count(*) from u) as used,
       json_build_object('calls', (select calls from sc), 'bytes', (select calls from sb),
         'awake', (select count(*) from gate_awake where day = $5::text::date) + (select count(*) from aw)) as system`;

/** Count a refusal; past STRIKES.refusals in an hour, block that subject for a day. $1 subject, $2 hour window, $3 drop at, $4 limit. */
export const STRIKE_SQL = `
with s as (insert into gate_counters (subject, win, n, expires_at) values ('strike:' || $1::text, $2::text, 1, $3::text::timestamptz)
           on conflict (subject, win) do update set n = gate_counters.n + 1 returning n)
insert into gate_blocks (subject, until, reason)
select $1::text, now() + make_interval(hours => ${STRIKES.blockHours}), 'refused ' || n || ' requests in an hour' from s where n >= $4::int
on conflict (subject) do update set until = excluded.until, reason = excluded.reason, strikes = gate_blocks.strikes + 1`;

/**
 * Run the gate for one call: the decision, with the refusal counted when there is one. `bytes` is
 * what this function instance read from the database since its last gate call (added to today's).
 */
export async function runGate(db, caller, now = Date.now(), { bytes = 0 } = {}) {
  const subjects = [caller.subject, `net:${caller.net}`, `anon:${caller.net}`].filter(Boolean);
  const rows = counters(caller, now).map(({ s, w, e }) => ({ s, w, e }));
  const day = windows(now).day;
  const [r] = await db.query(GATE_SQL, [caller.hash ?? '', JSON.stringify(subjects), JSON.stringify(rows), usageSubject(caller), day.date, day.slot, Math.max(0, Math.round(bytes))]);
  const parse = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
  const system = parse(r.system);
  const d = decide(caller, { key: parse(r.key), blocks: parse(r.blocks), counts: parse(r.counts), system: system && { calls: Number(system.calls), bytes: Number(system.bytes), awake: Number(system.awake) } }, now);
  if (d.strike) {
    const h = windows(now).hour;
    await db.query(STRIKE_SQL, [d.strike, h.win, h.drop, String(STRIKES.refusals)]).catch(() => {});
  }
  return d;
}

/** Drop counters past their window and blocks that ended a month ago (run by db-migrate, as the owner). */
export async function pruneGate(db) {
  await db.query('delete from gate_counters where expires_at < now()');
  await db.query("delete from gate_blocks where until < now() - interval '30 days'");
  await db.query("delete from gate_awake where day < (now() at time zone 'utc')::date - 40");
}

/**
 * Turning callers away without the database (Dec 5 2026). Every gate call is a database write, so
 * a flood of refused calls would still keep Neon awake and use the month. Each function instance
 * remembers who it refused (until their wait ends) and whether today's budget is spent, and
 * answers those itself. Keys always reach the database once the budget is spent (a partner key
 * still gets through), but a refused key waits here like anyone else.
 *
 * Someone on the site isn't turned away then: api/v1.js answers them from the reserve copy
 * (lib/reserve.js), and `count` applies the same limits from this instance's own memory.
 */
export function createLocalGate({ max = 5000 } = {}) {
  const waiting = new Map(), counts = new Map();
  let busyUntil = 0;
  return {
    /** The refusal to repeat, or null. A caller's own wait or block wins over a spent day (`system`). */
    check(caller, now = Date.now()) {
      // A blocked network stays blocked for each new token it asks for.
      for (const id of [caller.subject, ...[caller.subject, `net:${caller.net}`, `anon:${caller.net}`].map((s) => `block:${s}`)]) {
        const w = waiting.get(id);
        if (!w) continue;
        if (w.until <= now) { waiting.delete(id); continue; }
        return { ok: false, status: 429, retryAfter: Math.ceil((w.until - now) / 1000), message: w.message, local: true };
      }
      if (caller.kind !== 'key' && busyUntil > now) {
        return { ok: false, status: 429, retryAfter: Math.ceil((busyUntil - now) / 1000), message: BUSY_MESSAGE, system: 'spent', local: true };
      }
      return null;
    },
    /** Count a visitor's call here, without the database, and decide it by the same limits. */
    count(caller, now = Date.now()) {
      const rows = counters(caller, now).map((c) => {
        const id = `${c.s}|${c.w}`, n = (counts.get(id)?.n ?? 0) + 1;
        counts.set(id, { n, drop: Date.parse(c.e) });
        return { subject: c.s, win: c.w, n };
      });
      if (counts.size > max) for (const [id, c] of counts) if (c.drop <= now) counts.delete(id);
      return decide(caller, { blocks: [], counts: rows }, now);
    },
    note(caller, decision, now = Date.now()) {
      if (decision.ok || decision.status !== 429 || !decision.retryAfter) return;
      if (decision.system) { busyUntil = Math.max(busyUntil, now + decision.retryAfter * 1000); return; }
      waiting.set(decision.blocked ? `block:${decision.blocked}` : caller.subject, { until: now + decision.retryAfter * 1000, message: decision.message });
      if (waiting.size > max) waiting.delete(waiting.keys().next().value);
    },
  };
}
