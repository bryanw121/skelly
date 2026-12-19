// #464 (Dec 19 2026): the Events step was ended at 10 minutes in 14 of 49 reads, after Instagram and
// before the feed was written: every listing, every post and Meta's allowance for the hour were lost,
// the accounts were already marked as read, and the run stayed green. The next run then found the
// allowance spent, read 15 accounts, and was reported as "Sources went quiet". The job now knows its
// time: it stops asking, saves what it has, and a short read isn't compared with a whole one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EVENTS_STOP_MS, IG_STOP_MS, runEventsJob } from '../lib/events-job.js';
import { checkSoon } from '../lib/hedging.js';
import { dueAccounts, IG_REREAD_MS, pickAccounts } from '../lib/instagram.js';
import { nextYield, quietSources, QUIET_NEW_H } from '../lib/quiet.js';

const MIN = 60e3, H = 3600e3;
const NOW = Date.parse('2026-12-05T18:00:00Z');
const REGIONS = [{ id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago', center: [30.27, -97.74], radiusKm: 60 }];
const handles = Array.from({ length: 25 }, (_, i) => `org${String(i).padStart(2, '0')}`);

/** A job whose every Instagram answer takes `igMin` minutes and every event page `pageMin`, on a fake clock. */
function slowJob({ igMin = 0, pageMin = 0, previous = { events: [] }, dataDir = mkdtempSync(join(tmpdir(), 'events-time-')) } = {}) {
  let t = 0;
  const asked = [], pages = [];
  if (!existsSync(join(dataDir, 'events.json'))) { mkdirSync(dataDir, { recursive: true }); writeFileSync(join(dataDir, 'events.json'), JSON.stringify(previous)); }
  const get = async (url) => {
    if (url.includes('graph.facebook.com')) {
      t += igMin * MIN;
      const h = decodeURIComponent(url).match(/username\(([^)]+)\)/)[1];
      asked.push(h);
      const n = Number(h.slice(3));
      return { ok: true, status: 200, text: JSON.stringify({ business_discovery: { name: h, media: { data: [{ caption: `Holiday Market ${h}\nDec ${6 + n} at Hall ${h}`, permalink: `https://www.instagram.com/p/${h}/`, timestamp: '2026-12-04T18:00:00+0000' }] } } }) };
    }
    if (url.endsWith('/robots.txt')) return { ok: false, status: 404, text: '' };
    if (url.startsWith('https://soon.test/')) { t += pageMin * MIN; pages.push(url); return { ok: true, status: 200, text: '' }; }
    return { ok: true, status: 200, text: '<html></html>' };
  };
  const fetch = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ elements: [] }) });
  const run = (now = NOW) => runEventsJob({
    log: () => {}, regions: REGIONS, config: { sources: [{ id: 'soon', name: 'Soon', region: 'austin', urls: ['https://soon.test/list'] }] }, checked: [],
    env: { IG_ACCESS_TOKEN: 't' }, igConfig: () => ({ igUserId: '1', region: 'austin', city: 'Austin', accounts: handles.map((handle) => ({ handle })) }),
    get, fetch, now, dataDir, failuresDir: join(dataDir, 'failures'), clock: () => t,
  });
  const file = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf8'));
  return { run, asked, pages, file, dataDir, elapsed: () => t };
}

test('a slow Instagram: the job stops asking, saves the feed, and the rest are first next run', async () => {
  const job = slowJob({ igMin: 1 });
  await job.run();
  const first = [...job.asked];
  assert.ok(first.length >= 5 && first.length < handles.length, `${first.length} asked`);
  assert.ok(job.elapsed() <= IG_STOP_MS + MIN);
  const ig = job.file('events-sources.json').sources.find((s) => s.id === 'instagram');
  assert.deepEqual([ig.ok, ig.partial, ig.count], [true, true, first.length]);
  assert.match(ig.error, /out of time/);
  assert.equal(job.file('events.json').events.filter((e) => e.sourceId === 'instagram').length, first.length, 'every post read is in the feed');
  assert.deepEqual(Object.keys(job.file('instagram-reads.json')).sort(), [...first].sort(), 'only accounts whose posts were saved count as read');

  const next = slowJob({ igMin: 1, dataDir: job.dataDir });
  await next.run(NOW + 4 * H);
  assert.deepEqual(next.asked.slice(0, 5).filter((h) => first.includes(h)), [], 'the ones left over come first');
});

test('slow event pages: the check stops in time, the soonest first, and the feed is saved', async () => {
  const names = ['Apple', 'Bread', 'Cider', 'Dance', 'Elves', 'Flute', 'Grape', 'Honey', 'Icing', 'Juice', 'Kites', 'Lemon', 'Mango', 'Nacho', 'Olive', 'Piano', 'Quilt', 'Robot'];
  const events = names.map((name, i) => ({ id: `s${i}`, title: name, venue: `${name} Hall`, startDate: `2026-12-0${5 + (i % 3)}`, source: 'Soon', sourceId: 'soon', region: 'austin', sourceUrl: `https://soon.test/e/${i}`, unconfirmedSince: '2026-12-05', missedReads: 1 }));
  const job = slowJob({ pageMin: 1, previous: { events } });
  await job.run();
  assert.ok(job.pages.length > 5 && job.pages.length < names.length && job.elapsed() <= EVENTS_STOP_MS + MIN, `${job.elapsed() / MIN} min`);
  assert.ok(job.file('events.json').listingsAt, 'saved');
});

