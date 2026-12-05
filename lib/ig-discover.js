// Finding Instagram organizers for Events, in every city (Dec 4, 2026). Muse used to scout events
// by hand and stopped; nothing found new accounts after that, and a new city (Seattle) started
// with none. Each week, for each region, a few web searches built from the region's own name and
// towns ("Seattle night market vendors instagram") find articles and event pages; the instagram.com
// links on them (organizers link their accounts) are collected (search engines ignore site:
// instagram.com, so searching Instagram directly returned none on Dec 4 2026); each new
// handle is read once through Meta's Business Discovery (the same call the events job makes), and
// one that answers and has dated events coming up joins config/instagram.json under that region.
// Handles already listed, skipped, or tried in the last TRY_AGAIN_DAYS are never asked again.
// A new region needs nothing here: its queries come from its region.json. Pure.
import { isHandle, GRAPH } from './instagram.js';
import { nicknamesOf } from './event-region.js';

/**
 * What to search for, from Events' own tags (web/search.js SEARCH_TAGS): `web` is the phrase for a
 * web search ("Seattle matcha pop up instagram"), `tag` the hashtag stem (#seattlematcha). Every
 * search tag has an entry or is in NOT_SEARCHED (a test checks), so a new tag is searched in every city.
 */
export const TAG_SEARCHES = {
  'pop-up': { web: 'pop up market', tag: 'popup' },
  'night-market': { web: 'night market vendors', tag: 'nightmarket' },
  'makers-market': { web: 'makers market vendors', tag: 'makersmarket' },
  vintage: { web: 'vintage market', tag: 'vintagemarket' },
  matcha: { web: 'matcha pop up', tag: 'matcha' },
  food: { web: 'food pop-up', tag: 'foodpopup' },
  drinks: { web: 'drink pop up bar', tag: 'popupbar' },
  holiday: { web: 'holiday market vendors', tag: 'holidaymarket' },
  'art-lights': { web: 'art market', tag: 'artmarket' },
  'farmers-market': { web: 'farmers market', tag: 'farmersmarket' },
  culture: { web: 'cultural festival', tag: 'festival' },
  wellness: { web: 'sound bath', tag: 'soundbath' },
};
/** Search tags that don't name a kind of organizer worth searching for. */
export const NOT_SEARCHED = ['music', 'kids-family', 'free'];
export const QUERY_TEMPLATES = Object.values(TAG_SEARCHES).map((t) => `{city} ${t.web} instagram`);
export const TRY_AGAIN_DAYS = 90;
/** Instagram paths that aren't accounts. */
const NOT_ACCOUNTS = new Set(['p', 'reel', 'reels', 'tv', 'explore', 'stories', 'accounts', 'about', 'developer', 'legal', 'direct', 'web', 'directory', 'popular', 'tags', 'locations']);

/** A region's web queries: every tag for its main city, and the first two for its two biggest towns. */
export function regionQueries(info) {
  const city = String(info?.name ?? info?.id ?? '').split(',')[0].trim();
  const towns = (info?.towns ?? []).map((t) => t.name).filter((n) => n && n !== city).slice(0, 2);
  const fill = (t, c) => t.replace('{city}', /\s/.test(c) ? `"${c}"` : c);
  return [...QUERY_TEMPLATES.map((t) => fill(t, city)), ...towns.flatMap((c) => QUERY_TEMPLATES.slice(0, 2).map((t) => fill(t, c)))];
}

/** Instagram allows 30 different hashtags per account per 7 days; a run uses at most this many. */
export const HASHTAGS_PER_RUN = 25;

/** A region's hashtags: each tag's stem after the city's name and its nicknames (#seattlematcha, #seamatcha). */
export function regionHashtags(info) {
  const city = String(info?.name ?? info?.id ?? '').split(',')[0].toLowerCase().replace(/[^a-z0-9]/g, '');
  const names = [...new Set([city, ...nicknamesOf(info).map((n) => n.toLowerCase().replace(/[^a-z0-9]/g, ''))])].filter(Boolean);
  return Object.values(TAG_SEARCHES).flatMap((t) => names.map((n) => `${n}${t.tag}`));
}

/** This run's hashtags: never used first, then the longest unused, up to `max`, spread across regions. */
export function pickHashtags(regions, used = {}, max = HASHTAGS_PER_RUN) {
  const lists = regions.map((r) => regionHashtags(r).map((tag) => ({ tag, region: r.id })));
  const all = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (l[i]) all.push(l[i]);
  const when = (t) => used[t.tag] ?? '';
  return all.map((t, i) => ({ ...t, i })).sort((a, b) => when(a).localeCompare(when(b)) || a.i - b.i).slice(0, max).map(({ tag, region }) => ({ tag, region }));
}

