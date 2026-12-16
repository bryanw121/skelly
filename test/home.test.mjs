// The Events home after the revamp (#249): web/home.js, web/saved.js and the Saved calendar file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WHATS, matchesWhat, whatFromOld, isFree, normalWhen, whenDays, whenLabel, hoursOf, onNow, maybeToday, todayPill, doneToday, fmtSpan, fmtMi, placeName, kicker, tileWhen, rowMeta, narrow, byNear, homeView, countFor, dayLabel, directionsUrl, foundOn, addDays, dayName } from '../web/home.js';
import { savedEvent, savedSession, toggle, prune, byDay, load, store } from '../web/saved.js';
import { icsAll } from '../web/calendar.js';

const TODAY = '2026-11-28'; // a Saturday
const ev = (o) => ({ id: o.id ?? o.title, title: 'Thing', venue: 'Somewhere', city: 'Plano', startDate: TODAY, sourceUrl: 'https://example.test/x', source: 'AllEvents', ...o });

test('what: each choice matches its topics, kinds or tags; none chosen matches all', () => {
  assert.equal(WHATS.length, 9);
  const matcha = ev({ title: 'Matcha pop-up', kind: 'popup' });
  const market = ev({ title: 'Makers market', kind: 'weekly' });
  const lights = ev({ title: 'Tree lighting', kind: 'seasonal' });
  const asian = ev({ title: 'Mochi stand', tags: ['asian-inspired'] });
  assert.equal(matchesWhat(matcha, []), true);
  assert.equal(matchesWhat(matcha, ['popups']), true);
  assert.equal(matchesWhat(matcha, ['food']), true);
  assert.equal(matchesWhat(market, ['popups']), false);
  assert.equal(matchesWhat(market, ['markets']), true);
  assert.equal(matchesWhat(lights, ['holiday']), true);
  assert.equal(matchesWhat(lights, ['art', 'kids']), true);
  assert.equal(matchesWhat(asian, ['asian']), true);
  assert.equal(matchesWhat(asian, ['nope']), false);
  assert.equal(whatFromOld('popup'), 'popups');
  assert.equal(whatFromOld('asian-inspired'), 'asian');
  assert.equal(whatFromOld('x'), null);
  assert.equal(isFree(ev({ price: 'Free' })), true);
  assert.equal(isFree(ev({ price: '$5' })), false);
});

test('when: today by default; tomorrow, weekend, now, all and a future date; past dates read as today', () => {
  assert.equal(normalWhen(undefined, TODAY), 'today');
  assert.equal(normalWhen('weekend', TODAY), 'weekend');
  assert.equal(normalWhen('2026-11-29', TODAY), 'tomorrow');
  assert.equal(normalWhen(TODAY, TODAY), 'today');
  assert.equal(normalWhen('2026-12-05', TODAY), '2026-12-05');
  assert.equal(normalWhen('2026-11-01', TODAY), 'today');
  assert.equal(normalWhen('junk', TODAY), 'today');
  assert.equal(whenDays('all', TODAY), null);
  assert.deepEqual(whenDays('tomorrow', TODAY), { from: '2026-11-29', to: '2026-11-29' });
  assert.deepEqual(whenDays('weekend', TODAY), { from: TODAY, to: '2026-11-29' });
  assert.equal(whenLabel('2026-12-05', TODAY), 'Sat, Dec 5');
  assert.equal(whenLabel('now', TODAY), 'Happening now');
  assert.equal(whenLabel('all', TODAY), 'Coming up');
  assert.equal(dayLabel(TODAY, TODAY), 'Today · Sat, Nov 28');
  assert.equal(dayLabel('2026-11-29', TODAY), 'Tomorrow · Sun, Nov 29');
  assert.equal(dayName(addDays(TODAY, 3)), 'Tue, Dec 1');
});

