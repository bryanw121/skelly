// A source that moved to another platform (lib/moved-platform.js, through lib/moved.js recover):
// a Meetup group that closed while its organizer carried on on Reclub. Replays
// test/cassettes/moved/platform-* with frozen Reclub pages (moved/reclub-clubs).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as ical from '../scripts/adapters/ical.mjs';
import * as reclub from '../scripts/adapters/reclub.mjs';
import { replay } from './support/cassette.mjs';
import { applyFix, describe, matchReport, recover } from '../lib/moved.js';
import { mergeSearch, runMoved, searchAgain, writeReport } from '../lib/moved-job.js';
import { MAX_HOMES, applyHomeFix, entryOf, findNewHome, homesFrom, igLookup, organizerNames, trialOptions } from '../lib/moved-platform.js';

const DEAD = 'https://www.meetup.com/vex-volleyball-atx/events/ical/';
const CLUB = 'https://reclub.co/clubs/@vex_volleyball';
const NOW = new Date('2026-12-05T18:57:47.726Z');
const REF = '2026-12-05';
const austin = JSON.parse(readFileSync('config/regions/austin/sources.json', 'utf8'));
// The region as it was before the club joined Reclub's list: Austin's Reclub setup without Vex.
const region = { ...austin, sources: [...austin.sources.filter((s) => s.adapter === 'reclub').map((s) => ({ ...s, options: { ...s.options, clubs: s.options.clubs.filter((c) => c !== CLUB) } })), { id: 'vex-meetup', name: 'Meetup · Vex Volleyball', adapter: 'ical', options: { feeds: [{ url: DEAD, idPrefix: 'meetup-vex', host: 'Vex Volleyball', city: 'Austin' }] } }] };
const regionText = `${JSON.stringify(region, null, 2)}\n`;
const source = (extra = {}) => ({ id: 'vex-meetup', name: 'Meetup · Vex Volleyball', region: 'austin', sport: 'volleyball', timezone: 'America/Chicago', adapter: ical, options: { feeds: [{ url: DEAD, idPrefix: 'meetup-vex', host: 'Vex Volleyball', city: 'Austin' }] }, ...extra });
const reclubOpts = region.sources.find((s) => s.adapter === 'reclub').options;
// The last good read: Vex's sessions as Skelly read them (the same meets, read where they live now).
const lastGood = async () => (await reclub.scrape({ options: { ...reclubOpts, clubs: [CLUB] }, timezone: 'America/Chicago', fetch: replay('moved/reclub-clubs') })).sessions.map((s) => ({ ...s, sourceId: 'vex-meetup' }));
const dirs = [];
const temp = () => { const d = mkdtempSync(join(tmpdir(), 'moved-platform-')); dirs.push(d); return d; };
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

test('a closed Meetup group whose organizer page now links its Reclub club: found, matched, and moved in the config', async () => {
  const good = await lastGood();
  assert.ok(good.length >= 2);
  const out = await recover(source({ site: 'https://vex.example/play' }), { fetch: replay(['moved/platform-link', 'moved/reclub-clubs']), lastGood: good, ref: REF, regionConfig: region });
  assert.equal(out.status, 'fix', out.reason);
  assert.deepEqual(out.home, { kind: 'reclub', slug: 'vex_volleyball', url: CLUB });
  assert.equal(out.report.matched, good.length);
  assert.match(describe(source(), out), /It moved to Reclub: https:\/\/reclub\.co\/clubs\/@vex_volleyball lists the same schedule/);
  const fixed = applyHomeFix(regionText, { id: 'vex-meetup', dead: DEAD, home: out.home, region: 'austin', swap: applyFix });
  const cfg = JSON.parse(fixed.text);
  // Its only feed is gone, so the Meetup source is; the club joined the region's Reclub source.
  assert.equal(cfg.sources.find((s) => s.id === 'vex-meetup'), undefined);
  assert.ok(cfg.sources.find((s) => s.id === 'reclub').options.clubs.includes(CLUB));
  assert.deepEqual(fixed.sources, ['reclub']);
});

test('with no organizer page, its name as an account name finds the Reclub club', async () => {
  const fetch = replay(['moved/platform-guess', 'moved/reclub-clubs']);
  const out = await recover(source(), { fetch, lastGood: await lastGood(), ref: REF, regionConfig: region });
  assert.equal(out.status, 'fix', out.reason);
  assert.equal(out.url, CLUB);
  // Never more homes than the cap, each one reader run.
  assert.ok(out.tried.length <= MAX_HOMES);
});

test("an Instagram account's website leads to the new home (Business Discovery, robots.txt obeyed)", async () => {
  const asked = [];
  const get = async (url) => { asked.push(url); return { ok: true, status: 200, text: JSON.stringify({ business_discovery: { username: 'vexvolleyball', name: 'Vex Volleyball', biography: 'Austin volleyball', website: 'https://vex.example/play' } }) }; };
  const ig = igLookup({ token: 't', igUserId: '1', regions: [{ id: 'austin', name: 'Austin, TX', towns: [] }], get })(source());
  const out = await findNewHome(source(), { dead: DEAD, fetch: replay(['moved/platform-link', 'moved/reclub-clubs']), probe: (await import('../lib/moved.js')).probe, lastGood: await lastGood(), ref: REF, regionConfig: region, ig, matchReport });
  assert.equal(out.status, 'fix');
  assert.equal(out.url, CLUB);
  assert.equal(asked.length, 1);
  assert.equal(igLookup({ token: '', igUserId: '1', regions: [] })(source()), null);
});

