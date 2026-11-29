import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BACKOFF_MS, backoffUntil, crawlDelayMs, hostRule, isStrike, noteOutcome, retryAfterMs, statsTable, tally } from '../lib/crawl.js';
import { HostSkipped, endCrawl, get, startCrawl } from '../lib/http.js';
import { withCrawl } from '../lib/crawl-run.js';

const NOW = Date.parse('2026-11-28T22:00:00Z');
const CONFIG = { defaults: { gapMs: 1000, perRun: 5 }, hosts: { 'allevents.in': { gapMs: 2000, perRun: 2 } } };
afterEach(() => endCrawl());

test('hostRule: a host, its parent domain, or the defaults', () => {
  assert.deepEqual(hostRule(CONFIG, 'allevents.in'), { gapMs: 2000, perRun: 2 });
  assert.deepEqual(hostRule(CONFIG, 'www.allevents.in'), { gapMs: 2000, perRun: 2 });
  assert.deepEqual(hostRule(CONFIG, 'example.test'), { gapMs: 1000, perRun: 5 });
  assert.deepEqual(hostRule({}, 'example.test'), { gapMs: 1000, perRun: 150 });
  assert.deepEqual(hostRule(undefined, ''), { gapMs: 1000, perRun: 150 });
});

test('retryAfterMs: seconds or a date, capped at two days; nothing readable is null', () => {
  assert.equal(retryAfterMs('120', NOW), 120000);
  assert.equal(retryAfterMs(new Date(NOW + 3600e3).toUTCString(), NOW), 3600e3);
  assert.equal(retryAfterMs('999999', NOW), 2 * 864e5);
  assert.equal(retryAfterMs(new Date(NOW - 5000).toUTCString(), NOW), 0, 'a date already past: now');
  assert.equal(retryAfterMs('soon', NOW), null);
  assert.equal(retryAfterMs(null, NOW), null);
  assert.equal(retryAfterMs('', NOW), null);
});

test('noteOutcome: 429, 503 and timeouts back off longer each time; any other answer clears it', () => {
  assert.equal(isStrike({ status: 404 }), false);
  assert.equal(isStrike({ status: 500 }), false, 'a broken page is not a request to slow down');
  assert.equal(isStrike({ error: 'The operation was aborted due to timeout' }), true);
  let h = noteOutcome({}, 'a.test', { status: 503 }, NOW);
  assert.deepEqual(h['a.test'], { strikes: 1, notBefore: new Date(NOW + BACKOFF_MS[0]).toISOString(), last: 'HTTP 503' });
  h = noteOutcome(h, 'a.test', { error: 'timeout' }, NOW);
  assert.deepEqual([h['a.test'].strikes, h['a.test'].notBefore, h['a.test'].last], [2, new Date(NOW + BACKOFF_MS[1]).toISOString(), 'timeout']);
  for (let i = 0; i < 4; i++) h = noteOutcome(h, 'a.test', { status: 429 }, NOW);
  assert.equal(h['a.test'].notBefore, new Date(NOW + BACKOFF_MS[3]).toISOString(), 'never longer than a day without a Retry-After');
  assert.equal(noteOutcome({}, 'a.test', { status: 429, retryAfter: '60' }, NOW)['a.test'].notBefore, new Date(NOW + 60e3).toISOString(), 'the host\'s own Retry-After wins');
  assert.deepEqual(noteOutcome(h, 'a.test', { status: 200, ok: true }, NOW), {});
  assert.equal(backoffUntil(h, 'a.test', NOW), h['a.test'].notBefore);
  assert.equal(backoffUntil(h, 'a.test', Date.parse(h['a.test'].notBefore) + 1), null);
  assert.equal(backoffUntil({}, 'b.test', NOW), null);
});

test('crawlDelayMs: the * group\'s Crawl-delay, capped at a minute', () => {
  assert.equal(crawlDelayMs('User-agent: Googlebot\nCrawl-delay: 9\n\nUser-agent: *\nCrawl-delay: 2.5\nDisallow: /x'), 2500);
  assert.equal(crawlDelayMs('User-agent: *\nCrawl-delay: 600'), 60e3);
  assert.equal(crawlDelayMs('User-agent: Bingbot\nCrawl-delay: 5'), 0);
  assert.equal(crawlDelayMs(''), 0);
});

test('tally and statsTable: per host, busiest first, with backoff', () => {
  const s = {};
  tally(s, 'a.test', { status: 200, ok: true, ms: 100 });
  tally(s, 'a.test', { status: 429, ok: false, ms: 300 });
  tally(s, 'a.test', { status: 404, ok: false });
  tally(s, 'a.test', { skipped: true });
  tally(s, 'b.test', { ok: true, ms: 50 });
  assert.deepEqual(s['a.test'], { requests: 3, ok: 1, strikes: 1, failed: 1, skipped: 1, ms: 400 });
  const t = statsTable(s, { 'a.test': { notBefore: new Date(NOW + 1000).toISOString() } }, NOW);
  assert.match(t.split('\n')[2], /^\| a\.test \| 3 \| 1 \| 0 \| 0 \| 1 \| 1 \| 1 \| 133 \| 2026-11-28T22:00:01\.000Z \|$/);
  assert.equal(t.split('\n')[3], '| b.test | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 50 |  |');
  assert.equal(statsTable({}), '');
});

