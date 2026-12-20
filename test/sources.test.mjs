// The sources page: what each source publishes about itself (lib/sources.js) and how the page words
// it (web/sources.ts). What the page reads: test/sources-data.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clubName, sourceInfo, sourceLinks, sourceSite, KINDS } from '../lib/sources.js';
import { loadSources } from '../lib/registry.js';
import { readFileSync } from 'node:fs';
import { ago, gives, render } from '../web/sources.ts';

test('every configured source has a link (or its groups) and a kind', () => {
  for (const s of loadSources().sources) {
    const i = sourceInfo(s, s.adapter.id);
    assert.ok(i.site || i.links?.length, `${s.id}: no link`);
    assert.ok(i.kind, `${s.id}: no kind (add the adapter to KINDS)`);
  }
  for (const s of JSON.parse(readFileSync(new URL('../config/programs.json', import.meta.url), 'utf8')).sources) {
    assert.ok(s.name, `programs ${s.id}: no name`);
    assert.ok(sourceSite(s), `programs ${s.id}: no link`);
    assert.ok(KINDS[s.reader], `programs ${s.id}: no kind`);
  }
});

test('groups and clubs a source reads are listed by name', () => {
  assert.deepEqual(sourceLinks({ feeds: [{ url: 'https://www.meetup.com/a-group/events/ical/', host: 'A Group' }] }), [{ name: 'A Group', url: 'https://www.meetup.com/a-group/' }]);
  assert.deepEqual(sourceLinks({ clubs: ['https://reclub.co/clubs/@a'] }), []); // one club: the source's own link
  assert.equal(clubName('https://reclub.co/clubs/@ync-volleyball-dallas-texas-usa-95'), 'YNC Volleyball');
  assert.equal(clubName('https://reclub.co/clubs/@recreational-dfw-dallas-texas-usa-18'), 'Recreational DFW');
  assert.equal(clubName('https://reclub.co/clubs/@volleyworld-gym'), 'Volleyworld Gym');
  assert.equal(clubName('https://reclub.co/clubs/@htx-meet-up'), 'HTX Meet Up');
  assert.equal(sourceSite({ site: 'https://x.test/', options: { url: 'https://y.test/' } }), 'https://x.test/');
  assert.equal(sourceSite({ options: { discover: { url: 'https://no.test/' }, feeds: [{ url: 'https://www.meetup.com/g/events/ical/' }] } }), 'https://www.meetup.com/g/');
});

const LISTED = { sessions: 0, weekly: 0 };
/** A city as web/sources-data.ts gives it. */
const city = (over) => ({ regions: [], region: { id: 'dallas', name: 'Dallas–Fort Worth, TX', timezone: 'America/Chicago' }, sources: [], venues: [], venuesAt: null, calendars: [], courtsAt: null, errors: [], ...over });

test('the count column says what the number is', () => {
  assert.equal(gives({ sessions: 2, weekly: 1 }), '2 sessions this week · 1 weekly time slot');
  assert.equal(gives({ sessions: 1, weekly: 0 }), '1 session this week');
  assert.equal(gives(LISTED), 'None posted right now');
  assert.equal(gives({ events: 1 }, 'Dallas'), '1 event in Dallas');
  assert.equal(gives({ events: 0 }, 'Dallas'), 'None posted right now');
  assert.equal(gives({ leagues: 2, tournaments: 1 }), '2 leagues · 1 tournament open for sign-up');
  assert.equal(gives({ leagues: 0, tournaments: 1, statewide: true }), '1 tournament across the state');
  assert.equal(gives({ leagues: 0, tournaments: 0 }), 'None open for sign-up right now');
});

test('when a source was checked', () => {
  const now = Date.parse('2026-11-15T16:00:00Z'), at = (min) => ago(new Date(now - min * 60e3).toISOString(), now);
  assert.deepEqual([at(0), at(40), at(90), at(60 * 30), at(60 * 24 * 4), ago(null, now)], ['just now', '40 min ago', '2 h ago', '30 h ago', '4 days ago', 'not checked yet']);
});