test("someone else's schedule on the other platform is never taken: flagged, and searchable on the web", async () => {
  const other = [{ sourceId: 'vex-meetup', date: '2026-12-09', start: '07:00', venue: 'Elsewhere' }, { sourceId: 'vex-meetup', date: '2026-12-10', start: '07:00', venue: 'Elsewhere' }];
  const out = await recover(source(), { fetch: replay(['moved/platform-guess', 'moved/reclub-clubs']), lastGood: other, ref: REF, regionConfig: region });
  assert.equal(out.status, 'flag');
  assert.match(out.reason, /none of \d+ places it could have moved to/);
  assert.equal(out.searchable, true);
  // Without the region's config there is nowhere to put a new home, so it isn't looked for.
  const plain = await recover(source(), { fetch: replay(['moved/platform-guess', 'moved/reclub-clubs']), lastGood: other, ref: REF });
  assert.equal(plain.searchable, undefined);
});

test('a web search finds what guessing missed: the moved job asks again and the fix joins the report', async () => {
  // An organizer whose name doesn't spell its club's account.
  const odd = source({ options: { feeds: [{ url: DEAD, idPrefix: 'meetup-vex', host: 'Saturday Sand Crew', city: 'Austin' }] }, name: 'Meetup · Saturday Sand Crew' });
  const text = regionText.replaceAll('"host": "Vex Volleyball"', '"host": "Saturday Sand Crew"');
  const schedule = { sources: [{ id: 'vex-meetup', ok: false, error: 'HTTP 404' }], sessions: await lastGood() };
  const fetch = replay(['moved/platform-guess', 'moved/reclub-clubs']);
  const first = await runMoved({ schedule, sources: [odd], readConfig: () => text, fetch, now: NOW });
  assert.equal(first.outcomes[0].status, 'flag');
  assert.equal(first.outcomes[0].searchable, true);
  const dir = temp();
  const rows = writeReport(dir, first.outcomes, { now: NOW });
  assert.equal(rows[0].lastGood, undefined);
  const saved = { 'vex-meetup': JSON.parse(readFileSync(join(dir, 'moved-fixes/search/vex-meetup.json'), 'utf8')) };
  assert.deepEqual(saved['vex-meetup'].names, ['Saturday Sand Crew']);
  const again = await searchAgain({ saved, search: { 'vex-meetup': [CLUB, 'http://insecure.example/', 42] }, sources: [odd], readConfig: () => text, fetch, now: NOW });
  assert.equal(again.outcomes[0].status, 'fix');
  const merged = mergeSearch(dir, again.outcomes);
  assert.equal(merged.length, 1);
  const report = JSON.parse(readFileSync(join(dir, 'moved-report.json'), 'utf8'));
  assert.deepEqual(report.map((r) => [r.id, r.status, r.hasFix]), [['vex-meetup', 'fix', true]]);
  const fix = JSON.parse(readFileSync(join(dir, 'moved-fixes/vex-meetup.json'), 'utf8'));
  assert.deepEqual(fix.sources, ['reclub']);
  // Nothing searched, nothing to do.
  assert.deepEqual((await searchAgain({ saved, search: {}, sources: [odd], readConfig: () => text, fetch })).outcomes, []);
  assert.deepEqual(mergeSearch(dir, []), []);
});

