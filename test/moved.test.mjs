// A source whose schedule moved (lib/moved.js, lib/moved-job.js): found from recordings only
// (test/cassettes/moved/*, each cassette.json says what it shows). The network kill switch fails
// any real request.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as ical from '../scripts/adapters/ical.mjs';
import { replay } from './support/cassette.mjs';
import {
  MATCH_SHARE, MIN_MATCHES, applyFix, candidates, deadEndpoints, describe, endpointUrls, graft, looksMoved,
  matchReport, pageLinks, recover, suspects, swapUrl, triedRecently, upcoming,
} from '../lib/moved.js';
import { MAX_REQUESTS, capped, runMoved } from '../lib/moved-job.js';

const OLD = 'https://www.meetup.com/north-austin-pickleball-community-at-pickleland/events/ical/';
const NEW = 'https://www.meetup.com/pickleland-open-play/events/ical/';
const REF = '2026-12-05';
const NOW = new Date('2026-12-05T18:00:00Z');
const source = (extra = {}) => ({
  id: 'pb-meetup', name: 'Meetup · Pickleland', region: 'testville', timezone: 'America/Chicago', adapter: ical,
  site: 'https://pickleland-club.example/open-play',
  options: { _doc: 'see https://example.com/docs', feeds: [
    { url: OLD, idPrefix: 'meetup-pickleland', host: 'North Austin Pickleball Community', venue: 'Pickleland', city: 'Austin', surface: 'unspecified', exclude: 'clinic|lesson|training|skills' },
    { url: 'https://www.meetup.com/another-group/events/ical/', idPrefix: 'meetup-other', host: 'Another group' },
  ] },
  ...extra,
});
// The last good read: the recorded feed, as the scrape read it before the move.
const lastGood = async () => {
  const only = { ...source().options, feeds: [source().options.feeds[0]] };
  const r = await ical.scrape({ options: only, timezone: 'America/Chicago', fetch: replay('schedule/austin-pickleball-meetup'), ref: REF });
  return upcoming(r.sessions.map((s) => ({ ...s, sourceId: 'pb-meetup' })), 'pb-meetup', REF);
};

test('the last good read has sessions coming up (the recordings the moved tests stand on)', async () => {
  assert.ok((await lastGood()).length >= MIN_MATCHES);
});

test('a moved Meetup feed: the old address answers 404, the club page links the renamed group, and its feed is proposed', async () => {
  const fetch = replay('moved/moved-feed');
  const out = await recover(source({ options: { feeds: [source().options.feeds[0]] } }), { fetch, lastGood: await lastGood(), ref: REF });
  assert.equal(out.status, 'fix');
  assert.equal(out.url, NEW);
  assert.deepEqual(out.dead.map((d) => [d.url, d.status]), [[OLD, 404]]);
  assert.ok(out.report.share >= MATCH_SHARE && out.report.matched >= MIN_MATCHES, JSON.stringify(out.report));
  // Only the club page was read to look for it: robots.txt first, and no guess at other sites.
  assert.ok(fetch.calls.every((c) => /pickleland-club\.example|meetup\.com/.test(c.url)));
  assert.match(describe(source(), out, { prUrl: 'https://github.com/x/y/pull/1' }), /A fix is waiting: https:\/\/github\.com\/x\/y\/pull\/1/);
});

test('two new addresses that both read the same schedule are flagged for a person, never picked', async () => {
  const out = await recover(source({ options: { feeds: [source().options.feeds[0]] } }), { fetch: replay('moved/two-new-feeds'), lastGood: await lastGood(), ref: REF });
  assert.equal(out.status, 'flag');
  assert.match(out.reason, /2 new addresses/);
  assert.match(describe(source(), out), /No new address was proposed/);
});

test("a new address with someone else's schedule is not accepted", async () => {
  const out = await recover(source({ options: { feeds: [source().options.feeds[0]] } }), { fetch: replay('moved/different-schedule'), lastGood: await lastGood(), ref: REF });
  assert.equal(out.status, 'flag');
  assert.match(out.reason, /read the same schedule/);
  assert.ok(out.tried.every((t) => !t.ok));
});