test('hours: on now inside its hours; a start alone counts three hours; done for the day after', () => {
  assert.deepEqual(hoursOf(ev({ startTime: '18:00', endTime: '01:00' })), [1080, 1500]);
  assert.deepEqual(hoursOf(ev({ startTime: '18:00', endTime: '18:00' })), [1080, null]);
  assert.equal(hoursOf(ev({})), null);
  const pm = ev({ startTime: '14:00', endTime: '18:00' });
  assert.equal(onNow(pm, TODAY, 13 * 60), false);
  assert.equal(onNow(pm, TODAY, 15 * 60), true);
  assert.equal(onNow(pm, TODAY, 18 * 60), false);
  assert.equal(onNow(ev({}), TODAY, 0), false, 'no hours listed: never "on now"');
  assert.equal(maybeToday(ev({}), TODAY), true, 'it is "Maybe today" instead');
  assert.equal(todayPill(ev({}), TODAY, 600), 'maybe');
  assert.equal(todayPill(pm, TODAY, 15 * 60), 'now');
  assert.equal(todayPill(pm, TODAY, 13 * 60), null);
  assert.equal(onNow(ev({ startDate: '2026-11-29' }), TODAY, 600), false);
  assert.equal(onNow(ev({ startTime: '19:00' }), TODAY, 21 * 60), true);
  assert.equal(doneToday(pm, 18 * 60), true);
  assert.equal(doneToday(pm, 17 * 60), false);
  assert.equal(doneToday(ev({}), 23 * 60), false);
});

test('words: compact hours, miles, place, kicker, tile and row lines', () => {
  assert.equal(fmtSpan('19:00'), '7 PM');
  assert.equal(fmtSpan('16:00', '23:00'), '4–11 PM');
  assert.equal(fmtSpan('10:00', '14:00'), '10 AM–2 PM');
  assert.equal(fmtSpan('12:00', '18:00'), '12–6 PM');
  assert.equal(fmtSpan('18:30', '18:30'), '6:30 PM');
  assert.equal(fmtSpan(undefined), '');
  assert.equal(fmtMi(0.4), '<1 mi');
  assert.equal(fmtMi(2.44), '2.4 mi');
  assert.equal(fmtMi(17.2), '17 mi');
  assert.equal(fmtMi(null), '');
  assert.equal(placeName(ev({ venue: 'Eisemann Center, 2351 Performance Dr, Richardson' })), 'Eisemann Center');
  assert.equal(placeName(ev({ venue: '8843 Coleman Blvd', city: 'Frisco' })), 'Frisco');
  assert.equal(kicker(ev({ title: 'Matcha cart', kind: 'popup' })), 'MATCHA · POP-UP');
  assert.equal(kicker(ev({ title: 'Plano Farmers Market', kind: 'weekly' })), 'FARMERS MARKET');
  assert.equal(kicker(ev({ title: 'Something', kind: 'seasonal' })), 'SEASONAL');
  assert.equal(kicker(ev({ title: 'Something' })), '');
  assert.equal(tileWhen(ev({ endDate: '2026-12-02' }), TODAY), 'all week');
  assert.equal(tileWhen(ev({ endDate: '2026-12-13' }), TODAY), 'through Sun, Dec 13');
  assert.equal(tileWhen(ev({ startTime: '14:00', endTime: '18:00' }), TODAY), 'until 6 PM');
  assert.equal(tileWhen(ev({ startTime: '14:00' }), TODAY), 'from 2 PM');
  assert.equal(tileWhen(ev({}), TODAY), 'all day');
  assert.equal(rowMeta(ev({ startTime: '19:00', venue: 'Eisemann Center, 1 Main' }), { day: TODAY, miles: 2.4 }), '7 PM · 2.4 mi · Eisemann Center');
  assert.equal(rowMeta(ev({ startTime: '11:00', endTime: '20:00', venue: 'Legacy West', endDate: '2026-12-13' }), { day: TODAY, miles: 8.7 }), '11 AM–8 PM · 8.7 mi · Legacy West · through Sun, Dec 13');
  assert.equal(rowMeta(ev({ venue: 'Legacy West', endDate: '2026-11-29' }), { day: null, miles: null }), 'Sat, Nov 28 – Sun, Nov 29 · Legacy West');
  assert.equal(directionsUrl(ev({ lat: 33, lng: -96.7 })), 'https://www.google.com/maps/dir/?api=1&destination=33%2C-96.7');
  assert.equal(directionsUrl(ev({})), 'https://www.google.com/maps/dir/?api=1&destination=Somewhere%2C%20Plano');
  assert.equal(foundOn(ev({ sourceUrl: 'https://www.instagram.com/p/x/' })), 'Instagram');
  assert.equal(foundOn(ev({ source: 'Visit Plano / Visit Fort Worth' })), 'Visit Plano');
});

