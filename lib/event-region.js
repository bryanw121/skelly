// Which city an event belongs to (Dec 4, 2026). A matcha pop-up at "514 Lockwood Dr, Richardson,
// TX" was listed under Austin, 300 km away: accounts found by discovery have no city of their own,
// and a post with no city defaulted to Austin. The same check found Houston and Fort Worth markets
// under Austin, Austin addresses pinned in Houston, and a New Jersey market pinned in Austin.
// Every event in the feed goes through placeEvent before it's published, whatever wrote it (a
// reader, discovery, a hand edit). What decides, strongest first:
//   1. the address names a state no covered region is in ("Hillsborough, NJ"): not ours, dropped;
//   2. the address names a covered town ("Richardson, TX") or a city nickname ("HTX"): that region;
//   3. the pin lies inside a covered region (radiusKm from its center): that region;
//   4. the city field names a covered town: that region (readers fill it in by default, so last).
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

/** The covered region an address names, by town ("Richardson, TX") or nickname ("HTX"), as { region, town }, or null. */
export function townNamed(e, regions) {
  const text = placeText(e);
  for (const r of regions ?? []) {
    const st = `(?:${stateOf(r)}|${STATE_NAMES[stateOf(r)] ?? stateOf(r)})`;
    // A town word alone ("Spring", "Manor", "Allen") is too common to count: it has to read like an address.
    // "…, Richardson, TX", "…Richardson TX 75080", or the address ending in the town ("741 Dalton Ln, Austin").
    const town = (r.towns ?? []).find((t) => t?.name && (new RegExp(`\\b${esc(t.name)},?\\s+${st}\\b`, 'i').test(text) || new RegExp(`,\\s*${esc(t.name)}(?:\\s+\\d{5})?\\s*(?:$|[|·,])`, 'i').test(text)));
    if (town) return { region: r.id, town: town.name };
  }
  for (const r of regions ?? []) if (nicknamesOf(r).some((n) => new RegExp(`\\b${esc(n)}\\b`, 'i').test(text))) return { region: r.id, town: null };
  return null;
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
  if (named) { to = named.region; city = named.town ?? (byPin?.id === named.region ? nearestTown(byPin, e) : null); }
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
