// What the site reads besides events, sessions and programs is in /v1 too, and says the same
// (#330): the cities, venues, free courts, open hours, markets, sources and court calendars. The
// published files come from the real jobs' code over every real city's config; real migrations on
// PGlite; no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { wrapPglite, migrate, persistRun } from '../lib/db.js';
import { persistEvents } from '../lib/events.js';
import { persistPrograms } from '../lib/programs-db.js';
import { scheduleParts, eventParts, programParts, courtParts } from '../lib/city-parts.js';
import { persistParts, queryParts, writeParts, courtRows } from '../lib/city-parts-db.js';
import { runScrape, scrapePaths } from '../lib/pipeline.js';
import { loadRegions } from '../lib/regions.js';
import { occurrenceDate } from '../lib/occurrences.js';
import { splitEvents, upcomingIn } from '../lib/events-split.js';
import { sessionCounts } from '../lib/source-lists.js';
import { newApiKey } from '../lib/gate.js';
import { createHandler } from '../api/v1.js';

const NOW = new Date('2026-12-19T18:00:00Z');
const AT = NOW.toISOString();
const regions = loadRegions().map((r) => r.info);
const ids = regions.map((r) => r.id);
const [A, B] = ids;
const quiet = () => {};

/** A database whose handle stays open when a job closes it. */
async function freshDb() {
  const db = wrapPglite(new PGlite());
  await migrate(db, { log: quiet });
  return { ...db, end: async () => {} };
}

/** A scrape of one made-up source per city, with every real city's venues and public courts. */
async function scrape() {
  const dir = mkdtempSync(join(tmpdir(), 'parts-'));
  const base = { title: 'Open play', venue: 'Gym', city: 'Town', surface: 'indoor', type: 'Open play', source: 'https://x.test/', signup: { url: 'https://x.test/', label: 'Join' } };
  const sources = regions.map((r, i) => ({
    id: `src-${r.id}`, name: `Source ${r.id}`, sport: 'volleyball', region: r.id, timezone: r.timezone, cadence: '1h', options: {},
    adapter: { id: 'stub', needsBrowser: false, scrape: async () => {
      if (i === 3) throw new Error('HTTP 503');
      return { sessions: [
        { ...base, id: `${r.id}-dated`, date: '2026-12-21', start: '18:00', end: '20:00' },
        { ...base, id: `${r.id}-off`, date: '2026-12-21', start: '20:00', end: '21:00', canceled: true },
        { ...base, id: `${r.id}-weekly`, days: ['Mon', 'Wed'], start: '19:00', end: '21:00' },
        { ...base, id: `${r.id}-hours`, days: ['Sat'], start: '07:00', end: '18:00' },
      ] };
    } },
  }));
  const paths = scrapePaths({ out: join(dir, 'schedule.json'), feed: join(dir, 'occurrences.json'), watch: join(dir, 'watch.json'), failures: join(dir, 'f.md'), health: join(dir, 'h.json'), changes: join(dir, 'c.md'), changesJson: join(dir, 'c.json') });
  const result = await runScrape({ sources, paths, force: true, now: () => NOW, log: quiet, fetch: async () => { throw new Error('no network'); } });
  return { result, file: (p) => JSON.parse(readFileSync(join(dir, p), 'utf8')) };
}

