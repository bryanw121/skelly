// Tests that write fixed days must pass on any day they are run (Dec 24 2026: the picks test gave an
// event Dec 26 but ran the sender on today's clock + 2 days, so it went red on Dec 24 with no code change).
// Each file here is run with the clock moved ahead; a file joins this list when it gets fixed days.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLOCK_FREE = ['test/picks.test.mjs'];
const SHIFTS = [3, 45, 400];
// Without NODE_TEST_CONTEXT, or the inner run reports to this one and always exits 0.
const env = (days) => { const e = { ...process.env, SKELLY_CLOCK_SHIFT_DAYS: String(days) }; delete e.NODE_TEST_CONTEXT; return e; };
const root = fileURLToPath(new URL('..', import.meta.url));
const shifter = new URL('./support/shift-clock.mjs', import.meta.url).href; // a file:// URL: Windows refuses a d:\ path

test('the clock shifter really moves the clock', () => {
  const out = spawnSync(process.execPath, ['--import', shifter, '-e', 'console.log(Date.now(), new Date().getTime())'], { env: env(10), encoding: 'utf8' });
  const [a, b] = out.stdout.trim().split(' ').map(Number);
  assert.ok(a - Date.now() > 9 * 86_400_000 && b - Date.now() > 9 * 86_400_000, out.stderr);
});

for (const file of CLOCK_FREE) {
  test(`${file} passes on a later day too`, { timeout: 180_000 }, () => {
    for (const days of SHIFTS) {
      const out = spawnSync(process.execPath, ['--import', shifter, '--test', file], { cwd: root, env: env(days), encoding: 'utf8' });
      assert.equal(out.status, 0, `${file}, ${days} days from now:\n${(out.stdout.match(/^not ok.*$/gm) || []).join('\n')}\n${out.stderr.slice(-2000)}`);
    }
  });
}
