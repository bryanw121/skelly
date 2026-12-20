#!/usr/bin/env node
// The refresh jobs' own files, in the database (lib/job-files.js, #330).
//
//   node scripts/job-files.mjs save   copy the data branch (origin/data, as last fetched) into the database
//   node scripts/job-files.mjs load <job>   write the files that job reads (READS) over this checkout's
//   node scripts/job-files.mjs load <job> --after-pull   the same over a checkout that already holds the data
//                                    branch: a file that differs from the branch's keeps the branch's (a warning)
//   node scripts/job-files.mjs put <job>    save the files that job writes (WRITES), those it changed since its load;
//                                    a job that never loads (the home runner) is their only writer and saves them as they are
//
// save: a failure goes in scrape-failures/job-files.md (the workflow's issue) and still exits 0, since
// the data branch is what the jobs read for now. load: anything but all of them exits 1, with no file
// written, so the caller can fall back. put: a failure is a warning, and so is a run that didn't load from
// here: it pushed to the data branch, which the next refresh copies. All need DATABASE_URL.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadEnv, repoPath } from '../lib/paths.js';
import { connect } from '../lib/db.js';
import { READS, WRITES, soleWriter, besideBranch, branchFiles, filesAt, gitBlob, gitSha, loadFiles, putFiles, saveFiles, withJobDb, writeFiles } from '../lib/job-files.js';

loadEnv();
const [cmd, job, ...flags] = process.argv.slice(2);
const afterPull = flags.includes('--after-pull');
const url = process.env.DATABASE_URL;
// What the last load gave ({ path: sha }), so put can tell the files this run changed from those it only read.
const baseFile = () => join(resolve(repoPath(''), execFileSync('git', ['rev-parse', '--git-dir'], { cwd: repoPath(''), encoding: 'utf8' }).trim()), 'skelly-job-base.json');

if (cmd === 'save') {
  const out = await withJobDb({ url, open: connect, work: (db) => saveFiles(db, { ...branchFiles(), read: (f) => gitBlob(f.sha) }) });
  mkdirSync(repoPath('scrape-failures'), { recursive: true });
  writeFileSync(repoPath('scrape-failures/job-files.md'), out.error ? `The jobs' files could not be copied from the data branch into the database (lib/job-files.js). The refresh itself is fine:\n\n- ${out.error}\n` : '');
  if (out.skipped) console.log("::notice::DATABASE_URL is not set; the jobs' files stay on the data branch only.");
  else if (out.error) console.log(`::warning::The jobs' files were not kept in the database: ${out.error}`);
  else console.log(`${out.result.files} job files, ${out.result.written.length} new or changed: ${out.result.written.join(', ') || 'none'}`);
} else if (cmd === 'load' && Object.hasOwn(READS, job ?? '') && flags.every((f) => f === '--after-pull')) {
  rmSync(baseFile(), { force: true });
  const out = await withJobDb({ url, open: connect, work: (db) => loadFiles(db, READS[job]) });
  if (!out.ok) {
    console.error(`The jobs' files were not loaded: ${out.error ?? 'DATABASE_URL is not set'}`);
    process.exitCode = 1;
  } else {
    let { files } = out.result, differ = [];
    if (afterPull) {
      let branch = null;
      try { branch = Object.fromEntries(branchFiles().files.map((f) => [f.path, f.sha])); } catch { console.log("::notice::No data branch to compare with; the database's copy is used."); }
      if (branch) ({ same: files, differ } = besideBranch(files, branch));
    }
    writeFiles(repoPath(''), files);
    // The database's own shas, also for a file the branch's copy replaced: put then saves that one, so the database catches up.
    writeFileSync(baseFile(), JSON.stringify(Object.fromEntries(out.result.files.map((f) => [f.path, gitSha(f.body)]))));
    if (differ.length) console.log(`::warning::${differ.length} job files in the database differ from the data branch's, which this run used: ${differ.join(', ')}`);
    console.log(`Loaded ${out.result.files.length} job files from the database, as of ${out.result.at}${afterPull ? `; ${files.length} as the data branch has them` : ''}.`);
  }
} else if (cmd === 'put' && Object.hasOwn(WRITES, job ?? '')) {
  const sole = soleWriter(job);
  if (!sole && !existsSync(baseFile())) console.log("::warning::This run's files didn't come from the database, so they aren't saved there; the next refresh copies them from the data branch.");
  else {
    const base = sole ? null : JSON.parse(readFileSync(baseFile(), 'utf8'));
    const out = await withJobDb({ url, open: connect, work: (db) => putFiles(db, { files: filesAt(repoPath(''), WRITES[job]), base, at: new Date().toISOString() }) });
    if (!out.ok) console.log(`::warning::This run's files were not saved in the database: ${out.error ?? 'DATABASE_URL is not set'}`);
    else {
      for (const p of out.result.clashes) console.log(`::warning::${p} was also changed by another run since this one's load; this run's copy was kept.`);
      console.log(`Saved ${out.result.written.length} changed job files in the database: ${out.result.written.join(', ') || 'none'}`);
    }
  }
} else {
  console.error(`usage: job-files.mjs save | load <${Object.keys(READS).join(' | ')}> [--after-pull] | put <${Object.keys(WRITES).join(' | ')}>`);
  process.exitCode = 2;
}
