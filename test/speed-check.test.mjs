import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overBudget, speedReport, MIN_LOADS } from '../lib/speed-check.js';

const row = (tab, device_type, loads, p50, p90) => ({ tab, device_type, loads, p50, p90, data_p50: 300 });

test('over budget: phones only, enough loads, slowest first', () => {
  const rows = [row('Events', 'Phone', 50, 1200, 3600), row('Sports', 'Phone', 50, 900, 4200), row('Map', 'Phone', MIN_LOADS - 1, 2000, 9000), row('Events', 'Computer', 80, 800, 5000), row('Saved', 'Phone', 30, 400, 900)];
  assert.deepEqual(overBudget(rows, 3000).map((r) => r.tab), ['Sports', 'Events']);
  const { markdown, over } = speedReport(rows, 3000);
  assert.equal(over.length, 2);
  assert.match(markdown, /\| Sports \| Phone \| 50 \| 0\.9 s \| 4\.2 s \| 0\.3 s \|/);
  assert.match(markdown, /Over budget:\*\* Sports \(4\.2 s\), Events \(3\.6 s\)/);
  assert.match(speedReport([row('Events', 'Phone', 50, 900, 1500)], 3000).markdown, /Every tab is within budget/);
  assert.equal(speedReport(null).over.length, 0);
});
