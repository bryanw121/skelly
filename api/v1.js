// /v1: the only way to read Skelly's data (Dec 4, 2026; the "Skelly data gate" design). Every
// call passes the gate (lib/gate.js): who is asking, how fast, how much, then a shaped answer
// (one city, a window of days, at most a page of rows). vercel.json routes /v1/* here.
//
//   GET /v1                         what's here
//   GET /v1/token                   a visitor token for the site and app (15 minutes)
//   GET /v1/events?city=&from=&to=  events in a city over a window (or &day=)
//   GET /v1/sessions?city=&sport=&from=&to=   sports sessions (dated occurrences)
//   GET /v1/days?city=&from=&to=    per day: how many events and sessions (the day chips, calendar dots)
//   GET /v1/programs?city=&sport=   leagues and tournaments open for sign-up in a city, and its
//                                   state's statewide ones (no day window: they run for weeks)
//   GET /v1/cities                  the cities: name, time zone, center, towns, sports, counts
//   GET /v1/places?city=&kind=      venues, free public courts, open hours (all-day open play, which
//                                   /v1/sessions leaves out) and markets with no listed hours
//   GET /v1/sources?city=           what feeds the city and whether each is working
//   GET /v1/courts?city=&sport=     court calendars: opening hours and booked times per court
//   events also take &category=, &q= (title, venue, tags) and &near=lat,lng (nearest first)
//   ...&cursor=<next>               the next page, from the last answer's `next`
//
// Every caller gets the same fields from the same sources; plans differ in rate, volume and how
// far ahead only. Answers are never cached by the CDN (the call has to be counted), so the
// function keeps a one-minute copy of each query to spare the database.
import { lazyDb, redact } from '../lib/db.js';
import { queryEvents } from '../lib/events.js';
import { queryOccurrences } from '../lib/db.js';
import { queryPrograms, stateOf } from '../lib/programs-db.js';
import { queryCities, queryParts, courtRows, placeRows, sourceRows, PLACE_KINDS, SOURCE_PARTS } from '../lib/city-parts-db.js';
import { loadRegions } from '../lib/regions.js';
import { today, addDays, daysBetween } from '../lib/time.js';
import { eventsView, viewParams, dayCounts } from '../lib/v1-views.js';
import { gateSecret, identify, tokenCaller, runGate, issueToken, networkOf, clientIp, allowance, createLocalGate } from '../lib/gate.js';

const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const realDate = (d) => DATE.test(d) && addDays(d, 0) === d;
/** The site's own addresses: only they may ask for visitor tokens from a browser. */
export const OWN_ORIGIN = /^https:\/\/((www\.)?skellyevents\.com|[\w-]+\.vercel\.app)$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
export const DEFAULT_DAYS = 7;
const MEMO_MS = 60_000;

/** A city by id, with its time zone; null when unknown. */
export function cityOf(id, regions) {
  return SLUG.test(id ?? '') ? regions.find((r) => r.id === id) ?? null : null;
}

/**
 * The window asked for: from..to (or day), inside today-1 .. today+days in the city's time zone.
 * { from, to } or { error }.
 */
export function parseWindow(params, { timeZone, days, now = new Date() }) {
  const t = today(now, timeZone);
  let from = params.get('day') ?? params.get('from') ?? t;
  let to = params.get('day') ?? params.get('to') ?? addDays(from, DEFAULT_DAYS - 1);
  if (!realDate(from) || !realDate(to)) return { error: 'from, to and day are YYYY-MM-DD' };
  if (to < from) return { error: 'to must not be before from' };
  const last = addDays(t, days - 1);
  if (from < addDays(t, -1)) return { error: 'from can be at most yesterday' };
  if (from > last) return { error: `this key can see ${days} days ahead (through ${last})` };
  if (to > last) to = last;
  return { from, to };
}

/** A page of rows from an offset cursor ('o<n>'). { data, next } or { error }. */
export function page(rows, cursor, size) {
  const o = cursor == null ? 0 : /^o\d{1,6}$/.test(cursor) ? Number(cursor.slice(1)) : -1;
  if (o < 0) return { error: 'bad cursor' };
  const data = rows.slice(o, o + size);
  return { data, next: o + size < rows.length ? `o${o + size}` : null };
}

