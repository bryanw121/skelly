// Every date is on the city's own clock (Dec 5 2026). Seattle is two hours behind Austin, so with
// days taken in Austin time (or UTC) a Seattle event left the feed at midnight in Austin while it
// was still 10 PM there; an evening Instagram post (7 PM Austin is the next day in UTC) read its
// own "Dec 4" as next year's and was dropped; the widget's today started at 4 PM in Seattle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { earliestToday, dateIn } from '../lib/time.js';
import { feedToday, timeZoneOf, regionZones } from '../lib/regions.js';
import { isEventPast, buildFeed } from '../lib/events.js';
import { postToEvent } from '../lib/instagram.js';
import { widgetFeed } from '../lib/widget.js';

const LATE = Date.parse('2026-12-05T07:57:00Z'); // 1:57 AM Sat in Austin, 11:57 PM Fri in Seattle

test('the feed day is the earliest day any city is on', () => {
  assert.equal(earliestToday(new Date(LATE), ['America/Chicago', 'America/Los_Angeles']), '2026-12-04');
  assert.equal(earliestToday(new Date(LATE), ['America/Chicago']), '2026-12-05');
  assert.ok(Object.values(regionZones()).includes('America/Los_Angeles'), 'Seattle is a covered city');
  assert.equal(timeZoneOf('seattle'), 'America/Los_Angeles');
  assert.equal(timeZoneOf('nowhere'), 'America/Chicago');
  assert.equal(feedToday(LATE), '2026-12-04');
  assert.equal(dateIn('2026-12-05T01:00:00Z', 'America/Chicago'), '2026-12-04');
  assert.equal(dateIn('nope'), null);
});

test('a Seattle event stays in the feed until its day is over in Seattle', () => {
  const ev = { id: 'evt-1', region: 'seattle', title: 'Night market', startDate: '2026-12-04', sourceUrl: 'https://example.test/n' };
  assert.equal(isEventPast(ev, LATE), false);
  assert.equal(isEventPast(ev, Date.parse('2026-12-05T08:30:00Z')), true, 'past once midnight passes in Seattle too');
  assert.equal(buildFeed({ events: [ev], now: new Date(LATE) }).events.length, 1);
});

test('an evening post is dated where it was posted, in Austin and in Seattle', () => {
  const post = (timestamp) => ({ timestamp, permalink: 'https://www.instagram.com/p/AbC/', caption: 'Holiday Night Market is back\nDec 4, 5-9pm at Example Hall, 100 Main St. Local makers and food.' });
  const austin = postToEvent(post('2026-12-05T01:00:00+0000'), { handle: 'x' }, { today: '2026-12-04', timeZone: 'America/Chicago' });
  assert.equal(austin?.startDate, '2026-12-04', '7 PM Dec 4 in Austin');
  const seattle = postToEvent(post('2026-12-05T04:00:00+0000'), { handle: 'x', region: 'seattle' }, { today: '2026-12-04', timeZone: 'America/Los_Angeles' });
  assert.equal(seattle?.startDate, '2026-12-04', '8 PM Dec 4 in Seattle');
});

test('the widget counts days on its city clock', () => {
  const region = { id: 'seattle', name: 'Seattle, WA', timezone: 'America/Los_Angeles' };
  const events = [{ id: 'e1', region: 'seattle', title: 'Tonight', startDate: '2026-12-04', lat: 47.6, lng: -122.3, sourceUrl: 'https://example.test/e' }];
  const occurrences = [{ id: 'o1', region: 'seattle', sport: 'volleyball', session_id: 's1', title: 'Open gym', starts_at: '2026-12-05T03:30:00Z' }];
  const out = widgetFeed({ region, events, occurrences, sessions: [{ id: 's1', venueId: 'v1' }], venues: [{ id: 'v1', name: 'Gym', lat: 47.6, lng: -122.3 }], now: Date.parse('2026-12-05T03:00:00Z') });
  assert.deepEqual(out.events.map((e) => e.id), ['e1'], '7 PM Friday in Seattle: tonight is still today');
  assert.match(out.sessions.volleyball[0].url, /day=2026-12-04/, 'a 7:30 PM session links to its own day');
});

// The pattern: a day taken from a timestamp by slicing it, or "today" without a time zone, in the
// code that dates events and posts.
test('event code never takes a day from UTC or from Austin by default', () => {
  const files = [
    ...readdirSync('lib').filter((f) => /^(events?|event-|instagram|ig-discover|widget|markets)/.test(f)).map((f) => `lib/${f}`),
    ...readdirSync('scripts').filter((f) => /instagram|event/.test(f) && f.endsWith('.mjs')).map((f) => `scripts/${f}`),
  ];
  const bad = [];
  for (const f of files) readFileSync(f, 'utf8').split('\n').forEach((l, i) => {
    if (/^\s*(\/\/|\*)/.test(l)) return;
    const sliced = /(timestamp|starts_at|ends_at|At)\b[^;]*?\.slice\(0,\s*10\)/.test(l) || /new Date\((now|ms|Date\.now\(\))[^)]*\)\.toISOString\(\)\.slice\(0,\s*10\)/.test(l);
    const noZone = /\btoday(In)?\(new Date\([^()]*\)\)/.test(l) || /today\([^)]*,\s*TZ\)/.test(l);
    if (sliced || noZone) bad.push(`${f}:${i + 1}: ${l.trim().slice(0, 110)}`);
  });
  assert.deepEqual(bad, [], 'use dateIn(at, timeZone), feedToday(now) or the city\'s timeZoneOf(region)');
});
