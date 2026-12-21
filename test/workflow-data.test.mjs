// Where the workflows' data comes from and goes (#330): the jobs' files in the database (test/job-files.test.mjs),
// the page cache and the organizers' pictures in GitHub's Actions cache, and nothing on a public branch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { isCompared } from '../lib/data-size.js';
import { isKept } from '../lib/job-files.js';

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

// #330: the page cache (9 MB gzipped) and the pictures (32 MB) are too big for the database. A job that crawls
// (lib/crawl-run.js keeps the cache) restores them before and saves them after.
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
      assert.ok(save && save.at > Math.max(...runs), `${f}: save ${path} (actions/cache/save) after its last crawl`);
      assert.match(save.text, /if: always\(\)/, `${f}: save ${path} even when a crawl failed`);
      // A run that stopped before it restored them must have none to save over the good ones.
      assert.ok(!existsSync(new URL(`../${path}`, import.meta.url)), `${path} is in the repository`);
    }
    assert.ok(seen > 0, 'no workflow crawls: the pattern above is out of date');
  });
}

// The events point at pictures only the Actions cache has. GitHub may empty it: then the published ones stand in,
// and a job that can't have them all stops, or it would publish (or save as the newest) a handful of them.
test('a workflow that publishes or adds to the organizers\' pictures has them all first', () => {
  const seen = [];
  for (const [f, y] of workflows()) {
    const steps = y.split(/^(?= {6}- )/m), at = (re) => steps.findIndex((s) => re.test(s));
    const start = y.indexOf('gh workflow run pages.yml'), save = cacheStep(y, 'save', 'public/data/avatars');
    if (start >= 0 && save) assert.ok(save.at < start, `${f}: starts the deploy before the pictures are saved`);
    const load = at(/node scripts\/job-files\.mjs load /), use = at(/npm run build\b|npx vite build|node scripts\/events\.mjs/);
    if (load < 0 || use < 0) continue;
    seen.push(f);
    const restore = steps.findIndex((s) => /uses: actions\/cache\/restore@/.test(s) && s.includes('path: public/data/avatars\n'));
    const standIn = at(/node scripts\/avatars-standin\.mjs/);
    assert.ok(restore >= 0 && standIn > restore && use > standIn, `${f}: restore the pictures, take the published ones if there are none, then use them`);
    assert.match(steps[restore], /id: avatars\n/, f);
    assert.match(steps[standIn], /if: steps\.avatars\.outputs\.cache-matched-key == ''/, `${f}: take the published pictures when the cache is empty`);
    assert.doesNotMatch(steps[standIn], /continue-on-error/, `${f}: going on without the pictures would lose them`);
    if (/\|\| \{/.test(steps[standIn])) assert.match(steps[standIn], /exit 1\n/, `${f}: says why, and still stops`);
    // A stand-in that stopped halfway leaves some pictures: the save has to know the events ran.
    if (save) assert.match(save.text, /steps\.events\.outcome != 'skipped'/, f);
  }
  assert.deepEqual(seen.sort(), ['pages.yml', 'scrape.yml']);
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

test('the data size check compares what the database keeps, and nothing else', () => {
  for (const p of ['public/data/page-cache.json', 'public/data/avatars/index.json', 'public/data/events.json', 'public/data/regions/austin/schedule.json']) {
    assert.equal(isCompared(p), isKept(p), p);
  }
});

// #330: the public data branch held every feed and its history, for anyone to download past /v1's gate. Nothing
// writes it any more, and what still read it would quietly get the day it stopped. No other branch may take its
// place: a job's state goes in the database (lib/job-files.js).
test('nothing reads or writes the data branch', () => {
  let seen = 0;
  for (const dir of ['.github/workflows/', '.github/', 'scripts/', 'lib/', 'api/']) {
    const at = new URL(`../${dir}`, import.meta.url);
    for (const e of readdirSync(at, { withFileTypes: true }).filter((x) => x.isFile())) {
      const code = readFileSync(new URL(e.name, at), 'utf8').replace(/^\s*(#|\/\/|\*|\/\*).*$/gm, '');
      seen++;
      assert.doesNotMatch(code, /origin[/ ]data\b|HEAD:(refs\/heads\/)?data\b|data-branch|\bref=data\b|branch: ['"]data['"]|git add[^\n]*public\/data|raw\.githubusercontent\.com\/bryanw121\/skelly\/data\b/, `${dir}${e.name}`);
    }
  }
  assert.ok(seen > 100, `${seen} files looked at`);
});

// A refresh that can't have its files must not go on: every source would start from main's months-old seed copy,
// and the deploy would publish it.
test('a job that can\'t load its files stops, and the refresh says so in an issue', () => {
  const y = Object.fromEntries(workflows());
  let seen = 0;
  for (const [f, text] of Object.entries(y)) {
    for (const s of text.split(/^(?= {6}- )/m).filter((x) => /job-files\.mjs load /.test(x))) {
      seen++;
      assert.match(s, /job-files\.mjs load [\w-]+\n/, `${f}: nothing after the load to fall back on`);
      assert.doesNotMatch(s, /continue-on-error/, f);
    }
  }
  assert.ok(seen >= 5);
  const issues = y['scrape.yml'].split(/^(?= {6}- )/m).find((s) => s.includes('scrape-failures/*.md'));
  assert.match(issues, /if: always\(\)/);
  assert.match(issues, /"\$key" = job-files \]; then title=/, 'with a title of its own');
});

test('the refresh notes what it started from before it reads any source', () => {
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

// A path or a key that differs would leave no backup to find, and nobody would know until it was needed.
test('the refresh backs up the jobs\' files, and the restore finds that copy and writes only when asked', () => {
  const y = Object.fromEntries(workflows()), refresh = y['scrape.yml'], back = y['restore-job-files.yml'];
  const save = cacheStep(refresh, 'save', 'job-files-backup'), restore = cacheStep(back, 'restore', 'job-files-backup');
  assert.ok(save && restore, 'saved by the refresh, restored by hand');
  assert.ok(save.at > refresh.indexOf('job-files.mjs copy') && refresh.indexOf('job-files.mjs copy') > refresh.indexOf('job-files.mjs put scrape'));
  assert.doesNotMatch(save.text, /steps\.(?!copy\.)/, 'kept even when the database save failed: then it is the only copy');
  assert.match(save.text, /key: job-files-\$\{\{ github\.run_id \}\}-/);
  assert.match(restore.text, /restore-keys: job-files-\$\{\{ inputs\.run \}\}\n/);
  assert.match(back, /^ {2}schedule:/m, 'checked every week');
  assert.match(back, /inputs\.apply && '--apply' \|\| ''/);
  assert.match(back, /event_name == 'schedule' && '--fresh'/);
  assert.match(back, /group: \$\{\{ inputs\.apply && 'scrape' \|\|/, 'never beside a refresh, which would save over it');
});
