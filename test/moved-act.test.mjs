// What the `moved` job does with a finding (lib/moved-act.js): one matching new address becomes a
// tested pull request with auto-merge on, and the owner is told after; none or several stay an
// issue for him. git and GitHub are faked (every command is recorded); the recording of the new
// address replays test/cassettes/moved/moved-feed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { replay } from './support/cassette.mjs';
import { GATE_TESTS, actOnMoved, autoMerge, fixedSource, recordFix, runMovedAct, tell } from '../lib/moved-act.js';

const OLD = 'https://www.meetup.com/north-austin-pickleball-community-at-pickleland/events/ical/';
const NEW = 'https://www.meetup.com/pickleland-open-play/events/ical/';
const NOW = new Date('2026-12-05T18:00:00Z');
const REGION = { id: 'testville', timezone: 'America/Chicago' };
const config = (url) => `${JSON.stringify({ sources: [{ id: 'pb-meetup', name: 'Meetup · Pickleland', adapter: 'ical', sport: 'pickleball', options: { feeds: [{ url, idPrefix: 'meetup-pickleland', host: 'Pickleland', venue: 'Pickleland', city: 'Austin' }] } }] }, null, 2)}\n`;
const dirs = [];
const temp = () => { const d = mkdtempSync(join(tmpdir(), 'moved-act-')); dirs.push(d); return d; };
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

/** A fake git + GitHub: `answers` maps a command prefix to { code, out } (or a function of the args). */
function fakeSh(answers = {}) {
  const calls = [];
  const sh = (cmd, args, opts = {}) => {
    const line = [cmd, ...args].join(' ');
    calls.push({ line, cwd: opts.cwd });
    if (cmd === 'git' && args[0] === 'worktree' && args[1] === 'add') mkdirSync(args[4], { recursive: true });
    const hit = Object.keys(answers).find((k) => line.startsWith(k));
    const a = hit ? answers[hit] : { code: 0, out: '' };
    return typeof a === 'function' ? a(args) : a;
  };
  return Object.assign(sh, { calls, ran: (prefix) => calls.filter((c) => c.line.startsWith(prefix)) });
}
const row = (extra = {}) => ({ id: 'pb-meetup', name: 'Meetup · Pickleland', region: 'testville', status: 'fix', hasFix: true, body: 'It moved.\n', ...extra });
const fix = { file: 'config/regions/testville/sources.json', text: config(NEW) };
const github = (extra = {}) => ({
  'git ls-remote': { code: 2, out: '' },
  'node --test': { code: 0, out: '# pass 9' },
  'gh pr create': { code: 0, out: 'https://github.com/o/r/pull/7\n' },
  'gh pr view': { code: 0, out: '{"state":"MERGED","autoMergeRequest":null}' },
  'gh issue list': { code: 0, out: '' },
  'gh issue create': { code: 0, out: 'https://github.com/o/r/issues/8\n' },
  ...extra,
});

