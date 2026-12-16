// Dec 16 2026 (Bryan: "We should fix all Skelly event timing issues"). Every case below was in the
// published feed that day (lib/event-times.js says what each did wrong). The sweep holds the rules
// for every combination, and the last tests make sure every path that shows an event uses them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { tidyTimes, timeProblems, listedDays, goodEnd, endsNextDay } from '../lib/event-times.js';
import { cityClock, toFeedEvent, mergeEvents } from '../lib/event-sources.js';
import { eventRow } from '../lib/events.js';
import { splitEvents } from '../lib/events-split.js';
import { widgetFeed } from '../lib/widget.js';
import { hoursOf } from '../web/home.js';
import { calendarSpan } from '../web/calendar.js';
import { addDays } from '../lib/time.js';

const ev = (o) => ({ id: 'e', title: 'Holiday Market', startDate: '2026-12-18', sourceUrl: 'https://example.test/e', ...o });

test('real cases from the Dec 16 feed', () => {
  const cases = [
    ['a run\'s "7 PM–7 PM" is its last show: no end', ev({ endDate: '2026-12-22', startTime: '19:00', endTime: '19:00' }), { startTime: '19:00', endDate: '2026-12-22' }],
    ['a run\'s "8 PM–2 PM" is no 18-hour night', ev({ endDate: '2026-12-19', startTime: '20:00', endTime: '14:00' }), { startTime: '20:00', endDate: '2026-12-19' }],
    ['a run\'s daily hours stay', ev({ endDate: '2026-12-20', startTime: '12:00', endTime: '20:00' }), { startTime: '12:00', endTime: '20:00', endDate: '2026-12-20' }],
    ['"Dec 18–19, 9 PM–2 AM" is one night', ev({ endDate: '2026-12-19', startTime: '21:00', endTime: '02:00' }), { startTime: '21:00', endTime: '02:00' }],
    ['a two-night run with daytime hours stays two days', ev({ endDate: '2026-12-19', startTime: '10:00', endTime: '16:00' }), { startTime: '10:00', endTime: '16:00', endDate: '2026-12-19' }],
    ['2 AM that the text calls 2 PM', ev({ startTime: '02:00', endTime: '04:00', description: 'Join us December 19th at 2 PM' }), { startTime: '14:00', endTime: '16:00' }],
    ['2 AM with nothing to go on: unknown, not wrong', ev({ startTime: '02:00' }), {}],
    ['an end with no start is dropped', ev({ endTime: '15:00' }), {}],
    ['midnight past a 4 PM bar is fine', ev({ startTime: '16:00', endTime: '01:00' }), { startTime: '16:00', endTime: '01:00' }],
    ['an Instagram series is on its named days only', ev({ startDate: '2026-11-28', endDate: '2026-12-19', description: 'Four-Saturday series: Nov 28 Knight Market 3-8pm; Dec 5 Yuletide 1-6pm; Dec 12 Krampus Market; Dec 19 Solstice Festival.' }),
      { startDate: '2026-11-28', endDate: '2026-12-19', dates: ['2026-11-28', '2026-12-05', '2026-12-12', '2026-12-19'] }],
    ['"Dec 4 & 11, 7–11pm" names two days, not the 7th', ev({ startDate: '2026-12-04', endDate: '2026-12-19', description: 'Grand Prairie Dec 4 & 11, 7–11pm; Fort Worth Dec 5 & 18, 5–10pm; Christmas Market Dec 19, 5–10pm.' }),
      { startDate: '2026-12-04', endDate: '2026-12-19', dates: ['2026-12-04', '2026-12-05', '2026-12-11', '2026-12-18', '2026-12-19'] }],
    ['"November 21, 2026, through January 3, 2027" is a run', ev({ startDate: '2026-11-21', endDate: '2027-01-03', description: 'returning November 21, 2026, through January 3, 2027' }), { startDate: '2026-11-21', endDate: '2027-01-03' }],
    ['"plus Mon–Tue" means more days than it names', ev({ startDate: '2026-12-13', endDate: '2026-12-27', description: 'open Sundays Dec 13 and 27 (plus Mon–Tue 8am–2pm)' }), { startDate: '2026-12-13', endDate: '2026-12-27' }],
  ];
  for (const [why, input, want] of cases) {
    const got = tidyTimes(input);
    for (const k of ['startDate', 'endDate', 'startTime', 'endTime', 'dates']) assert.deepEqual(got[k], k === 'startDate' ? want[k] ?? input.startDate : want[k], `${why}: ${k}`);
  }
});