const fakeFetch = (answers) => async (url) => {
  const a = answers[url] ?? { status: 200 };
  if (a.throw) { const e = new Error('The operation was aborted due to timeout'); e.name = 'TimeoutError'; throw e; }
  return { status: a.status, ok: a.status < 400, headers: new Headers(a.headers ?? {}), text: async () => 'body' };
};

test('get in a crawl session: per-run budget, backoff after a 429, skipped while backing off; headers returned', async () => {
  let t = NOW;
  startCrawl({ config: CONFIG, clock: () => t });
  const f = fakeFetch({ 'https://allevents.in/b': { status: 429, headers: { 'retry-after': '600' } }, 'https://slow.test/': { throw: true } });
  const r = await get('https://allevents.in/a', { fetch: f });
  assert.deepEqual([r.status, r.ok, r.text], [200, true, 'body']);
  assert.equal(typeof r.headers, 'object');
  assert.equal((await get('https://allevents.in/b', { fetch: f })).status, 429);
  await assert.rejects(get('https://allevents.in/c', { fetch: f }), (e) => e instanceof HostSkipped && /slow down/.test(e.message), 'backing off for 10 minutes');
  await assert.rejects(get('https://slow.test/', { fetch: f }), /timeout/);
  t += 11 * 60e3;
  await assert.rejects(get('https://allevents.in/d', { fetch: f }), /this run's 2 requests are spent/, 'backoff over, but the budget of 2 is used');
  const { health, stats } = endCrawl();
  assert.deepEqual(Object.keys(health).sort(), ['allevents.in', 'slow.test']);
  assert.deepEqual(stats['allevents.in'], { requests: 2, ok: 1, strikes: 1, failed: 0, skipped: 2, ms: 0 });
  // Without a session, nothing is skipped or counted, as before.
  assert.equal((await get('https://allevents.in/c', { fetch: f })).status, 200);
});

test('withCrawl: saves health and stats (newest run first, 50 kept), says who is backing off, writes the summary; even when the job throws', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'skelly-crawl-'));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const data = join(dir, 'data'); mkdirSync(data);
  writeFileSync(join(dir, 'hosts.json'), JSON.stringify(CONFIG));
  writeFileSync(join(data, 'host-health.json'), JSON.stringify({ 'old.test': { strikes: 1, notBefore: new Date(NOW + 60e3).toISOString(), last: 'HTTP 503' } }));
  writeFileSync(join(data, 'crawl-stats.json'), JSON.stringify({ runs: Array.from({ length: 60 }, (_, i) => ({ job: 'x', at: `${i}`, hosts: {} })) }));
  const logs = [], summary = join(dir, 'summary.md');
  const f = fakeFetch({ 'https://busy.test/': { status: 503 } });
  const out = await withCrawl('events', async () => { await get('https://ok.test/', { fetch: f }); await get('https://busy.test/', { fetch: f }); await get('https://old.test/', { fetch: f }).catch(() => {}); return 'done'; },
    { configPath: join(dir, 'hosts.json'), dataDir: data, summaryFile: summary, clock: () => NOW, log: (l) => logs.push(l) });
  assert.equal(out, 'done');
  const health = JSON.parse(readFileSync(join(data, 'host-health.json'), 'utf8'));
  assert.deepEqual(Object.keys(health).sort(), ['busy.test', 'old.test'], 'old.test is still backing off (it was skipped, not asked)');
  const runs = JSON.parse(readFileSync(join(data, 'crawl-stats.json'), 'utf8')).runs;
  assert.deepEqual([runs.length, runs[0].job, runs[0].hosts['old.test'].skipped, runs[0].hosts['ok.test'].ok], [50, 'events', 1, 1]);
  assert.match(logs[0], /^Backing off: old\.test until .* \(HTTP 503\); busy\.test until 2026-11-28T22:30:00\.000Z \(HTTP 503\)$/);
  assert.match(readFileSync(summary, 'utf8'), /### Requests per site \(events\)[\s\S]*\| busy\.test \| 1 \| 0 \| 0 \| 0 \| 1 \|/);
  await assert.rejects(withCrawl('scrape', async () => { throw new Error('boom'); }, { configPath: join(dir, 'missing.json'), dataDir: join(dir, 'fresh'), summaryFile: null, clock: () => NOW, log: () => {} }), /boom/);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'fresh', 'host-health.json'), 'utf8')), {}, 'written even when the job threw');
});
