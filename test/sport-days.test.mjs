import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weekendOf, mergePlaces } from '../web/sport-days.js';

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
