// The canary rewrites its recordings every week with whatever the sources list that day. A test that
// needs a certain session in one of them passes until the source changes or goes quiet, then fails
// the canary's own test run, which throws away that day's recordings from every source (Dec 15, 17
// and 19 2026: a Meetup group with no games over the holidays, a rink's new dates, a reworded city
// page). So only the tests below, which hold for any answer, read the canary's recordings; every
// other test reads a frozen copy (test/cassettes/moved/*, test/fixtures/*).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { canaryUnits } from '../lib/canary-units.js';
import { cassetteName } from '../lib/canary.js';

const ANY_ANSWER = new Set([
  'replay.test.mjs', // compares each recording with its own count
  'full-day.test.mjs', // the jobs publish what the recordings hold, also when that is nothing
  'quiet-config.test.mjs', // a source's filter against its own recording, skipped when it lists nothing
]);

const owned = canaryUnits().units.map((u) => cassetteName(u.id));
const kinds = [...new Set(owned.map((n) => n.split('/')[0]))];
// 'schedule/reclub' as a whole string (a replay), or a path into test/cassettes/schedule/ read as a
// URL or file (not after a comma: join(dir, 'test/cassettes/…') is a temporary folder).
const named = new RegExp(`['"\`](${kinds.join('|')})(?:/([a-z0-9-]+))?['"\`]|(?<!,\\s*)['"\`](?:\\./|test/|\\.\\./test/)cassettes/(?:${kinds.join('|')})/`, 'g');
/** The canary's recordings a test file reads: full names, and any path into its folders. */
export const canaryReads = (text) => [...text.matchAll(named)]
  .filter((m) => (m[1] ? owned.includes(m[2] ? `${m[1]}/${m[2]}` : m[1]) : true)).map((m) => m[0]);

test('only tests that hold for any answer read the recordings the canary rewrites', () => {
  for (const f of readdirSync(new URL('.', import.meta.url)).filter((x) => x.endsWith('.mjs') && !ANY_ANSWER.has(x) && x !== 'frozen-recordings.test.mjs')) {
    assert.deepEqual(canaryReads(readFileSync(new URL(f, import.meta.url), 'utf8')), [], `${f}: copy the recording to test/cassettes/moved/ (or test/fixtures/) and read the copy`);
  }
});

test('the check sees the ways a test can read one', () => {
  assert.equal(canaryReads("replay('schedule/reclub')").length, 1);
  assert.equal(canaryReads("replay(['moved/platform-guess', \"schedule/reclub\"])").length, 1);
  assert.equal(canaryReads("new URL('./cassettes/schedule/reclub/1.html', import.meta.url)").length, 1);
  assert.equal(canaryReads('readFileSync(`test/cassettes/programs/${id}/cassette.json`)').length, 1);
  assert.deepEqual(canaryReads("join(dir, 'test/cassettes/schedule/reclub')"), []);
  assert.deepEqual(canaryReads("replay('moved/reclub-clubs'); replay('schedule/not-a-source')"), []);
});
