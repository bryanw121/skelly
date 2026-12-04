// Events on listed days (Dec 4, 2026): Omotenashi ATX, a monthly pop-up on Mon Nov 23 and Mon
// Dec 28, was stored as a run from Nov 23 to Dec 28 and showed up every weekend in between. An
// event can now list its days (`dates`), and every "is it on that day?" goes through
// isOnDay / onAnyDay / nextOn. The last test keeps new code from comparing spans by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isOnDay, onAnyDay, nextOn, lastDay, isOn, eventGroups, filterEvents, eventDateRange, eventWhen, lastChance } from '../web/events-ui.js';
import { homeView, rowMeta, tileWhen } from '../web/home.js';
import { savedEvent, byDay, prune } from '../web/saved.js';
import { captionDates } from '../lib/instagram.js';
import { tidyDates, mergeEvents } from '../lib/event-sources.js';
import { widgetFeed } from '../lib/widget.js';

const POPUP = { id: 'evt-1', title: 'Monthly Pop-up', venue: 'Example Kitchen', city: 'Austin', startDate: '2026-11-23', endDate: '2026-12-28', dates: ['2026-11-23', '2026-12-28'], startTime: '18:00', endTime: '20:00', sourceUrl: 'https://example.test/p', source: 'Example' };
const RUN = { id: 'evt-2', title: 'Holiday Lights', venue: 'Example Park', city: 'Austin', startDate: '2026-11-20', endDate: '2026-12-31', sourceUrl: 'https://example.test/r', source: 'Example' };
const TODAY = '2026-12-04'; // Fri

test('helpers: a listed-days event is on its days only; a run is on every day', () => {
  assert.equal(isOnDay(POPUP, '2026-11-23'), true);
  assert.equal(isOnDay(POPUP, '2026-12-05'), false);
  assert.equal(isOnDay(RUN, '2026-12-05'), true);
  assert.equal(onAnyDay(POPUP, '2026-12-04', '2026-12-06'), false);
  assert.equal(onAnyDay(POPUP, '2026-12-26', '2026-12-28'), true);
  assert.equal(onAnyDay(RUN, '2026-12-04', '2026-12-06'), true);
  assert.equal(nextOn(POPUP, TODAY), '2026-12-28');
  assert.equal(nextOn(RUN, TODAY), TODAY);
  assert.equal(nextOn(POPUP, '2026-12-29'), null);
  assert.equal(lastDay(POPUP), '2026-12-28');
  assert.equal(isOn(POPUP, TODAY), false);
});

test('the Events home: this weekend leaves it out; its day shows it', () => {
  const weekend = homeView([POPUP, RUN], { when: 'weekend', today: TODAY, nowMin: 600 });
  assert.ok(!weekend.sections.flatMap((s) => s.events).includes(POPUP), 'not on Dec 4–6');
  const dec28 = homeView([POPUP, RUN], { when: '2026-12-28', today: TODAY, nowMin: 600 });
  assert.ok(dec28.sections.flatMap((s) => s.events).includes(POPUP));
  const all = homeView([POPUP], { when: 'all', today: TODAY, nowMin: 600 });
  assert.equal(all.sections[0].key, '2026-12-28', 'Coming up lists it under its next day');
  const today = homeView([POPUP], { when: 'today', today: TODAY, nowMin: 600 });
  assert.equal(today.count + today.rail.events.length, 0, 'not on now');
});

test('filters, headings, map and wording', () => {
  assert.deepEqual(filterEvents([POPUP, RUN], { weekend: true }, TODAY), [RUN]);
  assert.deepEqual(filterEvents([POPUP, RUN], { day: '2026-12-28' }, TODAY), [POPUP, RUN]);
  const groups = eventGroups([POPUP], TODAY);
  assert.equal(groups[0].key, '2026-12', 'under December (its next day), not This weekend');
  assert.equal(eventDateRange(POPUP), 'Mon, Nov 23 · Mon, Dec 28');
  assert.deepEqual(eventWhen(POPUP, TODAY), { top: 'Mon', main: 'Dec 28' });
  assert.equal(lastChance(POPUP, '2026-12-28'), 'Last date');
  assert.equal(lastChance(POPUP, '2026-12-27'), null, 'not "Ends tomorrow": it isn’t on in between');
  assert.match(rowMeta(POPUP, { day: '2026-11-23', miles: null }), /also Mon, Dec 28/);
  assert.doesNotMatch(rowMeta(POPUP, { day: '2026-11-23', miles: null }), /through/);
  assert.doesNotMatch(tileWhen({ ...POPUP, startTime: undefined, endTime: undefined }, '2026-11-23'), /all week|through/);
});

test('Saved: under its next day, kept until its last', () => {
  const saved = savedEvent(POPUP, 'austin');
  assert.deepEqual(saved.dates, POPUP.dates);
  assert.equal(byDay([saved], TODAY)[0].day, '2026-12-28');
  assert.equal(prune([saved], TODAY).length, 1);
});

test('captions: several single days with a cue are listed days; a deadline is not', () => {
  assert.deepEqual(captionDates('Japanese pop-up: Mon Nov 23, 6-8pm. Also Mon Dec 28!', '2026-11-10'), { startDate: '2026-11-23', endDate: '2026-12-28', dates: ['2026-11-23', '2026-12-28'] });
  assert.deepEqual(captionDates('Show on Dec 5. Tickets go on sale Nov 30', '2026-11-10'), { startDate: '2026-12-05' });
  assert.deepEqual(captionDates('Market Nov 28 – Dec 20, also open Dec 24', '2026-11-10'), { startDate: '2026-11-28', endDate: '2026-12-20' }, 'a range stays a range');
});

