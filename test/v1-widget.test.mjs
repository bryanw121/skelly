// The home screen widgets read /v1 (#330), not published files: the iPhone app's at the address it was
// built with, the Scriptable script at /v1/widget. Phones asking all day don't keep the database awake.
// Real migrations on PGlite; the script runs here as it does on a phone, with Scriptable's parts stood in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { wrapPglite, migrate, writeRun } from '../lib/db.js';
import { writeEvents } from '../lib/events.js';
import { toOccurrences } from '../lib/occurrences.js';
import { createReserve, KEEP_HOURS } from '../lib/reserve.js';
import { LIMITS, newApiKey } from '../lib/gate.js';
import { widgetFeed } from '../lib/widget.js';
import { createHandler } from '../api/v1.js';
import { memoryStore } from './support/memory-store.mjs';

const NOW = Date.parse('2026-12-20T18:00:00Z'), HOUR = 3_600_000; // noon in Austin
const regions = [
  { id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago', center: [30.27, -97.74], towns: [{ name: 'Plano', center: [33, -96.7] }] },
  { id: 'seattle', name: 'Seattle, WA', timezone: 'America/Los_Angeles', center: [47.6, -122.3] },
];
const ev = (id, over = {}) => ({ id: `evt-${id}`, category: 'popup', kind: 'popup', title: id, region: 'austin', startDate: '2026-12-20', startTime: '17:00', endTime: '20:00', lat: 30.28, lng: -97.74, venue: 'Hall', sourceUrl: `https://x.test/${id}`, description: 'words a widget never shows', ...over });
const EVENTS = [ev('today'), ev('week', { startDate: '2026-12-27' }), ev('far', { startDate: '2027-01-09' }), ev('nopin', { lat: null, lng: null }), ev('north', { region: 'seattle', lat: 47.61, lng: -122.3 })];
const s = (id, over = {}) => ({ id, sourceId: 'gym', sport: 'volleyball', region: 'austin', timezone: 'America/Chicago', title: id, venue: 'Gym', city: 'Town', date: '2026-12-21', start: '19:00', end: '21:00', lat: 30.3, lng: -97.7, signup: { url: 'https://gym.test/join' }, ...over });
const SESSIONS = [s('play'), s('rink', { sport: 'ice_skating' }), s('off', { canceled: true }), s('nowhere', { lat: undefined, lng: undefined }), s('later', { date: '2027-01-05' })];
const occurrences = toOccurrences(SESSIONS, { now: new Date(NOW) });

async function serve({ store = memoryStore() } = {}) {
  const real = wrapPglite(new PGlite()), generatedAt = new Date(NOW - HOUR).toISOString();
  await migrate(real, { log: () => {} });
  await writeRun(real, { schedule: { generatedAt, sources: [{ id: 'gym', name: 'Gym', sport: 'volleyball', region: 'austin', ok: true }], sessions: SESSIONS }, occurrences, health: [], startedAt: generatedAt, finishedAt: generatedAt });
  await writeEvents(real, { events: EVENTS, at: new Date(NOW - 2 * HOUR) });
  const at = { now: NOW, queries: 0, down: false }, pending = [];
  const handler = createHandler({
    db: { ...real, query: (...a) => { at.queries++; return at.down ? Promise.reject(new Error('down')) : real.query(...a); } },
    env: { GATE_SECRET: 's' }, now: () => new Date(at.now), regions, log: () => {}, reserve: createReserve({ open: () => store, log: () => {} }), background: (p) => pending.push(p),
  });
  const get = async (path, headers = {}) => {
    const out = {}, res = { setHeader: (k, v) => { out[k] = v; }, end: (b) => { res.body = b; } };
    await handler({ url: `/v1/${path}`, method: 'GET', headers: { 'x-real-ip': '203.0.113.5', ...headers } }, res);
    return { status: res.statusCode, headers: out, json: JSON.parse(res.body) };
  };
  return { at, db: real, get, saved: async () => { while (pending.length) await pending.shift(); } };
}

test('the widget gets the published file\'s list, from the database and from the copy, at either address', async () => {
  const v = await serve();
  const want = widgetFeed({ region: regions[0], events: EVENTS, occurrences, now: NOW });
  assert.deepEqual([want.events.map((e) => e.id), Object.keys(want.sessions).sort()], [['evt-today', 'evt-week'], ['ice_skating', 'volleyball']], 'something to compare');
  for (const [path, from] of [['widget/austin', undefined], ['widget/austin.json', 'reserve']]) {
    const r = await v.get(path);
    assert.deepEqual([r.status, r.headers['x-skelly-answered-from'], r.headers['cache-control']], [200, from, 'private, no-store']);
    assert.deepEqual(r.json, { ...want, generatedAt: new Date(NOW - 2 * HOUR).toISOString() }, 'as old as its oldest rows');
    await v.saved();
  }
  assert.deepEqual((await v.get('widget/seattle')).json.events.map((e) => e.id), ['evt-north'], 'one city at a time');
});

test('phones asking all day leave the database asleep while the copy is fresh, at the rate of any caller without a token', async () => {
  const v = await serve();
  await v.get('widget/austin');
  await v.saved();
  const asked = v.at.queries;
  for (let h = 1; h < KEEP_HOURS; h++) { v.at.now += HOUR; assert.equal((await v.get('widget/austin')).status, 200); }
  assert.equal(v.at.queries, asked);
  assert.equal((await v.get('widget/austin')).json.events[0].id, 'evt-today', 'on till 8 PM');
  v.at.now += HOUR;
  assert.equal((await v.get('widget/austin')).headers['x-skelly-answered-from'], undefined, 'then it is read again, and the copy with it');
  await v.saved();
  v.at.now += HOUR;
  const statuses = [];
  for (let i = 0; i <= LIMITS.anonymous.minute; i++) statuses.push((await v.get('widget/austin')).status);
  assert.deepEqual(statuses, [...Array(LIMITS.anonymous.minute).fill(200), 429]);

  const { key, hash } = newApiKey();
  await v.db.query("insert into api_keys (id, hash, prefix, label, plan) values ('k', $1, 'sk_', 't', 'free')", [hash]);
  const mine = await v.get('widget/austin', { 'x-api-key': key });
  assert.deepEqual([mine.status, mine.headers['x-skelly-answered-from'], mine.json.events.map((e) => e.id)], [200, undefined, ['evt-today']], "a key's call counts against the key, and sees the days its plan has");

  v.at.now += KEEP_HOURS * HOUR;
  v.at.down = true;
  assert.equal((await v.get('widget/austin')).headers['x-skelly-answered-from'], 'reserve', 'an old copy rather than nothing when the database is down');
});

test('the cities a widget picks the nearest from come without the database; no list for a city that is not one', async () => {
  const v = await serve({ store: null });
  const { status, json } = await v.get('widget');
  assert.deepEqual([status, json], [200, { regions: regions.map(({ id, name, timezone, center }) => ({ id, name, timezone, center })) }]);
  for (const p of ['widget/nowhere', 'widget/AUSTIN', 'widget/austin.txt', 'widget/austin/x']) assert.equal((await v.get(p)).status, 404, p);
  assert.equal(v.at.queries, 0);
  v.at.down = true;
  assert.ok((await v.get('widget/austin')).status >= 500, 'neither the database nor a copy');
});

/** Run the Scriptable script on a stand-in phone. `answer(url)` is { status, json }; returns what it drew and asked for. */
const script = readFileSync(new URL('../widget/scriptable/skelly.js', import.meta.url), 'utf8');
async function phone({ answer, parameter = null, here = null, files = new Map(), now = NOW }) {
  const texts = [], links = [], asked = [];
  const view = () => new Proxy({}, {
    get: (_, k) => (k === 'addText' ? (t) => { texts.push(t); return {}; } : k === 'addImage' ? () => ({}) : k === 'addStack' ? view : () => {}),
    set: (_, k, v) => { if (k === 'url') links.push(v); return true; },
  });
  class Req {
    constructor(url) { this.url = url; }
    async loadJSON() { asked.push(this.url); const r = answer(this.url); if (!r) throw new Error('offline'); this.response = { statusCode: r.status }; return r.json; }
    async loadImage() { asked.push(this.url); return {}; }
  }
  class FixedDate extends Date { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } }
  const parts = {
    args: { widgetParameter: parameter }, config: { runsInWidget: true, widgetFamily: 'large' }, Request: Req, Date: FixedDate, ListWidget: function ListWidget() { return view(); },
    Color: Object.assign(class {}, { dynamic: () => ({}) }), Size: class {}, Font: new Proxy({}, { get: () => () => ({}) }), SFSymbol: { named: () => ({}) }, Script: { setWidget() {}, complete() {} },
    Location: { setAccuracyToKilometer() {}, current: async () => { if (!here) throw new Error('not allowed'); return { latitude: here[0], longitude: here[1] }; } },
    FileManager: { local: () => ({ cacheDirectory: () => '', joinPath: (a, b) => b, writeString: (p, t) => files.set(p, t), readString: (p) => files.get(p), fileExists: (p) => files.has(p) }) },
  };
  const Run = Object.getPrototypeOf(async () => {}).constructor;
  await new Run(...Object.keys(parts), script)(...Object.values(parts));
  return { texts, links, asked, files };
}

