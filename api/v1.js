// /v1: the only way to read Skelly's data (Dec 4, 2026; the "Skelly data gate" design). Every
// call passes the gate (lib/gate.js): who is asking, how fast, how much, then a shaped answer
// (one city, a window of days, at most a page of rows). vercel.json routes /v1/* here.
//
//   GET /v1                         what's here
//   GET /v1/token                   a visitor token for the site and app (15 minutes)
//   GET /v1/events?city=&from=&to=  events in a city over a window (or &day=)
//   GET /v1/events?city=&ids=a,b    those events (50 at most), over every day the caller may see
//   GET /v1/event-index?city=&q=    every event of the city in a short row (when, where, what kind), over
//                                   every day the caller may see: counts, filters and sorting without
//                                   the events; the ones on screen come from &ids=
//   GET /v1/sessions?city=&sport=&from=&to=   sports sessions (dated occurrences)
//   GET /v1/days?city=&from=&to=    per day: how many events and sessions (the day chips, calendar dots)
//   GET /v1/programs?city=&sport=   leagues and tournaments open for sign-up in a city, and its
//                                   state's statewide ones (no day window: they run for weeks);
//                                   `errors`: its sources the last check couldn't read
//   GET /v1/cities?sport=           the cities: name, time zone, center, towns, sports, counts; with a
//                                   sport, also `days`: how many sessions of it are on there each day,
//                                   yesterday through a week ahead (the map's bubbles)
//   GET /v1/places?city=&kind=      venues, free public courts, open hours (all-day open play, which
//                                   /v1/sessions leaves out) and markets with no listed hours
//   GET /v1/sources?city=           what feeds the city, whether each is working and how much it `lists` there
//   GET /v1/courts?city=&sport=     court calendars: opening hours and booked times per court
//   GET /v1/calendar/<city>/<sport>.ics   a sport's sessions as a calendar to subscribe to (lib/ics.js).
//                                   /data/regions/<city>/<sport>.ics, the address before Dec 20 2026,
//                                   lands here too, so calendars already subscribed keep updating
//   GET /v1/widget/<city>           the home screen widget's list: the next week's events and sessions that
//                                   have a place on the map (lib/widget.js). /data/widget/<city>.json, where
//                                   installed iPhone widgets ask, lands here too
//   GET /v1/widget                  the cities, for finding the nearest one: names, time zones, centers
//   events also take &category=, &q= (title, venue, tags) and &near=lat,lng (nearest first)
//   ...&cursor=<next>               the next page, from the last answer's `next`
//
// When the day's budget is spent or the database is down, people on the site (a visitor token) still
// get an answer, from the last whole copy of the city (lib/reserve.js), counted by this instance;
// everyone else is turned away as before.
//
// A calendar app or a widget asks again all day, by itself, without a token. So their answers come from
// that copy too while it is fresh (reserve.js KEEP_HOURS): the calls are counted by this instance, at the
// rate of a caller without a token, and don't keep the database awake round the clock.
//
// Every caller gets the same fields from the same sources; plans differ in rate, volume and how
// far ahead only. Answers are never cached by the CDN (the call has to be counted), so the
// function keeps a one-minute copy of each query to spare the database.
import { lazyDb, redact } from '../lib/db.js';
import { queryEvents } from '../lib/events.js';
import { queryOccurrences } from '../lib/db.js';
import { queryPrograms, stateOf } from '../lib/programs-db.js';
import { queryCities, queryParts, cityRows, courtRows, placeRows, sourceRows, PLACE_KINDS, SOURCE_PARTS } from '../lib/city-parts-db.js';
import { loadRegions } from '../lib/regions.js';
import { occurrenceDate } from '../lib/occurrences.js';
import { calendarName, toIcs } from '../lib/ics.js';
import { WIDGET_DAYS, widgetFeed } from '../lib/widget.js';
import { KEEP_HOURS, afterAnswer, createReserve, vercelStore } from '../lib/reserve.js';
import { today, addDays, daysBetween } from '../lib/time.js';
import { indexOn, searchIds } from '../lib/event-index.js';
import { eventsView, viewParams, dayCounts } from '../lib/v1-views.js';
import { gateSecret, identify, tokenCaller, runGate, issueToken, networkOf, clientIp, allowance, createLocalGate, VISITOR_DAYS } from '../lib/gate.js';

