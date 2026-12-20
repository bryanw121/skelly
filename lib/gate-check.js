// The live check of /v1 (scripts/live-gate-check.mjs, every 6 hours and after deploys): the gate
// answers, hands visitor tokens only to the site, serves a city with a token, never lets the CDN
// cache an answer, keeps a reserve copy for a spent day or an outage, and makes a script without a
// token wait. Pure apart from the injected fetch.

/**
 * The oldest the events in /v1 may be (#330). Refreshes run from 8:13 to 20:13 Austin time, so 12
 * hours is normal overnight; past 18 their loads are being missed.
 */
export const EVENTS_MAX_HOURS = 18;
/** Leagues and tournaments are read twice a day (lib/programs/feed.js DUE_AFTER_MS), so a day's gap is normal. */
export const PROGRAMS_MAX_HOURS = 30;
const RESERVE_TRIES = 6;

/**
 * Run every check against `base` (https://skellyevents.com). [{ name, ok, detail }]. `justDeployed`:
 * a part added by this deploy isn't written until the refresh it started ends, so "never written" passes.
 */
export async function checkGate(base, { fetch: f = globalThis.fetch, burst = 11, now = Date.now(), justDeployed = false, pause = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const out = [];
  const add = (name, ok, detail = '') => out.push({ name, ok: !!ok, detail });
  const get = async (path, headers = {}) => {
    const r = await f(`${base}${path}`, { headers: { 'user-agent': 'skelly-live-gate-check', ...headers } });
    let body = null;
    try { body = await r.json(); } catch { /* not JSON */ }
    return { status: r.status, headers: r.headers, body };
  };
  const index = await get('/v1');
  const closed = await get('/api/sessions');
  add('the old /api/sessions gives no data', closed.status === 410 && !closed.body?.occurrences, `status ${closed.status}`);
  add('GET /v1 lists cities', index.status === 200 && Array.isArray(index.body?.cities) && index.body.cities.length > 0, `status ${index.status}`);
  const city = index.body?.cities?.[0] ?? 'austin';
  const tok = await get('/v1/token', { origin: base });
  add('the site gets a visitor token', tok.status === 200 && /^v1\./.test(tok.body?.token ?? ''), `status ${tok.status}${tok.body?.error ? `: ${tok.body.error}` : ''}`);
  const other = await get('/v1/token', { origin: 'https://copycat.example' });
  add('other sites get no token', other.status === 403, `status ${other.status}`);
  const ev = await get(`/v1/events?city=${city}&limit=5`, { 'x-skelly-visitor': tok.body?.token ?? '' });
  add(`events for ${city} with a token`, ev.status === 200 && Array.isArray(ev.body?.data), `status ${ev.status}${ev.body?.error ? `: ${ev.body.error}` : ''}`);
  const age = (now - Date.parse(ev.body?.generatedAt)) / 3_600_000;
  add('the events are as fresh as the site\'s', age <= EVENTS_MAX_HOURS, Number.isFinite(age) ? `${age.toFixed(1)} h old, at most ${EVENTS_MAX_HOURS}` : 'no generatedAt');
  // The parts the jobs write beside the events (lib/city-parts.js): a write that fails only warns in its own log.
  for (const [path, name, max = EVENTS_MAX_HOURS] of [['cities', 'the cities'], [`event-index?city=${city}`, 'the index of events'], [`places?city=${city}`, 'the places'], [`sources?city=${city}`, 'the sources'], [`courts?city=${city}`, 'the court calendars'], [`programs?city=${city}`, 'the leagues and tournaments', PROGRAMS_MAX_HOURS]]) {
    const r = await get(`/v1/${path}`, { 'x-skelly-visitor': tok.body?.token ?? '' });
    const hours = (now - Date.parse(r.body?.generatedAt)) / 3_600_000;
    add(`${name} are as fresh as the site's`, r.status === 200 && (hours <= max || (justDeployed && r.body?.generatedAt === null)), r.status !== 200 ? `status ${r.status}` : Number.isFinite(hours) ? `${hours.toFixed(1)} h old, at most ${max}` : 'never written');
  }
  // Saved in the background of the answers above (lib/reserve.js), so the header comes a few calls later.
  let saved = null;
  for (let i = 0; i < RESERVE_TRIES && !saved; i++) {
    if (i) await pause(3000);
    saved = (await get(`/v1/events?city=${city}&limit=1`, { 'x-skelly-visitor': tok.body?.token ?? '' })).headers.get?.('x-skelly-reserve') ?? null;
  }
  const kept = (now - Date.parse(saved)) / 3_600_000;
  add('a copy is kept for a spent day or an outage', kept <= EVENTS_MAX_HOURS, saved ? `${Math.max(0, kept).toFixed(1)} h old, at most ${EVENTS_MAX_HOURS}` : `none after ${RESERVE_TRIES} tries`);
  // Both addresses of a city's calendar (#330): calendars subscribed before Dec 20 2026 ask at the old one.
  for (const [path, name] of [[`/v1/calendar/${city}/volleyball.ics`, 'a calendar to subscribe to'], [`/data/regions/${city}/volleyball.ics`, 'the calendar at its old address']]) {
    const r = await f(`${base}${path}`, { headers: { 'user-agent': 'skelly-live-gate-check' } });
    const text = await r.text(), type = r.headers.get('content-type') ?? '', cache = r.headers.get('cache-control') ?? '';
    add(`${name} comes from /v1`, r.status === 200 && /^text\/calendar/.test(type) && text.startsWith('BEGIN:VCALENDAR') && /no-store/.test(cache), `status ${r.status}, ${type || 'no type'}, ${cache || 'no cache rule'}`);
  }
  // And both addresses of the home screen widget's list: installed iPhone widgets ask at the old one.
  for (const [path, name] of [[`/v1/widget/${city}`, "the widget's list"], [`/data/widget/${city}.json`, "the widget's list at its old address"]]) {
    const r = await get(path), cache = r.headers.get?.('cache-control') ?? '';
    add(`${name} comes from /v1`, r.status === 200 && Array.isArray(r.body?.events) && r.body.region?.id === city && /no-store/.test(cache), `status ${r.status}, ${cache || 'no cache rule'}`);
  }
  add('answers are never cached by the CDN', /no-store/.test(ev.headers.get?.('cache-control') ?? ''), ev.headers.get?.('cache-control') ?? 'no header');
  let waited = null;
  for (let i = 0; i < burst && !waited; i++) {
    const r = await get(`/v1/events?city=${city}&limit=1`);
    if (r.status === 429) waited = r;
  }
  add('a script without a token is made to wait', waited && Number(waited.headers.get?.('retry-after')) > 0, waited ? `429 after the limit, retry-after ${waited.headers.get('retry-after')}` : `no 429 in ${burst} calls`);
  return out;
}
