// Dec 19 2026 guard: on Dec 15 one "could not connect" from Geofabrik failed the weekly markets
// extract, and nothing retried it: `curl --retry` skips connection failures unless told
// --retry-all-errors, so the markets went a week without a refresh (#445). Every download a
// workflow makes retries every kind of failure, with a pause long enough for a blip to pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const dir = new URL('../.github/workflows/', import.meta.url);
test('every curl in a workflow retries connection failures too, with a pause', () => {
  const bad = [];
  for (const f of readdirSync(dir).filter((n) => /\.ya?ml$/.test(n))) {
    readFileSync(new URL(f, dir), 'utf8').split('\n').forEach((line, i) => {
      if (!/(^|[\s;|&(])curl\s/.test(line) || /^\s*#/.test(line)) return;
      if (!/--retry-all-errors/.test(line) || !/--retry-delay\s+\d+/.test(line)) bad.push(`${f}:${i + 1}`);
    });
  }
  assert.deepEqual(bad, [], 'add --retry 5 --retry-all-errors --retry-delay 30 to these downloads');
});
