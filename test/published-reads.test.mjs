// The published data/ files the site still reads (#330). They go away once nothing reads them, so this
// list only shrinks: a new screen reads /v1 (web/v1.ts), and a reader that moved there leaves the list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { repoPath } from '../lib/paths.js';

const STILL = {
  'city-counts.ts': ['regions/*/occurrences'], // only where /v1 isn't there or doesn't answer
  'city-lists.ts': ['courts', 'programs', 'schedule'], // only where /v1 isn't there, is slow or doesn't answer
  'events-data.ts': ['events', 'regions/*/events'],
  'main.ts': ['events-summary'], // only where /v1 isn't there or doesn't answer (web/city-counts.ts)
  'sources-data.ts': ['courts', 'index', 'programs', 'regions/*/events', 'regions/*/schedule'], // only where /v1 isn't there, is slow or doesn't answer
  'sports-data.ts': ['index'], // only where /v1 isn't there, is slow or doesn't answer (web/cities.ts)
};
/** The data files a source names in an address it builds (`${base}regions/${id}/events.json`). */
const reads = (source) => [...new Set([...source.replace(/^\s*(\/\/|\*|\/\*).*$/gm, '').matchAll(/`((?:\$\{[^}`]*\}|[\w./-])*)\.json/g)]
  .map((m) => m[1].replace(/^\$\{[^}]*\}/, '').replace(/^data\//, '').replace(/\$\{[^}]*\}/g, '*')).filter((f) => !/^(maps\/)?maps$/.test(f)))].sort();

test('the site reads no published file it did not read before (#330)', () => {
  const found = {};
  for (const f of readdirSync(repoPath('web'), { recursive: true }).map(String).filter((f) => /\.(js|ts|tsx)$/.test(f))) {
    const r = reads(readFileSync(repoPath(`web/${f}`), 'utf8'));
    if (r.length) found[f.replaceAll('\\', '/')] = r;
  }
  assert.deepEqual(found, STILL);
});

test('the rule sees how files are read', () => {
  assert.deepEqual(reads('getJson(`${base}regions/${id}/occurrences.json`)\n  // `${base}old.json`'), ['regions/*/occurrences']);
});
