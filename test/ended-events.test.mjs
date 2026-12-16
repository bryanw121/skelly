// Dec 15 2026 (Bryan): "Skelly shows events even after they're done." Nothing that has ended may be
// listed, pinned or counted, at any time of day, under any When. This walks a whole day in 15-minute
// steps through every When, and checks web/ has no other way of picking "upcoming" events by date
// alone (which is how ended events slipped through). The widget's side: ios/checks/RankingCheck.swift.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homeView, countFor, stillOn, hoursOf, addDays } from '../web/home.js';
import { lastDay } from '../web/events-ui.js';

const TODAY = '2026-12-15'; // a Tuesday
const ev = (o) => ({ id: o.id, title: o.id, venue: 'Somewhere', city: 'Austin', startDate: TODAY, sourceUrl: 'https://example.test/x', source: 'AllEvents', ...o });
const EVENTS = [
  ev({ id: 'morning', startTime: '09:00', endTime: '11:00' }),
  ev({ id: 'afternoon', startTime: '14:00', endTime: '16:30' }),
  ev({ id: 'start-only', startTime: '18:00' }), // counts for three hours
  ev({ id: 'late', startTime: '21:00', endTime: '01:00' }), // past midnight
  ev({ id: 'no-hours' }), // can't know when it ends: kept all day ("Maybe today")
  ev({ id: 'run-ends-today', startDate: addDays(TODAY, -3), endDate: TODAY, startTime: '10:00', endTime: '17:00' }),
  ev({ id: 'run-goes-on', startDate: addDays(TODAY, -1), endDate: addDays(TODAY, 2), startTime: '10:00', endTime: '17:00' }),
  ev({ id: 'weekly', dates: [addDays(TODAY, -7), TODAY, addDays(TODAY, 7)], startTime: '08:00', endTime: '12:00' }),
  ev({ id: 'yesterday', startDate: addDays(TODAY, -1), startTime: '10:00', endTime: '12:00' }),
  ev({ id: 'tomorrow', startDate: addDays(TODAY, 1), startTime: '10:00', endTime: '12:00' }),
];
const WHENS = ['today', 'now', 'tomorrow', 'weekend', 'all', TODAY, `${TODAY}..${addDays(TODAY, 3)}`];

/** Over for good: today is its last day (or later) and its hours are behind us. */
function ended(e, nowMin) {
  if (lastDay(e) < TODAY) return true;
  if (lastDay(e) > TODAY) return false;
  const h = hoursOf(e);
  return !!h && nowMin >= (h[1] ?? h[0] + 180);
}

test('no When ever lists, pins or counts an event that has ended, all day long', () => {
  for (let nowMin = 0; nowMin < 1440; nowMin += 15) {
    for (const when of WHENS) {
      const v = homeView(EVENTS, { when, today: TODAY, nowMin });
      const shown = [...v.rail.events, ...v.sections.flatMap((s) => s.events)];
      for (const e of shown) assert.ok(!ended(e, nowMin), `${when} at ${Math.floor(nowMin / 60)}:${String(nowMin % 60).padStart(2, '0')} lists "${e.id}", which has ended`);
      assert.ok(countFor(EVENTS, { when, today: TODAY, nowMin }) <= EVENTS.filter((e) => !ended(e, nowMin)).length);
    }
  }
});

test('stillOn: ended runs and today-only events drop; unknown hours and later days stay', () => {
  const at = (id) => EVENTS.find((e) => e.id === id);
  assert.equal(stillOn(at('afternoon'), TODAY, 15 * 60), true);
  assert.equal(stillOn(at('afternoon'), TODAY, 16 * 60 + 30), false, 'gone the minute it ends');
  assert.equal(stillOn(at('start-only'), TODAY, 21 * 60), false, 'a start alone counts for three hours');
  assert.equal(stillOn(at('run-ends-today'), TODAY, 17 * 60), false);
  assert.equal(stillOn(at('run-goes-on'), TODAY, 23 * 60), true, 'over for today, back tomorrow');
  assert.equal(stillOn(at('no-hours'), TODAY, 23 * 60), true);
  assert.equal(stillOn(at('yesterday'), TODAY, 0), false);
  assert.equal(stillOn(at('tomorrow'), TODAY, 23 * 60), true);
});

// Picking "upcoming" events by their last day alone is how ended events got listed. Only these may.
const ALLOWED = {
  'web/home.js': 'stillOn itself',
  'web/events-ui.js': 'eventGroups gets home.shown(), already through stillOn; onAnyDay is a day-range test',
  'web/saved.js': 'Saved keeps what you saved and says "Ended" on it',
  'web/events-data.ts': "a city's event count in the city picker",
};
function* files(dir) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) yield* files(p);
    else if (/\.(js|ts|tsx)$/.test(f)) yield p;
  }
}
test('web/ picks upcoming events only through stillOn', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const dateOnly = /(lastDay\([^)]*\)|\.endDate \?\? [\w.!]*startDate\)?)\s*>=\s*(today|NOW\.iso|ctx\.today\(\))/;
  for (const p of files(join(root, 'web'))) {
    const rel = relative(root, p).split(sep).join('/');
    if (ALLOWED[rel]) continue;
    readFileSync(p, 'utf8').split('\n').forEach((line, i) => {
      assert.ok(!dateOnly.test(line), `${rel}:${i + 1} picks events by day alone, so ones that ended today stay listed. Use stillOn (web/home.js).\n  ${line.trim()}`);
    });
  }
});
