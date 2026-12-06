// Which city an event belongs to (Dec 4, 2026). A matcha pop-up at "514 Lockwood Dr, Richardson,
// TX" was listed under Austin, 300 km away: accounts found by discovery have no city of their own,
// and a post with no city defaulted to Austin. The same check found Houston and Fort Worth markets
// under Austin, Austin addresses pinned in Houston, and a New Jersey market pinned in Austin.
// Every event in the feed goes through placeEvent before it's published, whatever wrote it (a
// reader, discovery, a hand edit). What decides, strongest first:
//   1. the address names a state no covered region is in ("Hillsborough, NJ"): not ours, dropped;
//   2. the address names a covered town with its state or ZIP ("Richardson, TX"): that region;
//   3. an Instagram event's account names a city (@theblossommarkethtx, "Houston Heritage Holiday
//      Market", @seattlecenter): that region (Dec 6, 2026: 14 Houston, Dallas, Fort Worth and Seattle
//      posts sat under Austin, placed there by an Austin-looking address the reader filled in
//      ("…, Austin") or a pin geocoded in Austin from a street with no city);
//   4. the address ends in a covered town without a state, or names a nickname ("HTX"): that region;
//   5. the pin lies inside a covered region (radiusKm from its center): that region;
//   6. the city field names a covered town: that region (readers fill it in by default, so last).
// A pin outside the region the event ends up in is dropped (the map never shows a Dallas event
// in Houston); the event stays in the list. Pure.
// `regions`: [{ id, state?: 'TX', center: [lat, lng], radiusKm, towns: [{ name, center }], nicknames?: [] }].
import { kmBetween } from './geocode.js';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const STATES = 'AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ');
const STATE_NAMES = { TX: 'Texas', WA: 'Washington', CA: 'California', NY: 'New York', NJ: 'New Jersey', FL: 'Florida', IL: 'Illinois', GA: 'Georgia', CO: 'Colorado', AZ: 'Arizona', OK: 'Oklahoma', LA: 'Louisiana' };
// Until a region's region.json lists its own: what people write for these cities.
export const NICKNAMES = { austin: ['ATX'], dallas: ['DFW', 'DTX'], houston: ['HTX'] };

const placeText = (e) => [e?.venue, e?.area].filter(Boolean).join(' · ');
const stateOf = (r) => r.state ?? 'TX';
/** A region's short names (ATX, SEA): its region.json's, else the built-in ones. */
export const nicknamesOf = (r) => r?.nicknames ?? NICKNAMES[r?.id] ?? [];

/** The state an address names (", NJ 08844", ", New Jersey"), or null. */
export function stateNamed(e) {
  const text = placeText(e);
  const m = /,\s*([A-Z]{2})(?=\s+\d{5}\b|\s*$|\s*[|·)\],])/.exec(text);
  if (m && STATES.includes(m[1])) return m[1];
  for (const [code, name] of Object.entries(STATE_NAMES)) if (new RegExp(`,\\s*${name}\\b`, 'i').test(text)) return code;
  return null;
}

/**
 * The covered region an address names, as { region, town, strong }, or null. Strong: the town with its
 * state or ZIP ("…, Richardson, TX", "…Richardson TX 75080", "…, Austin 78702"). Weak: the address
 * ending in the town alone ("741 Dalton Ln, Austin"; readers fill that in by default) or a nickname ("HTX").
 */
export function townNamed(e, regions) {
  const text = placeText(e);
  let weak = null;
  for (const r of regions ?? []) {
    const st = `(?:${stateOf(r)}|${STATE_NAMES[stateOf(r)] ?? stateOf(r)})`;
    // A town word alone ("Spring", "Manor", "Allen") is too common to count: it has to read like an address.
    for (const t of r.towns ?? []) {
      if (!t?.name) continue;
      if (new RegExp(`\\b${esc(t.name)},?\\s+${st}\\b`, 'i').test(text) || new RegExp(`,\\s*${esc(t.name)}\\s+\\d{5}\\b`, 'i').test(text)) return { region: r.id, town: t.name, strong: true };
      if (!weak && new RegExp(`,\\s*${esc(t.name)}\\s*(?:$|[|·,])`, 'i').test(text)) weak = { region: r.id, town: t.name, strong: false };
    }
  }
  if (weak) return weak;
  // A nickname stands alone, as a place does ("…, HTX", "ATX | Zilker"): not a word that starts a name ("SEA LIFE Grapevine").
  for (const r of regions ?? []) if (nicknamesOf(r).some((n) => new RegExp(`\\b${esc(n)}(?=\\s*(?:$|[|·,()\\]]|\\d{5}))`, 'i').test(text))) return { region: r.id, town: null, strong: false };
  return null;
}

