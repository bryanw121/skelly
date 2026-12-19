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

// Dec 19 2026: the state extracts took 8 minutes to download, and 17 an hour later, in a job with 20
// minutes in all. A slow day at Geofabrik (or one retry) would have ended it, and more cities add
// more extracts. The job waits on a download, so a long limit costs nothing on a normal day.
test('a job that downloads map extracts has an hour', () => {
  let seen = 0;
  for (const f of readdirSync(dir).filter((n) => /\.ya?ml$/.test(n))) {
    const y = readFileSync(new URL(f, dir), 'utf8');
    if (!/curl\s[^\n]*download\.geofabrik\.de/.test(y)) continue;
    seen++;
    const limits = [...y.matchAll(/^ {4}timeout-minutes:\s*(\d+)/gm)].map((m) => Number(m[1]));
    assert.ok(limits.length && Math.min(...limits) >= 60, `${f}: timeout-minutes ${limits.join(', ') || 'missing'}, needs 60`);
  }
  assert.ok(seen, 'no workflow downloads from Geofabrik any more: drop this test');
});