test('every session cancelled is not a move: the feed still answers, so nothing is proposed', async () => {
  const out = await recover(source({ options: { feeds: [source().options.feeds[0]] } }), { fetch: replay('moved/cancelled'), lastGood: await lastGood(), ref: REF });
  assert.equal(out.status, 'fine');
  // And the scrape's own answer (ok, zero sessions) never makes it a suspect.
  assert.deepEqual(suspects({ results: [{ id: 'pb-meetup', ok: true, count: 0 }], sessions: await lastGood(), ref: REF }), []);
});

test('sent to the front page with no sign-up page in config: flagged, with nothing guessed', async () => {
  const s = source({ site: undefined, options: { feeds: [source().options.feeds[0]] } });
  const out = await recover(s, { fetch: replay('moved/sent-home'), lastGood: await lastGood(), ref: REF });
  assert.equal(out.status, 'flag');
  assert.match(out.reason, /no sign-up page/);
  assert.equal(out.dead[0].finalUrl, 'https://www.meetup.com/');
});

test('a source whose address lives in its adapter is flagged: only code could follow it', async () => {
  const out = await recover(source({ options: {} }), { fetch: replay('moved/cancelled'), lastGood: [], ref: REF });
  assert.equal(out.status, 'flag');
  assert.match(out.reason, /in the adapter/);
});

test('suspects: a failure that looks like a move, with sessions still to come; never an outage or an empty source', () => {
  const sessions = [{ sourceId: 'a', date: '2026-12-06' }, { sourceId: 'b', date: '2026-12-01' }, { sourceId: 'c', date: '2026-12-09' }, { sourceId: 'd' }];
  const results = [
    { id: 'a', ok: false, error: 'HTTP 404' },
    { id: 'b', ok: false, error: 'HTTP 404' }, // its sessions are all past
    { id: 'c', ok: false, error: 'HTTP 503' }, // an outage
    { id: 'd', ok: false, error: 'not a calendar feed' }, // recurring (no date) still counts as coming up
    { id: 'e', ok: true, count: 0 },
  ];
  assert.deepEqual(suspects({ results, sessions, ref: REF }).map((s) => s.id), ['a', 'd']);
});

test('looksMoved: 404 and 410, a redirect off the site or to its front page; not a same-site redirect or an answer', () => {
  assert.equal(looksMoved('https://a.com/x', { status: 404 }), true);
  assert.equal(looksMoved('https://a.com/x', { status: 410 }), true);
  assert.equal(looksMoved('https://a.com/x', { status: 200, finalUrl: 'https://b.com/x' }), true);
  assert.equal(looksMoved('https://a.com/x', { status: 200, finalUrl: 'https://a.com/' }), true);
  assert.equal(looksMoved('https://a.com/x', { status: 200, finalUrl: 'https://www.a.com/x/' }), false);
  assert.equal(looksMoved('https://a.com/x', { status: 200, finalUrl: 'https://a.com/x' }), false);
  assert.equal(looksMoved('https://a.com/x', { status: 500 }), false);
});

test('deadEndpoints: a network error is not a move', async () => {
  const fetch = async () => { throw new Error('getaddrinfo ENOTFOUND'); };
  assert.deepEqual(await deadEndpoints(['https://a.example/x'], fetch), []);
});

test('endpointUrls skips notes and discovery settings', () => {
  assert.deepEqual(endpointUrls(source().options), [OLD, 'https://www.meetup.com/another-group/events/ical/']);
  assert.deepEqual(endpointUrls({ discover: { url: 'https://x.com/a' }, pages: [{ url: 'https://x.com/b' }, { url: 'https://x.com/b' }] }), ['https://x.com/b']);
});

test('pageLinks finds attribute links, relative links and URLs inside scripts', () => {
  const html = '<a href="/a?x=1&amp;y=2">a</a><script>var u="https:\\/\\/api.example.com\\/v2\\/feed.json"</script><a href="mailto:x@y.z">m</a><a href="#top">t</a>';
  assert.deepEqual(pageLinks(html, 'https://site.example/page').sort(), ['https://api.example.com/v2/feed.json', 'https://site.example/a?x=1&y=2']);
});

