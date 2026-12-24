// A city's page carries its next events (lib/city-page.js, api/city.js). Until Dec 23 2026 every city's
// address answered with the same empty app: Google read all four and listed none.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PAGE_EVENTS, nextEvents, withEvents } from '../lib/city-page.js';
import { cityPage, seoCities } from '../lib/seo.js';
import { createReserve } from '../lib/reserve.js';
import { createHandler } from '../api/city.js';
import { repoPath } from '../lib/paths.js';
import { memoryStore } from './support/memory-store.mjs';

const NOW = new Date('2026-12-24T00:30:00Z'), timeZone = 'America/Chicago'; // Wed, Dec 23, 6:30 PM in Austin
const ev = (id, over = {}) => ({ id: `evt-${id}`, title: id, venue: 'Hall, 1 Main St', startDate: '2026-12-24', sourceUrl: 'https://x.test/secret', description: 'secret words', price: '$secret', lat: 30.123, lng: -97.7, account: 'secret', ...over });
const names = (rows, o = {}) => nextEvents(rows, { now: NOW, timeZone, ...o }).map((e) => e.title);
const cities = seoCities(), austin = cities.find((c) => c.id === 'austin');
const built = cityPage(readFileSync(repoPath('web/index.html'), 'utf8'), austin, cities);

test('soonest first, each on its next day; what is over is left out', () => {
  assert.deepEqual(names([ev('tomorrow'), ev('night', { startDate: '2026-12-23', startTime: '21:00', endTime: '02:00' }), ev('on', { startDate: '2026-12-01', endDate: '2027-01-03' }),
    ev('over', { startDate: '2026-12-23', startTime: '10:00', endTime: '18:00' }), ev('past', { startDate: '2026-12-20' }), ev('some days', { startDate: '2026-12-01', endDate: '2026-12-26', dates: ['2026-12-01', '2026-12-26'] }), ev('', { title: '' })]),
  ['night', 'on', 'tomorrow', 'some days']);
  assert.deepEqual(nextEvents([ev('x', { startTime: '9:30', endTime: '12:00' })], { now: NOW, timeZone })[0], { id: 'evt-x', title: 'x', venue: 'Hall', day: '2026-12-24', hours: '9:30 AM–12 PM' });
});

test(`at most ${PAGE_EVENTS} events leave this way, and only their name, day, hours and venue`, () => {
  assert.equal(PAGE_EVENTS, 20, 'more is a decision: data leaves through /v1 (CLAUDE.md)');
  const html = withEvents(built, nextEvents(Array.from({ length: 90 }, (_, i) => ev(`e${i}`)), { now: NOW, timeZone }), 'austin');
  assert.equal(html.match(/class="hm-row"/g).length, 20);
  assert.doesNotMatch(html, /secret|30\.123|Main St/);
});

test('the page shows them at once: the Events panel is open, Sports steps aside, and names are escaped', () => {
  const html = withEvents(built, nextEvents([ev('<b>Pop & up</b>')], { now: NOW, timeZone }), 'austin');
  assert.match(html, /<div id="eventsPanel">\s*<div id="events"><div data-served>/);
  assert.match(html, /<h2 class="hm-day">Thu, Dec 24<\/h2>/);
  assert.ok(html.includes('&lt;b&gt;Pop &amp; up&lt;/b&gt;') && html.includes('href="/?view=events&amp;region=austin&amp;event=evt-'));
  for (const id of ['sessionsPanel', 'glance', 'courtsCard', 'sessionFreshness']) assert.match(html, new RegExp(`id="${id}" hidden`), id);
  assert.equal(withEvents(built, [], 'austin'), built, 'no events: as built');
});

async function serve({ copy = [ev('Night market')], page } = {}) {
  const store = memoryStore(), reserve = createReserve({ open: () => store, log: () => {} });
  if (copy) await reserve.keep('austin', NOW.getTime(), async () => ({ events: { rows: copy } }));
  const handler = createHandler({ reserve: createReserve({ open: () => store, log: () => {} }), now: () => NOW, page: page ?? (async () => built), log: () => {} });
  return async (city, method = 'GET') => { const h = {}, res = { setHeader: (k, v) => { h[k] = v; }, end: (b) => { res.body = b; } }; await handler({ url: `/api/city?city=${city}`, method, headers: {} }, res); return { status: res.statusCode, h, body: res.body }; };
}

test('GET /austin: the page with its events, kept at the edge; without a copy, as built and asked again soon', async () => {
  const on = await (await serve())('austin');
  assert.ok(on.status === 200 && on.body.includes('Night market') && /s-maxage=1800/.test(on.h['cache-control']));
  const none = await (await serve({ copy: null }))('austin');
  assert.ok(none.status === 200 && none.body === built && /s-maxage=300/.test(none.h['cache-control']));
  assert.equal((await (await serve())('austin', 'HEAD')).body, '');
});

test('a page that is not there still opens the city; other names go to their one address or say not found', async () => {
  const lost = await (await serve({ page: async () => { throw new Error('ENOENT'); } }))('austin');
  assert.deepEqual([lost.status, lost.h.location], [302, '/?region=austin&view=events']);
  const get = await serve();
  assert.deepEqual([(await get('sources')).status, (await get('sources')).h.location], [308, '/sources.html']);
  for (const id of ['nowhere', '../package', 'usage']) assert.equal((await get(id)).status, 404, id);
  assert.equal((await get('austin', 'POST')).status, 405);
});
