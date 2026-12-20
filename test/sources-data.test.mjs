// What the sources page reads (web/sources-data.ts, #330): /v1 and the published files give a city the
// same page, what each source lists is counted one way (lib/source-lists.js), and the files stand in
// when /v1 is slow, refuses or hasn't been written yet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scheduleParts, eventParts, programParts, courtParts } from '../lib/city-parts.js';
import { courtRows, placeRows, sourceRows } from '../lib/city-parts-db.js';
import { splitEvents } from '../lib/events-split.js';
import { sessionCounts } from '../lib/source-lists.js';
import { loadSources } from '../web/sources-data.ts';
import { render } from '../web/sources.ts';

const AT = '2026-12-20T12:00:00.000Z', NOW = Date.parse('2026-12-20T13:00:00Z');
const regions = [{ id: 'xville', name: 'Xville, TX', timezone: 'America/Chicago' }, { id: 'yburg', name: 'Yburg, WA', timezone: 'America/Los_Angeles' }];
const INDEX = { generatedAt: AT, regions };
const session = (id, sourceId, more) => ({ id, sourceId, sport: 'volleyball', title: id, venue: 'Gym', start: '18:00', end: '20:00', ...more });
const schedule = (region, sources, sessions, venues = []) => ({ generatedAt: AT, region, sources, sessions, venues });
const CITIES = {
  xville: schedule(regions[0], [{ id: 'gym', name: 'Gym', ok: true, checkedAt: AT, site: 'https://gym.test/' }, { id: 'club', name: 'Club', sport: 'pickleball', ok: false, error: 'HTTP 500', failingSince: AT }],
    [session('a', 'gym', { date: '2026-12-21' }), session('b', 'gym', { date: '2027-01-10' }), session('c', 'gym', { days: ['Mon'] }), session('d', 'club', { date: '2026-12-22' })],
    [{ id: 'v1', name: 'Paddle Club', bookingLink: { sport: 'pickleball', url: 'https://p.test/book' } }, { id: 'v2', name: 'Hall', bookingLink: { sport: 'volleyball', url: 'https://h.test/' } }]),
  yburg: schedule(regions[1], [{ id: 'ygym', name: 'Y Gym', ok: true, checkedAt: AT }], []),
};
const event = (id, region, sourceId) => ({ id, title: id, category: 'popup', region, sourceId, startDate: '2026-12-21', sourceUrl: 'https://e.test', source: 'e' });
const EVENTS = { feedVersion: 1, generatedAt: AT, listingsAt: AT, events: [event('e1', 'xville', 'list-xville'), event('e2', 'xville', 'instagram'), event('e3', 'yburg', 'instagram')],
  sources: [{ id: 'list-xville', ok: true, count: 1 }, { id: 'instagram', ok: true, count: 2 }, { id: 'list-yburg', ok: true, count: 0, emptyRuns: 4 }], markets: [] };
const program = (id, feed_source, kind, region, state = 'TX') => ({ id, feed_source, kind, region, state, sport: 'volleyball', title: id });
const PROGRAMS = { generatedAt: AT, sources: [{ id: 'league', name: 'League', ok: true, checkedAt: AT, regions: ['xville'] }, { id: 'state', name: 'Statewide', ok: true, checkedAt: AT }, { id: 'idle', name: 'Idle', ok: true, checkedAt: AT }],
  programs: [program('p1', 'league', 'league', 'xville'), program('p2', 'state', 'tournament', null)] };
const COURTS = { fetchedAt: AT, from: '2026-12-20', days: 14, errors: [{ venue: 'hall', sport: 'volleyball', calendar: 'https://hall.test', message: 'HTTP 503' }],
  venues: [{ id: 'hall', region: 'xville', calendar: 'https://hall.test', hours: [], stale: true, facilities: [{ id: 'f1', venueId: 'v2', name: 'Hall', courts: [{ name: '1', days: {} }] }] }, { id: 'yc', region: 'yburg', calendar: 'https://yc.test', hours: [], facilities: [{ id: 'f2', name: 'Y Courts', courts: [{ name: '1', days: {} }, { name: '2', days: {} }] }] }] };

const files = { 'data/index.json': INDEX, 'data/programs.json': PROGRAMS, 'data/courts.json': COURTS };
for (const { id } of regions) Object.assign(files, { [`data/regions/${id}/schedule.json`]: CITIES[id], [`data/regions/${id}/events.json`]: splitEvents(EVENTS).files[id] });
const getJson = (asked = []) => async (path) => { asked.push(path); if (!files[path]) throw new Error(`${path}: HTTP 404`); return files[path]; };

