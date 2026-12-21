// Dec 19 2026 guard (#448): two jobs write the data branch at once (a refresh takes ten minutes; the
// weekly markets extract landed in the middle of one). push used to write back every data file,
// so the refresh put the old markets it had only read over the new ones, and the markets stayed
// 11 days old. Whatever the file and whoever pushes last, a run only writes what it changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isCompared } from '../lib/data-size.js';

const script = new URL('../scripts/data-branch.sh', import.meta.url).pathname;
const skip = process.platform === 'win32';
const sh = (cwd, ...a) => execFileSync(a[0], a.slice(1), { cwd, stdio: 'pipe', encoding: 'utf8' });
const MARKETS = 'public/data/markets-osm.json', EVENTS = 'public/data/events.json', HEALTH = 'data/health.json';

/** A remote whose data branch holds one version of each file, and two jobs that have both pulled it. */
function twoJobs() {
  const root = mkdtempSync(join(tmpdir(), 'skelly-data-')), remote = join(root, 'remote.git');
  sh(root, 'git', 'init', '-q', '--bare', remote);
  const job = (name, ...args) => {
    const at = join(root, name);
    sh(root, 'git', 'clone', '-q', ...args, `file://${remote}`, at);
    for (const [k, v] of [['user.email', 't@e.st'], ['user.name', name]]) sh(at, 'git', 'config', k, v);
    return { at, write: (f, s) => writeFileSync(join(at, f), s), run: (...a) => sh(at, 'bash', script, ...a) };
  };
  const seed = job('seed');
  for (const d of ['public/data', 'data']) mkdirSync(join(seed.at, d), { recursive: true });
  seed.write('vercel.json', '{}'); sh(seed.at, 'git', 'add', '-A'); sh(seed.at, 'git', 'commit', '-qm', 'main'); sh(seed.at, 'git', 'push', '-q', 'origin', 'HEAD:main');
  for (const f of [MARKETS, EVENTS, HEALTH]) seed.write(f, 'old');
  seed.run('push', 'seed');
  // (Shallow but tracking every branch, as actions/checkout leaves it.)
  const refresh = job('refresh', '-b', 'main', '--depth=1', '--no-single-branch'), extract = job('extract', '-b', 'main', '--depth=1', '--no-single-branch');
  refresh.run('pull'); extract.run('pull');
  const published = (f) => sh(remote, 'git', 'show', `data:${f}`);
  return { refresh, extract, published, remote };
}

test('data branch: a refresh that pulled earlier keeps what another job pushed meanwhile', { skip }, () => {
  const { refresh, extract, published } = twoJobs();
  extract.write(MARKETS, 'new'); extract.run('push', 'extract');
  // The scrape rewrites the file with the same content, and something may fetch the branch before it pushes.
  refresh.write(MARKETS, 'old'); refresh.write(EVENTS, 'new'); sh(refresh.at, 'git', 'fetch', '-q', 'origin', 'data');
  refresh.run('push', 'refresh');
  assert.deepEqual([MARKETS, EVENTS, HEALTH].map(published), ['new', 'new', 'old']);
});

test('data branch: and the other way round, the extract keeps a refresh that finished first', { skip }, () => {
  const { refresh, extract, published } = twoJobs();
  refresh.write(EVENTS, 'new'); refresh.write(HEALTH, 'new'); refresh.run('push', 'refresh');
  extract.write(MARKETS, 'new'); extract.run('push', 'extract');
  assert.deepEqual([MARKETS, EVENTS, HEALTH].map(published), ['new', 'new', 'new']);
});

test('data branch: a push refused because another landed first tries again on top of it', { skip }, () => {
  const { refresh, extract, published, remote } = twoJobs();
  extract.write(MARKETS, 'new'); extract.run('push', 'extract');
  const theirs = sh(remote, 'git', 'rev-parse', 'data').trim();
  // Put the branch back, and let theirs land between the refresh's fetch and its push, once.
  sh(remote, 'git', 'update-ref', 'refs/heads/data', `${theirs}~1`);
  const hook = join(refresh.at, '.git/hooks/pre-push');
  writeFileSync(hook, `#!/bin/sh\n[ -e "${remote}/raced" ] || { touch "${remote}/raced"; git --git-dir="${remote}" update-ref refs/heads/data ${theirs}; }\n`); chmodSync(hook, 0o755);
  refresh.write(EVENTS, 'new'); refresh.run('push', 'refresh');
  assert.deepEqual([MARKETS, EVENTS].map(published), ['new', 'new']);
  assert.equal(sh(remote, 'git', 'log', '--format=%s', 'data').trim(), 'refresh\nextract\nseed');
});