test('graft puts a renamed group or club into the old address', () => {
  assert.equal(graft(OLD, 'https://www.meetup.com/pickleland-open-play/'), NEW);
  assert.equal(graft('https://reclub.co/clubs/@old-club', 'https://reclub.co/clubs/@new-club'), 'https://reclub.co/clubs/@new-club');
  assert.equal(graft('https://reclub.co/clubs/@old-club', 'https://other.co/clubs/@new-club'), null);
  assert.equal(graft('https://a.com/one', 'https://a.com/two'), null); // a one-part address has nothing to graft into
  assert.equal(graft(OLD, OLD), null);
});

test('candidates: same site and file type, best match first, at most four, never the old address', () => {
  const links = ['https://www.meetup.com/pickleland-open-play/', 'https://www.instagram.com/x/', 'https://cdn.meetup.com/a.css', OLD,
    'https://www.meetup.com/b/', 'https://www.meetup.com/c/', 'https://www.meetup.com/d/', 'https://www.meetup.com/e/'];
  const c = candidates(OLD, links);
  assert.equal(c[0], NEW);
  assert.equal(c.length, 4);
  assert.ok(!c.includes(OLD) && c.every((u) => /meetup\.com/.test(u) && !/\.css$/.test(u)));
  // Where an old address redirected (not the front page) is a candidate first.
  assert.equal(candidates('https://a.com/s/1', [], { finalUrl: 'https://a.com/s/2' })[0], 'https://a.com/s/2');
  assert.deepEqual(candidates('https://a.com/feed.ics', ['https://a.com/feed.json', 'https://a.com/new.ics']), ['https://a.com/new.ics']);
});

test('swapUrl narrows a list to the item that held the old address, and swaps it', () => {
  const out = swapUrl(source().options, OLD, NEW);
  assert.equal(out.feeds.length, 1);
  assert.equal(out.feeds[0].url, NEW);
  assert.equal(out.feeds[0].venue, 'Pickleland');
  assert.deepEqual(swapUrl({ url: OLD, n: 1 }, OLD, NEW), { url: NEW, n: 1 });
});

test('matchReport: mostly the last good sessions, and enough of them', () => {
  const s = (date, start, venue = 'Gym') => ({ date, start, venue });
  const good = [s('2026-12-06', '18:00'), s('2026-12-07', '18:00'), s('2026-12-08', '18:00')];
  assert.equal(matchReport(good, good).ok, true);
  assert.equal(matchReport([...good.slice(0, 2), s('2026-12-09', '10:00')], good).ok, true); // 2 of 3
  assert.equal(matchReport([good[0], s('2026-12-09', '10:00'), s('2026-12-10', '10:00')], good).ok, false); // 1 of 3
  assert.equal(matchReport(good.map((x) => ({ ...x, venue: 'Other gym' })), good).ok, false); // same times, another venue
  assert.equal(matchReport([], good).ok, false);
  assert.equal(matchReport([good[0]], [good[0]]).ok, true); // a source with one session needs one
});