test('render: sports first, then leagues; failing sources say since when and why; multi-group names are not links', () => {
  const at = '2026-11-15T15:00:00Z';
  const html = render(city({ sources: [
    { id: 'nagva', name: 'NAGVA', feeds: 'programs', ok: true, checkedAt: at, site: 'https://n.test/', lists: { leagues: 0, tournaments: 4, statewide: true } },
    { id: 'lonestar', name: 'Lone Star SSC', feeds: 'programs', ok: true, checkedAt: at, site: 'https://l.test/', lists: { leagues: 1, tournaments: 0 } },
    { id: 'rink', name: 'Rink', sport: 'ice_skating', feeds: 'sessions', ok: true, checkedAt: at, lists: LISTED },
    { id: 'reclub', name: 'Reclub · DFW clubs', sport: 'volleyball', feeds: 'sessions', ok: false, checkedAt: at, failingSince: '2026-11-13T15:00:00Z', error: 'No Reclub meets found', kept: 0, kind: 'Reclub club pages', site: 'https://reclub.co/clubs/@a', lists: { sessions: 9, weekly: 0 } },
    { id: 'meetup', name: 'Meetup · DFW', sport: 'volleyball', feeds: 'sessions', ok: true, checkedAt: at, kind: 'Meetup group calendars', site: 'https://www.meetup.com/a/', links: [{ name: 'A', url: 'https://www.meetup.com/a/' }, { name: 'B', url: 'https://www.meetup.com/b/' }], lists: { sessions: 1, weekly: 0 } },
  ] }), { sport: 'volleyball', now: Date.parse('2026-11-15T16:00:00Z') });
  assert.deepEqual([...html.matchAll(/data-sport="(\w+)"/g)].map((m) => m[1]), ['volleyball', 'ice_skating', 'programs']);
  // Working sources first (most first; statewide ones after the city's own), broken ones last.
  assert.deepEqual([...html.matchAll(/data-source="([\w-]+)"/g)].map((m) => m[1]), ['meetup', 'reclub', 'rink', 'lonestar', 'nagva']);
  assert.match(html, /Volleyball · open play <span class="n">2 sources</);
  assert.match(html, /1 session this week/);
  assert.match(html, /Not working since Nov 13 · No Reclub meets found/);
  assert.match(html, /data-source="reclub"[^]*?<span class="count">Not working<\/span>/, 'a broken one says so where the count goes');
  assert.doesNotMatch(html, /<a href="https:\/\/www\.meetup\.com\/a\/" target="_blank" rel="noopener">Meetup · DFW/); // the groups are linked, not the name
  assert.match(html, /<a href="https:\/\/www\.meetup\.com\/b\/"[^>]*>B<\/a>/);
  assert.match(render(city(), { sport: 'volleyball' }), /No sources for this city yet/);
});

test('render: includes Events sources (counts, emptyRuns, skipped IG) and Court bookings & OpenPlay links', () => {
  const at = '2026-12-03T12:00:00Z', courts = [{ name: 'Court 1', days: {} }, { name: 'Court 2', days: {} }];
  const html = render(city({
    region: { id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago' }, venuesAt: at, courtsAt: at,
    sources: [
      { id: 'allevents-austin', feeds: 'events', ok: true, count: 10, lists: { events: 1 } },
      { id: 'visit-austin', feeds: 'events', ok: true, count: 0, emptyRuns: 3, lists: { events: 0 } },
      { id: 'instagram', feeds: 'events', ok: true, count: 5, skipped: ['moved_market'], lists: { events: 1 } },
    ],
    calendars: [
      { id: 'holy-pickle', sport: 'pickleball', calendar: 'https://app.getopencourt.com/club/holy-pickle/book', facilities: [{ id: 'holy-pickle', venueId: 'austin-holy-pickle', name: 'Holy Pickle', courts }] },
      { id: 'hp', calendar: 'https://hp.skedda.test', stale: true, facilities: [{ id: 'hp1', name: 'High Point', courts }] },
    ],
    errors: [{ venue: 'hp', message: 'HTTP 503' }],
    venues: [
      { id: 'austin-pickleland', name: 'Pickleland', bookingLink: { sport: 'pickleball', url: 'https://play.pickleland.com/book/pickleland', reviewBy: '2027-01-31' }, calendarLink: { sport: 'pickleball', url: 'https://pickleland.com/calendar', reviewBy: '2027-01-31' } },
      { id: 'austin-stale', name: 'Stale Club', bookingLink: { sport: 'pickleball', url: 'https://stale.test/book', reviewBy: '2026-11-30' } },
      { id: 'austin-holy-pickle', name: 'Holy Pickle', bookingLink: { sport: 'pickleball', url: 'https://x.test/' } },
      { id: 'gym', name: 'Just a gym' },
    ],
  }), { sport: 'pickleball', now: Date.parse('2026-12-03T15:00:00Z') });
  assert.match(html, /data-source="allevents-austin"[\s\S]*?1 event in Austin/);
  assert.match(html, /data-source="visit-austin"[\s\S]*?empty 3 consecutive runs/);
  assert.match(html, /Skipped: @moved_market/);
  assert.match(html, /Court bookings &amp; OpenPlay links <span class="n">4 venues/, 'a venue with a live calendar is listed once; one without links is not');
  assert.match(html, /Holy Pickle[\s\S]*?2 courts · live booking/);
  assert.match(html, /High Point[\s\S]*?Not working[\s\S]*?HTTP 503/);
  assert.match(html, /Pickleland[\s\S]*?Booking link · OpenPlay link/);
  assert.match(html, /Stale Club[\s\S]*?review date expired/);
});