test('one matching new address: recorded, tested, a pull request with auto-merge on, and the owner told after (issue assigned, closed)', () => {
  const tmp = temp(), repo = temp();
  const rec = temp();
  mkdirSync(join(rec, 'schedule', 'pb-meetup'), { recursive: true });
  writeFileSync(join(rec, 'schedule', 'pb-meetup', 'cassette.json'), '{"requests":[]}');
  const sh = fakeSh(github());
  const done = actOnMoved({ rows: [row()], fixOf: () => fix, cassetteOf: () => rec, sh, repo, tmp });
  assert.deepEqual(done.map((d) => [d.result, d.pr]), [['merged', 'https://github.com/o/r/pull/7']]);
  const wt = join(tmp, 'wt-pb-meetup');
  // The config change and the fresh recording ride together, on a branch of main.
  assert.equal(readFileSync(join(wt, fix.file), 'utf8'), fix.text);
  assert.ok(existsSync(join(wt, 'test/cassettes/schedule/pb-meetup/cassette.json')));
  assert.ok(sh.ran('git worktree add -q -B moved/pb-meetup').length);
  assert.deepEqual(sh.ran('git add')[0].line.split(' -- ')[1].split(' '), [fix.file, 'test/cassettes/schedule/pb-meetup']);
  // The gate ran in the worktree before anything merged: config loads, recordings replay.
  const gate = sh.ran('node --test')[0];
  assert.equal(gate.cwd, wt);
  for (const t of GATE_TESTS) assert.ok(gate.line.includes(t));
  assert.ok(sh.calls.findIndex((c) => c.line.startsWith('node --test')) < sh.calls.findIndex((c) => c.line.startsWith('gh pr merge')));
  assert.ok(sh.ran('gh pr merge https://github.com/o/r/pull/7 --auto --squash').length);
  // A merge by the workflow's token starts no push run, so the job starts the scrape itself.
  assert.ok(sh.ran('gh workflow run scrape.yml').length);
  // Told after, never asked: an issue assigned to him, closed at once.
  const issue = sh.ran('gh issue create')[0].line;
  assert.match(issue, /Source moved: pb-meetup \(fixed itself\)/);
  assert.match(issue, /--assignee/);
  assert.match(sh.ran('gh issue close https://github.com/o/r/issues/8')[0].line, /Fixed itself: https:\/\/github\.com\/o\/r\/pull\/7 merged/);
  assert.match(readFileSync(join(tmp, 'pb-meetup-body.md'), 'utf8'), /Checks on the branch passed/);
});

test('auto-merge that GitHub will finish later still counts as fixing itself; a refused --auto merges directly', () => {
  const later = fakeSh(github({ 'gh pr view': { code: 0, out: '{"state":"OPEN","autoMergeRequest":{"enabledAt":"x"}}' } }));
  assert.equal(autoMerge(later, 'pr'), 'auto');
  assert.equal(later.ran('gh pr merge pr --squash').length, 0);
  const clean = fakeSh(github({ 'gh pr merge pr --auto': { code: 1, out: 'Pull request is in clean status' } }));
  assert.equal(autoMerge(clean, 'pr'), 'merged');
  assert.equal(clean.ran('gh pr merge pr --squash --delete-branch').length, 1);
  const stuck = fakeSh(github({ 'gh pr merge': { code: 1, out: 'no' }, 'gh pr view': { code: 0, out: 'not json' } }));
  assert.equal(autoMerge(stuck, 'pr'), 'open');
  const tmp = temp();
  const sh = fakeSh(github({ 'gh pr view': { code: 0, out: '{"state":"OPEN","autoMergeRequest":{}}' } }));
  const [d] = actOnMoved({ rows: [row()], fixOf: () => fix, cassetteOf: () => null, sh, repo: temp(), tmp });
  assert.equal(d.result, 'auto-merge');
  assert.equal(sh.ran('gh workflow run').length, 0);
  assert.match(sh.ran('gh issue close')[0].line, /auto-merge is on/);
  assert.match(readFileSync(join(tmp, 'pb-meetup-body.md'), 'utf8'), /No fresh recording/);
});

test('a fix whose checks fail is never merged: it waits as a pull request and the issue stays open', () => {
  const tmp = temp();
  const sh = fakeSh(github({ 'node --test': { code: 1, out: 'not ok 3 - replay schedule:pb-meetup\nError: No recording' } }));
  const [d] = actOnMoved({ rows: [row()], fixOf: () => fix, cassetteOf: () => null, sh, repo: temp(), tmp });
  assert.equal(d.result, 'review');
  assert.equal(sh.ran('gh pr merge').length, 0);
  assert.equal(sh.ran('gh issue close').length, 0);
  assert.match(sh.ran('gh issue create')[0].line, /Source moved: pb-meetup --body-file/);
  const body = readFileSync(join(tmp, 'pb-meetup-body.md'), 'utf8');
  assert.match(body, /Checks on the branch failed/);
  assert.match(body, /not ok 3 - replay schedule:pb-meetup/);
  assert.match(body, /A fix is waiting for a review/);
});

