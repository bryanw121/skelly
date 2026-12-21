// The refresh jobs' own files get a private home (#330): the database holds what the public data
// branch holds, byte for byte, so that branch can go. Real git, real migrations on PGlite, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { migrate, wrapPglite } from '../lib/db.js';
import { repoPath } from '../lib/paths.js';
import { MAY_BE_NONE, NOT_KEPT, READS, WRITES, besideBranch, soleWriter, branchFiles, filesAt, gitBlob, gitSha, isKept, loadFiles, putFiles, saveFiles, withJobDb, writeFiles } from '../lib/job-files.js';

const quiet = { log: () => {} };
async function freshDb() { const db = wrapPglite(new PGlite()); await migrate(db, quiet); return db; }

const VENUES = 'public/data/event-venues.json', HEALTH = 'data/health.json', HOME = 'data/offsite/aces.json', CAL = 'public/data/regions/austin/volleyball.ics';

/** A repository standing in for the data branch; `commit(files, at)` adds one. */
function branch() {
  const cwd = mkdtempSync(join(tmpdir(), 'skelly-jobs-'));
  const git = (args, env) => execFileSync('git', args, { cwd, stdio: 'pipe', env: { ...process.env, ...env } });
  git(['init', '-q', '-b', 'data']);
  for (const [k, v] of [['user.email', 't@e.st'], ['user.name', 't'], ['core.autocrlf', 'false']]) git(['config', k, v]);
  return {
    cwd,
    commit(files, at) {
      for (const [p, body] of Object.entries(files)) { mkdirSync(dirname(join(cwd, p)), { recursive: true }); writeFileSync(join(cwd, p), body); }
      git(['add', '-A']); git(['commit', '-qm', 'x'], { GIT_COMMITTER_DATE: at, GIT_AUTHOR_DATE: at });
      return branchFiles('data', { cwd });
    },
    read: (f) => gitBlob(f.sha, { cwd }),
  };
}
const bodies = (out) => Object.fromEntries(out.files.map((f) => [f.path, f.body.toString('utf8')]));

test('job files: what the branch holds comes back byte for byte, and a second run sends only what changed', async () => {
  const b = branch(), db = await freshDb(), sent = [];
  const read = (f) => { sent.push(f.path); return b.read(f); };
  const first = { [VENUES]: '{"a":"Café ☕"}\r\n', [HEALTH]: '{}', [HOME]: '[]', [CAL]: 'BEGIN:VCALENDAR\r\n' };
  const c1 = b.commit({ ...first, 'public/data/avatars/x.jpg': 'jpg', 'public/data/page-cache.json': '{}', 'vercel.json': '{}' }, '2026-12-20T10:00:00Z');
  assert.deepEqual((await saveFiles(db, { ...c1, read })).written, Object.keys(first).sort());
  const one = await loadFiles(db);
  assert.deepEqual(bodies(one), first);
  assert.equal(one.at, '2026-12-20T10:00:00.000Z');

  sent.length = 0;
  const c2 = b.commit({ [HEALTH]: '{"n":1}' }, '2026-12-20T11:00:00Z');
  assert.deepEqual((await saveFiles(db, { ...c2, read })).written, [HEALTH]);
  assert.deepEqual(sent, [HEALTH]);
  assert.deepEqual((await saveFiles(db, { ...c2, read })).written, []);

  // A run that started from the older commit and finishes last doesn't put it back.
  assert.deepEqual((await saveFiles(db, { ...c1, read })).written, []);
  assert.deepEqual(bodies(await loadFiles(db)), { ...first, [HEALTH]: '{"n":1}' });

  // And written to a fresh checkout, they are the files git has.
  const out = mkdtempSync(join(tmpdir(), 'skelly-out-'));
  writeFiles(out, (await loadFiles(db)).files);
  for (const f of c2.files) assert.equal(gitSha(readFileSync(join(out, f.path))), f.sha, f.path);
  await db.end();
});

