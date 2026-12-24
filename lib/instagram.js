// Instagram organizers through Meta's official Graph API (Business Discovery): with our own
// Instagram professional account's id (`igUserId` in config/instagram.json, not a secret) and token
// (the IG_ACCESS_TOKEN Actions secret: a Page token from the "Skelly Discovery" Meta app),
// it returns a business or creator account's recent public posts and its profile picture by
// username. No scraping, no sign-in to instagram.com. Personal accounts can't be read.
//
// Posts become events only when the caption plainly says so: an event word (market, pop-up, …),
// a date after the post, and a place (a 📍 line, "at <Place>", or the account's own venue in
// config/instagram.json). Anything unclear is skipped rather than guessed. The event links to
// the post and carries our own short summary, never the whole caption.

import { createHash } from 'node:crypto';
import { classify, isWanted, tidyTitle } from './event-sources.js';
import { TZ, dateIn, today as todayIn } from './time.js';

export const GRAPH = 'https://graph.facebook.com/v26.0';
export const isHandle = (h) => /^[a-z0-9._]{1,30}$/.test(h);
/** The "@handle" in an event's source ("Instagram @vistabrewing"), lowercased, or null. */
export const handleOf = (source) => { const m = String(source ?? '').match(/instagram\s*@([A-Za-z0-9._]+)/i); return m ? m[1].toLowerCase().replace(/\.$/, '') : null; };