test('checkSoon: the soonest events are checked first, and the ones it had no time for stay', async () => {
  let t = 0;
  const asked = [];
  const events = ['2026-12-07', '2026-12-05', '2026-12-06'].map((startDate, i) => ({ id: `e${i}`, startDate, unconfirmedSince: '2026-12-04', sourceUrl: `https://x.test/${startDate}` }));
  const r = await checkSoon(events, { get: async (u) => { asked.push(u.slice(-10)); t += 1; return { status: 404 }; }, allowed: async () => true, today: '2026-12-05', until: 2, clock: () => t });
  assert.deepEqual(asked, ['2026-12-05', '2026-12-06']);
  assert.deepEqual([r.checked, r.waiting, r.dropped, r.events.map((e) => e.startDate)], [2, 1, 2, ['2026-12-07']]);
});

test('two runs close together never ask the same account twice; a later one does, the longest unread first', async () => {
  const reads = { a: { at: new Date(NOW - 5 * H).toISOString(), fails: 0 }, b: { at: new Date(NOW - H).toISOString(), fails: 0 }, c: { at: new Date(NOW - 9 * H).toISOString(), fails: 0 } };
  const cfg = ['a', 'b', 'c', 'new'].map((handle) => ({ handle }));
  assert.deepEqual(dueAccounts(cfg, reads, NOW).map((a) => a.handle), ['new', 'c', 'a']);
  assert.deepEqual(pickAccounts([], ['a', 'b', 'c'], reads, { now: NOW, max: 9 }).read, ['c', 'a']);

  const job = slowJob();
  await job.run();
  assert.equal(job.asked.length, handles.length);
  assert.ok(!job.file('events-sources.json').sources.find((s) => s.id === 'instagram').partial, 'a whole read');
  await job.run(NOW + IG_REREAD_MS / 2);
  assert.equal(job.asked.length, handles.length, 'nobody asked again');
  const ig = job.file('events-sources.json').sources.find((s) => s.id === 'instagram');
  assert.deepEqual([ig.partial, ig.emptyRuns], [true, 0], 'an empty short read is not an empty run');
  assert.equal(job.file('events.json').events.filter((e) => e.sourceId === 'instagram').length, handles.length, 'its events stay');
});

test('a short read is not a quiet source; two days without one event still is, and so is a whole read that dropped', () => {
  const row = (count, partial) => ({ feed: 'events', id: 'instagram', ok: true, count, ...(partial ? { partial } : {}) });
  let state = {}, t = NOW;
  for (let i = 0; i < 20; i++) state = nextYield(state, [row(60)], (t += 4 * H));
  const look = (r, at) => { const s = nextYield(state, [r], at); return quietSources(s, [r], at).map((q) => q.why); };
  assert.deepEqual(look(row(14, true), t + 4 * H), [], 'Dec 19: 14 events from 15 accounts');
  assert.equal(nextYield(state, [row(14, true)], t)['events:instagram'].usual, 60, 'and it leaves the usual count alone');
  assert.deepEqual(look(row(0, true), t + 13 * H), []);
  assert.deepEqual(look(row(0, true), t + QUIET_NEW_H * H), ['quiet']);
  assert.deepEqual(look(row(14), t + 4 * H), ['drop']);
  assert.deepEqual(look(row(0), t + 13 * H), ['quiet']);
});

test('the workflow gives the job more time than it takes, and says so when it did not finish', () => {
  const y = readFileSync(new URL('../.github/workflows/scrape.yml', import.meta.url), 'utf8');
  const scrape = y.slice(y.indexOf('\n  scrape:'), y.indexOf('\n  moved:'));
  const step = scrape.split(/\n {6}- /).find((s) => s.startsWith('name: Events\n'));
  const limit = Number(step.match(/timeout-minutes: (\d+)/)[1]);
  assert.ok(IG_STOP_MS < EVENTS_STOP_MS);
  assert.ok(limit * MIN - EVENTS_STOP_MS >= 3 * MIN, 'pictures, the files and the geocoder come after the last question');
  const job = Number(scrape.match(/\n {4}timeout-minutes: (\d+)/)[1]);
  const steps = [...scrape.matchAll(/\n {8}timeout-minutes: (\d+)/g)].reduce((n, m) => n + Number(m[1]), 0);
  assert.ok(job >= steps, `the job has ${job} minutes, its limited steps alone may take ${steps}`);
  assert.match(step, /\n {8}id: events\n/);
  assert.match(scrape, /steps\.events\.outcome[^\n]* = success \]; then : > scrape-failures\/events-job\.md/);
});
