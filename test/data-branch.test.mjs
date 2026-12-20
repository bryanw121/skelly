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
  // The scrape rewrites the file with the same content, and fetches the branch before it pushes (check-data-size).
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
test('data branch: the page cache is pulled as a stand-in but never pushed', { skip }, () => {
  const { refresh, published, remote } = twoJobs();
  const CACHE = 'public/data/page-cache.json';
  refresh.write(CACHE, '{"new":1}'); refresh.write(EVENTS, 'new');
  refresh.run('push', 'refresh');
  assert.equal(published(EVENTS), 'new');
  assert.throws(() => sh(remote, 'git', 'cat-file', '-e', `data:${CACHE}`));
});

test('every workflow that crawls loads the page cache from the Actions cache first and saves it after, whatever happened', () => {
  const dir = new URL('../.github/workflows/', import.meta.url);
  const CRAWLS = /node scripts\/(scrape|events|geocode-events)\.mjs|npm run scrape\b/g;
  let seen = 0;
  for (const f of readdirSync(dir).filter((n) => /\.ya?ml$/.test(n))) {
    const y = readFileSync(new URL(f, dir), 'utf8');
    const runs = [...y.matchAll(CRAWLS)].map((m) => m.index);
    if (!runs.length) continue;
    seen++;
    const restore = y.indexOf('uses: actions/cache/restore@'), save = y.indexOf('uses: actions/cache/save@');
    assert.ok(restore > 0 && restore < Math.min(...runs), `${f}: restore public/data/page-cache.json (actions/cache/restore) before it crawls`);
    assert.ok(restore > y.indexOf('data-branch.sh pull'), `${f}: after the data branch's pull, or the branch's old copy would replace the cache's`);
    assert.ok(save > Math.max(...runs), `${f}: save public/data/page-cache.json (actions/cache/save) after its last crawl`);
    const saveStep = y.slice(y.lastIndexOf('- name:', save), save);
    assert.match(saveStep, /if: always\(\)/, `${f}: save the page cache even when a crawl failed`);
    for (const at of [restore, save]) assert.match(y.slice(at, at + 300), /path: public\/data\/page-cache\.json/, f);
  }
  assert.ok(seen > 0, 'no workflow crawls: the pattern above is out of date');
});