test('job files: a job never starts from an empty or damaged copy', async () => {
  const db = await freshDb();
  await assert.rejects(loadFiles(db), /no job files yet/);
  const body = Buffer.from('{}');
  const save = (path) => saveFiles(db, { files: [{ path, sha: gitSha(body) }], at: '2026-12-20T10:00:00Z', read: () => body });
  await save(HEALTH);
  await db.query("update job_files set sha = 'other'");
  await assert.rejects(loadFiles(db), /health\.json is not the file that was saved/);
  await db.query('delete from job_files');
  await save('data/../.github/x');
  await assert.rejects(loadFiles(db), /is not a job file/);
  await db.end();
});

test('job files: what is left out says why; everything else a job keeps is kept', () => {
  for (const [re, why] of NOT_KEPT) assert.ok(re instanceof RegExp && why.length > 20);
  for (const p of [VENUES, HEALTH, HOME, CAL, 'data/moved.json', 'data/watch.json', 'public/data/a-new-file.json']) assert.ok(isKept(p), p);
  for (const p of ['vercel.json', 'public/data/avatars/index.json', 'public/data/page-cache.json', 'lib/db.js']) assert.ok(!isKept(p), p);
});

test('job files: the API\'s login can\'t read them, though it may read other tables', async () => {
  const db = await freshDb();
  await db.exec('create role schelagg_reader');
  await migrate(db, quiet);
  // A table made after the default privileges are set is readable, so this one is taken back by name.
  await db.exec('drop table job_files'); await db.query("delete from schema_migrations where version = '0010_job_files'");
  await migrate(db, quiet);
  await db.exec('set role schelagg_reader');
  await db.query('select 1 from sources');
  await assert.rejects(db.query('select path from job_files'), /permission denied/);
  await db.exec('reset role'); await db.end();
});

test('job files: no database is a skip, and an error never shows the connection string', async () => {
  assert.deepEqual(await withJobDb({ work: () => {} }), { skipped: true });
  let closed = 0;
  const open = async () => ({ end: async () => { closed++; } });
  assert.deepEqual(await withJobDb({ url: 'x', open, work: async () => 1 }), { ok: true, result: 1 });
  const bad = await withJobDb({ url: 'x', open, work: async () => { throw new Error('refused postgres://me:secret@host/db'); } });
  assert.equal(bad.ok, false); assert.doesNotMatch(bad.error, /secret/);
  assert.equal(closed, 2);
});

test('job files: without a database, save is a notice and load fails, so the caller falls back', () => {
  const script = repoPath('scripts/job-files.mjs');
  const run = (...a) => spawnSync(process.execPath, [script, ...a], { encoding: 'utf8', env: { ...process.env, DATABASE_URL: '' } });
  const save = run('save'), load = run('load', 'load-events');
  assert.equal(save.status, 0); assert.match(save.stdout, /::notice::/);
  assert.equal(load.status, 1); assert.match(load.stderr, /not loaded/);
  // After that fallback the files are the data branch's, so put leaves the database to the refresh's copy.
  const put = run('put', 'markets-osm');
  assert.equal(put.status, 0); assert.match(put.stdout, /::warning::.*didn't come from the database/);
  for (const args of [[], ['load'], ['load', 'toString'], ['put'], ['put', 'load-events']]) assert.equal(run(...args).status, 2, args.join(' '));
});

test('the refresh keeps the jobs\' files after its push, and a job that loads them can fall back', () => {
  const yml = (f) => readFileSync(new URL(`../.github/workflows/${f}`, import.meta.url), 'utf8');
  const y = yml('scrape.yml'), save = y.indexOf('node scripts/job-files.mjs save');
  const push = y.indexOf('data-branch.sh push'), pull = y.lastIndexOf('data-branch.sh pull', save);
  assert.ok(push > 0 && pull > push && save > pull, 'push, pull again, then save');
  assert.match(y, /"\$key" = job-files \]; then title=/, 'a failed copy has its own issue title');
  const dir = new URL('../.github/workflows/', import.meta.url), jobs = [];
  for (const f of readdirSync(dir).filter((n) => /\.ya?ml$/.test(n))) {
    const loads = yml(f).match(/job-files\.mjs load.*/g) ?? [];
    for (const l of loads) jobs.push(l.match(/load ([\w-]+)(?: --after-pull)? \|\| \{/)?.[1] ?? `${f}: no job named, or no way to fall back`);
    // The fallback is the data branch: pulled when the load fails, or already pulled before it (--after-pull).
    for (const m of yml(f).matchAll(/job-files\.mjs load [\w-]+( --after-pull)? \|\| \{[^}]*\}/g)) {
      if (m[1]) assert.ok(yml(f).lastIndexOf('scripts/data-branch.sh pull\n', m.index) > yml(f).lastIndexOf('- name:', m.index), `${f}: pull in the same step, before the load`);
      else assert.match(m[0], /data-branch\.sh pull/, f);
    }
  }
  assert.deepEqual(jobs.sort(), Object.keys(READS).sort(), 'every job in READS loads its own files, and no other does');
});

