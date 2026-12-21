import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repoPath } from '../lib/paths.js';
import { dataSizes, grown, grownReport } from '../lib/data-size.js';

test('grown: only files over 50 KB that grew more than 25%, biggest jump first; new files are fine', () => {
  const before = new Map([['a.json', 100_000], ['b.json', 100_000], ['small.json', 1_000], ['c.json', 200_000]]);
  const after = new Map([['a.json', 126_000], ['b.json', 125_000], ['small.json', 40_000], ['c.json', 600_000], ['new.json', 900_000]]);
  assert.deepEqual(grown(before, after).map((r) => r.file), ['c.json', 'a.json']);
  assert.match(grownReport(grown(before, after)), /`c\.json`: 195 KB → 586 KB \(\+200%\)/);
  assert.equal(grownReport([]), '');
});

// #330: the check compared with the data branch, which is going away. It has to work in a checkout that has none.
test('the size check compares with what the run started from, wherever that came from', () => {
  const at = mkdtempSync(join(tmpdir(), 'skelly-size-'));
  for (const d of ['lib', 'scripts', 'public/data/regions/austin']) mkdirSync(join(at, d), { recursive: true });
  for (const f of ['lib/data-size.js', 'lib/paths.js', 'scripts/check-data-size.mjs', 'package.json']) cpSync(repoPath(f), join(at, f));
  assert.equal(spawnSync('git', ['init', '-q', at]).status, 0);
  const put = (f, bytes) => writeFileSync(join(at, 'public/data', f), 'x'.repeat(bytes));
  const check = (...a) => spawnSync(process.execPath, [join(at, 'scripts/check-data-size.mjs'), ...a], { encoding: 'utf8' });
  const report = join(at, 'scrape-failures/data-size.md');
  put('regions/austin/schedule.json', 100_000); put('events.json', 100_000); put('page-cache.json', 100_000);
  // Nothing noted: a warning and no report, which would close an open issue.
  assert.match(check().stdout, /::warning::/); assert.equal(existsSync(report), false);
  assert.deepEqual([...dataSizes(at)].sort(), [['public/data/events.json', 100_000], ['public/data/regions/austin/schedule.json', 100_000]]);
  assert.match(check('--start').stdout, /sizes of 2 data files/);
  assert.match(check().stdout, /OK \(2 files\)/); assert.equal(readFileSync(report, 'utf8'), '');
  put('regions/austin/schedule.json', 200_000); put('page-cache.json', 900_000); put('new.json', 900_000);
  check();
  const said = readFileSync(report, 'utf8');
  assert.match(said, /`public\/data\/regions\/austin\/schedule\.json`: 98 KB → 195 KB/);
  assert.equal(said.match(/^- /gm).length, 1);
  rmSync(at, { recursive: true, force: true });
});