/** The Business Discovery request for one account (the token goes in a header, never the URL). */
export function discoveryUrl(igUserId, handle, { posts = true } = {}) {
  if (!/^\d+$/.test(String(igUserId))) throw new Error('IG_USER_ID must be the numeric Instagram user id');
  if (!isHandle(handle)) throw new Error(`not an Instagram username: ${handle}`);
  const fields = `username,name,profile_picture_url${posts ? ',media.limit(12){caption,permalink,timestamp,media_type}' : ''}`;
  return `${GRAPH}/${igUserId}?fields=${encodeURIComponent(`business_discovery.username(${handle}){${fields}}`)}`;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MON = '(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
const iso = (y, m, d) => { const s = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; const t = new Date(`${s}T00:00:00Z`); return t.getUTCMonth() + 1 === m && t.getUTCDate() === d ? s : null; };

/**
 * The first date (or range) a caption names, on or after the day it was posted and within
 * 120 days of it: "Nov 21", "November 21-23", "Nov 28 – Dec 20", "11/21", "12/5-12/7".
 * Weekday words alone ("this Saturday") are not enough. Several single days and no range
 * ("Nov 23 … also Dec 28") come back as `dates`: the event is on those days only.
 */
export function captionDates(text, posted) {
  const y0 = +posted.slice(0, 4);
  const settle = (m, d) => { // the next such date on or after the post
    for (const y of [y0, y0 + 1]) { const s = iso(y, m, d); if (s && s >= posted) return s; }
    return null;
  };
  const within = (s) => s && (Date.parse(s) - Date.parse(posted)) / 864e5 <= 120;
  const t = String(text);
  const candidates = [];
  const words = new RegExp(`\\b${MON}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*(?:-|–|—|to|thru|through)\\s*(?:${MON}\\s+)?(\\d{1,2})(?:st|nd|rd|th)?)?`, 'gi');
  for (const m of t.matchAll(words)) {
    const mo = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1;
    const start = settle(mo, +m[2]);
    let end = null;
    if (m[4] && start) { const mo2 = m[3] ? MONTHS.indexOf(m[3].slice(0, 3).toLowerCase()) + 1 : mo; end = [iso(+start.slice(0, 4), mo2, +m[4]), iso(+start.slice(0, 4) + 1, mo2, +m[4])].find((s) => s && s > start) ?? null; }
    candidates.push({ at: m.index, start, end });
  }
  for (const m of t.matchAll(/(?<![\d/$.])(\d{1,2})\/(\d{1,2})(?:\s*(?:-|–|—)\s*(\d{1,2})\/(\d{1,2}))?(?![\d/])(?!\s*(?:off|price|lb|oz|cup|inch|"))/gi)) { // not "1/2 off"
    const start = settle(+m[1], +m[2]);
    const end = m[3] && start ? [iso(+start.slice(0, 4), +m[3], +m[4]), iso(+start.slice(0, 4) + 1, +m[3], +m[4])].find((s) => s && s > start) ?? null : null;
    candidates.push({ at: m.index, start, end });
  }
  const near = candidates.filter((x) => within(x.start)).sort((a, b) => a.at - b.at);
  const c = near[0];
  if (!c) return null;
  // Several single days and no range ("Mon Nov 23 … also Mon Dec 28"): on those days only, not every
  // day between them (Dec 4, 2026: a monthly pop-up showed up every weekend in between).
  const singles = [...new Set(near.filter((x) => !x.end).map((x) => x.start))].sort();
  // Only when the caption says so ("also", "again", "dates:", "monthly"…): a second date can be a deadline.
  if (!c.end && singles.length > 1 && near.every((x) => !x.end) && /\b(also|again|dates?\s*:|monthly|every month|next (?:one|pop-?up|date)|back on|returns?|returning)\b/i.test(t)) return { startDate: singles[0], endDate: singles[singles.length - 1], dates: singles };
  return { startDate: c.start, ...(c.end && within(c.end) ? { endDate: c.end } : {}) };
}

const clock = (h, min, ap, fallbackAp) => { let hh = +h % 12; const p = (ap ?? fallbackAp ?? '').toLowerCase(); if (p.startsWith('p')) hh += 12; return `${String(hh).padStart(2, '0')}:${min ?? '00'}`; };
/** "11am-3pm", "6–10 PM", "5:30pm to 9pm" → { startTime, endTime }; a lone "7pm" → { startTime }. */
export function captionTimes(text) {
  const t = String(text);
  const r = t.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\s*(?:-|–|—|to|til|until)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/i);
  if (r && +r[1] >= 1 && +r[1] <= 12 && +r[4] >= 1 && +r[4] <= 12) return { startTime: clock(r[1], r[2], r[3], r[6]), endTime: clock(r[4], r[5], r[6]) };
  const one = t.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/i);
  return one && +one[1] >= 1 && +one[1] <= 12 ? { startTime: clock(one[1], one[2], one[3]) } : {};
}

const strip = (s) => String(s).replace(/[\u{1F000}-\u{1FAFF}\u{2190}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu, ' ').replace(/#[\p{L}\d_]+/gu, ' ').replace(/\s+/g, ' ').trim();
/** Where: the 📍 line, or "at/@ <Capitalised place>" up to the sentence's end. */
export function captionVenue(text) {
  const pin = String(text).match(/📍\s*([^\n]+)/u);
  if (pin) { const v = strip(pin[1]).replace(/[.!,;]+$/, ''); if (v.length >= 3 && v.length <= 90) return v; }
  const at = String(text).match(/(?:\bat|@)\s+((?:the\s+)?[A-Z][\p{L}\d'’&.-]*(?:\s+(?:[A-Z&][\p{L}\d'’&.-]*|of|the|on|\d+[\p{L}]*)){0,6})/u);
  if (at) { const v = strip(at[1]).replace(/[.!,;]+$/, ''); if (v.length >= 3 && !/^(the|a|an)$/i.test(v)) return v; }
  return null;
}

/** A post as a feed event, or null when the caption doesn't plainly describe one. */
export function postToEvent(post, account, { today, region = 'austin', city = 'Austin', timeZone = TZ }) {
  const caption = String(post.caption ?? '');
  if (!caption || !/^https:\/\/www\.instagram\.com\//.test(post.permalink ?? '')) return null;
  // The day it was posted where the account is: a 7 PM post is the next day in UTC, and its
  // "Dec 4" would then read as next year's (Dec 5 2026, Seattle and Austin evenings alike).
  const posted = dateIn(post.timestamp, timeZone);
  if (!posted) return null;
  const first = strip(caption.split(/\n/).find((l) => strip(l).length >= 4) ?? '');
  // The event's name: the caption's first line, up to its first sentence end.
  const title = tidyTitle(first.split(/(?<=[.!?])\s/)[0].replace(/[.!?:]+$/, '')).slice(0, 80).trim();
  if (!title || !isWanted(`${title} ${strip(caption).slice(0, 300)}`)) return null;
  const dates = captionDates(caption, posted);
  if (!dates || (dates.endDate ?? dates.startDate) < today) return null;
  const venue = captionVenue(caption) ?? account.venue ?? null;
  if (!venue) return null;
  const { kind, tags } = classify(title, strip(caption).slice(0, 300));
  const name = account.name ?? `@${account.handle}`;
  return {
    id: `evt-${createHash('sha256').update(`${post.permalink}|${dates.startDate}`).digest('hex').slice(0, 16)}`,
    category: tags.includes('asian-inspired') && kind === 'popup' ? 'asian-inspired' : kind,
    kind, tags, title, venue, city: account.city ?? (account.region && account.region !== region ? null : city), ...dates, ...captionTimes(caption),
    sourceUrl: post.permalink, source: `Instagram @${account.handle}`, account: account.handle,
    description: `Posted by ${name} on Instagram. See the post for details.`,
    region: account.region ?? region,
  };
}

/**
 * Read the configured accounts' posts (and, for `avatarOnly` handles, just the profile).
 * Returns { ok, error, events, profiles: { handle: { name, picture } }, skipped, read, limited? }.
 * It stops asking at `until` (ms, on `clock`) and keeps what it has: `limited`, as for a rate limit.
 * `read` is the handles actually answered (a rate limit stops the loop partway). A handle that can't
 * be read (personal account, renamed) is skipped; all failing is an error.
 */
// Meta's rate-limit error codes (app, user, page-level and per-call throttles).
const RATE_LIMITS = [4, 17, 32, 613];
// Meta's "temporarily unavailable" codes: the service, not the account.
const UNAVAILABLE = [1, 2];
/**
 * Whether a Graph API request got no real answer: it threw (timeout, network, a host in backoff:
 * `status` is then the error's message), the server failed (5xx), or Meta said it's unavailable.
 * An account Meta can't find answers 4xx with an error code, which is not this.
 */
export const noAnswer = (r, body) => !Number.isInteger(r?.status) || r.status >= 500 || (!body?.error && !body?.business_discovery) || UNAVAILABLE.includes(body?.error?.code);
/**
 * Stop asking once Meta says this share of the app's hourly allowance is used (#231). It was 70
 * while Muse shared the app; Muse stopped querying on Dec 4, 2026, so Skelly may use nearly all of
 * it, leaving a margin so the hour's last calls don't hit the hard limit.
 */
export const USAGE_STOP_PCT = 95;

/**
 * How much of Meta's hourly allowance is used, in percent: the largest figure in the
 * X-App-Usage and X-Business-Use-Case-Usage headers (call count, CPU time, total time), or null
 * when the answer has neither.
 */
export function usagePct(headers) {
  const pcts = [];
  const add = (o) => { for (const k of ['call_count', 'total_cputime', 'total_time']) if (Number.isFinite(o?.[k])) pcts.push(o[k]); };
  const parse = (v) => { try { return JSON.parse(v); } catch { return null; } };
  add(parse(headers?.['x-app-usage']));
  const biz = parse(headers?.['x-business-use-case-usage']);
  for (const list of Object.values(biz ?? {})) for (const o of Array.isArray(list) ? list : []) add(o);
  return pcts.length ? Math.max(...pcts) : null;
}

export async function readInstagram(config, { get, today, now = Date.now(), tzOf = null, igUserId, token, extraHandles = [], until = Infinity, clock = Date.now }) {
  const accounts = (config.accounts ?? []).filter((a) => isHandle(a.handle));
  const avatarOnly = [...new Set(extraHandles)].filter((h) => isHandle(h) && !accounts.some((a) => a.handle === h));
  const events = [], profiles = {}, skipped = [], read = [];
  let failed = 0, lastError = null;
  for (const a of [...accounts, ...avatarOnly.map((handle) => ({ handle, avatarOnly: true }))]) {
    if (clock() >= until) return { ok: true, error: `out of time: stopped after ${read.length} account(s); the rest are first next run`, events, profiles, skipped, read, limited: true };
    const r = await get(discoveryUrl(igUserId, a.handle, { posts: !a.avatarOnly }), { headers: { authorization: `Bearer ${token}` } }).catch((e) => ({ ok: false, status: e.message, text: '' }));
    let body = null;
    try { body = JSON.parse(r.text); } catch { /* not JSON */ }
    const bd = body?.business_discovery;
    if (!r.ok || !bd) {
      // No answer from Meta at all (a timeout, a dropped connection, the host backing off after one, a
      // 5xx page): that says nothing about this account, and every call after it would fail the same
      // way. Stop as for a rate limit; the accounts not answered stay due (Dec 24, 2026: one timeout
      // put graph.facebook.com in backoff, and 113 of 114 accounts were counted as unreadable).
      if (noAnswer(r, body)) {
        const why = `Instagram API didn't answer (${r.status || 'no answer'})`;
        if (read.length || skipped.length) return { ok: true, error: `${why}: stopped after ${read.length + skipped.length} account(s); the rest are first next run`, events, profiles, skipped, read, limited: true };
        return { ok: false, error: why, events: [], profiles: {}, skipped, read: [], limited: true };
      }
      // 190 = bad or expired token, 10/200 = permission: those fail the run. 4/17/32/613 = a rate limit:
      // stop asking and keep what was read (the rest stay due for the next run). Anything else is this account.
      const code = body?.error?.code;
      const why = `Instagram API: ${body?.error?.type ?? 'error'} ${code}`;
      if (RATE_LIMITS.includes(code) && read.length) return { ok: true, error: `${why} (rate limit: stopped after ${read.length} account(s))`, events, profiles, skipped, read, limited: true };
      if ([190, 10, 200, ...RATE_LIMITS].includes(code)) return { ok: false, error: `${why}${code === 190 ? ' (the token is invalid or expired)' : RATE_LIMITS.includes(code) ? ' (rate limit)' : ''}`, events: [], profiles: {}, skipped, read: [], limited: RATE_LIMITS.includes(code) };
      failed++; lastError = `@${a.handle}: ${code ?? r.status}`; skipped.push(a.handle);
      continue;
    }
    read.push(a.handle);
    if (/^https:\/\//.test(bd.profile_picture_url ?? '')) profiles[a.handle] = { name: bd.name ?? null, picture: bd.profile_picture_url };
    if (!a.avatarOnly) {
      for (const post of bd.media?.data ?? []) {
        // Each account's posts are dated by its own city's clock (tzOf: region id -> time zone).
        const timeZone = tzOf ? tzOf(a.region ?? config.region) : TZ;
        const ev = postToEvent(post, { ...a, name: a.name ?? bd.name }, { today: tzOf ? todayIn(new Date(now), timeZone) : today, region: config.region, city: config.city, timeZone });
        if (ev && !events.some((x) => x.id === ev.id)) events.push(ev);
      }
    }
    // Meta says how much of the hour's allowance is used: stop before it's all ours.
    const pct = usagePct(r.headers);
    if (pct != null && pct >= USAGE_STOP_PCT) return { ok: true, error: `Meta's hourly allowance is ${pct}% used: stopped after ${read.length} account(s); the rest are first next run`, events, profiles, skipped, read, limited: true, usage: pct };
  }
  const total = accounts.length + avatarOnly.length;
  if (total && failed === total) return { ok: false, error: `no account could be read (${lastError})`, events: [], profiles, skipped, read };
  return { ok: true, error: null, events, profiles, skipped, read };
}

/**
 * Where each credited account's events are (its region and the city most of them name), from the
 * feed's events: { handle: { region, city } }. Accounts the config doesn't place take this, so a
 * Fort Worth market found by the daily discovery isn't listed under Austin.
 */
export function accountHomes(events) {
  const tally = new Map();
  for (const e of events ?? []) {
    const h = handleOf(e.source);
    if (!h || !e.region) continue;
    const t = tally.get(h) ?? new Map();
    const key = `${e.region}|${e.city ?? ''}`;
    t.set(key, (t.get(key) ?? 0) + 1);
    tally.set(h, t);
  }
  const out = {};
  for (const [h, t] of tally) {
    const [region, city] = [...t].sort((a, b) => b[1] - a[1])[0][0].split('|');
    out[h] = { region, ...(city ? { city } : {}) };
  }
  return out;
}

/**
 * An account read this recently isn't asked again: Meta counts every request, and two runs close
 * together (a merge right after the scheduled one) spent the hour's allowance on the same accounts.
 */
export const IG_REREAD_MS = 2 * 3600e3;
const readAt = (reads, h) => (reads?.[h] ? Date.parse(reads[h].at) : 0);

/** The configured accounts to read this run, the longest unread first: when a run stops early, the rest come first next time. */
export function dueAccounts(configured, reads, now) {
  return configured.filter((a) => now - readAt(reads, a.handle) >= IG_REREAD_MS).sort((a, b) => readAt(reads, a.handle) - readAt(reads, b.handle));
}

/**
 * Which accounts to read this run: the configured ones (dueAccounts), then up to `max` others (promoted
 * from the daily discovery), the longest unread first; an account that failed 3 runs in a row
 * (personal, private, renamed) is tried again only after a week. `reads`: { handle: { at, fails } }.
 */
export function pickAccounts(configured, others, reads, { now, max }) {
  const due = others.filter((h) => !configured.some((a) => a.handle === h)).filter((h) => {
    const r = reads?.[h];
    return now - readAt(reads, h) >= (r?.fails >= 3 ? 7 * 864e5 : IG_REREAD_MS);
  }).sort((a, b) => readAt(reads, a) - readAt(reads, b) || a.localeCompare(b));
  return { read: due.slice(0, max), waiting: Math.max(0, due.length - max) };
}

/** The reads file after a run: `read` handles stamped now, `skipped` ones counting a failure. */
export function noteReads(reads, read, skipped, now) {
  const out = { ...(reads ?? {}) }, at = new Date(now).toISOString(), bad = new Set(skipped);
  for (const h of read) out[h] = { at, fails: bad.has(h) ? (out[h]?.fails ?? 0) + 1 : 0 };
  return out;
}

/**
 * A table for trying accounts before listing them (scripts/try-instagram.mjs): for each handle,
 * whether Business Discovery answered (a business or creator account), its name, and how many of
 * its recent posts became events, with a few examples. `r` is readInstagram's answer.
 */
export function tryAccountsTable(handles, r) {
  const rows = handles.map((h) => {
    const evs = r.events.filter((e) => handleOf(e.source) === h);
    const state = r.read.includes(h) ? 'readable' : r.skipped.includes(h) ? 'not readable (personal, private or renamed)' : 'not asked (stopped early)';
    const sample = evs.slice(0, 3).map((e) => `${e.startDate} ${e.title}`).join('; ').replace(/\|/g, '/');
    return `| @${h} | ${state} | ${String(r.profiles[h]?.name ?? '').replace(/\|/g, '/')} | ${evs.length} | ${sample} |`;
  });
  return ['| Account | Answer | Name | Events from recent posts | Examples |', '|---|---|---|---|---|', ...rows, ...(r.error ? ['', `Stopped: ${r.error}`] : [])].join('\n');
}
