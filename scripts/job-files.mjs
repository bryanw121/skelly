#!/usr/bin/env node
// The refresh jobs' own files, in the database, their only home (lib/job-files.js, #330).
//
//   node scripts/job-files.mjs load <job>   write the files that job reads (READS) over this checkout's
//   node scripts/job-files.mjs put <job>    save the files that job writes (WRITES), those it changed since its load;
//                                    a job that never loads (the home runner) is their only writer and saves them as they are
//   node scripts/job-files.mjs copy         a copy of the files a refresh keeps, into job-files-backup/ (no database needed):
//                                    scrape.yml keeps it in GitHub's Actions cache, because the database is their only home
//   node scripts/job-files.mjs restore [--fresh] [--apply]
//                                    compare job-files-backup/ with the database; --apply writes it back (restore-job-files.yml);
//                                    --fresh fails when the copy is over two days old (the weekly check)
//
// All but copy need DATABASE_URL, try three times, and exit 1 when it didn't work: a load then wrote no file, a put
// or a restore saved none. What went wrong goes in scrape-failures/job-files.md, which the refresh turns into an issue; a put
// that worked empties it, which closes the issue.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadEnv, repoPath } from '../lib/paths.js';
import { connect } from '../lib/db.js';
import { READS, WRITES, backupFiles, soleWriter, filesAt, gitSha, loadFiles, putFiles, restoreFiles, withJobDb, writeFiles } from '../lib/job-files.js';

loadEnv();
const [cmd, job, ...extra] = process.argv.slice(2);
const url = process.env.DATABASE_URL;
// What the last load gave ({ path: sha }), so put can tell the files this run changed from those it only read.
const baseFile = join(resolve(repoPath(''), execFileSync('git', ['rev-parse', '--git-dir'], { cwd: repoPath(''), encoding: 'utf8' }).trim()), 'skelly-job-base.json');
const reportFile = repoPath('scrape-failures/job-files.md');
const report = (text) => { mkdirSync(repoPath('scrape-failures'), { recursive: true }); writeFileSync(reportFile, text); };
const fail = (what, error) => { report(`${what}:\n\n- ${error}\n`); console.log(`::error::${what}: ${error}`); process.exitCode = 1; };
const backupDir = repoPath('job-files-backup'), madeAt = join(backupDir, 'made-at.txt');
const FRESH_MS = 2 * 24 * 3600e3; // a refresh runs four times a day
const known = (jobs) => Object.hasOwn(jobs, job ?? '') && !extra.length;

if (cmd === 'load' && known(READS)) {
  const what = `The jobs' files could not be read from the database, so ${job} did nothing`;
  rmSync(baseFile, { force: true });
  report(`${what}: it was stopped before it finished.\n`); // (a step that is ended says nothing itself)
  const out = await withJobDb({ url, open: connect, work: (db) => loadFiles(db, READS[job]) });
  if (!out.ok) fail(what, out.error);
  else {
    const { at, files } = out.result;
    writeFiles(repoPath(''), files);
    writeFileSync(baseFile, JSON.stringify(Object.fromEntries(files.map((f) => [f.path, gitSha(f.body)]))));
    rmSync(reportFile);
    console.log(`Loaded ${files.length} job files from the database, as of ${at}.`);
  }
} else if (cmd === 'put' && known(WRITES)) {
  const what = `What ${job} made could not be saved in the database, so the next run starts from the files before it`;
  const sole = soleWriter(job);
  report(`${what}: it was stopped before it finished.\n`);
  if (!sole && !existsSync(baseFile)) fail(what, "this run's files didn't come from the database, so what it changed isn't known");
  else {
    const base = sole ? null : JSON.parse(readFileSync(baseFile, 'utf8'));
    const out = await withJobDb({ url, open: connect, work: (db) => putFiles(db, { files: filesAt(repoPath(''), WRITES[job]), base, at: new Date().toISOString() }) });
    if (!out.ok) fail(what, out.error);
    else {
      for (const p of out.result.clashes) console.log(`::warning::${p} was also changed by another run since this one's load; this run's copy was kept.`);
      report('');
      console.log(`Saved ${out.result.written.length} changed job files in the database: ${out.result.written.join(', ') || 'none'}`);
    }
  }
} else if (cmd === 'copy' && !job) {
  rmSync(backupDir, { recursive: true, force: true });
  const files = backupFiles(repoPath(''));
  writeFiles(backupDir, files);
  writeFileSync(madeAt, new Date().toISOString());
  console.log(`Copied ${files.length} job files.`);
} else if (cmd === 'restore' && [job, ...extra].every((a) => a === undefined || a === '--apply' || a === '--fresh')) {
  const args = [job, ...extra], apply = args.includes('--apply'), what = "The backup of the jobs' files could not be used";
  try {
    if (!existsSync(madeAt)) throw new Error('there is no backup here');
    const made = readFileSync(madeAt, 'utf8'), files = backupFiles(backupDir);
    console.log(`The backup was made ${made} and holds ${files.length} files.`);
    if (args.includes('--fresh') && !(Date.now() - Date.parse(made) < FRESH_MS)) throw new Error(`the newest backup is from ${made}: refreshes stopped making them (scrape.yml)`);
    const out = await withJobDb({ url, open: connect, work: (db) => restoreFiles(db, { files, apply }) });
    if (!out.ok) throw new Error(out.error);
    console.log(`${out.result.differs.length} differ from the database's: ${out.result.differs.join(', ') || 'none'}`);
    console.log(apply ? `Put back ${out.result.written.length} files.` : 'Nothing was written (no --apply).');
  } catch (e) { fail(what, e.message); }
} else {
  console.error(`usage: job-files.mjs load <${Object.keys(READS).join(' | ')}> | put <${Object.keys(WRITES).join(' | ')}> | copy | restore [--fresh] [--apply]`);
  process.exitCode = 2;
}