const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** A sport's id has an underscore where it needs one (ice_skating). */
const SPORT = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const CALENDAR = /^calendar\/([^/]+)\/([^/]+)\.ics$/;
const WIDGET = /^widget\/([^/]+?)(\.json)?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const realDate = (d) => DATE.test(d) && addDays(d, 0) === d;
/** The site's own addresses: only they may ask for visitor tokens from a browser. */
export const OWN_ORIGIN = /^https:\/\/((www\.)?skellyevents\.com|[\w-]+\.vercel\.app)$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
export const DEFAULT_DAYS = 7;
/** Events asked for by id in one call, and index rows in one answer (no city has half as many yet). */
export const MAX_IDS = 50, INDEX_ROWS = 1000;
const EVENT_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MEMO_MS = 60_000;
/** How long someone on the site waits for the database before the reserve copy answers (a function gets 10 s in all). */
export const DB_WAIT_MS = 4000;
/** After the database failed, this instance answers people from the copy for this long before asking it again. */
const DOWN_MS = 30_000;

/** `promise`, or an error after `ms` (null: no limit). */
const within = (promise, ms) => {
  if (ms == null) return promise;
  let timer;
  return Promise.race([promise, new Promise((_, no) => { timer = setTimeout(() => no(new Error(`no answer in ${ms} ms`)), ms); })]).finally(() => clearTimeout(timer));
};

/** A city by id, with its time zone; null when unknown. */
export function cityOf(id, regions) {
  return SLUG.test(id ?? '') ? regions.find((r) => r.id === id) ?? null : null;
}

/**
 * The window asked for: from..to (or day), inside today-1 .. today+days in the city's time zone.
 * `span`: how many days when the call names no end. { from, to } or { error }.
 */
