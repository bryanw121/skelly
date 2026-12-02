// Dec 2, 2026: sources that answered "ok" but listed nothing were never reported (the city
// pickleball schedule after its review date, Holy Pickle). lib/quiet.js reports them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { nextYield, quietReport, quietSources, QUIET_H, QUIET_NEW_H } from '../lib/quiet.js';

const H = 3600e3;
const T0 = Date.parse('2026-12-01T12:00:00Z');
const row = (id, count, extra = {}) => ({ feed: 'schedule', region: 'austin', id, name: id.toUpperCase(), ok: true, count, ...extra });

/** Runs the rows through nextYield every hour from T0 for `hours` hours; `at(h)` gives that hour's rows. */
function run(hours, at) {
  let state = {};
  for (let h = 0; h <= hours; h++) state = nextYield(state, at(h), T0 + h * H);
  return state;
}

test('a source that listed things and then nothing for 12 hours went quiet', () => {
  const rows = (h) => [row('city', h < 5 ? 16 : 0), row('busy', 20)];
  const early = run(4 + QUIET_H - 1, rows);
  assert.deepEqual(quietSources(early, rows(16), T0 + (4 + QUIET_H - 1) * H), []);
  const late = run(4 + QUIET_H, rows);
  const q = quietSources(late, rows(17), T0 + (4 + QUIET_H) * H);
  assert.deepEqual(q.map((r) => [r.id, r.why, r.had]), [['city', 'quiet', 16]]);
  assert.match(quietReport(q), /\*\*CITY\*\* \(`city`, austin, schedule\): lists \*\*nothing\*\* since Tue, Dec 1 \(had 16\)/);
});

test('a source that never listed anything is reported after 48 hours', () => {
  const rows = () => [row('holy', 0)];
  assert.deepEqual(quietSources(run(QUIET_NEW_H - 1, rows), rows(), T0 + (QUIET_NEW_H - 1) * H), []);
  const q = quietSources(run(QUIET_NEW_H, rows), rows(), T0 + QUIET_NEW_H * H);
  assert.deepEqual(q.map((r) => r.why), ['never']);
  assert.match(quietReport(q), /has listed \*\*nothing\*\* since tracking began/);
});

test('a sharp drop below its usual count is reported; a normal dip is not', () => {
  const state = run(30, (h) => [row('aces', h < 30 ? 40 : 8), row('dip', h < 30 ? 40 : 30)]);
  const q = quietSources(state, [row('aces', 8), row('dip', 30)], T0 + 30 * H);
  assert.deepEqual(q.map((r) => [r.id, r.why]), [['aces', 'drop']]);
  assert.match(quietReport(q), /lists 8, usually about 3\d/);
});

test('failing reads, quietOk sources and new sources are left alone; old ones are forgotten', () => {
  const rows = () => [row('down', 0, { ok: false }), row('seasonal', 0)];
  const state = run(QUIET_NEW_H + 1, rows);
  assert.deepEqual(quietSources(state, rows(), T0 + (QUIET_NEW_H + 1) * H, new Set(['seasonal'])), []);
  const later = nextYield(state, [], T0 + 40 * 864e5);
  assert.deepEqual(later, {});
  assert.equal(quietReport([]), '');
});

test('scripts/check-quiet.mjs covers every city and feed, keeps its memory, writes the issue body', () => {
  const dir = mkdtempSync(join(tmpdir(), 'quiet-'));
  for (const [city, sources] of [['austin', [{ id: 'empty-a', name: 'Empty A', ok: true, count: 0 }]], ['newcity', [{ id: 'empty-n', name: 'Empty N', ok: true, count: 0 }, { id: 'full', ok: true, count: 5 }]]]) {
    mkdirSync(join(dir, 'regions', city), { recursive: true });
    writeFileSync(join(dir, 'regions', city, 'schedule.json'), JSON.stringify({ sources }));
  }
  writeFileSync(join(dir, 'programs.json'), JSON.stringify({ sources: [{ id: 'empty-p', ok: true, count: 0, regions: ['austin'] }] }));
  writeFileSync(join(dir, 'events-sources.json'), JSON.stringify({ sources: [{ id: 'empty-e', ok: true, count: 0 }] }));
  const go = (now) => spawnSync(process.execPath, ['scripts/check-quiet.mjs', dir, String(now)], { encoding: 'utf8' });
  let r = go(T0);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /All 5 sources list something/);
  r = go(T0 + (QUIET_NEW_H + 1) * H);
  assert.equal(r.status, 0, r.stderr);
  for (const id of ['empty-a', 'empty-n', 'empty-p', 'empty-e']) assert.match(r.stdout, new RegExp(`\`${id}\``));
  assert.doesNotMatch(r.stdout, /`full`/);
  const memory = JSON.parse(readFileSync(join(dir, 'source-yield.json'), 'utf8'));
  assert.equal(memory.sources['schedule:empty-a'].firstSeen, new Date(T0).toISOString());
  assert.match(readFileSync('scrape-failures/quiet.md', 'utf8'), /Sources|list nothing/);
});
