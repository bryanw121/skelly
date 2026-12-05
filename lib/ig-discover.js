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
import { isHandle } from './instagram.js';

/** What to search for, per region; `{city}` is the region's name or one of its towns. */
export const QUERY_TEMPLATES = [
  '{city} pop up market instagram',
  '{city} night market vendors instagram',
  '{city} makers market vendors instagram',
  '{city} food pop-up instagram',
  '{city} holiday market vendors instagram',
  '{city} artisan market instagram',
];
export const TRY_AGAIN_DAYS = 90;
/** Instagram paths that aren't accounts. */
const NOT_ACCOUNTS = new Set(['p', 'reel', 'reels', 'tv', 'explore', 'stories', 'accounts', 'about', 'developer', 'legal', 'direct', 'web', 'directory', 'popular', 'tags', 'locations']);

/** A region's queries: every template for its main city, and the first two for its two biggest towns. */
export function regionQueries(info) {
  const city = String(info?.name ?? info?.id ?? '').split(',')[0].trim();
  const towns = (info?.towns ?? []).map((t) => t.name).filter((n) => n && n !== city).slice(0, 2);
  const fill = (t, c) => t.replace('{city}', /\s/.test(c) ? `"${c}"` : c);
  return [...QUERY_TEMPLATES.map((t) => fill(t, city)), ...towns.flatMap((c) => QUERY_TEMPLATES.slice(0, 2).map((t) => fill(t, c)))];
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
export function candidates(found, { listed = [], skip = [], tried = {}, today, max = 30 }) {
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
 * One run, from search results to what changes: { text, state, adds, lines }. `read(region, city,
 * handles)` is readInstagram for those handles (injected, so this runs without the network).
 */
export async function runDiscovery({ urlsByQuery, regions, text, state, today, read }) {
  const cfg = JSON.parse(text);
  const found = regions.map((r) => ({ region: r.id, handles: handlesFromUrls(regionQueries(r).flatMap((q) => urlsByQuery[q] ?? [])) }));
  const cands = candidates(found, { listed: cfg.accounts.map((a) => a.handle), skip: cfg.skip ?? [], tried: state.tried ?? {}, today });
  const handlesFound = found.reduce((n, f) => n + f.handles.length, 0);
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
  for (const a of j.add) lines.push(`+ @${a.handle} (${a.region}): ${a.events} upcoming event(s)`);
  const no = Object.values(j.tried).filter((t) => t.result !== 'added').length;
  if (no) lines.push(`${no} tried without events or not readable; not asked again for ${TRY_AGAIN_DAYS} days.`);
  return { text: j.add.length ? addAccounts(text, j.add) : text, state: { ...state, tried: { ...(state.tried ?? {}), ...j.tried } }, adds: j.add, lines, handlesFound };
}