/** Serve a database's /v1 and read it with a partner key: all(path) is every page's rows, get(path) one answer. */
async function serve(db, run) {
  const { key, hash } = newApiKey();
  await db.query("insert into api_keys (id, hash, prefix, label, plan) values ('key_t', $1, $2, 'test', 'partner')", [hash, key.slice(0, 7)]);
  let at = NOW.getTime();
  const handler = createHandler({ db, env: { GATE_SECRET: 's' }, now: () => new Date(at += 2000), regions, log: quiet }); // 30 calls a minute, under the key's 60
  const server = createServer((req, res) => { req.headers['x-real-ip'] ??= '203.0.113.5'; handler(req, res); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const get = async (path, headers = { 'x-api-key': key }) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/v1/${path}`, { headers }); return { status: r.status, ...(await r.json()) }; };
  const all = async (path) => {
    const out = [];
    for (let cursor = '';;) {
      const r = await get(`${path}${path.includes('?') ? '&' : '?'}limit=25${cursor && `&cursor=${cursor}`}`);
      assert.equal(r.status, 200, `${path}: ${r.error}`);
      out.push(...r.data);
      if (!r.next) return out;
      cursor = r.next;
    }
  };
  try { await run({ get, all }); } finally { server.close(); }
}
const without = (rows, key) => rows.map(({ [key]: _, ...rest }) => rest);
const sorted = (rows) => [...rows].sort((a, b) => a.id.localeCompare(b.id));

const ev = (id, region, extra = {}) => ({ id, category: 'popup', title: id, startDate: '2026-12-20', sourceUrl: `https://x.test/${id}`, source: 'x', region, sourceId: 'instagram', ...extra });
const market = (id, region) => ({ id, name: id, city: 'Town', region, lat: 30, lng: -97 });
const EVENTS = {
  feedVersion: 1, generatedAt: AT, listingsAt: AT,
  events: [ev('a1', A), ev('a2', A, { startDate: '2026-12-01', endDate: '2027-01-02' }), ev('b1', B, { sourceId: 'src-a' })],
  sources: [{ id: 'instagram', ok: true, count: 2 }, { id: 'src-a', ok: true, count: 1 }, { id: 'src-b', ok: false, count: 0, error: 'HTTP 500' }],
  markets: [market('m1', A), market('m2', B)],
};
const EVENTS_CONFIG = { sources: [{ id: 'src-a', name: 'Listings A', region: A }, { id: 'src-b', name: 'Listings B', region: B }] };
const COURTS = {
  fetchedAt: AT, from: '2026-12-19', days: 14,
  venues: [
    { id: 'c1', region: A, calendar: 'https://c1.test', hours: [], facilities: [{ id: 'f1', name: 'Hall', spaces: ['1'], courts: [{ name: '1', days: { '2026-12-20': [['09:00', '10:00']], '2026-12-30': [['09:00', '10:00']] } }] }] },
    { id: 'c2', sport: 'pickleball', region: A, calendar: 'https://c2.test', hours: [], facilities: [], stale: true },
  ],
  errors: [{ venue: 'c2', sport: 'pickleball', calendar: 'https://c2.test', message: 'HTTP 503' }],
};

test("every city: /v1's cities, places and sources say what the site's files say", async () => {
  const { result, file } = await scrape();
  const db = await freshDb();
  const job = { url: 'postgres://x', open: async () => db, log: quiet };
  assert.equal((await persistRun({ ...job, result, parts: scheduleParts(result.cities, result.index), startedAt: NOW, finishedAt: NOW })).ok, true);
  assert.equal((await persistEvents({ ...job, feed: EVENTS, parts: eventParts(EVENTS, { config: EVENTS_CONFIG, regions }) })).ok, true);
  const { summary } = splitEvents(EVENTS);

  await serve(db, async ({ get, all }) => {
    const index = file('index.json');
    assert.deepEqual(without(await all('cities'), 'events'), index.regions, 'the cities, as index.json has them');
    for (const c of await all('cities')) assert.equal(c.events, upcomingIn(summary, c.id, '2026-12-19'), `${c.id}: what's on, as events-summary.json counts it`);
    // The map's bubbles (#330): per sport and day, what each city's file has that isn't canceled.
    const sports = [...new Set(ids.flatMap((id) => file(`regions/${id}/occurrences.json`).occurrences.map((o) => o.sport)))];
    const from = '2026-12-18', to = '2026-12-26'; // yesterday through a week ahead
    let counted = 0;
    for (const sport of sports) for (const c of await all(`cities?sport=${sport}`)) {
      const want = {};
      for (const o of file(`regions/${c.id}/occurrences.json`).occurrences) { const d = occurrenceDate(o); if (o.sport === sport && !o.canceled && d >= from && d <= to) { want[d] = (want[d] ?? 0) + 1; counted++; } }
      assert.deepEqual(c.days, want, `${c.id}: ${sport} by day`);
    }
    assert.ok(counted > 3, 'there was something to count');
    assert.ok((await all('cities')).every((c) => !('days' in c) && !('plays' in c)), 'only when a sport is asked for');
    assert.equal((await get('cities?sport=Not%20a%20sport')).status, 400);
    for (const id of ids) {
      const s = file(`regions/${id}/schedule.json`);
      const places = await all(`places?city=${id}`);
      const of = (kind) => without(places.filter((p) => p.kind === kind), 'kind');
      assert.deepEqual(of('venue'), s.venues, `${id}: venues`);
      assert.deepEqual(of('court'), s.publicCourts?.courts ?? [], `${id}: free public courts`);
      assert.equal((await get(`places?city=${id}`)).courtsNote, s.publicCourts?.note ?? null);
      assert.deepEqual(of('market'), EVENTS.markets.filter((m) => m.region === id), `${id}: markets`);
      const feeding = (await all(`sources?city=${id}`)).filter((x) => x.feeds === 'sessions');
      assert.deepEqual(without(without(feeding, 'feeds'), 'lists'), s.sources, `${id}: sources`);
      assert.deepEqual(feeding.map((x) => x.lists), s.sources.map((x) => sessionCounts(s.sessions.filter((y) => y.sourceId === x.id), '2026-12-19')), `${id}: what each lists this week`);

      // Nothing the Sports tab lists is missing: each session is in /v1/sessions, or is a place's open hours.
      const sessions = await all(`sessions?city=${id}&to=2027-01-16`);
      assert.deepEqual(sorted(sessions), sorted(file(`regions/${id}/occurrences.json`).occurrences), `${id}: sessions`);
      assert.deepEqual([...new Set([...sessions.map((x) => x.session_id), ...of('hours').map((x) => x.id)])].sort(), s.sessions.map((x) => x.id).sort(), `${id}: every session once`);
    }
    assert.ok((await all(`places?city=${A}&kind=venue`)).every((p) => p.kind === 'venue'));
    assert.equal((await get(`places?city=${A}&kind=nope`)).status, 400);
    assert.equal((await get('places')).status, 400, 'a city is required');
  });
});

test("a city's event and program sources: its own, what lists something there, and the ones without a city", async () => {
  const parts = eventParts(EVENTS, { config: EVENTS_CONFIG, regions });
  const of = (region, part) => parts.find((p) => p.region === region && p.part === part).data;
  assert.deepEqual(of(A, 'eventSources').map((s) => s.id), ['instagram', 'src-a']);
  assert.deepEqual(of(B, 'eventSources').map((s) => [s.id, s.name, s.ok]), [['instagram', undefined, true], ['src-a', 'Listings A', true], ['src-b', 'Listings B', false]], 'src-a lists something here');
  assert.equal(of(A, 'eventSources')[0].checkedAt, AT);
  assert.deepEqual(of(ids[2], 'markets'), [], 'a city with none says so, so old ones go');

  const tx = { id: 'x', name: 'X, TX' }, wa = { id: 'w', name: 'W, WA' };
  const feed = { generatedAt: AT, sources: [{ id: 'own', regions: ['x'], ok: true }, { id: 'state', ok: true }, { id: 'none', ok: true }], programs: [{ id: 'p', kind: 'tournament', sport: 'volleyball', region: null, state: 'TX', feed_source: 'state' }] };
  const rows = programParts(feed, { regions: [tx, wa] });
  assert.deepEqual(rows.map((r) => [r.region, r.data.map((s) => s.id)]), [['x', ['own', 'state']], ['w', []]]);
  const db = await freshDb();
  assert.equal((await persistPrograms({ url: 'postgres://x', open: async () => db, feed, parts: rows, log: quiet })).ok, true);
  assert.deepEqual((await queryParts(db, 'x', ['programSources'])).parts.programSources, [{ ...feed.sources[0], lists: { leagues: 0, tournaments: 0 } }, { ...feed.sources[1], lists: { leagues: 0, tournaments: 1, statewide: true } }]);
});

test('/v1/courts: a city\'s calendars by sport, bookings no further ahead than the caller sees', async () => {
  const db = await freshDb();
  const calendars = [{ id: 'c1', region: A }, { id: 'c2', region: A }];
  const rows = courtParts(COURTS, { regions, calendars });
  assert.deepEqual(await persistParts({ url: 'postgres://x', rows, at: AT, open: async () => db, log: quiet }), { ok: true, written: ids.length });
  await serve(db, async ({ get }) => {
    const r = await get(`courts?city=${A}`);
    assert.deepEqual([r.data, r.errors, r.generatedAt], [COURTS.venues, COURTS.errors, AT], 'a partner sees what the file has');
    assert.deepEqual((await get(`courts?city=${A}&sport=volleyball`)).data.map((v) => v.id), ['c1'], 'a calendar with no sport is volleyball, as on the site');
    assert.deepEqual((await get(`courts?city=${B}`)).data, []);
    assert.equal((await get(`courts?city=${A}&sport=No`)).status, 400);
    assert.equal((await get(`courts?city=${A}`, {})).status, 200, 'the same for a caller without a key, inside its limits');
  });
  const week = courtRows(COURTS, { today: '2026-12-19', days: 7 });
  assert.deepEqual(Object.keys(week[0].facilities[0].courts[0].days), ['2026-12-20']);
  assert.deepEqual(courtRows(null, { today: '2026-12-19', days: 7 }), []);
});

test('an older run never replaces a newer one; a write that fails or hangs never holds up its job', async () => {
  const db = await freshDb();
  const row = (data) => [{ region: A, part: 'venues', data }];
  await writeParts(db, row(['new']), '2026-12-19T18:00:00Z');
  assert.equal(await writeParts(db, row(['old']), '2026-12-19T12:00:00Z'), 0);
  assert.deepEqual(await queryParts(db, A, ['venues', 'markets']), { generatedAt: AT, parts: { venues: ['new'] } });
  assert.equal(await writeParts(db, [], AT), 0);

  const logs = [], log = (l) => logs.push(l);
  assert.deepEqual(await persistParts({ rows: [], at: AT }), { skipped: true });
  const down = await persistParts({ url: 'x', rows: row([]), at: AT, log, open: async () => { throw new Error('no route to postgres://u:secret@h/db'); } });
  assert.equal(down.ok, false);
  assert.doesNotMatch(logs.join('\n'), /secret/);
  const hung = await persistParts({ url: 'x', rows: row([]), at: AT, log, timeoutMs: 20, open: () => new Promise(() => {}) });
  assert.match(hung.error, /timed out/);
});

// The guards: a job that publishes one of these files writes the same thing for /v1, and a step
// that writes to the database has its driver. (Dec 19 2026: the courts are built before the deploy
// ran npm ci, so their write would have failed in every deploy, with only a warning in its log.)
test('each job writes its city parts, and only after npm ci', () => {
  for (const [script, part] of [['scrape', 'scheduleParts'], ['load-events', 'eventParts'], ['programs', 'programParts'], ['build-courts', 'courtParts']]) {
    const src = readFileSync(new URL(`../scripts/${script}.mjs`, import.meta.url), 'utf8');
    assert.match(src, new RegExp(`(parts|rows): [^\\n]*${part}\\(`), `scripts/${script}.mjs passes ${part}`);
  }
  const dir = new URL('../.github/workflows/', import.meta.url);
  let seen = 0;
  for (const f of readdirSync(dir).filter((n) => /\.ya?ml$/.test(n))) {
    const y = readFileSync(new URL(f, dir), 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    for (const job of y.split(/^ {2}(?=[\w-]+:\s*$)/m)) {
      const db = job.search(/secrets\.DATABASE_URL/), ci = job.search(/npm ci/);
      if (db < 0) continue;
      seen++;
      assert.ok(ci > 0 && ci < db, `${f}: "npm ci" comes before the first step with DATABASE_URL`);
    }
  }
  assert.ok(seen >= 4);
});
