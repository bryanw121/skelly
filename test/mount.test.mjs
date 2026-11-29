// #252: Preact's render() keeps whatever an element held before its first draw, which left the
// static "Loading events…" placeholders under the lists for good. Every draw goes through
// web/components/mount.ts, which clears them; this keeps a new component from calling render().
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const files = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : /\.(m?js|tsx?)$/.test(n) ? [p] : [];
});

test('only web/components/mount.ts imports render from preact', () => {
  const bad = files('web').filter((f) => !f.endsWith('mount.ts'))
    .filter((f) => /import\s*\{[^}]*\brender\b[^}]*\}\s*from\s*['"]preact['"]/.test(readFileSync(f, 'utf8')));
  assert.deepEqual(bad, [], 'draw with mount() from web/components/mount.ts instead');
});

test('every static placeholder in index.html sits in an element something draws into', () => {
  const html = readFileSync('web/index.html', 'utf8');
  const holders = [...html.matchAll(/<(\w+)[^>]*\bid="([^"]+)"[^>]*>\s*<p class="loading">/g)].map((m) => m[2]);
  assert.ok(holders.length >= 4, `found ${holders}`);
  const code = files('web').map((f) => readFileSync(f, 'utf8')).join('\n');
  for (const id of holders) assert.match(code, new RegExp(`['"#]${id}['"]`), `#${id} holds a placeholder nothing replaces`);
});