// /v1 as its jobs write it (lib/city-parts.js) and its routes answer it (api/v1.js, test/city-parts.test.mjs).
const written = [...scheduleParts(Object.values(CITIES), { regions: [] }), ...eventParts(EVENTS, { config: { sources: regions.map((r) => ({ id: `list-${r.id}`, region: r.id })) }, regions }),
  ...programParts(PROGRAMS, { regions }), ...courtParts(COURTS, { regions, calendars: [{ id: 'hall', region: 'xville' }, { id: 'yc', region: 'yburg' }] })];
function v1({ asked = [], parts = written, at = AT, wait = 0 } = {}) {
  return { whole: async (path) => {
    asked.push(path);
    await new Promise((r) => setTimeout(r, wait));
    const [route, query] = path.split('?'), q = new URLSearchParams(query), of = Object.fromEntries(parts.filter((p) => p.region === q.get('city')).map((p) => [p.part, p.data]));
    const answer = (rows, errors) => ({ head: { generatedAt: at, errors }, rows: structuredClone(rows) });
    if (route === 'cities') return answer(regions);
    if (route === 'sources') return answer(sourceRows(of));
    if (route === 'places') return answer(placeRows(of).filter((x) => x.kind === q.get('kind')));
    return answer(courtRows(of.courts, { today: '2026-12-20', days: 120 }), of.courts.errors);
  } };
}
const page = async (ctx, id) => render(await loadSources(ctx, id), { sport: 'volleyball', now: NOW });

test('every city says the same from /v1 as from the published files, and /v1 alone is asked', async () => {
  for (const { id } of regions) {
    const asked = [], read = [];
    const fresh = await page({ v1: v1({ asked }), getJson: getJson(read) }, id);
    assert.equal(fresh, await page({ v1: null, getJson: getJson() }, id), id);
    assert.deepEqual([asked, read], [['cities', `sources?city=${id}`, `places?city=${id}&kind=venue`, `courts?city=${id}`], []]);
    assert.match(fresh, /live booking/, `${id}: its court calendars`);
  }
  const x = await page({ v1: v1(), getJson: getJson() }, 'xville');
  assert.match(x, /data-source="gym"[^]*?1 session this week · 1 weekly time slot/);
  assert.match(x, /data-source="state"[^]*?1 tournament across the state/);
  assert.doesNotMatch(x, /data-source="(idle|list-yburg)"/);
  assert.doesNotMatch(await page({ v1: v1(), getJson: getJson() }, 'yburg'), /data-source="state"/, "another state's tournaments");
  assert.equal((await loadSources({ v1: v1(), getJson: getJson() }, 'nowhere')).region.id, 'xville', 'a city that is not covered: the first');
});

test('the files stand in when /v1 refuses, is slow, or has not been written yet', async () => {
  const want = await page({ v1: null, getJson: getJson() }, 'xville');
  const unlisted = written.map((p) => (Array.isArray(p.data) && /Sources$/.test(p.part) ? { ...p, data: p.data.map(({ lists, ...s }) => s) } : p));
  for (const [why, ctx] of Object.entries({ refuses: { v1: { whole: async () => { throw new Error('HTTP 429'); } } }, slow: { v1: v1({ wait: 60 }), slowMs: 5 }, 'a new city': { v1: v1({ at: null }) }, 'rows from before `lists`': { v1: v1({ parts: unlisted }) } })) {
    const read = [];
    assert.equal(await page({ ...ctx, getJson: getJson(read) }, 'xville'), want, why);
    assert.ok(read.length, why);
  }
  await assert.rejects(loadSources({ v1: { whole: async () => { throw new Error('down'); } }, getJson: async () => { throw new Error('data/index.json: HTTP 404'); } }, null), /index\.json: HTTP 404/);
  // Slow, and no files: what /v1 says when it comes.
  assert.equal((await loadSources({ v1: v1({ wait: 20 }), slowMs: 1, getJson: async () => { throw new Error('gone'); } }, 'yburg')).region.id, 'yburg');
});

test('what a source lists: the week from a day, and the slots that repeat in it', () => {
  const s = [{ date: '2026-11-15' }, { date: '2026-11-21' }, { date: '2026-11-22' }, { date: '2026-11-14' }, { days: ['Mon'] }, { days: ['Sat'], validUntil: '2026-11-01' }, { days: ['Sat'], startsOn: '2026-12-01' }, { days: [] }];
  assert.deepEqual(sessionCounts(s, '2026-11-15'), { sessions: 2, weekly: 1 });
});
