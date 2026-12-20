// City parts in Skelly's database (db/migrations/0009_city_parts.sql, #330): writing what
// lib/city-parts.js makes, and reading it for /v1/cities, /v1/places, /v1/sources and /v1/courts.
import { addDays } from './time.js';

const json = (v) => JSON.stringify(v);
const iso = (v) => new Date(v).toISOString();

/** Write parts from a run at `at`; a part a newer run wrote stays. */
export async function writeParts(db, rows, at) {
  if (!rows.length) return 0;
  const done = await db.query(
    `insert into city_parts (region, part, data, generated_at)
     select r.region, r.part, r.data, $2::text::timestamptz from jsonb_to_recordset($1::text::jsonb) as r(region text, part text, data jsonb)
     on conflict (region, part) do update set data = excluded.data, generated_at = excluded.generated_at
     where city_parts.generated_at <= excluded.generated_at returning part`,
    [json(rows), iso(at)],
  );
  return done.length;
}

/**
 * scripts/build-courts.mjs's hook: write when DATABASE_URL is set. Never throws and never waits
 * long: it runs inside the site's deploy, which goes out either way.
 */
export async function persistParts({ url, rows, at, open, log = console.log, timeoutMs = 20000 }) {
  if (!url) return { skipped: true };
  let db, timer;
  try {
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs / 1000}s`)), timeoutMs); });
    const written = await Promise.race([(async () => { db = await open(url); return writeParts(db, rows, at); })(), late]);
    log(`db    ${written} city parts`);
    return { ok: true, written };
  } catch (e) {
    const error = String(e?.message ?? e).replace(/postgres(ql)?:\/\/\S+/g, '<url>');
    log(`::warning::city parts: database write failed: ${error}`);
    return { ok: false, error };
  } finally { clearTimeout(timer); await Promise.resolve(db?.end?.()).catch(() => {}); }
}

/** A city's parts: { generatedAt, parts: { [part]: data } }. generatedAt is the oldest one's (null: none written yet). */
export async function queryParts(db, region, names) {
  const rows = await db.query(
    'select part, data, generated_at from city_parts where region = $1::text and part in (select jsonb_array_elements_text($2::text::jsonb))',
    [region, json(names)],
  );
  const times = rows.map((r) => iso(r.generated_at)).sort();
  return { generatedAt: times[0] ?? null, parts: Object.fromEntries(rows.map((r) => [r.part, r.data])) };
}

/**
 * Every city with its counts, as data/index.json has them, plus `events`: how many are on or after
 * today there (the published events-summary.json), and `plays`: per sport, how many dated sessions are
 * on (not canceled) on each day from yesterday through a week ahead. A city whose clock is a day behind
 * or ahead of the viewer's still has every day of their week. `cities` are region.json's, `today` gives a city's date.
 */
export async function queryCities(db, cities, today) {
  const dates = json(cities.map((c) => ({ id: c.id, today: today(c) })));
  const counts = await db.query("select region, data, generated_at from city_parts where part = 'counts'");
  const events = await db.query(
    `select c.id, count(e.id)::int as n from jsonb_to_recordset($1::text::jsonb) as c(id text, today date)
     left join events e on e.removed_at is null and e.data->>'region' = c.id and coalesce(e.end_date, e.start_date) >= c.today group by c.id`,
    [dates],
  );
  // The starts_at range (a day of slack each side covers any time zone) lets the index work, as in queryOccurrences.
  const sessions = await db.query(
    `select o.region, o.sport, o.local_date::text as day, count(*)::int as n from jsonb_to_recordset($1::text::jsonb) as c(id text, today date)
     join occurrences o on o.region = c.id and o.local_date between c.today - 1 and c.today + 7
       and o.starts_at >= c.today - interval '2 days' and o.starts_at < c.today + interval '9 days'
     where not o.canceled group by 1, 2, 3 order by 1, 2, 3`,
    [dates],
  );
  const plays = {};
  for (const { region, sport, day, n } of sessions) ((plays[region] ??= {})[sport] ??= {})[day] = n;
  const of = new Map(counts.map((r) => [r.region, r.data])), on = new Map(events.map((r) => [r.id, r.n]));
  return {
    generatedAt: counts.map((r) => iso(r.generated_at)).sort()[0] ?? null,
    rows: cities.map((c) => ({
      id: c.id, name: c.name, timezone: c.timezone, center: c.center, ...(c.stateName ? { stateName: c.stateName } : {}), ...(c.towns?.length ? { towns: c.towns } : {}),
      sports: [], sessions: 0, venues: 0, ...of.get(c.id), events: on.get(c.id) ?? 0, plays: plays[c.id] ?? {},
    })),
  };
}

/** /v1/cities: with a sport, each city's `days` (how many sessions of it are on, by date); without one, no days. */
export const cityRows = (rows, sport) => rows.map(({ plays, ...c }) => (sport && plays ? { ...c, days: plays[sport] ?? {} } : c));

// --- what the routes answer: one list each, so it pages like every other ---------------------

export const PLACE_KINDS = { venue: 'venues', court: 'publicCourts', hours: 'openHours', market: 'markets' };
/** /v1/places: each row says its `kind`. 'hours' are whole-day or untimed sessions, which /v1/sessions leaves out. */
export const placeRows = (parts) => Object.entries(PLACE_KINDS).flatMap(([kind, part]) => ((kind === 'court' ? parts[part]?.courts : parts[part]) ?? []).map((x) => ({ ...x, kind })));

export const SOURCE_PARTS = { sessions: 'sessionSources', events: 'eventSources', programs: 'programSources' };
/** /v1/sources: each row says which list it feeds. */
export const sourceRows = (parts) => Object.entries(SOURCE_PARTS).flatMap(([feeds, part]) => (parts[part] ?? []).map((s) => ({ ...s, feeds })));

/** /v1/courts: calendars for a sport, bookings from the first day through `days` days from `today`. */
export function courtRows(courts, { sport = null, today, days }) {
  const last = addDays(today, days - 1);
  const seen = (byDay) => Object.fromEntries(Object.entries(byDay).filter(([d]) => d <= last));
  return (courts?.venues ?? []).filter((v) => !sport || (v.sport ?? 'volleyball') === sport)
    .map((v) => ({ ...v, facilities: v.facilities.map((f) => ({ ...f, courts: f.courts.map((c) => ({ ...c, days: seen(c.days) })) })) }));
}
