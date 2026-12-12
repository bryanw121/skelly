// Every reader that once broke keeps its broken-day answer in test/cassettes/reader/<source>/
// (lib/reader-fix.js): the answer it couldn't read, cleaned, and the sessions the last good read
// had. Its reader must still find those sessions in that answer (the same rule a moved address is
// held to, lib/moved.js matchReport), so a fix can't quietly undo another, and a fresh break's
// cassette fails here until the reader is fixed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadSources } from '../lib/registry.js';
import { READER_CASSETTES, checkReaderFix } from '../lib/reader-fix.js';

const dir = READER_CASSETTES;
const ids = existsSync(dir) ? readdirSync(dir).filter((id) => existsSync(join(dir, id, 'cassette.json'))) : [];
const { sources } = loadSources();

for (const id of ids) {
  test(`reader ${id} reads its broken-day answer: the last good sessions are found again`, async () => {
    const source = sources.find((s) => s.id === id);
    assert.ok(source, `${dir}/${id}: no source "${id}" in config any more; remove the folder with the source`);
    const r = await checkReaderFix({ dir, id, source });
    assert.ok(r.ok, `${id}: ${r.report.matched} of ${r.report.total} sessions match the last good read${r.error ? ` (${r.error})` : ''}`);
  });
}

test('every reader cassette names a configured source', () => {
  const known = new Set(sources.map((s) => s.id));
  assert.deepEqual(ids.filter((id) => !known.has(id)), []);
});
