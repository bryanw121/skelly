// Find an organizer's Instagram account from its name, through Meta's Business Discovery (the same
// official API lib/instagram.js reads accounts with; no scraping). Used by "Add a source" when
// someone types a name: "mori matcha" -> @morimatcha_, its website, and whether it is in the city.
//
//   handleGuesses(name)  ->  the usernames a name is likely to have, most likely first
//   lookupAccount(name, { region, regions, get, igUserId, token })  ->  { account?, region?, tried, reason? }
//     `region` in the answer: the account is in another city Skelly covers, not the one picked.
//
// An account counts only when every word typed is in its name, username or bio, and its bio or
// recent captions name the city or one of the region's towns, so "Mori Matcha" in Tijuana is not
// mistaken for the one in Austin. Each guess costs one call against Meta's hourly allowance, so
// there are at most MAX_GUESSES. Usernames a web search found (`extra`) are checked the same way
// after the guesses: a name that isn't close to its handle ("Sunny's" -> @sunnyspopshop_atx).
import { isHandle, noAnswer } from './instagram.js';

export const MAX_GUESSES = 14;
export const MAX_FOUND = 6;
const GRAPH = 'https://graph.facebook.com/v26.0';
/** A city's short forms, as organizers write them in handles and bios. */
const SHORT = { austin: ['atx'], dallas: ['dfw', 'dtx'], dallasfortworth: ['dfw', 'dtx'], houston: ['htx', 'h-town'], seattle: ['sea'] };
const STOP = new Set(['the', 'a', 'an', 'and', 'of', 'at', 'in', 'on', 'co', 'llc', 'inc']);
const norm = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '');

/**
 * "Mori Matcha" -> morimatcha, morimatcha_, mori_matcha, mori.matcha, morimatchaatx, morimatchaaustin,
 * morimatchabar, morimatchaco, … : the spelling itself, then the endings organizers add (the
 * city's short form and name, bar, cafe, co, tx). Apostrophes vanish ("Sunny's" -> sunnys).
 */
export function handleGuesses(name, info = null) {
  const words = String(name).toLowerCase().normalize('NFKD').replace(/['’]/g, '').replace(/[^a-z0-9 ]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const joined = words.join('');
  const city = info ? info.name.split(',')[0].toLowerCase().replace(/[^a-z]/g, '') : '';
  const short = info ? (SHORT[city] ?? [])[0] ?? '' : '';
  // The words swapped too, for two or three words ("matcha mori" is @morimatcha_).
  const swapped = words.length >= 2 && words.length <= 3 ? [...words].reverse().join('') : '';
  const list = [joined, `${joined}_`, swapped, swapped && `${swapped}_`, words.join('_'), words.join('.'), short && `${joined}${short}`, short && `${joined}_${short}`, city && `${joined}${city}`, `${joined}bar`, `${joined}co`, `${joined}cafe`, `${joined}tx`, `the${joined}`];
  return [...new Set(list.filter(Boolean))].filter(isHandle).slice(0, MAX_GUESSES);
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
  const short = SHORT[city.toLowerCase().replace(/[^a-z]/g, '')] ?? [];
  return [...new Set([...words, ...short].map((w) => w.toLowerCase()))];
}

const accountOf = (p) => ({ handle: p.username, name: p.name ?? null, website: /^https?:\/\//.test(p.website ?? '') ? p.website.replace(/^http:/, 'https:') : null, followers: p.followers_count ?? null });

/** Whether a profile's own words put it in the region. */
export function inRegion(profile, info) {
  const text = [profile.biography, profile.name, profile.username, ...(profile.media?.data ?? []).map((p) => p.caption)].filter(Boolean).join(' ').toLowerCase();
  return placeWords(info).some((w) => new RegExp(`(^|[^a-z])${w.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}([^a-z]|$)`).test(text));
}

/**
 * Whether a profile is the one typed: the whole name in its name or username, or every word typed
 * somewhere in its name, username or bio ("mori" -> "mori matcha bar"; "Sunny's Pop" -> @sunnyspopshop_atx).
 */
export function matchesName(profile, typed) {
  const n = norm(typed);
  if (n.length < 3) return false;
  if ([profile.name, profile.username].some((x) => norm(x).includes(n))) return true;
  const words = String(typed).toLowerCase().normalize('NFKD').replace(/['’]/g, '').split(/[^a-z0-9]+/).filter((w) => w.length >= 2 && !STOP.has(w));
  const hay = norm([profile.name, profile.username, profile.biography].filter(Boolean).join(' '));
  return words.length > 0 && words.every((w) => hay.includes(w));
}

/**
 * Try the likely usernames for a name and keep the first business or creator account that matches
 * it and is in the region. `get(url, { headers })` answers { ok, status, text } (lib/http.js).
 */
export async function lookupAccount(name, { region, regions = [], get, igUserId, token, guesses = handleGuesses(name, region), extra = [] }) {
  const tried = [];
  let elsewhere = null, moved = null;
  const found = extra.map((h) => String(h).toLowerCase()).filter((h) => isHandle(h) && !guesses.includes(h)).slice(0, MAX_FOUND);
  for (const handle of [...guesses, ...found]) {
    const r = await get(profileUrl(igUserId, handle), { headers: { authorization: `Bearer ${token}` }, timeoutMs: 8000 }).catch((e) => ({ ok: false, status: e.message, text: '' }));
    let body = null;
    try { body = JSON.parse(r.text); } catch { /* not JSON */ }
    const code = body?.error?.code;
    if ([190, 10, 200, 4, 17, 32, 613].includes(code)) return { tried, reason: code === 190 ? 'instagram-token' : 'instagram-limit' };
    // No answer at all (timeout, network, Meta's host backing off): not "no such account" (lib/instagram.js).
    if (noAnswer(r, body)) return { tried, reason: 'instagram-limit' };
    const p = body?.business_discovery;
    tried.push(handle);
    if (!r.ok || !p) continue;
    if (!matchesName(p, name)) continue;
    if (!inRegion(p, region)) {
      // Another city Skelly covers? Then it belongs there (the person picked the wrong city).
      const other = regions.find((r) => r.id !== region.id && inRegion(p, r));
      if (other) moved ??= { region: other, account: accountOf(p) };
      else elsewhere ??= p.username;
      continue;
    }
    return { tried, account: accountOf(p) };
  }
  if (moved) return { tried, account: moved.account, region: moved.region };
  return { tried, reason: elsewhere ? 'elsewhere' : 'none', elsewhere };
}