// Town names that are also ordinary words or names, so they don't count in an account's name.
const NOT_A_PLACE = new Set(['spring', 'humble', 'manor', 'allen', 'kent', 'auburn', 'garland', 'addison', 'grapevine', 'kyle', 'buda', 'katy', 'conroe', 'everett']);
const squash = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * The covered region an Instagram event's account names (Dec 6, 2026), or null: its handle
 * ("theblossommarkethtx", "marriottdallasuptown") or its name in "Posted by <name> on Instagram"
 * ("Houston Heritage Holiday Market"), by a city or town of the region or a nickname at either end
 * of the handle, as { region, town } (town null for a nickname). Null when they name two different
 * regions, or the event isn't from Instagram.
 */
export function accountRegion(e, regions) {
  const handle = /^Instagram @([\w.]+)/i.exec(e?.source ?? '')?.[1]?.toLowerCase();
  if (!handle) return null;
  const name = /Posted by (.+?) on Instagram/.exec(e?.description ?? '')?.[1] ?? '';
  const found = new Map();
  for (const r of regions ?? []) {
    const towns = (r.towns ?? []).map((t) => t?.name).filter((n) => n && n.length >= 5 && !NOT_A_PLACE.has(n.toLowerCase()));
    const town = towns.find((n) => squash(handle).includes(squash(n))) ?? towns.find((n) => new RegExp(`\\b${esc(n)}\\b`, 'i').test(name));
    // A nickname at the end of the handle or set off by . or _ ("theblossommarkethtx", "htx.markets"); not at the start of a word ("seaworld").
    const nick = nicknamesOf(r).some((n) => new RegExp(`${esc(n.toLowerCase())}($|[._])`).test(handle) && new RegExp(`(^|[._a-z0-9])${esc(n.toLowerCase())}($|[._])`).test(handle) || new RegExp(`\\b${esc(n)}\\b`).test(name));
    if (town || nick) found.set(r.id, town ?? null);
  }
  return found.size === 1 ? { region: [...found.keys()][0], town: [...found.values()][0] } : null;
}

const inside = (r, e) => !!(r?.center && r?.radiusKm && Number.isFinite(e.lat) && Number.isFinite(e.lng) && kmBetween(r.center, [e.lat, e.lng]) <= r.radiusKm);
const nearestTown = (r, e) => (r.towns ?? []).filter((t) => Array.isArray(t.center)).map((t) => ({ t, km: kmBetween(t.center, [e.lat, e.lng]) })).sort((a, b) => a.km - b.km)[0]?.t?.name ?? null;

/** The event in the right region without a pin outside it, or null when it's in a state no region covers. */
export function placeEvent(e, regions) {
  const own = e.region ?? 'austin';
  const st = stateNamed(e);
  if (st && !(regions ?? []).some((r) => stateOf(r) === st)) return null;
  let to, city;
  const named = townNamed(e, regions);
  const byPin = (regions ?? []).find((r) => inside(r, e));
  const acct = named?.strong ? null : accountRegion(e, regions);
  if (acct) { to = acct.region; city = acct.town ?? (named?.region === acct.region ? named.town : byPin?.id === acct.region ? nearestTown(byPin, e) : null); }
  else if (named) { to = named.region; city = named.town ?? (byPin?.id === named.region ? nearestTown(byPin, e) : null); }
  else if (byPin) { to = byPin.id; city = nearestTown(byPin, e); }
  else {
    const c = String(e.city ?? '').trim().toLowerCase();
    to = (regions ?? []).find((r) => (r.towns ?? []).some((t) => t?.name?.toLowerCase() === c))?.id ?? own;
    city = null;
  }
  let out = e;
  if (to !== own) out = { ...out, region: to, city };
  const r = (regions ?? []).find((x) => x.id === to);
  if (r && Number.isFinite(out.lat) && !inside(r, out)) { const { lat: _a, lng: _b, located: _c, ...rest } = out; out = rest; }
  return out;
}

/** placeEvent over a feed: the events kept, and a line per change (for the log). */
export function placeEvents(events, regions) {
  const changes = [];
  const out = [];
  for (const e of events ?? []) {
    const p = placeEvent(e, regions);
    if (!p) { changes.push(`${e.title}: dropped (${stateNamed(e)}, outside every covered state)`); continue; }
    if (p !== e) changes.push(`${e.title}: ${p.region !== (e.region ?? 'austin') ? `${e.region ?? 'austin'} → ${p.region}` : p.region}${Number.isFinite(e.lat) && !Number.isFinite(p.lat) ? ', pin outside the region dropped' : ''}`);
    out.push(p);
  }
  return { events: out, changes };
}
