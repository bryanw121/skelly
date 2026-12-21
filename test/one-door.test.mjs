// Data leaves only through /v1 (CLAUDE.md, #330). /api/sessions handed out 60 days of every city
// with no key or limit for two months; this fails the next address that reads Skelly's rows
// without the gate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { repoPath } from '../lib/paths.js';

/** The gate itself, the only reader (/api/check reads one session by its id, never a list). */
const MAY_READ = {
  'v1.js': 'the gate',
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

/** An api file and every file of ours it imports, as { path: code }. */
function withImports(path, seen = {}) {
  if (seen[path] !== undefined) return seen;
  seen[path] = code(readFileSync(path, 'utf8'));
  for (const [, to] of seen[path].matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g)) if (/\.m?js$/.test(to)) withImports(join(dirname(path), to), seen);
  return seen;
}
const PUBLISHED_FILE = /skelly\/data\/|public\/data\/(regions|schedule|occurrences|events|programs|courts|index)/;

// /api/check fell back to the published schedule.json until Dec 21 2026, from a copy deployed with it.
test('no function reads the published files or is deployed with a copy of them (#330)', () => {
  const { functions } = JSON.parse(readFileSync(repoPath('vercel.json'), 'utf8'));
  assert.deepEqual(Object.entries(functions).filter(([, f]) => /public|\bdata\b/.test(f.includeFiles ?? '')).map(([name]) => name), []);
  for (const f of readdirSync(repoPath('api')).filter((x) => x.endsWith('.js'))) {
    const files = withImports(repoPath(`api/${f}`));
    assert.deepEqual(Object.keys(files).filter((p) => PUBLISHED_FILE.test(files[p])).map((p) => relative(repoPath('.'), p)), [], `api/${f}`);
  }
});

test('the rule sees the ways the closed /api/sessions read its rows', () => {
  assert.ok(readsRows("const r = await queryOccurrences(d, q);"));
  assert.ok(readsRows("export const FEED_URL = 'https://bryanw121.github.io/skelly/data/occurrences.json';"));
  assert.ok(readsRows('await db.query("select data from occurrences")'));
  assert.ok(!readsRows("// the same rows as occurrences.json\nimport { x } from '../lib/y.js';"));
});
