// #255: the Sports head folds while scrolling down and opens on a short scroll up or at the top.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextFold, FOLD_AT, TOP, UP } from '../web/fold.js';

const run = (ys, s = { folded: false, upFrom: null }) => { for (let i = 1; i < ys.length; i++) s = nextFold(s, ys[i - 1], ys[i]); return s.folded; };

test('folds only once scrolled down past the day strip', () => {
  assert.equal(run([0, 100, FOLD_AT - 1]), false);
  assert.equal(run([0, 100, FOLD_AT]), true);
});
test('a small wobble up stays folded; a real scroll up opens it', () => {
  assert.equal(run([0, 800, 790, 780]), true);
  assert.equal(run([0, 800, 800 - UP]), false);
  assert.equal(run([0, 800, 780, 760, 800 - UP]), false); // an upward run adds up
  assert.equal(run([0, 800, 780, 790, 770]), true); // going down again starts over
});
test('near the top it is always open', () => {
  assert.equal(run([0, 800, TOP]), false);
});
test('once folded, scrolling further down keeps it folded', () => {
  assert.equal(run([0, 900, 1500, 3000]), true);
});
