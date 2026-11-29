import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grown, grownReport } from '../lib/data-size.js';

test('grown: only files over 50 KB that grew more than 25%, biggest jump first; new files are fine', () => {
  const before = new Map([['a.json', 100_000], ['b.json', 100_000], ['small.json', 1_000], ['c.json', 200_000]]);
  const after = new Map([['a.json', 126_000], ['b.json', 125_000], ['small.json', 40_000], ['c.json', 600_000], ['new.json', 900_000]]);
  assert.deepEqual(grown(before, after).map((r) => r.file), ['c.json', 'a.json']);
  assert.match(grownReport(grown(before, after)), /`c\.json`: 195 KB → 586 KB \(\+200%\)/);
  assert.equal(grownReport([]), '');
});
