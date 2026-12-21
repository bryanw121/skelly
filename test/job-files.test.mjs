// The refresh jobs' own files live in the database (#330), byte for byte, and nowhere else.
// Real migrations on PGlite, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { migrate, wrapPglite } from '../lib/db.js';
import { repoPath } from '../lib/paths.js';
import { MAY_BE_NONE, NOT_KEPT, READS, WRITES, backupFiles, restoreFiles, soleWriter, filesAt, gitSha, isKept, loadFiles, putFiles, saveFiles, withJobDb, writeFiles } from '../lib/job-files.js';

const quiet = { log: () => {} };
async function freshDb() { const db = wrapPglite(new PGlite()); await migrate(db, quiet); return db; }

const VENUES = 'public/data/event-venues.json', HEALTH = 'data/health.json', HOME = 'data/offsite/aces.json', CAL = 'public/data/regions/austin/volleyball.ics';

const bodies = (out) => Object.fromEntries(out.files.map((f) => [f.path, f.body.toString('utf8')]));

const shas = (files) => Object.fromEntries(files.map((f) => [f.path, gitSha(f.body)]));
const asFiles = (o) => Object.entries(o).map(([path, s]) => ({ path, body: Buffer.from(s) }));

test('job files: what was saved comes back byte for byte, and an older save never replaces a newer one', async () => {
  const db = await freshDb(), sent = [];
  const save = (o, at) => saveFiles(db, { files: asFiles(o).map((f) => ({ ...f, sha: gitSha(f.body) })), at, read: (f) => { sent.push(f.path); return f.body; } });
  const first = { [VENUES]: '{"a":"Café ☕"}\r\n', [HEALTH]: '{}', [HOME]: '[]', [CAL]: 'BEGIN:VCALENDAR\r\n' };
  assert.deepEqual((await save(first, '2026-12-20T10:00:00Z')).written, Object.keys(first).sort());
  const one = await loadFiles(db);
  assert.deepEqual(bodies(one), first);
  assert.equal(one.at, '2026-12-20T10:00:00.000Z');
  sent.length = 0;
  const second = { ...first, [HEALTH]: '{"n":1}' };
  assert.deepEqual((await save(second, '2026-12-20T11:00:00Z')).written, [HEALTH]);
  assert.deepEqual(sent, [HEALTH], 'only what changed is sent');
  assert.deepEqual((await save(first, '2026-12-20T10:00:00Z')).written, []);
  assert.deepEqual(bodies(await loadFiles(db)), second);
  // And written to a fresh checkout, they are the same bytes.
  const out = mkdtempSync(join(tmpdir(), 'skelly-out-'));
  writeFiles(out, (await loadFiles(db)).files);
  for (const [p, body] of Object.entries(second)) assert.equal(readFileSync(join(out, p), 'utf8'), body, p);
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

test('job files: the database gets three tries, and an error never shows the connection string', async () => {
  const none = await withJobDb({ work: () => {} });
  assert.deepEqual(none, { ok: false, error: 'DATABASE_URL is not set' });
  let opened = 0, closed = 0; const waits = [];
  const open = async () => { opened++; return { end: async () => { closed++; } }; };
  const go = (work) => withJobDb({ url: 'x', open, work, wait: async (ms) => { waits.push(ms); } });
  assert.deepEqual(await go(async () => 1), { ok: true, result: 1 });
  assert.deepEqual(waits, []);
  let n = 0;
  assert.deepEqual(await go(async () => { if (++n < 3) throw new Error('asleep'); return 'woke'; }), { ok: true, result: 'woke' });
  assert.deepEqual(waits, [5000, 10000]);
  const bad = await go(async () => { throw new Error('refused postgres://me:secret@host/db'); });
  assert.equal(bad.ok, false); assert.doesNotMatch(bad.error, /secret/);
  assert.deepEqual([opened, closed], [7, 7]);
});

// The database is the files' only home: a job that can't read or save them there has to fail, and say so.
test('job files: without a database, load and put fail and leave the refresh its issue', () => {
  const at = mkdtempSync(join(tmpdir(), 'skelly-cli-'));
  for (const d of ['scripts', 'data']) mkdirSync(join(at, d));
  for (const f of ['scripts/job-files.mjs', 'package.json']) cpSync(repoPath(f), join(at, f));
  cpSync(repoPath('lib'), join(at, 'lib'), { recursive: true });
  symlinkSync(repoPath('node_modules'), join(at, 'node_modules'), 'junction');
  assert.equal(spawnSync('git', ['init', '-q', at]).status, 0);
  writeFileSync(join(at, HEALTH), 'seed');
  const run = (...a) => spawnSync(process.execPath, [join(at, 'scripts/job-files.mjs'), ...a], { encoding: 'utf8', env: { ...process.env, DATABASE_URL: '' } });
  const file = join(at, 'scrape-failures/job-files.md'), said = () => { const t = readFileSync(file, 'utf8'); rmSync(file); return t; };
  assert.equal(run('load', 'scrape').status, 1);
  assert.match(said(), /could not be read from the database, so scrape did nothing:\n\n- DATABASE_URL is not set/);
  assert.equal(readFileSync(join(at, HEALTH), 'utf8'), 'seed');
  // A run that never loaded doesn't know what it changed: it must not save its seed copy over the real files.
  assert.equal(run('put', 'scrape').status, 1);
  assert.match(said(), /didn't come from the database/);
  assert.equal(run('put', 'scrape-home').status, 1);
  assert.match(said(), /DATABASE_URL is not set/);
  for (const args of [[], ['save'], ['load'], ['load', 'toString'], ['load', 'scrape', '--after-pull'], ['put'], ['put', 'load-events'], ['copy', 'x'], ['restore', 'now']]) assert.equal(run(...args).status, 2, args.join(' '));
  assert.ok(!existsSync(file));
  // The backup is made without a database; one missing, half there or old is said, never put back.
  const copy = join(at, 'job-files-backup'), error = (...a) => { const r = run('restore', ...a); assert.equal(r.status, 1); return r.stdout; };
  assert.match(error(), /there is no backup here/);
  assert.notEqual(run('copy').status, 0, 'only half the files are here');
  writeFiles(at, asFiles(Object.fromEntries(MADE.map((p) => [p, p]))));
  assert.equal(run('copy').status, 0);
  assert.deepEqual(filesAt(copy, READS.scrape).map((f) => f.path), MADE.filter(isKept).sort());
  assert.ok(!existsSync(join(copy, 'public/data/page-cache.json')) && !existsSync(join(copy, 'public/data/avatars')));
  assert.match(error('--fresh'), /DATABASE_URL is not set/);
  writeFileSync(join(copy, 'made-at.txt'), '2026-12-01T00:00:00Z');
  assert.match(error('--fresh'), /refreshes stopped making them/);
  assert.match(error('--apply'), /DATABASE_URL is not set/, 'an old one can still be put back');
  rmSync(join(copy, 'public/data/widget'), { recursive: true });
  assert.match(error('--apply'), /nothing for public\/data\/widget/);
  rmSync(at, { recursive: true, force: true });
});

test('every job in READS loads its own files, and no other does', () => {
  const dir = new URL('../.github/workflows/', import.meta.url);
  const jobs = readdirSync(dir).filter((n) => /\.ya?ml$/.test(n))
    .flatMap((f) => [...readFileSync(new URL(f, dir), 'utf8').matchAll(/job-files\.mjs load (\S+)/g)].map((m) => m[1]));
  assert.deepEqual(jobs.sort(), Object.keys(READS).sort());
});

// The deploy reads the database: started before the refresh has saved there, it would publish the last run's data,
// and nothing would say so.
test('a deploy that reads the database is started only after the refresh has saved its files there', () => {
  const dir = new URL('../.github/workflows/', import.meta.url);
  let seen = 0;
  for (const f of readdirSync(dir).filter((n) => /\.ya?ml$/.test(n))) {
    const y = readFileSync(new URL(f, dir), 'utf8').replace(/^\s*#.*$/gm, '');
    const start = y.indexOf('gh workflow run pages.yml');
    if (start < 0) continue;
    const saves = [...y.matchAll(/node scripts\/job-files\.mjs put/g)].map((m) => m.index);
    if (/job-files\.mjs load /.test(y)) { seen++; assert.ok(saves.length && Math.max(...saves) < start, `${f}: put, then start the deploy`); }
  }
  assert.ok(seen, 'no workflow starts a deploy after a save: the pattern above is out of date');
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

test('job files: the files a job writes are found on disk by its list', () => {
  const root = mkdtempSync(join(tmpdir(), 'skelly-at-'));
  const city = (id) => `public/data/regions/${id}/schedule.json`;
  writeFiles(root, asFiles({ [MARKETS]: 'm', [city('b')]: 'b', [city('a')]: 'a', 'public/data/regions/index.json': 'x', [HEALTH]: 'h' }));
  assert.deepEqual(filesAt(root, [MARKETS, 'public/data/regions/*/schedule.json']).map((f) => [f.path, f.body.toString()]), [[MARKETS, 'm'], [city('a'), 'a'], [city('b'), 'b']]);
});

test('a job that saves its own files loads them first, unless it is their only writer', () => {
  const dir = new URL('../.github/workflows/', import.meta.url), jobs = [];
  for (const f of readdirSync(dir).filter((n) => /\.ya?ml$/.test(n))) {
    const y = readFileSync(new URL(f, dir), 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    for (const p of y.matchAll(/job-files\.mjs put ([\w-]+)/g)) {
      const job = p[1], load = y.indexOf(`job-files.mjs load ${job}\n`); jobs.push(job);
      if (soleWriter(job)) assert.ok(!/job-files\.mjs load /.test(y), f);
      else assert.ok(load >= 0 && p.index > load, `${f}: load, then put`);
    }
  }
  assert.deepEqual(jobs.sort(), Object.keys(WRITES).sort());
});

// What the jobs had made by Dec 20 2026 (avatars left out), with a city more: the refresh starts from and
// saves all of it but the home runner's results, which only the home runner writes, and what isn't kept.
const MADE = [
  'data/health.json', 'data/moved.json', 'data/watch.json', 'data/offsite/aces.json', 'data/offsite/leander-pickleball.json',
  ...['coverage.json', 'coverage.md', 'crawl-stats.json', 'event-accounts.json', 'event-hours.json', 'event-listings.json',
    'event-tombstones.json', 'event-venues.json', 'events-sources.json', 'events.json', 'host-health.json', 'ice_skating.ics',
    'index.json', 'instagram-reads.json', 'markets-osm.json', 'occurrences.json', 'page-cache.json', 'pickleball.ics',
    'programs.json', 'robots-delays.json', 'schedule.json', 'source-yield.json', 'volleyball.ics', 'courts.json',
    'avatars/a.jpg'].map((f) => `public/data/${f}`),
  ...['austin', 'dallas', 'a-new-city'].flatMap((c) => ['occurrences.json', 'schedule.json', 'volleyball.ics', 'courts.json'].map((f) => `public/data/regions/${c}/${f}`)),
  ...['austin', 'a-new-city'].map((c) => `public/data/widget/${c}.json`),
];
test('job files: the refresh starts from every kept file and saves all but the home runner\'s, which only it saves', () => {
  const root = mkdtempSync(join(tmpdir(), 'skelly-refresh-'));
  writeFiles(root, asFiles(Object.fromEntries(MADE.map((p) => [p, p]))));
  const kept = MADE.filter(isKept), home = kept.filter((p) => p.startsWith('data/offsite/'));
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
  writeFiles(root, asFiles(Object.fromEntries(MADE.map((p) => [p, p]))));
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
  const db = await freshDb(), WIDGET = 'public/data/widget/austin.json';
  const base = { [HEALTH]: 'h', [VENUES]: 'v', [CAL]: 'c', [WIDGET]: 'w' };
  await putFiles(db, { files: asFiles(base), base: {}, at: '2026-12-20T10:00:00Z' });
  const none = await loadFiles(db, READS.scrape);
  assert.deepEqual(none.files.map((f) => f.path), Object.keys(base).sort(), 'no result yet is no failure');
  assert.deepEqual(MAY_BE_NONE, ['data/offsite/*']);
  assert.deepEqual(await putFiles(db, { files: asFiles({ [HOME]: 'first' }), base: null, at: '2026-12-20T10:23:30Z' }), { written: [HOME], clashes: [] });
  assert.deepEqual(await putFiles(db, { files: asFiles({ [HOME]: 'first' }), base: null, at: '2026-12-20T11:23:30Z' }), { written: [], clashes: [] }, 'the same result twice is sent once');
  // A refresh that started before it saves its own afterwards: the result stays.
  await putFiles(db, { files: asFiles({ ...base, [HEALTH]: 'h2' }), base: shas(none.files), at: '2026-12-20T11:30:00Z' });
  assert.deepEqual(bodies(await loadFiles(db, READS.scrape)), { ...base, [HEALTH]: 'h2', [HOME]: 'first' });
  await assert.rejects(putFiles(db, { files: asFiles({ 'public/data/page-cache.json': '{}' }), base: null, at: '2026-12-20T12:00:00Z' }), /is not a job file/);
  await db.end();
});

// The database is the files' only home, and its free plan goes back 6 hours (#330).
test('job files: a backup put back is what the refresh kept, and nothing is written unless asked', async () => {
  const root = mkdtempSync(join(tmpdir(), 'skelly-back-')), kept = MADE.filter(isKept).sort();
  writeFiles(root, asFiles(Object.fromEntries(MADE.map((p) => [p, p]))));
  const files = backupFiles(root), all = Object.fromEntries(kept.map((p) => [p, p])), db = await freshDb();
  assert.deepEqual(await restoreFiles(db, { files }), { files: kept.length, differs: kept, written: [] });
  await assert.rejects(loadFiles(db), /no job files yet/);
  assert.deepEqual((await restoreFiles(db, { files, apply: true })).written, kept);
  assert.deepEqual(bodies(await loadFiles(db, READS.scrape)), all);
  // One file went bad later, and one is new since: the bad one goes back, the new one stays.
  await saveFiles(db, { files: [HEALTH, 'public/data/new.json'].map((path) => ({ path, sha: gitSha(Buffer.from('bad')) })), at: new Date().toISOString(), read: () => Buffer.from('bad') });
  assert.deepEqual((await restoreFiles(db, { files })).differs, [HEALTH]);
  assert.deepEqual((await restoreFiles(db, { files, apply: true })).written, [HEALTH]);
  assert.deepEqual(bodies(await loadFiles(db, READS.scrape)), { ...all, 'public/data/new.json': 'bad' });
  await db.end();
});
