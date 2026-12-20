// Data leaves only through /v1 (CLAUDE.md, #330). /api/sessions handed out 60 days of every city
// with no key or limit for two months; this fails the next address that reads Skelly's rows
// without the gate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { repoPath } from '../lib/paths.js';

/** The gate itself, and what may read rows beside it. This list only shrinks. */
const MAY_READ = {
  'v1.js': 'the gate',
  'check.js': "answers one session's status at its source, never a list",
};
/** Functions and files that hold whole lists of sessions, events or programs. */
const ROWS = [
  /\bquery(Occurrences|Events|Programs|Parts|Cities)\b/,
  /\bloadPublished\w*/,
  /\bfrom\s+(public\.)?(events|occurrences|sessions|programs|program_feeds|city_parts)\b/i,
  /(occurrences|schedule|programs|events)\.json|public\/data\b/,
];
const code = (s) => s.replace(/^\s*(\/\/|\*|\/\*).*$/gm, '');
const readsRows = (source) => ROWS.some((re) => re.test(code(source)));

test('only /v1 reads lists of sessions, events or programs (#330)', () => {
  const readers = readdirSync(repoPath('api')).filter((f) => f.endsWith('.js') && readsRows(readFileSync(repoPath(`api/${f}`), 'utf8')));
  assert.deepEqual(readers.sort(), Object.keys(MAY_READ).sort(), 'a new reader belongs in /v1 (lib/gate.js); a closed one leaves the list');
});

test('only /api/check is deployed with a copy of the published data', () => {
  const { functions } = JSON.parse(readFileSync(repoPath('vercel.json'), 'utf8'));
  const bundled = Object.entries(functions).filter(([, f]) => /public\/data/.test(f.includeFiles ?? '')).map(([name]) => name);
  assert.deepEqual(bundled, ['api/check.js']);
});

test('the rule sees the ways the closed /api/sessions read its rows', () => {
  assert.ok(readsRows("const r = await queryOccurrences(d, q);"));
  assert.ok(readsRows("export const FEED_URL = 'https://bryanw121.github.io/skelly/data/occurrences.json';"));
  assert.ok(readsRows('await db.query("select data from occurrences")'));
  assert.ok(!readsRows("// the same rows as occurrences.json\nimport { x } from '../lib/y.js';"));
});
