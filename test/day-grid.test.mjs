import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthGrid, addMonths, monthOf } from '../web/day-grid.js';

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
