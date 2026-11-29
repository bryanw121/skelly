// #231: listing pages read when due, with "has it changed?" requests, answered from the kept copy otherwise.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { afterRead, conditionalHeaders, isDue, pack, prunePages, revisitHours, unpack, START_H } from '../lib/revisit.js';
import { endCrawl, get, startCrawl } from '../lib/http.js';

const NOW = Date.parse('2026-11-29T18:00:00Z');
const H = 3600e3;
const RULE = { revisitH: [2, 12] };
afterEach(() => endCrawl());

test('afterRead: new pages start at 4 h; a change comes back sooner, three same answers later, within the host\'s bounds', () => {
  let e = afterRead(null, { status: 200, text: 'a', headers: { etag: '"1"' } }, { rule: RULE, now: NOW });
  assert.equal(e.intervalH, START_H);
  assert.equal(e.etag, '"1"');
  assert.equal(unpack(e.body), 'a');
  e = afterRead(e, { status: 200, text: 'b' }, { rule: RULE, now: NOW });
  assert.equal(e.intervalH, 2.8, 'changed: x0.7');
  e = afterRead(e, { status: 200, text: 'c' }, { rule: RULE, now: NOW });
  assert.equal(e.intervalH, 2, 'never under the minimum');
  for (let i = 0; i < 2; i++) e = afterRead(e, { status: 304 }, { rule: RULE, now: NOW });
  assert.equal(e.intervalH, 2);
  e = afterRead(e, { status: 200, text: 'c' }, { rule: RULE, now: NOW });
  assert.equal(e.intervalH, 3, 'the same three times: x1.5');
  assert.equal(unpack(e.body), 'c');
  for (let i = 0; i < 30; i++) e = afterRead(e, { status: 304 }, { rule: RULE, now: NOW });
  assert.equal(e.intervalH, 12, 'never over the maximum');
  assert.equal(e.nextDue, new Date(NOW + 12 * H).toISOString());
  assert.deepEqual(revisitHours({}), [2, 24]);
  assert.deepEqual(conditionalHeaders({ etag: 'x', lastModified: 'y' }), { 'if-none-match': 'x', 'if-modified-since': 'y' });
  assert.equal(afterRead(null, { status: 200, text: 'x'.repeat(2_000_001) }, { rule: RULE, now: NOW }), null, 'too big to keep');
});

test('isDue and prunePages', () => {
  assert.equal(isDue(null, NOW), true);
  assert.equal(isDue({ body: pack('a'), nextDue: new Date(NOW + 1).toISOString() }, NOW), false);
  assert.equal(isDue({ body: pack('a'), nextDue: new Date(NOW).toISOString() }, NOW), true);
  const pages = { old: { usedAt: new Date(NOW - 15 * 864e5).toISOString() }, recent: { usedAt: new Date(NOW - 864e5).toISOString() } };
  assert.deepEqual(Object.keys(prunePages(pages, NOW)), ['recent']);
});

test('get with revisit in a session: kept copy until due, then a conditional request; a 304 is the kept page', async () => {
  let t = NOW;
  const calls = [];
  const fetch = async (url, opts) => {
    calls.push({ url, ...opts.headers });
    if (opts.headers['if-none-match'] === '"v1"') return { status: 304, ok: false, headers: new Headers(), text: async () => '' };
    return { status: 200, ok: true, headers: new Headers({ etag: '"v1"' }), text: async () => 'page v1' };
  };
  startCrawl({ config: { hosts: { 'list.test': { revisitH: [2, 12] } } }, clock: () => t });
  const url = 'https://list.test/austin';
  assert.equal((await get(url, { fetch, revisit: true })).text, 'page v1');
  t += H;
  const kept = await get(url, { fetch, revisit: true });
  assert.deepEqual([kept.text, kept.cached], ['page v1', true]);
  assert.equal(calls.length, 1, 'not due: no request');
  t += 4 * H;
  const again = await get(url, { fetch, revisit: true });
  assert.deepEqual([again.status, again.text, again.notModified], [200, 'page v1', true]);
  assert.equal(calls[1]['if-none-match'], '"v1"');
  const { stats, pages } = endCrawl();
  assert.deepEqual([stats['list.test'].requests, stats['list.test'].cached, stats['list.test'].unchanged], [2, 1, 1]);
  assert.ok(pages[url].body);
  // Without revisit (any other reader), nothing is kept.
  startCrawl({ clock: () => t });
  await get('https://other.test/x', { fetch });
  assert.deepEqual(endCrawl().pages, {});
});

test('a host\'s robots.txt Crawl-delay is read once a day and spaces its requests', async () => {
  process.env.SCHELAGG_HOST_GAP_MS = '1';
  try {
    const seen = [];
    const fetch = async (url) => { seen.push([url, Date.now()]); return { status: 200, ok: true, headers: new Headers(), text: async () => (url.endsWith('/robots.txt') ? 'User-agent: *\nCrawl-delay: 0.2\n' : 'x') }; };
    startCrawl({ robots: { 'fresh.test': { delayMs: 0, at: new Date().toISOString() } } });
    await get('https://slow-site.test/a', { fetch });
    await get('https://slow-site.test/b', { fetch });
    await get('https://fresh.test/a', { fetch });
    const { robots } = endCrawl();
    assert.equal(robots['slow-site.test'].delayMs, 200);
    assert.deepEqual(seen.map(([u]) => u), ['https://slow-site.test/robots.txt', 'https://slow-site.test/a', 'https://slow-site.test/b', 'https://fresh.test/a'], 'robots.txt once; fresh.test read today already');
    assert.ok(seen[2][1] - seen[1][1] >= 190, `the Crawl-delay spaced them (${seen[2][1] - seen[1][1]} ms)`);
  } finally { delete process.env.SCHELAGG_HOST_GAP_MS; }
});
