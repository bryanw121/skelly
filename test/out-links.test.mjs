// Links out to a venue on the chosen day, and a session's sign-up (web/out-links.ts, moved out of app.js, #191).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calendarOn, onDay, signupOf } from '../web/out-links.ts';

const DAY = '2026-10-26';

test('booking pages that take a date open on it; the rest open as they are', () => {
  assert.equal(onDay('https://x.podplay.app/book/main?pod=1', DAY), `https://x.podplay.app/book/main/${DAY}?pod=1`);
  assert.equal(onDay('https://x.podplay.app/book/main/2026-01-01', DAY), `https://x.podplay.app/book/main/${DAY}`);
  assert.equal(onDay('https://playtennis.usta.com/Town/Booking/BookByDate', DAY), `https://playtennis.usta.com/Town/Booking/BookByDate#?date=${DAY}&role=guest`);
  assert.match(onDay('https://apps.daysmartrecreation.com/dash/x/#/calendar?start=2026-01-01', DAY), new RegExp(`start=${DAY}&end=${DAY}`));
  assert.match(onDay('https://apps.daysmartrecreation.com/dash/calendar', DAY), new RegExp(`start=${DAY}&end=${DAY}`));
  for (const u of ['https://example.test/book', 'not a link', '', null]) assert.equal(onDay(u, DAY), u);
  assert.equal(calendarOn({ calendarDay: 'https://x.test/?d={date}' }, DAY), `https://x.test/?d=${DAY}`);
  assert.equal(calendarOn({ calendar: 'https://x.test/' }, DAY), 'https://x.test/');
});

test('a sign-up is a link, a drop-in or nothing; a canceled session offers none', () => {
  const x = (signup, k = 'fresh') => signupOf({ date: DAY, f: { k }, signup });
  assert.deepEqual(x({ url: 'https://x.test/' }), { kind: 'link', url: 'https://x.test/', label: 'Sign up' });
  assert.deepEqual(x({ url: 'https://x.test/', dropIn: true }), { kind: 'dropin', label: 'Drop in', url: 'https://x.test/' });
  assert.deepEqual(x({ label: 'Just show up' }), { kind: 'dropin', label: 'Just show up' });
  assert.deepEqual([x(undefined), x({ url: 'https://x.test/' }, 'canceled'), x({ url: 'https://x.test/' }, 'expired')], Array(3).fill({ kind: 'none' }));
});