test('listedDays reads ranges, lists and cross-month spans, never times', () => {
  assert.deepEqual(listedDays('Dec 18-19 Winter Market 6-9pm', '2026-12-01', '2026-12-31'), ['2026-12-18', '2026-12-19']);
  assert.deepEqual(listedDays('Nov 30 – Dec 2 only', '2026-11-01', '2026-12-31'), ['2026-11-30', '2026-12-01', '2026-12-02']);
  assert.deepEqual(listedDays('Dec 5, 10am–6pm; Dec 12, 12–5pm', '2026-12-01', '2026-12-31'), ['2026-12-05', '2026-12-12']);
  assert.deepEqual(listedDays('Dec 28 and Jan 2', '2026-12-20', '2027-01-10'), ['2026-12-28', '2027-01-02']);
  assert.deepEqual(listedDays('Dec 31 then Feb 30', '2026-12-01', '2027-03-01'), ['2026-12-31'], 'no Feb 30');
});

// Every start × end on the quarter hour, one day, two days and a week: what comes out is believable.
test('sweep: whatever goes in, the times that come out can be true', () => {
  const t = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const quarters = [null, ...Array.from({ length: 96 }, (_, i) => t(i * 15))];
  let n = 0;
  for (const span of [0, 1, 6]) for (const s of quarters) for (const e of quarters) {
    const input = ev({ ...(span ? { endDate: addDays('2026-12-18', span) } : {}), ...(s ? { startTime: s } : {}), ...(e ? { endTime: e } : {}) });
    const x = tidyTimes(input);
    const at = `${s}–${e} over ${span + 1} day(s) → ${x.startTime}–${x.endTime} ${x.startDate}..${x.endDate}`;
    if (x.endTime) assert.ok(x.startTime && goodEnd(x.startTime, x.endTime), `an end must close its start: ${at}`);
    if (x.startTime) assert.ok(!(x.startTime >= '01:00' && x.startTime < '06:00'), `no 1–6 AM start: ${at}`);
    assert.ok(!(x.endDate === addDays(x.startDate, 1) && endsNextDay(x.startTime, x.endTime)), `one night isn't two days: ${at}`);
    assert.deepEqual(tidyTimes(x), x, `settled: ${at}`);
    n++;
  }
  assert.ok(n > 25000);
});

test('times with an offset are read on the city\'s clock', () => {
  assert.deepEqual(cityClock('2026-12-19T02:00:00Z', 'America/Chicago').slice(1), ['2026-12-18', '20', '00']);
  assert.deepEqual(cityClock('2026-12-19T02:00:00-06:00', 'America/Chicago').slice(1), ['2026-12-19', '02', '00']);
  assert.deepEqual(cityClock('2026-12-19T19:30:00', 'America/Chicago').slice(1), ['2026-12-19', '19', '30']);
  assert.deepEqual(cityClock('2026-12-19', 'America/Chicago').slice(1), ['2026-12-19', undefined, undefined]);
  const e = toFeedEvent({ name: 'Holiday Market', startDate: '2026-12-19T01:00:00Z', endDate: '2026-12-19T04:00:00Z', url: 'https://example.test/m', location: { name: 'Hall', address: '1 Main St' } },
    { source: 'X', region: { id: 'austin', timezone: 'America/Chicago' }, today: '2026-12-01' });
  assert.deepEqual([e.startDate, e.startTime, e.endTime, e.endDate], ['2026-12-18', '19:00', '22:00', undefined]);
});