test('tidyDates and the merge keep listed days consistent', () => {
  assert.deepEqual(tidyDates({ ...POPUP, dates: ['2026-12-28', '2026-11-23', '2026-11-23', 'nope'] }).dates, ['2026-11-23', '2026-12-28']);
  const one = tidyDates({ ...POPUP, dates: ['2026-12-28'] });
  assert.equal(one.startDate, '2026-12-28'); assert.equal(one.endDate, undefined); assert.equal(one.dates, undefined);
  const fresh = { ...POPUP, dates: undefined, endDate: undefined };
  const out = mergeEvents({ events: [POPUP] }, [{ id: 'x', ok: true, events: [fresh] }], TODAY, ['Example']);
  assert.deepEqual(out[0].dates, POPUP.dates, 'a re-read without dates keeps the listed days');
  assert.equal(out[0].endDate, '2026-12-28');
});

test('widget: its next day in the window, or nothing', () => {
  const region = { id: 'austin', name: 'Austin' };
  const pin = { region: 'austin', lat: 30.27, lng: -97.74 };
  assert.equal(widgetFeed({ region, events: [{ ...POPUP, ...pin }], now: Date.parse('2026-12-04T18:00:00Z') }).events.length, 0);
  const near = widgetFeed({ region, events: [{ ...POPUP, ...pin }], now: Date.parse('2026-12-25T18:00:00Z') }).events;
  assert.equal(near[0].start, '2026-12-28'); assert.equal(near[0].end, undefined);
});

// The guard: the site's code never decides "is it on that day?" by comparing startDate/endDate
// itself (that is how a listed-days event leaked into every weekend); it calls the helpers.
test('no hand-made span checks outside the helpers', () => {
  const files = [];
  const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(js|ts|tsx)$/.test(f)) files.push(p); } };
  walk('web');
  const SPAN = /\.startDate\s*<=\s*[\w.]+\s*&&|<=\s*\(?\s*[\w.]+\.endDate\s*\?\?/;
  const bad = [];
  for (const f of files) readFileSync(f, 'utf8').split('\n').forEach((l, i) => {
    if (SPAN.test(l) && !(f.endsWith('events-ui.js') && /export const (isOnDay|onAnyDay|lastDay|nextOn)/.test(l))) bad.push(`${f}:${i + 1}: ${l.trim().slice(0, 100)}`);
  });
  assert.deepEqual(bad, [], 'use isOnDay / onAnyDay / nextOn from web/events-ui.js');
});

test('tidyDates edge cases and the feed check', async () => {
  assert.equal(tidyDates(RUN), RUN, 'no dates: unchanged');
  const none = tidyDates({ ...RUN, dates: ['nope'] });
  assert.equal(none.dates, undefined); assert.equal(none.endDate, RUN.endDate);
  assert.equal(tidyDates({ ...RUN, endDate: undefined, dates: [] }).endDate, undefined);
  const { checkFeeds } = await import('../lib/feed-check.js');
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'feed-'));
  const bad = { ...POPUP, dates: ['2026-12-28', '2026-11-23'] };
  writeFileSync(join(dir, 'events.json'), JSON.stringify({ feedVersion: 1, generatedAt: '2026-12-04T00:00:00Z', events: [POPUP, bad] }));
  const errors = checkFeeds(dir).filter((x) => x.includes('dates'));
  assert.equal(errors.length, 1, 'only the unsorted one');
});

test('config/event-days.json is well formed and applies by link', async () => {
  const { readEventDays, applyEventDays } = await import('../lib/event-fixes.js');
  const fixes = readEventDays();
  assert.ok(fixes.length > 0);
  for (const f of fixes) assert.deepEqual([...f.dates].sort(), f.dates, `${f.title}: days in order`);
  const ev = { ...RUN, sourceUrl: fixes[0].sourceUrl };
  const { events, applied } = applyEventDays([ev, POPUP], fixes);
  assert.deepEqual(events[0].dates, fixes[0].dates);
  assert.equal(events[0].startDate, fixes[0].dates[0]);
  assert.equal(events[1], POPUP, 'others untouched');
  assert.equal(applied.length, 1);
});

test('readEventDays refuses a malformed entry', async () => {
  const { readEventDays, applyEventDays } = await import('../lib/event-fixes.js');
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'days-'));
  const write = (events) => { const f = join(dir, `${Math.random()}.json`); writeFileSync(f, JSON.stringify({ events })); return f; };
  assert.throws(() => readEventDays(write([{ sourceUrl: 'http://x.test', dates: ['2026-12-01', '2026-12-02'] }])), /https/);
  assert.throws(() => readEventDays(write([{ sourceUrl: 'https://x.test', dates: ['2026-12-01'] }])), /2\+/);
  assert.throws(() => readEventDays(write([{ sourceUrl: 'https://x.test', dates: ['Dec 1', 'Dec 2'] }])), /2\+/);
  assert.deepEqual(readEventDays(write(undefined)), []);
  assert.deepEqual(applyEventDays(undefined, undefined), { events: [], applied: [] });
});
