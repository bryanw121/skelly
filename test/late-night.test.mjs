// Late at night (Dec 5 2026): at 11:57 PM in Seattle, Events showed "Nothing else on later today"
// while the city said 120 events, and the footer said "checked Sat, Dec 5" on Friday night (the
// UTC day). Today now rolls to tomorrow when nothing is left, and days come from the city's clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homeView, countFor } from '../web/home.js';
import { checkedOn } from '../web/events-ui.js';

const TODAY = '2026-12-04';
const ev = (id, startDate, extra = {}) => ({ id, title: id, startDate, sourceUrl: `https://example.test/${id}`, source: 'Example', ...extra });
const EVENING = ev('evening', TODAY, { startTime: '18:00', endTime: '20:00' });
const TOMORROW = [ev('market', '2026-12-05', { startTime: '10:00', endTime: '15:00' }), ev('parade', '2026-12-05', { startTime: '17:00' })];
const RUN = ev('lights', '2026-11-28', { endDate: '2026-12-31' });

test('Today is never empty when tomorrow has events, at any hour', () => {
  for (let h = 0; h < 24; h++) {
    const v = homeView([EVENING, ...TOMORROW, RUN], { when: 'today', today: TODAY, nowMin: h * 60 + 57 });
    assert.ok(v.sections.length > 0, `${h}:57 shows something`);
    const showsToday = v.sections[0].key === TODAY;
    assert.equal(v.rolled, !showsToday, `${h}:57 rolls only when today has nothing left`);
    if (v.rolled) assert.deepEqual(v.sections[0].events.map((e) => e.id).sort(), ['lights', 'market', 'parade']);
  }
  const late = homeView([EVENING, ...TOMORROW, RUN], { when: 'today', today: TODAY, nowMin: 23 * 60 + 57 });
  assert.equal(late.sections[0].label, 'Tomorrow · Sat, Dec 5');
  assert.deepEqual(late.rail.events.map((e) => e.id), [], 'lights lists no hours: never "On now" (Dec 7 2026)');
  assert.equal(countFor([EVENING, ...TOMORROW, RUN], { when: 'today', today: TODAY, nowMin: 23 * 60 + 57 }), 3);
  const noon = homeView([EVENING, ...TOMORROW, RUN], { when: 'today', today: TODAY, nowMin: 12 * 60 });
  assert.deepEqual(noon.sections[0].events.map((e) => e.id).sort(), ['evening', 'lights'], 'by day, lights is in Today (Maybe today)');
  const empty = homeView([EVENING], { when: 'today', today: TODAY, nowMin: 23 * 60 });
  assert.deepEqual([empty.sections.length, empty.rolled], [0, false], 'nothing tomorrow either: the empty message as before');
  assert.equal(homeView([...TOMORROW], { when: 'weekend', today: TODAY, nowMin: 23 * 60 }).rolled, false, 'only Today rolls');
});

test('checkedOn: the day in the city, not the UTC day', () => {
  assert.equal(checkedOn('2026-12-05T07:57:00Z', 'America/Los_Angeles'), '2026-12-04');
  assert.equal(checkedOn('2026-12-05T07:57:00Z', 'America/Chicago'), '2026-12-05');
  assert.equal(checkedOn('nope', 'America/Chicago'), null);
  assert.equal(checkedOn(null, 'America/Chicago'), null);
});

// The pattern behind the footer: slicing a timestamp's first ten characters gives the UTC day.
test('the site never takes a day from a timestamp by slicing it', () => {
  const files = [];
  const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(js|ts|tsx)$/.test(f)) files.push(p); } };
  walk('web');
  const bad = [];
  for (const f of files) readFileSync(f, 'utf8').split('\n').forEach((l, i) => {
    if (/(generatedAt|checkedAt|At|\bgen)\??\.slice\(0,\s*10\)/.test(l)) bad.push(`${f}:${i + 1}: ${l.trim().slice(0, 100)}`);
  });
  assert.deepEqual(bad, [], 'use checkedOn(timestamp, timeZone) from web/events-ui.js');
});