export function parseWindow(params, { timeZone, days, span = DEFAULT_DAYS, now = new Date() }) {
  const t = today(now, timeZone);
  let from = params.get('day') ?? params.get('from') ?? t;
  let to = params.get('day') ?? params.get('to') ?? addDays(from, span - 1);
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

export function createHandler({ db, env = process.env, now = () => new Date(), regions = null, log = console.warn, reserve = createReserve({ open: () => null }), background = () => {}, dbWaitMs = DB_WAIT_MS } = {}) {
  const getDb = lazyDb(db);
  const local = createLocalGate();
  // Bytes this instance read from the database since its last gate call; added to the day's budget.
  let unreported = 0;
  let downUntil = 0;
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
  const zoneOf = (c) => c.timezone ?? c.timeZone;

  /** What each route reads for a city, whole: an answer pages and filters it, the reserve copy keeps it. */
  const READS = {
    events: async (conn, c, w, ids = null) => {
      // One city in the query (not filtered here), so a miss moves only that city's rows.
      const r = await queryEvents(conn, { region: c.id, from: w.from, to: w.to, ids });
      return { generatedAt: r.generatedAt, rows: r.events };
    },
    'event-index': async (conn, c) => {
      const r = await queryParts(conn, c.id, ['eventIndex']);
      return { generatedAt: r.generatedAt, rows: r.parts.eventIndex ?? [] };
    },
    sessions: async (conn, c, w, sport = null) => {
      const r = await queryOccurrences(conn, { sport, region: c.id, from: w.from, to: w.to });
      return { generatedAt: r.generatedAt, rows: r.occurrences };
    },
    programs: async (conn, c, w, sport = null) => {
      const r = await queryPrograms(conn, { region: c.id, state: stateOf(c), sport });
      const { parts } = await queryParts(conn, c.id, ['programSources']);
      return { generatedAt: r.generatedAt, rows: r.programs, extra: { errors: (parts.programSources ?? []).filter((s) => s.ok === false).map((s) => ({ id: s.id, name: s.name ?? s.id })) } };
    },
    courts: async (conn, c) => {
      const r = await queryParts(conn, c.id, ['courts']);
      return { generatedAt: r.generatedAt, courts: r.parts.courts ?? null, extra: { errors: r.parts.courts?.errors ?? [] } };
    },
    places: async (conn, c) => {
      const r = await queryParts(conn, c.id, Object.values(PLACE_KINDS));
      return { generatedAt: r.generatedAt, rows: placeRows(r.parts), extra: { courtsNote: r.parts.publicCourts?.note ?? null } };
    },
    sources: async (conn, c) => {
      const r = await queryParts(conn, c.id, Object.values(SOURCE_PARTS));
      return { generatedAt: r.generatedAt, rows: sourceRows(r.parts) };
    },
  };
  const readCities = (conn) => queryCities(conn, allCities(), (c) => today(now(), zoneOf(c)));
  const ALL = '_cities'; // the copy of /v1/cities (a city's id starts with a letter or number)

  /** Renew the copies of `city` and of the list of cities, when they are due. */
  const keepCopies = async (conn, city, at) => {
    const counted = async (load) => { const v = await load(); unreported += JSON.stringify(v).length; return v; };
    await reserve.keep(ALL, at, () => counted(async () => ({ cities: await readCities(conn) })));
    await reserve.keep(city.id, at, () => counted(async () => {
      const t = today(new Date(at), zoneOf(city)), w = { from: addDays(t, -1), to: addDays(t, VISITOR_DAYS - 1) }, parts = {};
      for (const [route, read] of Object.entries(READS)) parts[route] = await read(conn, city, w);
      return parts;
    }));
  };

  return async function handler(req, res) {
    const url = new URL(req.url, 'http://local');
    const path = (url.searchParams.get('route') ?? url.pathname.replace(/^\/(api\/)?v1\/?/, '')).replace(/\/$/, '');
    const calendar = CALENDAR.exec(path), widget = WIDGET.exec(path), route = calendar ? 'calendar' : widget ? 'widget' : path;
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
    const send = (status, body) => { res.statusCode = status; res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
    if (req.method !== 'GET' && !(calendar && req.method === 'HEAD')) { res.setHeader('allow', 'GET'); return send(405, { error: 'GET only' }); }

    if (route === '') {
      return send(200, {
        name: 'Skelly API', version: 1, docs: 'https://skellyevents.com/developers',
        endpoints: ['/v1/events?city=&from=&to=&category=&q=&near=', '/v1/events?city=&ids=', '/v1/event-index?city=&q=', '/v1/sessions?city=&sport=&from=&to=', '/v1/days?city=&from=&to=', '/v1/programs?city=&sport=', '/v1/cities?sport=', '/v1/places?city=&kind=', '/v1/sources?city=', '/v1/courts?city=&sport=', '/v1/calendar/<city>/<sport>.ics', '/v1/widget/<city>', '/v1/token'],
        cities: allCities().map((c) => c.id),
      });
    }
    // The same for everyone and from no database, like the list above.
    if (path === 'widget') return send(200, { regions: allCities().map((c) => ({ id: c.id, name: c.name, timezone: zoneOf(c), center: c.center })) });
    if (!['token', 'events', 'event-index', 'sessions', 'days', 'programs', 'cities', 'places', 'sources', 'courts', 'calendar', 'widget'].includes(route) || path === 'calendar') return send(404, { error: 'no such endpoint' });

    const askedCity = (calendar || widget) && cityOf((calendar || widget)[1], allCities());
    if (calendar && !(askedCity && SPORT.test(calendar[2]))) return send(404, { error: 'no such calendar' });
    if (widget && !askedCity) return send(404, { error: 'no such city' });

    const secret = gateSecret(env);
    if (!secret) { res.setHeader('retry-after', '30'); return send(503, { error: 'temporarily unavailable' }); }
    const at = now().getTime();
    let caller = identify(req.headers, { secret, now: at });
    if (caller.kind === 'bad-key') return send(401, { error: 'That is not a Skelly API key.' });
    if (route === 'token') {
      if (origin && !own) return send(403, { error: 'Visitor tokens are for the Skelly site and app. Get an API key at skellyevents.com/developers.' });
      caller = tokenCaller(caller);
    }
    if (caller.refresh) res.setHeader('x-skelly-visitor', 'refresh'); // also when refused below: a new token may be answered
    const refuse = (gate) => {
      if (gate.retryAfter) res.setHeader('retry-after', String(gate.retryAfter));
      return send(gate.status, { error: gate.message, retryAfter: gate.retryAfter ?? null });
    };
    const unavailable = () => { res.setHeader('retry-after', '30'); return send(503, { error: 'temporarily unavailable' }); };
    const subscribed = (calendar || widget) && caller.kind !== 'key'; // a key is counted as a key, in the database
    /** Someone on the site, or their calendar or widget: never turned away for what others used or because the database is down. */
    const person = caller.kind === 'visitor' || caller.kind === 'token' || !!subscribed;
    const wait = person ? dbWaitMs : null;

    // Someone this instance already turned away, or a spent day: answered without waking the database.
    let gate = null, conn = null;
    let instead = local.check(caller, at); // why the database isn't asked: the refusal for who can't have the copy
    if (instead && !(instead.system && person)) return refuse(instead);
    const down = { ok: false, status: 503, retryAfter: 30, message: 'temporarily unavailable' };
    if (!instead && person && downUntil > at) instead = down;
    const kept = !instead && subscribed ? await reserve.read(askedCity.id, at) : null;
    if (kept && at - kept.at < KEEP_HOURS * 3_600_000) instead = down; // fresh enough: the database sleeps on
    if (!instead) {
      const bytes = unreported;
      try {
        conn = await getDb();
        if (conn) {
          gate = await within(runGate(conn, caller, at, { bytes }), wait);
          unreported -= bytes;
          downUntil = 0;
        }
      } catch (e) {
        log(`v1: gate failed: ${redact(e?.message ?? e)}`);
        downUntil = at + DOWN_MS;
        conn = null;
      }
      if (gate) local.note(caller, gate, at);
      if (!gate || (gate.system && person)) instead = gate ?? down;
      if (instead && !person) return unavailable();
    }
    if (instead) {
      gate = local.count(caller, at);
      local.note(caller, gate, at);
    }
    if (gate.remaining != null && Number.isFinite(gate.remaining)) res.setHeader('ratelimit-remaining', String(gate.remaining));
    if (!gate.ok) return refuse(gate);

    if (route === 'token') return send(200, issueToken(secret, networkOf(clientIp(req.headers)), at));

    const allow = allowance(caller, gate.plan);
    /**
     * A route's rows: from the database, or from the copy (`fromCopy` narrows its whole list as the
     * query would) when the database wasn't asked or fails. Throws when neither has them.
     */
    const read = async (what, key, load, fromCopy = (r) => r) => {
      if (!instead) {
        try { return await within(remember(`${what}|${key}`, load), wait); } catch (e) {
          log(`v1: ${what} read failed: ${redact(e?.message ?? e)}`);
          instead = down;
        }
      }
      const copy = await reserve.read(what === 'cities' ? ALL : city.id, at);
      const part = copy?.parts[what];
      if (!part) throw new Error('no copy');
      res.setHeader('x-skelly-reserve', new Date(copy.at).toISOString());
      res.setHeader('x-skelly-answered-from', 'reserve');
      return { ...part, rows: part.rows && fromCopy(part.rows) };
    };
    /** Neither the database nor a copy has it. */
    const nothing = () => refuse(instead);
    /** The answer; after one from the database, the city's copy is renewed when it's due. */
    const answer = (body) => {
      if (!instead) {
        const savedAt = city && reserve.savedAt(city.id);
        if (savedAt) res.setHeader('x-skelly-reserve', savedAt);
        if (city) background(keepCopies(conn, city, at));
      }
      return send(200, body);
    };
    /** One whole list, a page at a time: `head` starts the answer. */
    const list = async (key, load, { head = {}, rowsOf = (r) => r.rows, fromCopy, most = allow.rows } = {}) => {
      let r;
      try { r = await read(route, key, load, fromCopy); } catch { return nothing(); }
      const rows = rowsOf(r);
      const size = Math.min(most, Math.max(1, Number(url.searchParams.get('limit')) || most));
      const p = page(rows, url.searchParams.get('cursor'), size);
      if (p.error) return send(400, { error: p.error });
      return answer({ ...head, generatedAt: r.generatedAt, ...r.extra, total: rows.length, data: p.data, next: p.next });
    };
    let city = askedCity;
    if (calendar) {
      const sport = calendar[2], t = today(now(), zoneOf(city)), w = { from: t, to: addDays(t, allow.days - 1) };
      let r;
      try {
        r = await read('sessions', `${city.id}|${w.from}|${w.to}|${sport}`, () => READS.sessions(conn, city, w, sport),
          (rows) => rows.filter((o) => o.sport === sport && occurrenceDate(o) >= w.from && occurrenceDate(o) <= w.to));
      } catch { return nothing(); }
      res.setHeader('content-type', 'text/calendar; charset=utf-8');
      return answer(toIcs(r.rows, { sport, name: calendarName(sport, city.name), generatedAt: r.generatedAt ?? now().toISOString(), timezone: zoneOf(city) }));
    }
    if (widget) {
      const t = today(now(), zoneOf(city)), w = { from: addDays(t, -1), to: addDays(t, Math.min(WIDGET_DAYS, allow.days - 1)) };
      let ev, se;
      try {
        [ev, se] = await Promise.all(['events', 'sessions'].map((what) => read(what, `${city.id}|${w.from}|${w.to}|`, () => READS[what](conn, city, w))));
      } catch { return nothing(); }
      const written = [ev.generatedAt, se.generatedAt].filter(Boolean).sort()[0];
      return answer(widgetFeed({ region: { ...city, timezone: zoneOf(city) }, events: ev.rows, occurrences: se.rows, now: at, days: daysBetween(t, w.to), generatedAt: written }));
    }
    if (route === 'cities') {
      const sp = url.searchParams.get('sport');
      if (sp != null && !SPORT.test(sp)) return send(400, { error: 'sport is a slug like volleyball' });
      return list('', () => readCities(conn), { rowsOf: (r) => cityRows(r.rows, sp) });
    }

    city = cityOf(url.searchParams.get('city'), allCities());
    if (!city) return send(400, { error: 'city is required: one of the ids /v1 lists' });
    const head = { city: city.id };
    const bySport = (sp) => (rows) => (sp ? rows.filter((x) => x.sport === sp) : rows);
    if (route === 'programs' || route === 'courts') {
      const sp = url.searchParams.get('sport');
      if (sp != null && !SPORT.test(sp)) return send(400, { error: 'sport is a slug like volleyball' });
      if (route === 'programs') return list(`${city.id}|${sp ?? ''}`, () => READS.programs(conn, city, null, sp), { head, fromCopy: bySport(sp) });
      return list(city.id, () => READS.courts(conn, city), { head, rowsOf: (r) => courtRows(r.courts, { sport: sp, today: today(now(), zoneOf(city)), days: allow.days }) });
    }
    if (route === 'places') {
      const kind = url.searchParams.get('kind');
      if (kind != null && !Object.hasOwn(PLACE_KINDS, kind)) return send(400, { error: `kind is one of ${Object.keys(PLACE_KINDS).join(', ')}` });
      return list(city.id, () => READS.places(conn, city), { head, rowsOf: (r) => (kind ? r.rows.filter((x) => x.kind === kind) : r.rows) });
    }
    if (route === 'sources') return list(city.id, () => READS.sources(conn, city), { head });
    const asked = route === 'events' ? url.searchParams.get('ids') : null, ids = asked == null ? null : [...new Set(asked.split(','))].sort();
    if (ids && (ids.length > MAX_IDS || !ids.every((id) => EVENT_ID.test(id)))) return send(400, { error: `ids are up to ${MAX_IDS} event ids, with commas` });
    const w = parseWindow(url.searchParams, { timeZone: zoneOf(city), days: allow.days, now: now(), ...(ids || route === 'event-index' ? { span: allow.days } : {}) });
    if (w.error) return send(400, { error: w.error });
    const size = Math.min(allow.rows, Math.max(1, Number(url.searchParams.get('limit')) || allow.rows));
    const sport = route !== 'events' ? url.searchParams.get('sport') : null;
    if (sport != null && !SPORT.test(sport)) return send(400, { error: 'sport is a slug like volleyball' });

    const view = viewParams(url.searchParams);
    if (view.error) return send(400, { error: view.error });
    const key = `${city.id}|${w.from}|${w.to}|${ids ?? ''}`;
    // The copy holds every day: the rows the queries' own windows would give.
    const inWindow = {
      events: (rows) => rows.filter((e) => e.startDate <= w.to && (e.endDate ?? e.startDate) >= w.from && (!ids || ids.includes(e.id))),
      sessions: (rows) => rows.filter((o) => { const d = occurrenceDate(o); return d >= w.from && d <= w.to && (!sport || o.sport === sport); }),
    };
    const rowsOn = (what) => read(what, key + (what === 'sessions' ? sport ?? '' : ''), () => READS[what](conn, city, w, what === 'sessions' ? sport : ids), inWindow[what]);
    if (route === 'event-index') {
      let found = null;
      if (view.q) try { found = searchIds((await rowsOn('events')).rows, view.q); } catch { return nothing(); }
      return list(city.id, () => READS['event-index'](conn, city), { head: { ...head, from: w.from, to: w.to }, most: INDEX_ROWS, rowsOf: (r) => indexOn(r.rows, w).filter((x) => !found || found.has(x.id)) });
    }

    let rows, generatedAt;
    try {
      if (route === 'days') {
        const [ev, se] = await Promise.all([rowsOn('events'), rowsOn('sessions')]);
        return answer({ city: city.id, from: w.from, to: w.to, days: dayCounts({ events: ev.rows, sessions: se.rows, from: w.from, to: w.to }) });
      }
      ({ rows, generatedAt } = await rowsOn(route));
    } catch { return nothing(); }
    if (route === 'events') rows = eventsView(rows, { from: w.from, to: w.to, ...view });
    const p = page(rows, url.searchParams.get('cursor'), size);
    if (p.error) return send(400, { error: p.error });
    return answer({ city: city.id, from: w.from, to: w.to, generatedAt, total: rows.length, data: p.data, next: p.next });
  };
}

export default createHandler({ reserve: createReserve({ open: () => vercelStore() }), background: afterAnswer });
