// Find an organizer's Instagram account from its name, through Meta's Business Discovery (the same
// official API lib/instagram.js reads accounts with; no scraping). Used by "Add a source" when
// someone types a name: "mori matcha" -> @morimatcha_, its website, and whether it is in the city.
//
//   handleGuesses(name)  ->  the usernames a name is likely to have, most likely first
//   lookupAccount(name, { region, get, igUserId, token })  ->  { account?, tried, reason? }
//
// An account counts only when its name or username matches what was typed and its bio or recent
// captions name the city or one of the region's towns, so "Mori Matcha" in Tijuana is not
// mistaken for the one in Austin. Each guess costs one call against Meta's hourly allowance, so
// there are at most MAX_GUESSES.
import { isHandle } from './instagram.js';

export const MAX_GUESSES = 8;
const GRAPH = 'https://graph.facebook.com/v26.0';
const norm = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '');

/** "Mori Matcha" -> morimatcha, morimatcha_, mori_matcha, mori.matcha, morimatcha__, themorimatcha … */
export function handleGuesses(name) {
  const words = String(name).toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const joined = words.join('');
  const list = [joined, `${joined}_`, words.join('_'), words.join('.'), `${joined}__`, `_${joined}`, `the${joined}`, `${joined}co`];
  return [...new Set(list)].filter(isHandle).slice(0, MAX_GUESSES);
}

/** The Business Discovery request for one username: profile fields plus a few captions. */
export function profileUrl(igUserId, handle) {
  if (!/^\d+$/.test(String(igUserId))) throw new Error('IG_USER_ID must be the numeric Instagram user id');
  if (!isHandle(handle)) throw new Error(`not an Instagram username: ${handle}`);
  const fields = 'username,name,biography,website,followers_count,media.limit(12){caption,timestamp}';
  return `${GRAPH}/${igUserId}?fields=${encodeURIComponent(`business_discovery.username(${handle}){${fields}}`)}`;
}

/** Words that place an account in the region: its city, its towns, and common short forms. */
export function placeWords(info) {
  const city = info.name.split(',')[0];
  const words = [city, ...(info.towns ?? []).map((t) => t.name), ...(info.aliases ?? [])];
  const short = { austin: ['atx'], dallas: ['dfw', 'dtx'], houston: ['htx', 'h-town'], seattle: ['sea'] }[city.toLowerCase()] ?? [];
  return [...new Set([...words, ...short].map((w) => w.toLowerCase()))];
}

/** Whether a profile's own words put it in the region. */
export function inRegion(profile, info) {
  const text = [profile.biography, profile.name, profile.username, ...(profile.media?.data ?? []).map((p) => p.caption)].filter(Boolean).join(' ').toLowerCase();
  return placeWords(info).some((w) => new RegExp(`(^|[^a-z])${w.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}([^a-z]|$)`).test(text));
}

/** Whether a profile is the one typed: its name or username contains the typed name. */
export function matchesName(profile, typed) {
  const n = norm(typed);
  return n.length >= 3 && [profile.name, profile.username].some((x) => norm(x).includes(n));
}

/**
 * Try the likely usernames for a name and keep the first business or creator account that matches
 * it and is in the region. `get(url, { headers })` answers { ok, status, text } (lib/http.js).
 */
export async function lookupAccount(name, { region, get, igUserId, token, guesses = handleGuesses(name) }) {
  const tried = [];
  let elsewhere = null;
  for (const handle of guesses) {
    const r = await get(profileUrl(igUserId, handle), { headers: { authorization: `Bearer ${token}` }, timeoutMs: 8000 }).catch((e) => ({ ok: false, status: e.message, text: '' }));
    let body = null;
    try { body = JSON.parse(r.text); } catch { /* not JSON */ }
    const code = body?.error?.code;
    if ([190, 10, 200, 4, 17, 32, 613].includes(code)) return { tried, reason: code === 190 ? 'instagram-token' : 'instagram-limit' };
    const p = body?.business_discovery;
    tried.push(handle);
    if (!r.ok || !p) continue;
    if (!matchesName(p, name)) continue;
    if (!inRegion(p, region)) { elsewhere ??= p.username; continue; }
    return { tried, account: { handle: p.username, name: p.name ?? null, website: /^https?:\/\//.test(p.website ?? '') ? p.website.replace(/^http:/, 'https:') : null, followers: p.followers_count ?? null } };
  }
  return { tried, reason: elsewhere ? 'elsewhere' : 'none', elsewhere };
}