export function createHandler({ db, env = process.env, now = () => new Date(), regions = null, log = console.warn } = {}) {
  const getDb = lazyDb(db);
  const local = createLocalGate();
  // Bytes this instance read from the database since its last gate call; added to the day's budget.
  let unreported = 0;
  const memo = new Map();
  const remember = async (key, load) => {
    const hit = memo.get(key);
    if (hit && Date.now() - hit.at < MEMO_MS) return hit.value;
    const value = await load();
    unreported += JSON.stringify(value).length;
    memo.set(key, { at: Date.now(), value });
    if (memo.size > 500) memo.delete(memo.keys().next().value);
    return value;
  };
  let cities = regions;
  const allCities = () => (cities ??= loadRegions().map((r) => r.info));

  return async function handler(req, res) {
    const url = new URL(req.url, 'http://local');
    const route = (url.searchParams.get('route') ?? url.pathname.replace(/^\/(api\/)?v1\/?/, '')).replace(/\/$/, '');
    const origin = req.headers.origin ?? '';
    const own = OWN_ORIGIN.test(origin);
    res.setHeader('access-control-allow-origin', route === 'token' ? (own ? origin : 'null') : '*');
    res.setHeader('vary', 'origin');
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.setHeader('access-control-allow-methods', 'GET');
      res.setHeader('access-control-allow-headers', 'authorization, x-api-key, x-skelly-visitor');
      res.setHeader('access-control-max-age', '86400');
      return res.end();
    }
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'private, no-store');
    const send = (status, body) => { res.statusCode = status; res.end(JSON.stringify(body)); };
    if (req.method !== 'GET') { res.setHeader('allow', 'GET'); return send(405, { error: 'GET only' }); }

    if (route === '') {
      return send(200, {
        name: 'Skelly API', version: 1, docs: 'https://skellyevents.com/developers',
        endpoints: ['/v1/events?city=&from=&to=&category=&q=&near=', '/v1/sessions?city=&sport=&from=&to=', '/v1/days?city=&from=&to=', '/v1/programs?city=&sport=', '/v1/cities', '/v1/places?city=&kind=', '/v1/sources?city=', '/v1/courts?city=&sport=', '/v1/token'],
        cities: allCities().map((c) => c.id),
      });
    }
    if (!['token', 'events', 'sessions', 'days', 'programs', 'cities', 'places', 'sources', 'courts'].includes(route)) return send(404, { error: 'no such endpoint' });

    const secret = gateSecret(env);
    if (!secret) { res.setHeader('retry-after', '30'); return send(503, { error: 'temporarily unavailable' }); }
    const at = now().getTime();
    let caller = identify(req.headers, { secret, now: at });
    if (caller.kind === 'bad-key') return send(401, { error: 'That is not a Skelly API key.' });
    if (route === 'token') {
      if (origin && !own) return send(403, { error: 'Visitor tokens are for the Skelly site and app. Get an API key at skellyevents.com/developers.' });
      caller = tokenCaller(caller);
    }
    const refuse = (gate) => {
      if (gate.retryAfter) res.setHeader('retry-after', String(gate.retryAfter));
      return send(gate.status, { error: gate.message, retryAfter: gate.retryAfter ?? null });
    };
    // Someone this instance already turned away, or a spent day: answered without waking the database.
    const early = local.check(caller, at);
    if (early) return refuse(early);

    let conn = null;
    try { conn = await getDb(); } catch (e) { log(`v1: database connection failed: ${redact(e?.message ?? e)}`); }
    if (!conn) { res.setHeader('retry-after', '30'); return send(503, { error: 'temporarily unavailable' }); }

    let gate;
    const bytes = unreported;
    try { gate = await runGate(conn, caller, at, { bytes }); } catch (e) {
      log(`v1: gate failed: ${redact(e?.message ?? e)}`);
      res.setHeader('retry-after', '30');
      return send(503, { error: 'temporarily unavailable' });
    }
    unreported -= bytes;
    local.note(caller, gate, at);
    if (gate.remaining != null && Number.isFinite(gate.remaining)) res.setHeader('ratelimit-remaining', String(gate.remaining));
    if (caller.refresh) res.setHeader('x-skelly-visitor', 'refresh');
    if (!gate.ok) return refuse(gate);

    if (route === 'token') return send(200, issueToken(secret, networkOf(clientIp(req.headers)), at));

    const allow = allowance(caller, gate.plan);
    const zoneOf = (c) => c.timezone ?? c.timeZone;
    /** One whole list, a page at a time: `load` reads { generatedAt, rows }, `head` starts the answer. */
    const list = async (key, load, { head = {}, rowsOf = (r) => r.rows } = {}) => {
      let r;
      try { r = await remember(`${route}|${key}`, load); } catch (e) {
        log(`v1: ${route} read failed: ${redact(e?.message ?? e)}`);
        res.setHeader('retry-after', '30');
        return send(503, { error: 'temporarily unavailable' });
      }
      const rows = rowsOf(r);
      const size = Math.min(allow.rows, Math.max(1, Number(url.searchParams.get('limit')) || allow.rows));
      const p = page(rows, url.searchParams.get('cursor'), size);
      if (p.error) return send(400, { error: p.error });
      return send(200, { ...head, generatedAt: r.generatedAt, ...r.extra, total: rows.length, data: p.data, next: p.next });
    };
    if (route === 'cities') return list('', () => queryCities(conn, allCities(), (c) => today(now(), zoneOf(c))));

    const city = cityOf(url.searchParams.get('city'), allCities());
    if (!city) return send(400, { error: 'city is required: one of the ids /v1 lists' });
    const head = { city: city.id };
    if (route === 'programs' || route === 'courts') {
      const sp = url.searchParams.get('sport');
      if (sp != null && !SLUG.test(sp)) return send(400, { error: 'sport is a slug like volleyball' });
      if (route === 'programs') {
        return list(`${city.id}|${sp ?? ''}`, async () => {
          const r = await queryPrograms(conn, { region: city.id, state: stateOf(city), sport: sp });
          return { generatedAt: r.generatedAt, rows: r.programs };
        }, { head });
      }
      return list(city.id, async () => {
        const r = await queryParts(conn, city.id, ['courts']);
        return { generatedAt: r.generatedAt, courts: r.parts.courts ?? null, extra: { errors: r.parts.courts?.errors ?? [] } };
      }, { head, rowsOf: (r) => courtRows(r.courts, { sport: sp, today: today(now(), zoneOf(city)), days: allow.days }) });
    }
    if (route === 'places') {
      const kind = url.searchParams.get('kind');
      if (kind != null && !Object.hasOwn(PLACE_KINDS, kind)) return send(400, { error: `kind is one of ${Object.keys(PLACE_KINDS).join(', ')}` });
      return list(city.id, async () => {
        const r = await queryParts(conn, city.id, Object.values(PLACE_KINDS));
        return { generatedAt: r.generatedAt, rows: placeRows(r.parts), extra: { courtsNote: r.parts.publicCourts?.note ?? null } };
      }, { head, rowsOf: (r) => (kind ? r.rows.filter((x) => x.kind === kind) : r.rows) });
    }
    if (route === 'sources') {
      return list(city.id, async () => {
        const r = await queryParts(conn, city.id, Object.values(SOURCE_PARTS));
        return { generatedAt: r.generatedAt, rows: sourceRows(r.parts) };
      }, { head });
    }
    const w = parseWindow(url.searchParams, { timeZone: zoneOf(city), days: allow.days, now: now() });
    if (w.error) return send(400, { error: w.error });
    const size = Math.min(allow.rows, Math.max(1, Number(url.searchParams.get('limit')) || allow.rows));
    const sport = route !== 'events' ? url.searchParams.get('sport') : null;
    if (sport != null && !SLUG.test(sport)) return send(400, { error: 'sport is a slug like volleyball' });

    const view = viewParams(url.searchParams);
    if (view.error) return send(400, { error: view.error });
    const read = (what, sp = null) => remember(`${what}|${city.id}|${w.from}|${w.to}|${sp ?? ''}`, async () => {
      if (what === 'events') {
        // One city in the query (not filtered here), so a miss moves only that city's rows.
        const r = await queryEvents(conn, { region: city.id, from: w.from, to: w.to });
        return { generatedAt: r.generatedAt, rows: r.events };
      }
      const r = await queryOccurrences(conn, { sport: sp, region: city.id, from: w.from, to: w.to });
      return { generatedAt: r.generatedAt, rows: r.occurrences };
    });

    let rows, generatedAt;
    try {
      if (route === 'days') {
        const [ev, se] = await Promise.all([read('events'), read('sessions', sport)]);
        return send(200, { city: city.id, from: w.from, to: w.to, days: dayCounts({ events: ev.rows, sessions: se.rows, from: w.from, to: w.to }) });
      }
      ({ rows, generatedAt } = await read(route, sport));
    } catch (e) {
      log(`v1: ${route} read failed: ${redact(e?.message ?? e)}`);
      res.setHeader('retry-after', '30');
      return send(503, { error: 'temporarily unavailable' });
    }
    if (route === 'events') rows = eventsView(rows, { from: w.from, to: w.to, ...view });
    const p = page(rows, url.searchParams.get('cursor'), size);
    if (p.error) return send(400, { error: p.error });
    return send(200, { city: city.id, from: w.from, to: w.to, generatedAt, total: rows.length, data: p.data, next: p.next });
  };
}

export default createHandler();