test('none or several new addresses: the issue alone, open, and an open issue is commented on instead of a new one', () => {
  const tmp = temp();
  const sh = fakeSh(github());
  const [d] = actOnMoved({ rows: [row({ status: 'flag', hasFix: false })], fixOf: () => null, cassetteOf: () => null, sh, repo: temp(), tmp, runUrl: 'https://run' });
  assert.equal(d.result, 'flagged');
  assert.equal(sh.ran('git').length + sh.ran('gh pr').length, 0);
  assert.equal(sh.ran('gh issue close').length, 0);
  assert.match(readFileSync(join(tmp, 'pb-meetup-body.md'), 'utf8'), /Run: https:\/\/run/);
  const again = fakeSh(github({ 'gh issue list': { code: 0, out: '12\n' } }));
  tell(again, { title: 'Source moved: x', bodyFile: 'b.md', done: true, closeNote: 'Fixed' });
  assert.equal(again.ran('gh issue create').length, 0);
  assert.equal(again.ran('gh issue comment 12').length, 1);
  assert.equal(again.ran('gh issue close 12').length, 1);
});

test('a fix already waiting on its branch is left alone; a worktree or pull request that fails is reported, never merged', () => {
  const waiting = fakeSh(github({ 'git ls-remote': { code: 0, out: 'abc refs/heads/moved/pb-meetup' } }));
  assert.equal(actOnMoved({ rows: [row()], fixOf: () => fix, cassetteOf: () => null, sh: waiting, repo: temp(), tmp: temp() })[0].result, 'waiting');
  assert.equal(waiting.ran('gh').length, 0);
  const noTree = fakeSh(github({ 'git worktree add': { code: 128, out: 'fatal' } }));
  const tmp = temp();
  assert.equal(actOnMoved({ rows: [row()], fixOf: () => fix, cassetteOf: () => null, sh: noTree, repo: temp(), tmp })[0].result, 'flagged');
  assert.match(readFileSync(join(tmp, 'pb-meetup-body.md'), 'utf8'), /couldn't be put on a branch/);
  const noPr = fakeSh(github({ 'gh pr create': { code: 1, out: 'GitHub Actions is not permitted to create pull requests' } }));
  const tmp2 = temp();
  const [d] = actOnMoved({ rows: [row()], fixOf: () => fix, cassetteOf: () => null, sh: noPr, repo: temp(), tmp: tmp2 });
  assert.equal(d.result, 'review');
  assert.equal(noPr.ran('gh pr merge').length, 0);
  assert.match(readFileSync(join(tmp2, 'pb-meetup-body.md'), 'utf8'), /couldn't be opened \(GitHub Actions is not permitted/);
});

test('fixedSource reads the fixed config the way the registry does', () => {
  const s = fixedSource(fix.text, 'pb-meetup', REGION);
  assert.equal(s.options.feeds[0].url, NEW);
  assert.equal(s.timezone, 'America/Chicago');
  assert.equal(s.region, 'testville');
  assert.throws(() => fixedSource(fix.text, 'nope', REGION), /no source "nope"/);
});

test('recordFix records the source at its new address, cleaned, and it replays to the live count; a browser source has none', async () => {
  const dir = temp();
  const s = fixedSource(fix.text, 'pb-meetup', REGION);
  const r = await recordFix(s, { fetch: replay('moved/moved-feed'), now: NOW, dir, gapMs: 0 });
  assert.equal(r.ok, true, r.error);
  assert.ok(r.count > 0);
  const c = JSON.parse(readFileSync(join(dir, 'schedule/pb-meetup/cassette.json'), 'utf8'));
  assert.deepEqual(c.requests.map((x) => x.url), [NEW]);
  assert.equal(c.meta.count, r.count);
  assert.equal(c.meta.unit, 'schedule:pb-meetup');
  assert.deepEqual(await recordFix({ ...s, adapter: { needsBrowser: true } }, { dir }), { ok: true, skipped: 'needs a browser, so it has no recording' });
  const bad = await recordFix(fixedSource(config('https://www.meetup.com/nobody/events/ical/'), 'pb-meetup', REGION), { fetch: replay('moved/moved-feed'), now: NOW, dir: temp(), gapMs: 0 });
  assert.equal(bad.ok, false);
});

test('runMovedAct: the whole job from the scrape\'s files, recording each fix before acting', async () => {
  const dir = temp(), tmp = temp();
  mkdirSync(join(dir, 'moved-fixes'));
  writeFileSync(join(dir, 'moved-report.json'), JSON.stringify([row(), row({ id: 'other', status: 'flag', hasFix: false }), row({ id: 'broken' })]));
  writeFileSync(join(dir, 'moved-fixes/pb-meetup.json'), JSON.stringify(fix));
  writeFileSync(join(dir, 'moved-fixes/broken.json'), JSON.stringify({ file: fix.file, text: config(NEW) }));
  const logs = [];
  const sh = fakeSh(github());
  const done = await runMovedAct({ dir, fetch: replay('moved/moved-feed'), sh, regions: [REGION], tmp, gapMs: 0, now: NOW, log: (l) => logs.push(l) });
  assert.deepEqual(done.map((d) => [d.id, d.result]), [['pb-meetup', 'merged'], ['other', 'flagged'], ['broken', 'merged']]);
  assert.ok(existsSync(join(tmp, 'wt-pb-meetup/test/cassettes/schedule/pb-meetup/cassette.json')));
  assert.ok(logs.some((l) => /record pb-meetup: \d+ sessions/.test(l)));
  assert.ok(logs.some((l) => /record broken: no source "broken"/.test(l)));
  assert.deepEqual(await runMovedAct({ dir: temp(), fetch: null, sh, regions: [], tmp }), []);
});

test('scrape.yml hands moved findings to their own job, which acts on them with the rights it needs', () => {
  const y = readFileSync('.github/workflows/scrape.yml', 'utf8');
  assert.match(y, /moved: \$\{\{ steps\.moved\.outputs\.found \}\}/);
  assert.match(y, /name: moved\n\s+path: \|\n\s+moved-report\.json\n\s+moved-fixes\//);
  const job = y.slice(y.indexOf('\n  moved:\n'), y.indexOf('\n  autofix:\n'));
  assert.match(job, /needs: scrape/);
  assert.match(job, /node scripts\/moved-act\.mjs/);
  for (const p of ['contents: write', 'issues: write', 'pull-requests: write', 'actions: write']) assert.ok(job.includes(p), p);
  // The old in-scrape step that opened pull requests is gone: one place acts on a move.
  assert.doesNotMatch(y, /gh pr create --base main --head "\$branch" --title "New address/);
});

test('scrape.yml repairs a broken reader with Claude and judges the fix from a clean copy of main', () => {
  const y = readFileSync('.github/workflows/scrape.yml', 'utf8');
  const job = y.slice(y.indexOf('\n  moved:\n'), y.indexOf('\n  autofix:\n'));
  assert.match(y, /cp public\/data\/schedule\.json moved-before\.json/);
  assert.match(job, /node scripts\/reader-fix\.mjs prepare/);
  assert.match(job, /anthropics\/claude-code-action@v1[\s\S]*reader-fix-prompt\.md/);
  // The gate runs main's committed code against the edited work tree, never the edited copy.
  assert.match(job, /git worktree add -q "\$RUNNER_TEMP\/gate" HEAD\n[\s\S]*node "\$RUNNER_TEMP\/gate\/scripts\/reader-fix\.mjs" finish "\$GITHUB_WORKSPACE"/);
  assert.match(job, /id-token: write/);
  assert.ok(existsSync('.github/reader-fix-prompt.md'));
});

test('scrape.yml searches the web for an organizer that moved platforms, then asks again before acting', () => {
  const y = readFileSync('.github/workflows/scrape.yml', 'utf8');
  const job = y.slice(y.indexOf('\n  moved:\n'), y.indexOf('\n  autofix:\n'));
  const at = (s) => job.indexOf(s);
  assert.ok(at('moved-fixes/search/') > 0);
  assert.ok(at('node scripts/moved-search.mjs') > at('Search the web for organizers that moved'));
  assert.ok(at('node scripts/moved-act.mjs') > at('node scripts/moved-search.mjs'));
  assert.match(job, /--allowedTools "Read,Write,Glob,WebSearch,WebFetch"/);
});
