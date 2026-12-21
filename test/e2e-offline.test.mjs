// Browser tests never reach a source either (docs/testing.md): unit tests have test/support/no-network.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

test('every browser the tests start is cut off from the internet, except the live site\'s check (Dec 21 2026)', () => {
  const LIVE = ['live-map.e2e.mjs'], dir = new URL('../e2e/', import.meta.url), open = [];
  let browsers = 0;
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.mjs') && !LIVE.includes(n))) {
    for (const line of readFileSync(new URL(f, dir), 'utf8').split('\n').filter((l) => /\.launch\w*\(/.test(l))) {
      browsers++;
      if (!line.includes('...OFFLINE')) open.push(`${f}: ${line.trim()}`);
    }
  }
  assert.deepEqual(open, [], 'add ...OFFLINE (e2e/offline.mjs) to its args');
  assert.ok(browsers >= 2, `${browsers} found`);
});