test('applyFix changes only that source, keeping the file as written', () => {
  const text = readFileSync(new URL('../config/regions/austin/sources.json', import.meta.url), 'utf8');
  const cfg = JSON.parse(text);
  const src = cfg.sources.find((s) => s.adapter === 'ical');
  const dead = src.options.feeds[0].url;
  const out = applyFix(text, src.id, dead, 'https://www.meetup.com/renamed-group/events/ical/');
  const changed = text.split('\n').filter((l, i) => l !== out.split('\n')[i]);
  assert.equal(text.split('\n').length, out.split('\n').length);
  assert.equal(changed.length, 1);
  assert.match(out, /renamed-group/);
  assert.throws(() => applyFix(text, 'no-such-source', dead, 'https://x.com/'), /no source/);
  assert.throws(() => applyFix(text, src.id, 'https://not-read.example/', 'https://x.com/'), /doesn't read/);
  assert.throws(() => applyFix(text, src.id, dead, 'http://x.com/'), /https/);
  // A file not written the standard way still gets a valid result.
  const compact = JSON.stringify({ sources: [{ id: 'x', options: { url: 'https://a.com/1' } }] });
  assert.equal(JSON.parse(applyFix(compact, 'x', 'https://a.com/1', 'https://a.com/2')).sources[0].options.url, 'https://a.com/2');
});

test('triedRecently: once a day for the same dead addresses', () => {
  const memory = { a: { at: '2026-12-05T10:00:00Z', dead: [OLD] } };
  assert.equal(triedRecently(memory, 'a', [OLD], NOW), true);
  assert.equal(triedRecently(memory, 'a', [NEW], NOW), false);
  assert.equal(triedRecently(memory, 'a', [OLD], new Date('2026-12-06T11:00:00Z')), false);
  assert.equal(triedRecently(memory, 'b', [OLD], NOW), false);
});

test('runMoved: a failing source becomes a proposed config change, checked once a day', async () => {
  const good = await lastGood();
  const one = source({ options: { feeds: [source().options.feeds[0]] } });
  const config = `${JSON.stringify({ sources: [{ id: 'pb-meetup', adapter: 'ical', options: one.options }] }, null, 2)}\n`;
  const schedule = { sources: [{ id: 'pb-meetup', ok: false, error: 'HTTP 404' }, { id: 'gone', ok: false, error: 'HTTP 404' }], sessions: [...good, { sourceId: 'gone', date: '2026-12-08' }] };
  const run = await runMoved({ schedule, sources: [one], readConfig: () => config, fetch: replay('moved/moved-feed'), now: NOW });
  assert.equal(run.outcomes.length, 1);
  assert.equal(run.outcomes[0].status, 'fix');
  assert.equal(run.outcomes[0].fix.file, 'config/regions/testville/sources.json');
  assert.match(run.outcomes[0].fix.text, /pickleland-open-play/);
  assert.ok(run.requests > 0 && run.requests <= MAX_REQUESTS);
  assert.equal(run.memory['pb-meetup'].status, 'fix');
  // The next run the same day leaves it alone (no requests).
  const again = await runMoved({ schedule, sources: [one], readConfig: () => config, memory: run.memory, fetch: async () => { throw new Error('no request expected'); }, now: NOW });
  assert.deepEqual(again.outcomes, []);
  assert.equal(again.requests, 0);
});

test('runMoved: a fix the config can\'t take becomes a flag, and "fine" is not reported', async () => {
  const one = source({ options: { feeds: [source().options.feeds[0]] } });
  const schedule = { sources: [{ id: 'pb-meetup', ok: false, error: 'HTTP 404' }], sessions: await lastGood() };
  const run = await runMoved({ schedule, sources: [one], readConfig: () => '{"sources":[]}', fetch: replay('moved/moved-feed'), now: NOW });
  assert.equal(run.outcomes[0].status, 'flag');
  assert.match(run.outcomes[0].body, /couldn't be changed automatically/);
  const fine = await runMoved({ schedule, sources: [one], readConfig: () => '', fetch: replay('moved/cancelled'), now: NOW });
  assert.deepEqual(fine.outcomes, []);
  assert.equal(fine.memory['pb-meetup'].status, 'fine');
});

test('capped: a run stops asking after its budget', async () => {
  const f = capped(async () => 'ok', 2);
  await f('a'); await f('b');
  await assert.rejects(f('c'), /requests are spent/);
  assert.equal(f.used(), 2);
});

test('the canary asks the same question for a source that stopped recording, against its last good recording', async () => {
  const { canaryMoved } = await import('../lib/moved-job.js');
  const { failureReports } = await import('../lib/canary.js');
  const one = source({ options: { feeds: [source().options.feeds[0]] } });
  const out = await canaryMoved({ failedIds: ['pb-meetup', 'unknown', 'no-recording'], sources: [one, { ...one, id: 'no-recording' }], fetch: replay('moved/moved-feed'), lastGoodFor: async (id) => (id === 'pb-meetup' ? lastGood() : []), now: NOW });
  assert.equal(out['pb-meetup'].status, 'fix');
  assert.equal(out['no-recording'].status, 'flag');
  assert.equal(out.unknown, undefined);
  const md = failureReports([
    { id: 'schedule:pb-meetup', ok: false, error: 'HTTP 404', moved: out['pb-meetup'] },
    { id: 'schedule:no-recording', ok: false, error: 'HTTP 404', moved: out['no-recording'] },
    { id: 'schedule:fine', ok: false, error: 'bad page', moved: { status: 'fine' } },
  ]);
  assert.match(md['schedule-pb-meetup.md'], /Did it move\? Probably: .* reads the same schedule/);
  assert.match(md['schedule-no-recording.md'], /Did it move\? Maybe: there is no earlier recording/);
  assert.match(md['schedule-fine.md'], /Did it move\? No/);
});