/** @handles named in captions (organizers tag themselves and each other). */
export function mentionsIn(captions) {
  const out = new Set();
  for (const c of captions ?? []) for (const m of String(c ?? '').matchAll(/(?:^|[^\w.@])@([A-Za-z0-9._]{2,30})/g)) {
    const h = m[1].toLowerCase().replace(/\.+$/, '');
    if (isHandle(h)) out.add(h);
  }
  return [...out];
}

/**
 * Instagram's own hashtag search (Graph API ig_hashtag_search, then the tag's top posts): the
 * accounts mentioned in each tag's top posts, per region. Needs the app's "Instagram Public Content
 * Access" feature: without it Meta answers a permission error and this returns { enabled: false }.
 * `get` is lib/http.js get.
 */
export async function hashtagMentions(tags, { get, igUserId, token, usagePct, stopPct }) {
  const found = [], used = [];
  const ask = async (url) => {
    const r = await get(url, { headers: { authorization: `Bearer ${token}` } }).catch((e) => ({ ok: false, text: '', status: e.message }));
    let body = null;
    try { body = JSON.parse(r.text); } catch { /* not JSON */ }
    return { r, body };
  };
  for (const { tag, region } of tags) {
    const s = await ask(`${GRAPH}/ig_hashtag_search?user_id=${encodeURIComponent(igUserId)}&q=${encodeURIComponent(tag)}`);
    const code = s.body?.error?.code;
    if ([10, 200, 190].includes(code) || s.body?.error?.error_subcode === 2207050) return { enabled: false, found, used, error: `hashtag search unavailable (Instagram API error ${code}): Public Content Access may not be enabled for the app` };
    if (code) return { enabled: true, found, used, error: `#${tag}: Instagram API error ${code}`, limited: true };
    const id = s.body?.data?.[0]?.id;
    used.push(tag);
    if (id) {
      const m = await ask(`${GRAPH}/${encodeURIComponent(id)}/top_media?user_id=${encodeURIComponent(igUserId)}&fields=caption&limit=50`);
      const handles = mentionsIn((m.body?.data ?? []).map((p) => p.caption));
      if (handles.length) found.push({ region, query: `#${tag}`, handles });
      const pct = usagePct?.(m.r.headers);
      if (pct != null && pct >= stopPct) return { enabled: true, found, used, error: `Meta's hourly allowance is ${pct}% used: stopped hashtags after #${tag}`, limited: true };
    }
  }
  return { enabled: true, found, used, error: null };
}

/** instagram.com profile links -> handles (lowercase, valid usernames, not system paths). */
export function handlesFromUrls(urls) {
  const out = new Set();
  for (const u of urls ?? []) {
    let x;
    try { x = new URL(u); } catch { continue; }
    if (!/(^|\.)instagram\.com$/i.test(x.hostname)) continue;
    const h = x.pathname.split('/').filter(Boolean)[0]?.toLowerCase();
    if (h && !NOT_ACCOUNTS.has(h) && isHandle(h)) out.add(h);
  }
  return [...out];
}

/**
 * The handles worth asking about this run, each with the region whose search found it: not listed,
 * not skipped, not tried lately. `found`: [{ region, handles }] in search order; `max` caps the run.
 */
export function candidates(found, { listed = [], skip = [], tried = {}, today, max = 60 }) {
  const known = new Set([...listed, ...skip].map((h) => String(h).toLowerCase()));
  const fresh = (h) => !tried[h] || (Date.parse(today) - Date.parse(tried[h].at)) / 864e5 >= TRY_AGAIN_DAYS;
  const out = [], seen = new Set();
  for (const { region, handles } of found) {
    for (const h of handles) {
      if (seen.has(h) || known.has(h) || !fresh(h)) continue;
      seen.add(h);
      out.push({ handle: h, region });
    }
  }
  return out.slice(0, max);
}

/**
 * What a read decides: { add: [{ handle, region, city, events }], tried: { handle: { at, result } } }.
 * An account is added when Business Discovery answered and its recent posts gave at least one event.
 * `r` is readInstagram's answer for these candidates; only the ones it asked are marked tried.
 */
export function judge(cands, r, { today, cityOf }) {
  const add = [], tried = {};
  for (const c of cands) {
    const read = r.read?.includes(c.handle), skipped = r.skipped?.includes(c.handle);
    if (!read && !skipped) continue; // not asked (the hour's allowance ran out): next run
    const events = (r.events ?? []).filter((e) => String(e.source ?? '').toLowerCase().includes(`@${c.handle}`)).length;
    tried[c.handle] = { at: today, result: read ? (events ? 'added' : 'no events') : 'not readable' };
    if (read && events) add.push({ handle: c.handle, region: c.region, city: cityOf(c.region), events });
  }
  return { add, tried };
}

