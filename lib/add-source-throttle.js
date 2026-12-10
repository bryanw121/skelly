// Limits for "Add a source" (api/add-source.js), counted in the gate's own table (gate_counters,
// lib/gate.js) so every function instance shares them. A check reads a few pages; a lookup (a name
// or @account for Events) costs more: a GitHub issue, an Actions run, up to 18 Instagram
// Business Discovery calls from the same hourly allowance the events job reads Instagram with, and
// sometimes a Claude web search. So lookups get the tightest limits, per network and site-wide.
//
//   throttle(db, kind, net, now)  ->  { ok, retryAfter?, message? }
//
// A network is the caller's /24 (IPv4) or /48 (IPv6), hashed (lib/gate.js netId): never the raw address.
import { windows } from './gate.js';

export const ADD_LIMITS = {
  check: { network: { hour: 12, day: 40 }, all: { day: 400 } },
  lookup: { network: { hour: 4, day: 12 }, all: { hour: 15, day: 60 } },
  poll: { network: { minute: 40 } },
};

const MESSAGES = {
  network: 'That\'s a lot of sources from here for now. Try again later, or send it as feedback.',
  all: 'Skelly is looking up a lot of sources right now. Paste a link to its Instagram or website instead, or try again later.',
};

/** The counters one call adds to: [{ s, w, e, span, limit, scope }]. */
export function throttleRows(kind, net, now = Date.now()) {
  const w = windows(now);
  const dayEnd = w.day.end;
  const span = { minute: w.minute, hour: w.hour, day: { win: `d${w.day.date}`, end: dayEnd, drop: new Date(dayEnd + 86400000).toISOString() } };
  const rows = [];
  for (const [scope, limits] of Object.entries(ADD_LIMITS[kind])) {
    for (const [s, limit] of Object.entries(limits)) {
      rows.push({ s: `add:${kind}:${scope === 'all' ? 'all' : net}`, w: span[s].win, e: span[s].drop, end: span[s].end, span: s, limit, scope });
    }
  }
  return rows;
}

const SQL = `insert into gate_counters (subject, win, n, expires_at)
select x.s, x.w, 1, x.e::timestamptz from jsonb_to_recordset($1::text::jsonb) as x(s text, w text, e text)
on conflict (subject, win) do update set n = gate_counters.n + 1
returning subject, win, n`;

/** Count one call and decide. Every counter is added to, so a refused flood still counts. */
export async function throttle(db, kind, net, now = Date.now()) {
  const rows = throttleRows(kind, net, now);
  const counts = await db.query(SQL, [JSON.stringify(rows.map(({ s, w, e }) => ({ s, w, e })))]);
  for (const r of rows) {
    const n = Number(counts.find((c) => c.subject === r.s && c.win === r.w)?.n ?? 1);
    if (n > r.limit) return { ok: false, retryAfter: Math.max(1, Math.ceil((r.end - now) / 1000)), message: MESSAGES[r.scope], scope: r.scope, span: r.span };
  }
  return { ok: true };
}
