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