test('the list: narrowed, nearest first; only timed events in On now tiles; today leaves out the tiles and what has finished', () => {
  const mi = { near: 1, mid: 3, far: 9, gone: 2, later: 5 };
  const milesOf = (e) => mi[e.id] ?? null;
  const events = [
    ev({ id: 'far', title: 'Far lights', kind: 'seasonal', startTime: '18:00', endTime: '22:00' }),
    ev({ id: 'near', title: 'Near matcha', kind: 'popup', endDate: '2026-12-01' }),
    ev({ id: 'mid', title: 'Mid market', kind: 'weekly', startTime: '19:00', endTime: '21:00', price: 'Free' }),
    ev({ id: 'gone', title: 'Morning thing', startTime: '08:00', endTime: '10:00' }),
    ev({ id: 'later', title: 'Tomorrow thing', startDate: '2026-11-29' }),
    ev({ id: 'past', title: 'Over', startDate: '2026-11-20', endDate: '2026-11-21' }),
  ];
  const v = homeView(events, { when: 'today', today: TODAY, nowMin: 12 * 60, milesOf });
  assert.deepEqual(v.rail.events.map((e) => e.id), [], 'near has no hours: not On now');
  assert.deepEqual(v.sections.map((s) => s.key), [TODAY]);
  assert.deepEqual(v.sections[0].events.map((e) => e.id), ['near', 'mid', 'far'], 'it is in today\'s list (Maybe today)');
  assert.equal(countFor(events, { when: 'today', today: TODAY, nowMin: 12 * 60, milesOf }), 3);
  const wk = homeView(events, { when: 'weekend', today: TODAY, nowMin: 12 * 60, milesOf });
  assert.deepEqual(wk.sections.map((s) => [s.key, s.events.map((e) => e.id)]), [[TODAY, ['near', 'mid', 'far']], ['2026-11-29', ['later']]]);
  const all = homeView(events, { when: 'all', today: TODAY, nowMin: 12 * 60, milesOf });
  assert.equal(all.count, 4, 'Everything coming up leaves out the 8–10 AM event at noon (Dec 15 2026: it used to list it)');
  assert.ok(!all.sections.flatMap((x) => x.events).some((e) => e.id === 'gone'));
  assert.deepEqual(homeView(events, { when: 'now', today: TODAY, nowMin: 19 * 60 + 30, milesOf }).sections[0].events.map((e) => e.id), ['mid', 'far']);
  assert.deepEqual(narrow(events, { whats: ['markets'] }).map((e) => e.id), ['mid']);
  assert.deepEqual(narrow(events, { free: true }).map((e) => e.id), ['mid']);
  assert.deepEqual(narrow(events, { far: 2 }, milesOf).map((e) => e.id).sort(), ['gone', 'near']);
  assert.deepEqual(narrow(events, { q: 'matcha' }).map((e) => e.id), ['near']);
  assert.deepEqual(byNear(events.slice(0, 3)).map((e) => e.id), ['far', 'mid', 'near']); // no distances: soonest start, untimed last
});