test('the Scriptable widget: the nearest city from /v1, its events, and the last copy when it is told to wait or offline', async () => {
  const v = await serve(), answers = {};
  for (const p of ['widget', 'widget/austin', 'widget/seattle']) answers[`https://skellyevents.com/v1/${p}`] = await v.get(p);
  const answer = (url) => answers[url];
  const near = await phone({ answer, here: [47.5, -122.2] });
  assert.deepEqual(near.asked, ['https://skellyevents.com/v1/widget', 'https://skellyevents.com/v1/widget/seattle'], 'a city nobody wrote into the script, and no location in the address');
  assert.ok(near.texts.includes('north'));
  const named = await phone({ answer, parameter: 'volleyball, austin' });
  assert.deepEqual([named.texts[0], named.texts[1], named.links], ['VOLLEYBALL NEAR YOU', 'Austin', ['https://gym.test/join']]);
  for (const [what, later] of [['told to wait', () => ({ status: 429, json: { error: 'Too many requests.' } })], ['offline', () => null]]) {
    const again = await phone({ answer: later, parameter: 'austin', files: (await phone({ answer, parameter: 'austin' })).files });
    assert.ok(again.texts.includes('today'), `${what}: the last copy`);
    assert.ok((await phone({ answer: later })).texts.some((t) => /Couldn't load Skelly/.test(t)), `${what}, nothing kept: says so`);
  }
});

test('no widget reads the published files where they are published', () => {
  for (const f of ['widget/scriptable/skelly.js', 'ios/App/SkellyWidget/SkellyWidget.swift', 'ios/App/SkellyWidget/Feed.swift']) assert.doesNotMatch(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /github\.io/, f);
});