// The deploy reads the database: started before the refresh has saved there, it would publish the last run's data,
// and nothing would say so. `save` counts too: it is what catches a `put` that failed.
test('a deploy that reads the database is started only after the refresh has saved its files there', () => {
  const dir = new URL('../.github/workflows/', import.meta.url);
  let seen = 0;
  for (const f of readdirSync(dir).filter((n) => /\.ya?ml$/.test(n))) {
    const y = readFileSync(new URL(f, dir), 'utf8').replace(/^\s*#.*$/gm, '');
    const start = y.indexOf('gh workflow run pages.yml');
    if (start < 0) continue;
    const saves = [...y.matchAll(/node scripts\/job-files\.mjs (put|save)/g)].map((m) => m.index);
    if (/data-branch\.sh push/.test(y)) { seen++; assert.ok(saves.length && Math.max(...saves) < start, `${f}: put and save, then start the deploy`); }
  }
  assert.ok(seen, 'no workflow starts a deploy after a push: the pattern above is out of date');
});

test('job files: a job gets the files it names, a new city\'s too, and nothing else is sent', async () => {
  const db = await freshDb(), body = Buffer.from('{}'), asked = [];
  const save = (paths) => saveFiles(db, { files: paths.map((path) => ({ path, sha: gitSha(body) })), at: '2026-12-20T10:00:00Z', read: () => body });
  const city = (id) => `public/data/regions/${id}/schedule.json`;
  await save([VENUES, HEALTH, 'public/data/schedule.json', city('austin'), city('new-city')]);
  const spy = { query: async (...a) => { const rows = await db.query(...a); asked.push(...rows.filter((r) => r.body).map((r) => r.path)); return rows; } };
  const want = [HEALTH, 'public/data/regions/*/schedule.json'];
  assert.deepEqual((await loadFiles(spy, want)).files.map((f) => f.path), [HEALTH, city('austin'), city('new-city')]);
  assert.deepEqual(asked, [HEALTH, city('austin'), city('new-city')]);
  await assert.rejects(loadFiles(db, [...want, 'public/data/events.json']), /doesn't hold public\/data\/events\.json/);
  await db.end();
});

// The crawl report reads a missing file as an empty one, so a file left off its list would only make the
// report say less. Every data file a job's script names has to be on the list, and the other way around.
test('job files: each job\'s list is what its script reads', () => {
  // The refresh runs many scripts and reads nearly everything, so its list is patterns (the test after this).
  for (const [job, list] of Object.entries(READS).filter(([, l]) => !l.some((p) => p.endsWith('/*')))) {
    const src = readFileSync(repoPath(`scripts/${job}.mjs`), 'utf8').split('\n').filter((l) => !/^\s*\/\/|regionsDir|config\//.test(l)).join('\n');
    const read = new Set([...src.matchAll(/['/]([\w-]+\.json)'/g)].map((m) => m[1]));
    assert.ok(read.size, job);
    assert.deepEqual([...read].sort(), [...new Set(list.map((p) => p.split('/').at(-1)))].sort(), job);
    for (const p of list) assert.ok(isKept(p), p);
  }
});

const MARKETS = 'public/data/markets-osm.json';
const shas = (files) => Object.fromEntries(files.map((f) => [f.path, gitSha(f.body)]));
const asFiles = (o) => Object.entries(o).map(([path, s]) => ({ path, body: Buffer.from(s) }));

// #448 again, in the database: a run writes only what it changed since its load.
test('job files: a job saves what it changed, and leaves what another job saved meanwhile', async () => {
  const db = await freshDb();
  const put = (o, base, at) => putFiles(db, { files: asFiles(o), base, at });
  await put({ [MARKETS]: 'old', [HEALTH]: 'old', [VENUES]: 'old' }, {}, '2026-12-20T09:00:00Z');
  const base = shas((await loadFiles(db)).files); // two jobs load; the second one saves first
  assert.deepEqual(await put({ [MARKETS]: 'new' }, base, '2026-12-20T10:00:00Z'), { written: [MARKETS], clashes: [] });
  assert.deepEqual(await put({ [MARKETS]: 'old', [HEALTH]: 'new', [VENUES]: 'old' }, base, '2026-12-20T10:10:00Z'), { written: [HEALTH], clashes: [] });
  assert.deepEqual(bodies(await loadFiles(db)), { [MARKETS]: 'new', [HEALTH]: 'new', [VENUES]: 'old' });
  assert.deepEqual(await put({ [VENUES]: 'old' }, base, '2026-12-20T10:11:00Z'), { written: [], clashes: [] });
  // Both changed it: the later run's, and said so. The same change twice is no clash.
  assert.deepEqual(await put({ [MARKETS]: 'mine' }, base, '2026-12-20T10:12:00Z'), { written: [MARKETS], clashes: [MARKETS] });
  assert.deepEqual(await put({ [MARKETS]: 'mine' }, base, '2026-12-20T10:13:00Z'), { written: [], clashes: [] });
  await assert.rejects(put({ 'public/data/page-cache.json': '{}' }, {}, '2026-12-20T10:14:00Z'), /is not a job file/);
  await db.end();
});

test('job files: a file pushed, then saved straight to the database, outlives every later copy of the branch', async () => {
  const b = branch(), db = await freshDb();
  const old = b.commit({ [MARKETS]: 'old', [HEALTH]: 'a' }, '2026-12-20T10:00:00Z');
  await saveFiles(db, { ...old, read: b.read });
  const base = shas((await loadFiles(db, [MARKETS])).files);
  const pushed = b.commit({ [MARKETS]: 'new' }, '2026-12-20T10:05:00Z');
  await putFiles(db, { files: asFiles({ [MARKETS]: 'new' }), base, at: '2026-12-20T10:05:10Z' });
  const refresh = b.commit({ [HEALTH]: 'b' }, '2026-12-20T10:06:00Z');
  for (const copy of [old, pushed, refresh]) {
    await saveFiles(db, { ...copy, read: b.read });
    assert.equal(bodies(await loadFiles(db, [MARKETS]))[MARKETS], 'new');
  }
  await db.end();
});

test('job files: the files a job writes are found on disk by its list', () => {
  const root = mkdtempSync(join(tmpdir(), 'skelly-at-'));
  const city = (id) => `public/data/regions/${id}/schedule.json`;
  writeFiles(root, asFiles({ [MARKETS]: 'm', [city('b')]: 'b', [city('a')]: 'a', 'public/data/regions/index.json': 'x', [HEALTH]: 'h' }));
  assert.deepEqual(filesAt(root, [MARKETS, 'public/data/regions/*/schedule.json']).map((f) => [f.path, f.body.toString()]), [[MARKETS, 'm'], [city('a'), 'a'], [city('b'), 'b']]);
});

// A checkout that started from the database has main's old seed copy of everything else: a push that doesn't
// name its files would write all of it over the data branch. And a put before the push can be undone (above).
test('a job that saves its own files pushes only those, then saves them in the database', () => {
  const dir = new URL('../.github/workflows/', import.meta.url), jobs = [];
  for (const f of readdirSync(dir).filter((n) => /\.ya?ml$/.test(n))) {
    const y = readFileSync(new URL(f, dir), 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    const pushes = [...y.matchAll(/data-branch\.sh push "(?:\$\([^)]*\)|[^"])*"(.*)/g)];
    const puts = [...y.matchAll(/job-files\.mjs put ([\w-]+)/g)];
    if (/job-files\.mjs load /.test(y) && pushes.length) assert.equal(puts.length, 1, `${f} loads from the database and pushes to the branch, so it has to save there too`);
    for (const p of puts) {
      const job = p[1]; jobs.push(job);
      if (soleWriter(job)) {
        // The home runner commits its files to the branch its own way, then saves them; it never loads.
        const commit = y.search(/scripts\/push-offsite\.mjs|data-branch\.sh push/);
        assert.ok(!/job-files\.mjs load /.test(y) && commit > 0 && p.index > commit, `${f}: commit to the branch, then put`);
        continue;
      }
      assert.equal(pushes.length, 1, f);
      // A checkout that pulled the whole branch before its load pushes what changed since that pull, as before.
      if (new RegExp(`job-files\\.mjs load ${job} --after-pull`).test(y)) assert.equal(pushes[0][1].trim(), '', f);
      else assert.deepEqual(pushes[0][1].trim().split(/\s+/), WRITES[job], `${f} names the files it pushes`);
      assert.ok(y.indexOf(`job-files.mjs load ${job} `) >= 0 && pushes[0].index > y.indexOf(`job-files.mjs load ${job} `) && p.index > pushes[0].index, `${f}: load, push, then put`);
    }
  }
  assert.deepEqual(jobs.sort(), Object.keys(WRITES).sort());
});

// What the data branch held on Dec 20 2026 (avatars left out), with a city more: the refresh starts from and
// saves all of it but the home runner's results, which only the home runner writes, and what isn't kept.
const BRANCH = [
  'data/health.json', 'data/moved.json', 'data/watch.json', 'data/offsite/aces.json', 'data/offsite/leander-pickleball.json',
  ...['coverage.json', 'coverage.md', 'crawl-stats.json', 'event-accounts.json', 'event-hours.json', 'event-listings.json',
    'event-tombstones.json', 'event-venues.json', 'events-sources.json', 'events.json', 'host-health.json', 'ice_skating.ics',
    'index.json', 'instagram-reads.json', 'markets-osm.json', 'occurrences.json', 'page-cache.json', 'pickleball.ics',
    'programs.json', 'robots-delays.json', 'schedule.json', 'source-yield.json', 'volleyball.ics', 'courts.json',
    'avatars/a.jpg'].map((f) => `public/data/${f}`),
  ...['austin', 'dallas', 'a-new-city'].flatMap((c) => ['occurrences.json', 'schedule.json', 'volleyball.ics', 'courts.json'].map((f) => `public/data/regions/${c}/${f}`)),
  ...['austin', 'a-new-city'].map((c) => `public/data/widget/${c}.json`),
  'vercel.json',
];
test('job files: the refresh starts from every kept file and saves all but the home runner\'s, which only it saves', () => {
  const root = mkdtempSync(join(tmpdir(), 'skelly-refresh-'));
  writeFiles(root, asFiles(Object.fromEntries(BRANCH.map((p) => [p, p]))));
  const kept = BRANCH.filter(isKept), home = kept.filter((p) => p.startsWith('data/offsite/'));
  const want = kept.filter((p) => !home.includes(p));
  assert.ok(want.includes('public/data/regions/a-new-city/schedule.json') && !want.some((p) => /courts\.json$/.test(p)));
  assert.deepEqual(filesAt(root, READS.scrape).map((f) => f.path), kept.sort());
  // The deploy publishes every one of them that is the site's: what it lacked would vanish from the site.
  assert.deepEqual(filesAt(root, READS.pages).map((f) => f.path), kept.filter((p) => p.startsWith('public/')).sort());
  assert.deepEqual(filesAt(root, WRITES.scrape).map((f) => f.path), want.sort());
  assert.deepEqual(filesAt(root, WRITES['scrape-home']).map((f) => f.path), home.sort());
});

// The home runner never loads, so nothing tells it what another job saved: a job that writes alone has
// to be alone. Two writers of one file would each overwrite the other's without a clash being seen.
test('job files: a job that saves without loading is the only one that writes its files', () => {
  const root = mkdtempSync(join(tmpdir(), 'skelly-sole-'));
  writeFiles(root, asFiles(Object.fromEntries(BRANCH.map((p) => [p, p]))));
  const sole = Object.keys(WRITES).filter(soleWriter);
  assert.deepEqual(sole, ['scrape-home']);
  for (const job of sole) {
    const mine = filesAt(root, WRITES[job]).map((f) => f.path);
    assert.ok(mine.length, job);
    for (const [other, list] of Object.entries(WRITES).filter(([o]) => o !== job)) {
      assert.deepEqual(filesAt(root, list).map((f) => f.path).filter((p) => mine.includes(p)), [], `${other} also writes ${job}'s files`);
    }
  }
});

test('job files: the home runner saves its results without a load, and the refresh then starts from them', async () => {
  const b = branch(), db = await freshDb();
  // The refresh's copy of the branch, before the home runner has anything to say.
  const WIDGET = 'public/data/widget/austin.json';
  await saveFiles(db, { ...b.commit({ [HEALTH]: 'h', [VENUES]: 'v', [CAL]: 'c', [WIDGET]: 'w' }, '2026-12-20T10:00:00Z'), read: b.read });
  const none = await loadFiles(db, READS.scrape);
  assert.deepEqual(none.files.map((f) => f.path), [HEALTH, VENUES, CAL, WIDGET].sort(), 'no result yet is no failure');
  assert.deepEqual(MAY_BE_NONE, ['data/offsite/*']);
  // The home runner commits to the branch, then puts.
  b.commit({ [HOME]: 'first' }, '2026-12-20T10:23:00Z');
  assert.deepEqual(await putFiles(db, { files: asFiles({ [HOME]: 'first' }), base: null, at: '2026-12-20T10:23:30Z' }), { written: [HOME], clashes: [] });
  assert.deepEqual(await putFiles(db, { files: asFiles({ [HOME]: 'first' }), base: null, at: '2026-12-20T11:23:30Z' }), { written: [], clashes: [] }, 'the same result twice is sent once');
  // A refresh that started earlier copies an older branch afterwards: the result stays.
  await saveFiles(db, { ...b.commit({ [HEALTH]: 'h2' }, '2026-12-20T10:20:00Z'), read: b.read });
  assert.deepEqual(bodies(await loadFiles(db, READS.scrape)), { [HEALTH]: 'h2', [HOME]: 'first', [VENUES]: 'v', [CAL]: 'c', [WIDGET]: 'w' });
  await assert.rejects(putFiles(db, { files: asFiles({ 'public/data/page-cache.json': '{}' }), base: null, at: '2026-12-20T12:00:00Z' }), /is not a job file/);
  await db.end();
});

test('job files: after a pull, a file the database has another copy of keeps the branch\'s', () => {
  const files = asFiles({ [VENUES]: 'db', [HEALTH]: 'same', [MARKETS]: 'only in the database' });
  const branchShas = { [VENUES]: gitSha(Buffer.from('branch')), [HEALTH]: gitSha(Buffer.from('same')) };
  const out = besideBranch(files, branchShas);
  assert.deepEqual(out.differ, [VENUES]);
  assert.deepEqual(out.same.map((f) => f.path), [HEALTH, MARKETS]);
});
