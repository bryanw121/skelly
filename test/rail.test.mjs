import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepOf } from '../web/rail.js';

test('rail: a press moves whole tiles (at least one), or 80% without a tile', () => {
  assert.equal(stepOf(480, 138, 10), 3 * 148);
  assert.equal(stepOf(100, 138, 10), 148);
  assert.equal(stepOf(500, 0, 10), 400);
});
