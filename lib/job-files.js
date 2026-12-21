// The refresh jobs' own files, in Skelly's database (db/migrations/0010_job_files.sql, #330).
//
// A refresh starts from what the last one left: venue coordinates, opening hours, what each source
// gave, the feeds it compares with. Those files live on the public data branch, which is to go
// (the data leaves only through /v1), so they need a private home first. This is it. For now every
// refresh copies the branch here (scripts/job-files.mjs save); the jobs in READS start from it (load),
// those in WRITES also save their own files straight here (put), and the rest move over one at a time.
// A job that does both pushes to the branch first: the next copy of the branch then has its files too,
// and can't put the old ones back.
//
// Limit: the database's free plan sends out 5 GB a month. A full load is 0.94 MB on the wire (Dec 20
// 2026, 46 files, four cities), so the 60 or so pulls a day the jobs make would be about 1.7 GB a month,
// and it grows with each city: so a job loads only the files it reads.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { redact } from './db.js';

/** Files on the data branch that don't go in the database, each with the reason. */
export const NOT_KEPT = [
  [/^vercel\.json$/, "main's own copy, there to turn the branch's deployments off"],
  [/^public\/data\/avatars\//, "pictures (32 MB), too much to send out every run: in GitHub's Actions cache (scrape.yml), and the deploy (pages.yml) publishes them from there"],
  [/^public\/data\/page-cache\.json$/, "other sites' pages (9 MB gzipped, too much to send out every run): in GitHub's Actions cache (scrape.yml); without it a page is only read again"],
  [/^public\/data\/(.+\/)?courts\.json$/, 'built fresh by every deploy from the court calendars, never kept between runs (data-branch.sh leaves it out too)'],
];
export const isKept = (path) => /^(public\/)?data\//.test(path) && !NOT_KEPT.some(([re]) => re.test(path));

const SCRAPE_FILES = ['data/*', 'public/data/*', 'public/data/regions/*/*', 'public/data/widget/*'];
/** The home runner's results (lib/offsite.js): written only by it, read by the refresh. */
const OFFSITE = 'data/offsite/*';
/** Patterns a load may find nothing for: a region with no source run at home has no result. */
export const MAY_BE_NONE = [OFFSITE];

/**
 * The files each job starts from (`load <job>`). `*` is one folder or file name, so a new city's files
 * are in without a change here. A file its script reads and this list lacks fails test/job-files.test.mjs.
 */
export const READS = {
  'load-events': ['public/data/events.json', 'public/data/event-tombstones.json'],
  'crawl-report': [
    'public/data/crawl-stats.json', 'public/data/events.json', 'public/data/events-sources.json',
    'public/data/instagram-reads.json', 'public/data/regions/*/schedule.json',
  ],
  'markets-osm': ['public/data/markets-osm.json'],
  // The deploy (pages.yml): every published file, its folders laid out as the site serves them.
  pages: SCRAPE_FILES.filter((p) => p.startsWith('public/')),
  // The refresh (scrape.yml) reads and writes nearly everything; the home runner's results it only reads.
  scrape: [...SCRAPE_FILES, OFFSITE],
};
/**
 * The files each job saves itself (`put <job>`), paths as in READS. A job here that isn't in READS is the
 * only one that writes its files (a test checks no other job lists them), so it saves them without a load.
 */
export const WRITES = {
  'markets-osm': ['public/data/markets-osm.json'],
  scrape: SCRAPE_FILES,
  // The home runner (scrape-home.yml), after committing its results to the data branch.
  'scrape-home': [OFFSITE],
};
/** A job that writes and never loads: the only writer of its files. */
export const soleWriter = (job) => Object.hasOwn(WRITES, job) && !Object.hasOwn(READS, job);
const matches = (pattern, path) => {
  const a = pattern.split('/'), b = path.split('/');
  return a.length === b.length && a.every((part, i) => part === '*' || part === b[i]);
};

/** Git's name for a file's content, as `git ls-tree` lists it. */
export const gitSha = (body) => createHash('sha1').update(`blob ${body.length}\0`).update(body).digest('hex');

/** What a commit of the data branch holds: { at, files: [{ path, sha }] }, only the files that are kept. */
export function branchFiles(ref = 'origin/data', { cwd } = {}) {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const files = git('ls-tree', '-r', '-z', ref).split('\0').filter(Boolean)
    .map((line) => { const [meta, path] = line.split('\t'); return { path, sha: meta.split(' ')[2] }; })
    .filter((f) => isKept(f.path));
  return { at: new Date(git('log', '-1', '--format=%cI', ref, '--').trim()).toISOString(), files };
}

/** A blob's bytes out of git. */
export const gitBlob = (sha, { cwd } = {}) => execFileSync('git', ['cat-file', 'blob', sha], { cwd, maxBuffer: 64 * 1024 * 1024 });

/**
 * Make the database hold `files` ([{ path, sha }], `read(file)` gives a Buffer) as they were at `at`.
 * Only files it has another version of are read and sent; one it has from a newer commit stays.
 * Returns { files, written } (paths).
 */
export async function saveFiles(db, { files, at, read }) {
  const have = new Map((await db.query('select path, sha from job_files')).map((r) => [r.path, r.sha]));
  const rows = files.filter((f) => have.get(f.path) !== f.sha)
    .map((f) => ({ path: f.path, sha: f.sha, body: gzipSync(read(f)).toString('base64') }));
  if (!rows.length) return { files: files.length, written: [] };
  const done = await db.query(
    `insert into job_files (path, sha, body, at)
     select r.path, r.sha, decode(r.body, 'base64'), $2::text::timestamptz from jsonb_to_recordset($1::text::jsonb) as r(path text, sha text, body text)
     on conflict (path) do update set sha = excluded.sha, body = excluded.body, at = excluded.at
     where job_files.at <= excluded.at returning path`,
    [JSON.stringify(rows), at],
  );
  return { files: files.length, written: done.map((r) => r.path).sort() };
}

/**
 * Save what a job changed. `files` ([{ path, body }]) are its own files as they are now, `base` ({ path: sha })
 * what it loaded. A file it only read isn't written, so a newer one another job saved meanwhile stays (as
 * `data-branch.sh push` does, #448). One that both changed is this job's, and is named in `clashes`.
 * `base: null` is a job that writes its files alone (soleWriter): each one the database lacks is saved.
 */
export async function putFiles(db, { files, base, at }) {
  const sole = base === null;
  const changed = files.map((f) => ({ ...f, sha: gitSha(f.body) })).filter((f) => sole || base[f.path] !== f.sha);
  const bad = changed.find((f) => !isKept(f.path));
  if (bad) throw new Error(`${bad.path} is not a job file`);
  if (!changed.length) return { written: [], clashes: [] };
  const held = new Map((await db.query('select path, sha from job_files')).map((r) => [r.path, r.sha]));
  const { written } = await saveFiles(db, { files: changed, at, read: (f) => f.body });
  if (sole) return { written, clashes: [] };
  const clashes = changed.filter((f) => held.has(f.path) && held.get(f.path) !== base[f.path] && held.get(f.path) !== f.sha);
  return { written, clashes: clashes.map((f) => f.path) };
}

/** The kept files under `root` that `patterns` (as in READS) name: [{ path, body }]. */
export function filesAt(root, patterns) {
  const walk = (dir, [part, ...rest]) => readdirSync(join(root, dir), { withFileTypes: true })
    .filter((e) => (part === '*' || part === e.name) && (rest.length ? e.isDirectory() : e.isFile()))
    .flatMap((e) => (rest.length ? walk(`${dir}${e.name}/`, rest) : [`${dir}${e.name}`]));
  return [...new Set(patterns.flatMap((p) => walk('', p.split('/'))))].filter(isKept).sort()
    .map((path) => ({ path, body: readFileSync(join(root, path)) }));
}

/**
 * For a job that pulled the data branch before loading (`load <job> --after-pull`): which loaded files are
 * the branch's too, and which differ. While both are kept the database is never newer than the branch (a job
 * saves there only after its push), so where they differ the branch's copy stays, and the difference is
 * reported: the database missed a save. `branch` is { path: sha }, as branchFiles lists it.
 */
export function besideBranch(files, branch) {
  const differ = files.filter((f) => branch[f.path] !== undefined && branch[f.path] !== gitSha(f.body)).map((f) => f.path);
  return { same: files.filter((f) => !differ.includes(f.path)), differ };
}

/**
 * The kept files, or only those `wanted` names (paths as in READS): { at, files: [{ path, body }] }, `at`
 * being the newest commit among them. Throws when there are none, when a wanted one isn't there (but those in
 * MAY_BE_NONE), or when one isn't what was saved: a job must not start from half its memory.
 */
export async function loadFiles(db, wanted = ['*']) {
  const all = wanted.includes('*');
  const held = (await db.query('select path from job_files')).map((r) => r.path);
  if (!held.length) throw new Error('the database holds no job files yet');
  const gone = all ? [] : wanted.filter((w) => !MAY_BE_NONE.includes(w) && !held.some((p) => matches(w, p)));
  if (gone.length) throw new Error(`the database doesn't hold ${gone.join(', ')}`);
  const paths = all ? held : held.filter((p) => wanted.some((w) => matches(w, p)));
  const rows = await db.query(
    "select path, sha, encode(body, 'base64') as body, at from job_files where path in (select jsonb_array_elements_text($1::text::jsonb)) order by path",
    [JSON.stringify(paths)],
  );
  const files = rows.map((r) => {
    if (!isKept(r.path) || r.path.split('/').includes('..')) throw new Error(`${r.path} is not a job file`);
    const body = gunzipSync(Buffer.from(r.body, 'base64'));
    if (gitSha(body) !== r.sha) throw new Error(`${r.path} is not the file that was saved`);
    return { path: r.path, body };
  });
  return { at: rows.map((r) => new Date(r.at).toISOString()).sort().at(-1), files };
}

/** Write loaded files under `root`. */
export function writeFiles(root, files) {
  for (const f of files) { const to = join(root, f.path); mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, f.body); }
}

/** Open the database, do `work(db)`, close it. Never throws: { ok, result } or { ok: false, error } or { skipped }. */
export async function withJobDb({ url, open, work }) {
  if (!url) return { skipped: true };
  let db;
  try {
    db = await open(url);
    return { ok: true, result: await work(db) };
  } catch (e) {
    return { ok: false, error: redact(e?.message ?? e) };
  } finally { await Promise.resolve(db?.end?.()).catch(() => {}); }
}