test('applyHomeFix: same platform swaps in place; another keeps the venue and leaves other entries', () => {
  const two = JSON.stringify({ sources: [{ id: 'm', adapter: 'ical', sport: 'pickleball', options: { feeds: [{ url: DEAD, idPrefix: 'meetup-vex', host: 'Vex', venue: 'Gym', city: 'Austin', surface: 'indoor' }, { url: 'https://www.meetup.com/other/events/ical/', idPrefix: 'o' }] } }] });
  const same = applyHomeFix(two, { id: 'm', dead: DEAD, home: { kind: 'meetup', slug: 'vex-new', url: 'https://www.meetup.com/vex-new/events/ical/' }, region: 'austin', swap: applyFix });
  assert.equal(JSON.parse(same.text).sources[0].options.feeds[0].url, 'https://www.meetup.com/vex-new/events/ical/');
  assert.deepEqual(same.sources, ['m']);
  const toSweat = applyHomeFix(two, { id: 'm', dead: DEAD, home: { kind: 'sweatpals', slug: 'vexatx', url: 'https://sweatpals.com/host/vexatx' }, region: 'austin', swap: applyFix });
  const cfg = JSON.parse(toSweat.text);
  assert.equal(cfg.sources.find((s) => s.id === 'm').options.feeds.length, 1);
  assert.deepEqual(cfg.sources.find((s) => s.adapter === 'sweatpals').options.hosts, [{ slug: 'vexatx' }]);
  assert.deepEqual(toSweat.sources.sort(), ['m', 'sweatpals-austin-pickleball']);
  // From Reclub to Meetup: the new feed keeps the venue and ids the old entry had.
  const fromClub = JSON.stringify({ sources: [{ id: 'r', adapter: 'reclub', options: { clubs: ['https://reclub.co/clubs/@vex'] } }, { id: 'meet', adapter: 'ical', options: { feeds: [{ url: 'https://www.meetup.com/a/events/ical/' }] } }] });
  const toMeetup = applyHomeFix(fromClub, { id: 'r', dead: 'https://reclub.co/clubs/@vex', home: { kind: 'meetup', slug: 'vex', url: 'https://www.meetup.com/vex/events/ical/' }, region: 'austin', swap: applyFix });
  assert.deepEqual(toMeetup.sources, ['meet']);
  assert.ok(JSON.parse(toMeetup.text).sources.find((s) => s.id === 'meet').options.feeds.some((f) => f.url === 'https://www.meetup.com/vex/events/ical/'));
  assert.throws(() => applyHomeFix(two, { id: 'nope', dead: DEAD, home: { kind: 'reclub', slug: 'x', url: 'https://reclub.co/clubs/@x' }, region: 'austin', swap: applyFix }), /no source/);
  assert.throws(() => applyHomeFix(two, { id: 'm', dead: 'https://not-there.example/', home: { kind: 'reclub', slug: 'x', url: 'https://reclub.co/clubs/@x' }, region: 'austin', swap: applyFix }), /doesn't list/);
});

test('homesFrom, entryOf, organizerNames and trialOptions', () => {
  assert.deepEqual(homesFrom(['https://reclub.co/clubs/@a', 'https://reclub.co/clubs/@A', 'https://www.meetup.com/bgroup/', 'https://sweatpals.com/host/c', 'https://instagram.com/d', 'https://x.example/']).map((h) => h.url),
    ['https://reclub.co/clubs/@a', 'https://www.meetup.com/bgroup/events/ical/', 'https://sweatpals.com/host/c']);
  assert.deepEqual(entryOf({ clubs: [DEAD] }, DEAD), {});
  assert.deepEqual(entryOf({ feeds: [{ url: DEAD, host: 'H' }] }, DEAD), { url: DEAD, host: 'H' });
  assert.deepEqual(entryOf({ venue: 'x' }, DEAD), {});
  assert.deepEqual(organizerNames({ name: 'Meetup · Austin volleyball groups' }, { host: 'Vex Volleyball' }), ['Vex Volleyball', 'Austin volleyball']);
  const meet = trialOptions({ kind: 'meetup', slug: 'Vex', url: 'u' }, { entry: { venue: 'Gym', host: 'H' } });
  assert.deepEqual(meet.feeds[0], { venue: 'Gym', host: 'H', idPrefix: 'meetup-vex', url: 'u' });
  const sweat = trialOptions({ kind: 'sweatpals', slug: 's', url: 'u' }, { entry: { city: 'Austin', include: 'volley' }, regionConfig: { sources: [] }, sport: 'volleyball' });
  assert.deepEqual(sweat, { venues: [], fallbackVenue: { city: 'Austin', surface: null }, include: 'volley', hosts: [{ slug: 's' }] });
  assert.deepEqual(trialOptions({ kind: 'reclub', slug: 'r', url: 'u' }, { regionConfig: region, sport: 'volleyball' }).clubs, ['u']);
});

test('the moved job records every source whose reading a platform move changed', async () => {
  const { runMovedAct } = await import('../lib/moved-act.js');
  const dir = temp(), tmp = temp();
  mkdirSync(join(dir, 'moved-fixes'));
  const fixed = applyHomeFix(regionText, { id: 'vex-meetup', dead: DEAD, home: { kind: 'reclub', slug: 'vex_volleyball', url: CLUB }, region: 'austin', swap: applyFix });
  writeFileSync(join(dir, 'moved-report.json'), JSON.stringify([{ id: 'vex-meetup', name: 'Vex', region: 'austin', status: 'fix', hasFix: true, body: 'x' }]));
  writeFileSync(join(dir, 'moved-fixes/vex-meetup.json'), JSON.stringify({ file: 'config/regions/austin/sources.json', ...fixed }));
  const logs = [];
  const sh = (cmd, args) => { if (args[0] === 'worktree' && args[1] === 'add') mkdirSync(args[4], { recursive: true }); return args[0] === 'ls-remote' ? { code: 2, out: '' } : { code: 0, out: '' }; };
  await runMovedAct({ dir, fetch: replay('moved/reclub-clubs'), sh, regions: [{ id: 'austin', timezone: 'America/Chicago' }], tmp, gapMs: 0, now: NOW, log: (l) => logs.push(l) });
  assert.ok(logs.some((l) => /^record reclub: \d+ sessions/.test(l)), logs.join('\n'));
  assert.ok(existsSync(join(tmp, 'wt-vex-meetup/test/cassettes/schedule/reclub/cassette.json')));
});