/** config/instagram.json's text with the accounts added, one line each, keeping the file's layout. */
export function addAccounts(text, adds) {
  const lines = String(text).split('\n');
  const have = new Set([...String(text).matchAll(/"handle":\s*"([^"]+)"/g)].map((m) => m[1].toLowerCase()));
  const fresh = adds.filter((a) => !have.has(a.handle));
  if (!fresh.length) return text;
  const at = lines.map((l, i) => (/^\s*\{\s*"handle"/.test(l) ? i : -1)).filter((i) => i >= 0).pop();
  if (at == null) throw new Error('config/instagram.json: no account lines found');
  const indent = lines[at].match(/^\s*/)[0];
  if (!lines[at].trimEnd().endsWith(',')) lines[at] = `${lines[at].trimEnd()},`;
  const add = fresh.map((a, i) => `${indent}${JSON.stringify({ handle: a.handle, region: a.region, ...(a.city ? { city: a.city } : {}) }).replace(/^\{/, '{ ').replace(/\}$/, ' }').replace(/":/g, '": ').replace(/,"/g, ', "')}${i < fresh.length - 1 ? ',' : ''}`);
  lines.splice(at + 1, 0, ...add);
  const out = lines.join('\n');
  JSON.parse(out); // still valid JSON, or throw before anything is written
  return out;
}

/**
 * One run, from search results (web and hashtags) to what changes: { text, state, adds, lines }. `read(region, city,
 * handles)` is readInstagram for those handles (injected, so this runs without the network).
 */
export async function runDiscovery({ urlsByQuery, regions, text, state, today, read, hashtagFound = [] }) {
  const cfg = JSON.parse(text);
  const fromWeb = regions.map((r) => ({ region: r.id, handles: handlesFromUrls(regionQueries(r).flatMap((q) => urlsByQuery[q] ?? [])) }));
  // Hashtag mentions after web results, per region, without repeats.
  // Waiting from earlier runs first, then this run's web results, then hashtag mentions; no repeats.
  const waiting = (state.pending ?? []).filter((p) => regions.some((r) => r.id === p.region));
  const found = [...regions.map((r) => ({ region: r.id, handles: waiting.filter((p) => p.region === r.id).map((p) => p.handle) })),
    ...fromWeb.map((f) => ({ ...f, handles: [...new Set([...f.handles, ...hashtagFound.filter((h) => h.region === f.region).flatMap((h) => h.handles)])] }))];
  const cands = candidates(found, { listed: cfg.accounts.map((a) => a.handle), skip: cfg.skip ?? [], tried: state.tried ?? {}, today });
  const handlesFound = found.slice(regions.length).reduce((n, f) => n + f.handles.length, 0);
  const lines = [`Instagram discovery ${today}: ${handlesFound} handles found, ${cands.length} new to ask.`];
  const r = { read: [], skipped: [], events: [] };
  const cityOf = (id) => String(regions.find((x) => x.id === id)?.name ?? '').split(',')[0] || null;
  for (const region of [...new Set(cands.map((c) => c.region))]) {
    const part = await read(region, cityOf(region), cands.filter((c) => c.region === region).map((c) => c.handle));
    r.read.push(...(part.read ?? [])); r.skipped.push(...(part.skipped ?? [])); r.events.push(...(part.events ?? []));
    if (part.error) lines.push(`${region}: ${part.error}`);
    if (part.limited || (!part.ok && !part.read?.length)) break; // the hour's allowance or the token: stop; the rest wait
  }
  const j = judge(cands, r, { today, cityOf });
  // Found but not asked yet (the hour's allowance ran out): kept, and checked by the next run.
  const pending = cands.filter((c) => !j.tried[c.handle]).concat((state.pending ?? []).filter((p) => !cands.some((c) => c.handle === p.handle) && !j.tried[p.handle]));
  for (const a of j.add) lines.push(`+ @${a.handle} (${a.region}): ${a.events} upcoming event(s)`);
  const no = Object.values(j.tried).filter((t) => t.result !== 'added').length;
  if (no) lines.push(`${no} tried without events or not readable; not asked again for ${TRY_AGAIN_DAYS} days.`);
  if (pending.length) lines.push(`${pending.length} waiting to be checked next run.`);
  return { text: j.add.length ? addAccounts(text, j.add) : text, state: { ...state, tried: { ...(state.tried ?? {}), ...j.tried }, pending }, adds: j.add, lines, handlesFound };
}