test('data branch: a file both jobs changed is the later one\'s, with a warning', { skip }, () => {
  const { refresh, extract, published } = twoJobs();
  extract.write(MARKETS, 'extract'); extract.run('push', 'extract');
  refresh.write(MARKETS, 'refresh');
  assert.match(refresh.run('push', 'refresh'), /::warning::public\/data\/markets-osm\.json/);
  assert.equal(published(MARKETS), 'refresh');
});

test('data branch: a run that changed nothing pushes nothing', { skip }, () => {
  const { refresh, extract, published, remote } = twoJobs();
  extract.write(MARKETS, 'new'); extract.run('push', 'extract');
  refresh.run('push', 'refresh');
  assert.equal(published(MARKETS), 'new');
  assert.equal(sh(remote, 'git', 'log', '-1', '--format=%s', 'data').trim(), 'extract');
});

test('every workflow that writes the data branch goes through data-branch.sh, after a pull', () => {
  const dir = new URL('../.github/workflows/', import.meta.url);
  for (const f of readdirSync(dir).filter((n) => /\.ya?ml$/.test(n))) {
    const y = readFileSync(new URL(f, dir), 'utf8');
    assert.doesNotMatch(y, /git push[^\n]*\b(origin|HEAD:)\s*data\b/, `${f} pushes the data branch by hand`);
    const push = y.search(/^\s*(?!#)[^\n#]*data-branch\.sh push/m);
    if (push >= 0) assert.ok(y.slice(0, push).search(/data-branch\.sh pull/) >= 0, `${f} pushes without a pull, so it would write every file`);
  }
});

test('data branch: a job that never pulled pushes only the files it names, not its checkout\'s old copies', { skip }, () => {
  const { refresh, published, remote } = twoJobs();
  const at = join(remote, '..', 'from-db');
  sh(remote, 'git', 'clone', '-q', '--depth=1', '--no-single-branch', '-b', 'main', `file://${remote}`, at);
  for (const [k, v] of [['user.email', 't@e.st'], ['user.name', 'from-db']]) sh(at, 'git', 'config', k, v);
  for (const d of ['public/data', 'data']) mkdirSync(join(at, d), { recursive: true });
  refresh.write(HEALTH, 'new'); refresh.run('push', 'refresh');
  for (const f of [EVENTS, HEALTH]) writeFileSync(join(at, f), 'seed');
  writeFileSync(join(at, MARKETS), 'new');
  sh(at, 'bash', script, 'push', 'extract', MARKETS);
  assert.deepEqual([MARKETS, EVENTS, HEALTH].map(published), ['new', 'old', 'new']);
  sh(at, 'bash', script, 'push', 'again', MARKETS);
  assert.equal(sh(remote, 'git', 'log', '-1', '--format=%s', 'data').trim(), 'extract');
});

// #330: the page cache (9 MB gzipped) left the data branch for GitHub's Actions cache. Every job that crawls
// (lib/crawl-run.js keeps it) restores it before and saves it after, and data-branch.sh never pushes it,
// so a job that forgot the cache can't quietly fall back to sending 9 MB to the public branch every run.
// The organizers' pictures (32 MB) followed it.
test('data branch: the page cache and the pictures are pulled as a stand-in but never pushed', { skip }, () => {
  const { refresh, published, remote } = twoJobs();
  const CACHED = ['public/data/page-cache.json', 'public/data/avatars/index.json', 'public/data/avatars/x.jpg'];
  mkdirSync(join(refresh.at, 'public/data/avatars'), { recursive: true });
  for (const f of CACHED) refresh.write(f, 'new');
  refresh.write(EVENTS, 'new');
  refresh.run('push', 'refresh');
  assert.equal(published(EVENTS), 'new');
  for (const f of CACHED) assert.throws(() => sh(remote, 'git', 'cat-file', '-e', `data:${f}`), f);
});

const WORKFLOWS = new URL('../.github/workflows/', import.meta.url);
/** Each workflow's text, comments out, by file name. */
const workflows = () => readdirSync(WORKFLOWS).filter((n) => /\.ya?ml$/.test(n))
  .map((f) => [f, readFileSync(new URL(f, WORKFLOWS), 'utf8').replace(/^\s*#.*$/gm, '')]);
/** Where the step using actions/cache/<how> for `path` is in a workflow, and its text; null without one. */
function cacheStep(y, how, path) {
  let from = 0;
  for (const text of y.split(/^(?= {6}- )/m)) {
    if (text.includes(`uses: actions/cache/${how}@`) && text.includes(`path: ${path}\n`)) return { at: from, text };
    from += text.length;
  }
  return null;
}

for (const [what, path, needs] of [
  ['the page cache', 'public/data/page-cache.json', /node scripts\/(scrape|events|geocode-events)\.mjs|npm run scrape\b/g],
  ['the organizers\' pictures', 'public/data/avatars', /node scripts\/events\.mjs/g],
]) {
  test(`every workflow that crawls loads ${what} from the Actions cache first and saves it after, whatever happened`, () => {
    let seen = 0;
    for (const [f, y] of workflows()) {
      const runs = [...y.matchAll(needs)].map((m) => m.index);
      if (!runs.length) continue;
      seen++;
      const restore = cacheStep(y, 'restore', path), save = cacheStep(y, 'save', path);
      assert.ok(restore && restore.at < Math.min(...runs), `${f}: restore ${path} (actions/cache/restore) before it crawls`);
      assert.ok(restore.at > y.indexOf('data-branch.sh pull'), `${f}: after the data branch's pull, or the branch's old copy would replace the cache's`);
      assert.ok(save && save.at > Math.max(...runs), `${f}: save ${path} (actions/cache/save) after its last crawl`);
      assert.match(save.text, /if: always\(\)/, `${f}: save ${path} even when a crawl failed`);
    }
    assert.ok(seen > 0, 'no workflow crawls: the pattern above is out of date');
  });
}

// The events point at pictures only the Actions cache has: a deploy that built from the data branch alone
// would show broken ones, and one started before the save would miss the newest.
test('a site built from the published data gets the organizers\' pictures from the Actions cache', () => {
  let seen = 0;
  for (const [f, y] of workflows()) {
    const start = y.indexOf('gh workflow run pages.yml'), save = cacheStep(y, 'save', 'public/data/avatars');
    if (start >= 0 && save) assert.ok(save.at < start, `${f}: starts the deploy before the pictures are saved`);
    const pull = y.search(/data-branch\.sh pull|path: site-data\n/), build = y.search(/npm run build\b|npx vite build/);
    if (pull < 0 || build < 0) continue;
    seen++;
    const restore = cacheStep(y, 'restore', 'public/data/avatars');
    assert.ok(restore && restore.at < build, `${f}: restore public/data/avatars (actions/cache/restore) before the build`);
    // Data from the database brings no old copy of the pictures: on an empty cache the published ones stand in.
    if (/job-files\.mjs load /.test(y)) {
      const standIn = y.split(/^(?= {6}- )/m).find((s) => s.includes('node scripts/avatars-standin.mjs')) ?? '';
      assert.match(standIn, /if: steps\.avatars\.outputs\.cache-matched-key == ''/, `${f}: take the published pictures when the cache is empty`);
      assert.match(restore.text, /id: avatars\n/, f);
      assert.doesNotMatch(standIn, /continue-on-error/, `${f}: a deploy without the pictures would lose them`);
      assert.ok(y.indexOf(standIn) > restore.at && y.indexOf(standIn) < build, f);
    }
    // Laid over the branch's old copy, never under it.
    if (y.includes('data-branch.sh pull')) assert.ok(restore.at > pull, `${f}: restore the pictures after the pull`);
  }
  assert.ok(seen >= 2, 'the deploy and the UI screenshots both build with the published data');
});

// The screenshots run a pull request's code, so they never get the database's address: each deploy leaves them
// a copy of what it published. A path or a key that differs would quietly leave them with main's old samples.
test('the UI screenshots use the data the last deploy published', () => {
  const y = Object.fromEntries(workflows()), pages = y['pages.yml'], shots = y['ui-shots.yml'];
  const save = cacheStep(pages, 'save', 'site-data'), restore = cacheStep(shots, 'restore', 'site-data');
  assert.ok(save && restore, 'saved by the deploy, restored by the screenshots');
  const prefix = /restore-keys: (\S+)\n/.exec(restore.text)[1];
  assert.ok(/key: (.+)\n/.exec(save.text)[1].startsWith(prefix), 'the screenshots ask for what the deploy saves');
  const copy = pages.indexOf('cp -r dist/data site-data');
  assert.ok(copy > pages.indexOf('rm -f dist/data/page-cache.json') && copy > pages.indexOf('npm run build'), 'only what is published');
  assert.ok(pages.indexOf('rm -rf site-data/avatars') > copy && save.at > copy, 'without the pictures (32 MB, an entry of their own)');
  assert.ok(shots.indexOf('cp -r site-data/. dist/data/') > shots.indexOf('npx vite build'), 'over the build, which brings the samples');
  assert.match(shots, /if: always\(\) && steps\.data\.outputs\.cache-matched-key == ''/, 'says so when it had none');
});

test('no workflow that runs on pull requests gets the database\'s address', () => {
  for (const [f, y] of workflows()) {
    if (/^ {2}pull_request(_target)?:/m.test(y)) assert.doesNotMatch(y, /secrets\.DATABASE_URL/, f);
  }
});

test('the data size check leaves out what the data branch only holds an old copy of', () => {
  const sh = readFileSync(new URL('../scripts/data-branch.sh', import.meta.url), 'utf8'), notPushed = new RegExp(/^NOT_PUSHED='(.+)'$/m.exec(sh)[1]);
  for (const p of ['public/data/page-cache.json', 'public/data/avatars/index.json', 'public/data/events.json', 'public/data/regions/austin/schedule.json']) {
    assert.equal(isCompared(p), !notPushed.test(p), p);
  }
});

// #330: the data branch is on its way out, so what reads it only shrinks. A new reader would lose its data the
// day the branch goes, or go on quietly with the seed copy. Take a file off this list when it stops reading it.
test('nothing new reads the data branch', () => {
  const READERS = {
    '.github/workflows/': ['crawl-report.yml', 'load-events.yml', 'markets-osm.yml', 'pages.yml', 'scrape.yml'],
    'scripts/': ['data-branch.sh'],
    'lib/': ['job-files.js'],
    '.github/': [],
  };
  for (const [dir, expected] of Object.entries(READERS)) {
    const at = new URL(`../${dir}`, import.meta.url);
    const found = readdirSync(at, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name)
      .filter((f) => /origin[/ ]data\b|\borigin HEAD:data\b|data-branch\.sh pull/.test(readFileSync(new URL(f, at), 'utf8').replace(/^\s*(#|\/\/|\*|\/\*).*$/gm, '')));
    assert.deepEqual(found.sort(), expected, dir);
  }
});

test('the refresh notes what it started from before it reads any source, and never asks the branch for it', () => {
  const y = Object.fromEntries(workflows())['scrape.yml'];
  const load = y.indexOf('job-files.mjs load scrape'), first = y.indexOf('node scripts/scrape.mjs'), check = y.search(/check-data-size\.mjs$/m);
  for (const s of ['check-data-size.mjs --start', 'cp public/data/schedule.json moved-before.json', 'cp data/health.json health-before.json']) {
    const at = y.indexOf(s);
    assert.ok(load > 0 && at > load && at < first && first < check, s);
  }
});

// The auto-fix merges by itself, so what it compares with has to be the refresh's own files: handed over by that
// run, and put back after Claude has had the checkout.
test('the auto-fix gets its baseline from the refresh, after Claude has finished', () => {
  const y = Object.fromEntries(workflows())['scrape.yml'];
  const steps = y.split(/^(?= {6}- )/m), at = (re) => steps.findIndex((s) => re.test(s));
  const moves = steps.filter((s) => /key: autofix-data-/.test(s));
  const paths = moves.map((s) => /path: \|\n((?: {12}\S+\n)+)/.exec(s)?.[1]);
  assert.equal(moves.length, 3, 'saved once, loaded before Claude and again after');
  assert.ok(paths[0] && paths.every((p) => p === paths[0]), 'the Actions cache only finds an entry asked for with the same paths');
  for (const f of ['moved-before.json', 'health-before.json', 'data/watch.json']) assert.ok(paths[0].includes(` ${f}\n`), f);
  assert.match(moves[0], /cache\/save@/);
  const claude = at(/prompt: Read \.github\/autofix-prompt\.md/), drop = at(/rm -f moved-before\.json health-before\.json/), finish = at(/autofix-finish\.sh/);
  assert.ok(claude > 0 && drop > claude && steps.indexOf(moves[2], drop) > drop && finish > steps.lastIndexOf(moves[2]), 'Claude, drop, load again, finish');
  const sh = readFileSync(new URL('../.github/autofix-finish.sh', import.meta.url), 'utf8');
  for (const s of ['cp health-before.json baseline/health.json', 'cp moved-before.json baseline/schedule.json']) assert.ok(sh.includes(s), s);
});
