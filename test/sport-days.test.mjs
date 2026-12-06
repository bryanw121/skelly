import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weekendOf, mergePlaces, setSportDays, sportDays, sportWhen } from '../web/sport-days.js';

const weekFrom = (iso) => Array.from({ length: 7 }, (_, i) => new Date(Date.parse(`${iso}T12:00:00Z`) + i * 864e5).toISOString().slice(0, 10));

test('weekendOf: the coming Saturday and Sunday; Saturday is today and tomorrow; Sunday is today', () => {
  assert.deepEqual(weekendOf(weekFrom('2026-12-02')), [3, 4]); // Wed → Sat 5, Sun 6
  assert.deepEqual(weekendOf(weekFrom('2026-12-04')), [1, 2]); // Fri
  assert.deepEqual(weekendOf(weekFrom('2026-12-05')), [0, 1]); // Sat
  assert.deepEqual(weekendOf(weekFrom('2026-12-06')), [0]); // Sun
  assert.deepEqual(weekendOf(weekFrom('2026-12-07')), [5, 6]); // Mon
});

test('mergePlaces: each place once, the first day kept', () => {
  assert.deepEqual(mergePlaces([[{ id: 'a', d: 1 }, { id: 'b', d: 1 }], [{ id: 'a', d: 2 }, { id: 'c', d: 2 }]]), [{ id: 'a', d: 1 }, { id: 'b', d: 1 }, { id: 'c', d: 2 }]);
});

test('Sports days (#350): a date, a range, an old weekend link; clamped to the week; back to text for links', () => {
  const week = weekFrom('2026-12-02'); // Wed Dec 2 .. Tue Dec 8
  const st = { di: 0, to: 0 };
  setSportDays(st, '2026-12-04..2026-12-06', week); assert.deepEqual([st.di, st.to], [2, 4]);
  assert.deepEqual(sportDays(st, week), ['2026-12-04', '2026-12-05', '2026-12-06']);
  assert.equal(sportWhen(st, week), '2026-12-04..2026-12-06');
  setSportDays(st, '2026-12-06..2026-12-04', week); assert.deepEqual([st.di, st.to], [2, 4], 'either order');
  setSportDays(st, '2026-12-07..2026-12-20', week); assert.deepEqual([st.di, st.to], [5, 6], 'clamped to the week');
  setSportDays(st, '2026-11-20..2026-11-25', week); assert.deepEqual([st.di, st.to], [0, 0], 'outside the week is today');
  setSportDays(st, 'weekend', week); assert.deepEqual(sportDays(st, week), ['2026-12-05', '2026-12-06'], 'old links');
  setSportDays(st, '2026-12-03', week); assert.deepEqual([st.di, st.to], [1, 1]);
  assert.equal(sportWhen(st, week), '2026-12-03');
  setSportDays(st, 'today', week); assert.equal(sportWhen(st, week), 'today');
});