test('saved: copies, toggle, prune, by day, and the browser copy tolerates storage failures', () => {
  const e = ev({ id: 'e1', startTime: '14:00', endTime: '18:00', lat: 33, lng: -96 });
  const a = savedEvent(e, 'dallas');
  assert.equal(a.key, 'ev:e1');
  assert.equal(a.region, 'dallas');
  const s = savedSession({ id: 's1', title: 'Sand', start: '18:00', end: '21:00', signup: { url: 'https://x.test' } }, '2026-11-30', 'dallas');
  assert.equal(s.key, 's:s1:2026-11-30');
  let list = toggle([], a);
  list = toggle(list, s);
  assert.equal(list.length, 2);
  assert.equal(toggle(list, a).length, 1);
  const run = { ...savedEvent(ev({ id: 'run', startDate: '2026-11-20', endDate: '2026-12-13' }), 'dallas') };
  const old = savedEvent(ev({ id: 'old', startDate: '2026-11-01' }), 'dallas');
  assert.deepEqual(prune([a, old, run], TODAY).map((x) => x.id), ['e1', 'run']);
  assert.deepEqual(byDay([s, a, run], TODAY).map((d) => [d.day, d.items.map((x) => x.id)]), [[TODAY, ['run', 'e1']], ['2026-11-30', ['s1']]]);
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  store([a], storage);
  assert.deepEqual(load(storage).map((x) => x.key), ['ev:e1']);
  assert.deepEqual(load({ getItem: () => '{bad' }), []);
  assert.deepEqual(load({ getItem: () => { throw new Error('off'); } }), []);
  store([a], { setItem: () => { throw new Error('full'); } }); // no throw
});

test('Add all to calendar: one file, a reminder an hour before a timed start, the day before for a whole day', () => {
  const ics = icsAll([
    { uid: 'a', title: 'Sand, open', date: '2026-11-30', start: '18:00', end: '21:00', tz: 'America/Chicago', location: 'Coppell', url: 'https://x.test' },
    { uid: 'b', title: 'Market', date: '2026-12-05', tz: 'America/Chicago' },
  ], { now: new Date('2026-11-28T12:00:00Z') });
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 2);
  assert.match(ics, /DTSTART;TZID=America\/Chicago:20261130T180000/);
  assert.match(ics, /SUMMARY:Sand\\, open/);
  assert.match(ics, /TRIGGER:-PT60M/);
  assert.match(ics, /DTSTART;VALUE=DATE:20261205/);
  assert.match(ics, /TRIGGER:-PT15H/);
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
});

test('when: a range of days (#350), in either order; clamped to today; one day reads as that day', () => {
  assert.equal(normalWhen('2026-12-10..2026-12-14', TODAY), '2026-12-10..2026-12-14');
  assert.equal(normalWhen('2026-12-14..2026-12-10', TODAY), '2026-12-10..2026-12-14');
  assert.equal(normalWhen('2026-11-20..2026-12-02', TODAY), `${TODAY}..2026-12-02`, 'starts today when it began earlier');
  assert.equal(normalWhen('2026-11-01..2026-11-05', TODAY), 'today', 'a range already over');
  assert.equal(normalWhen('2026-12-05..2026-12-05', TODAY), '2026-12-05');
  assert.equal(normalWhen('2026-11-29..2026-11-29', TODAY), 'tomorrow');
  assert.deepEqual(whenDays('2026-12-10..2026-12-14', TODAY), { from: '2026-12-10', to: '2026-12-14' });
  assert.equal(whenLabel('2026-12-10..2026-12-14', TODAY), 'Thu, Dec 10 – Mon, Dec 14');
});

// "On now" for an event whose hours aren't listed misled people (Dec 7 2026): no part of the page
// may say a thing is on now from the day alone. Labels saying so come from onNow / todayPill.
test('nothing says "on now" from the day alone', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const dir = new URL('../web/components/', import.meta.url);
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.tsx'))) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    if (!/Happening now/.test(src)) continue;
    assert.doesNotMatch(src, /\bisOn\(/, `${f} labels something "now" and calls isOn (day only); use onNow or todayPill`);
  }
});

// Bryan (Dec 12 2026): the label is "Happening now", not "On now". No page code may show "On now"
// as text again: in a string ('On now', "On now", `On now`) or between JSX tags (>On now<).
test('the page says "Happening now", never "On now"', async () => {
  const { readdirSync, readFileSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const root = fileURLToPath(new URL('../web/', import.meta.url));
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  const shown = /['"`>]\s*On now\b/;
  for (const f of walk(root).filter((x) => /\.(tsx?|jsx?|html)$/.test(x))) {
    const lines = readFileSync(f, 'utf8').split('\n');
    lines.forEach((l, i) => {
      if (/^\s*(\/\/|\/?\*|<!--)/.test(l)) return;
      assert.doesNotMatch(l, shown, `${f}:${i + 1} shows "On now"; say "Happening now"`);
    });
  }
});
