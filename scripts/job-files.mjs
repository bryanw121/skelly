#!/usr/bin/env node
// The refresh jobs' own files, in the database (lib/job-files.js, #330).
//
//   node scripts/job-files.mjs save   copy the data branch (origin/data, as last fetched) into the database
//   node scripts/job-files.mjs load <job>   write the files that job reads (READS) over this checkout's
//
// save: a failure goes in scrape-failures/job-files.md (the workflow's issue) and still exits 0, since
// the data branch is what the jobs read for now. load: anything but all of them exits 1, with no file
// written, so the caller can fall back. Both need DATABASE_URL; without it save is a notice.
import { mkdirSync, writeFileSync } from 'node:fs';
import { loadEnv, repoPath } from '../lib/paths.js';
import { connect } from '../lib/db.js';
import { READS, branchFiles, gitBlob, loadFiles, saveFiles, withJobDb, writeFiles } from '../lib/job-files.js';

loadEnv();
const [cmd, job] = process.argv.slice(2);
const url = process.env.DATABASE_URL;

if (cmd === 'save') {
  const out = await withJobDb({ url, open: connect, work: (db) => saveFiles(db, { ...branchFiles(), read: (f) => gitBlob(f.sha) }) });
  mkdirSync(repoPath('scrape-failures'), { recursive: true });
  writeFileSync(repoPath('scrape-failures/job-files.md'), out.error ? `The jobs' files could not be copied from the data branch into the database (lib/job-files.js). The refresh itself is fine:\n\n- ${out.error}\n` : '');
  if (out.skipped) console.log("::notice::DATABASE_URL is not set; the jobs' files stay on the data branch only.");
  else if (out.error) console.log(`::warning::The jobs' files were not kept in the database: ${out.error}`);
  else console.log(`${out.result.files} job files, ${out.result.written.length} new or changed: ${out.result.written.join(', ') || 'none'}`);
} else if (cmd === 'load' && Object.hasOwn(READS, job ?? '')) {
  const out = await withJobDb({ url, open: connect, work: (db) => loadFiles(db, READS[job]) });
  if (!out.ok) {
    console.error(`The jobs' files were not loaded: ${out.error ?? 'DATABASE_URL is not set'}`);
    process.exitCode = 1;
  } else {
    writeFiles(repoPath(''), out.result.files);
    console.log(`Loaded ${out.result.files.length} job files from the database, as of ${out.result.at}.`);
  }
} else {
  console.error(`usage: job-files.mjs save | load <${Object.keys(READS).join(' | ')}>`);
  process.exitCode = 2;
}