test('the site\'s hours and calendar links use the same rule', () => {
  assert.deepEqual(hoursOf({ startTime: '20:00', endTime: '14:00' }), [1200, null], 'not an 18-hour night');
  assert.deepEqual(hoursOf({ startTime: '21:00', endTime: '02:00' }), [1260, 1560]);
  const span = calendarSpan({ title: 'x', date: '2026-12-18', start: '20:00', end: '14:00', tz: 'America/Chicago' });
  assert.equal(span.to, '20261218T210000', 'an hour, not until 2 PM tomorrow');
  assert.equal(calendarSpan({ title: 'x', date: '2026-12-18', start: '21:00', end: '02:00', tz: 'America/Chicago' }).to, '20261219T020000');
});

// The pattern: every path that hands an event to someone tidies it, whoever wrote the feed.
const MESSY = ev({ id: 'm', region: 'austin', lat: 30.27, lng: -97.74, category: 'popup', kind: 'popup', endDate: '2026-12-19', startTime: '21:00', endTime: '02:00' });
test('every reader of the feed tidies times', () => {
  assert.deepEqual(timeProblems(MESSY).length > 0, true, 'the sample is messy');
  const tidy = (e, where) => assert.deepEqual(timeProblems(e), [], `${where} passes untidy times through`);
  tidy(eventRow(MESSY).data, 'eventRow (database → /v1)');
  assert.equal(eventRow(MESSY).end_date, null, 'eventRow (columns)');
  tidy(splitEvents({ events: [MESSY] }).files.austin.events[0], 'splitEvents (site files)');
  tidy(mergeEvents({ events: [] }, [{ id: 's', ok: true, events: [MESSY] }], '2026-12-01', ['X']).events?.[0] ?? mergeEvents({ events: [] }, [{ id: 's', ok: true, events: [MESSY] }], '2026-12-01', ['X'])[0], 'mergeEvents (feed)');
  const w = widgetFeed({ region: { id: 'austin', timezone: 'America/Chicago' }, events: [MESSY], now: Date.parse('2026-12-18T12:00:00Z') }).events[0];
  assert.equal(w.end, undefined, 'widgetFeed: one night, not two days');
});

test('no new reader of events.json skips tidyTimes', () => {
  const ok = ['lib/event-times.js', 'lib/end-time.js', 'lib/feed-check.js' /* checks the format only */, 'lib/events-job.js' /* writes through mergeEvents */, 'lib/add-source.js' /* through toFeedEvent */];
  for (const dir of ['lib', 'scripts', 'api']) for (const f of readdirSync(new URL(`../${dir}/`, import.meta.url))) {
    const rel = `${dir}/${f}`;
    if (!/\.(m?js|ts)$/.test(f) || ok.includes(rel)) continue;
    const src = readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
    if (/events\.json/.test(src) && /\b(startTime|endTime)\b/.test(src)) assert.match(src, /tidyTimes|eventRow\(|splitEvents\(|widgetFeed\(/, `${rel} reads event times from events.json without lib/event-times.js tidyTimes`);
  }
});

test('the feed check refuses a time that isn\'t HH:MM', async () => {
  const { checkFeeds } = await import('../lib/feed-check.js');
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'feed-'));
  writeFileSync(join(dir, 'events.json'), JSON.stringify({ feedVersion: 1, generatedAt: '2026-12-16T00:00:00Z', events: [ev({ startTime: '7pm' }), ev({ id: 'f', startTime: '19:00', endTime: '24:00' }), ev({ id: 'g', startTime: '19:00' })] }));
  const errors = checkFeeds(dir).filter((x) => /HH:MM/.test(x));
  assert.equal(errors.length, 2);
});

test('the database load logs a corrected time as a change', async () => {
  const { planEvents } = await import('../lib/events.js');
  const stored = { ...MESSY };
  const plan = planEvents({ prev: [{ id: 'm', data: stored, updated_at: '2026-12-01T00:00:00Z' }], events: [stored], at: '2026-12-16T00:00:00Z' });
  assert.deepEqual(plan.changes.map((c) => [c.kind, c.fields]), [['changed', ['endDate']]]);
  assert.deepEqual(timeProblems(plan.upserts[0].event), []);
});
