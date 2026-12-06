import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthGrid, addMonths, monthOf, pickedRange, tapDay } from '../web/day-grid.js';

test('monthGrid: Sunday-first weeks with blanks outside the month', () => {
  const dec = monthGrid('2026-12'); // Dec 1, 2026 is a Tuesday
  assert.deepEqual(dec[0], [null, null, '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']);
  assert.equal(dec.at(-1).filter(Boolean).at(-1), '2026-12-31');
  assert.ok(dec.every((w) => w.length === 7));
  assert.equal(monthGrid('2027-02').flat().filter(Boolean).length, 28);
});

test('addMonths and monthOf', () => {
  assert.equal(addMonths('2026-12', 1), '2027-01');
  assert.equal(addMonths('2027-01', -1), '2026-12');
  assert.equal(monthOf('2026-12-02'), '2026-12');
});

test('the calendar range (#350): tap a start, tap an end; an earlier end swaps; a tap after a range starts over', () => {
  let r = { from: null, to: null };
  r = tapDay(r, '2026-12-10'); assert.deepEqual(r, { from: '2026-12-10', to: null });
  r = tapDay(r, '2026-12-14'); assert.deepEqual(r, { from: '2026-12-10', to: '2026-12-14' });
  r = tapDay(r, '2026-12-20'); assert.deepEqual(r, { from: '2026-12-20', to: null }, 'starts over');
  r = tapDay(r, '2026-12-18'); assert.deepEqual(r, { from: '2026-12-18', to: '2026-12-20' }, 'an earlier end swaps');
  assert.deepEqual(tapDay({ from: '2026-12-10', to: null }, '2026-12-10'), { from: '2026-12-10', to: null }, 'the same day twice is that day');
  assert.deepEqual(pickedRange('2026-12-14..2026-12-10', '2026-12-06'), { from: '2026-12-10', to: '2026-12-14' });
  assert.deepEqual(pickedRange('2026-12-10', '2026-12-06'), { from: '2026-12-10', to: null });
  assert.deepEqual(pickedRange('today', '2026-12-06'), { from: '2026-12-06', to: null });
});
