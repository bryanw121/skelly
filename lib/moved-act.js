// What happens to a moved source once lib/moved-job.js has found where it went (scrape.yml's
// `moved` job, scripts/moved-act.mjs). Runs after the scrape, in its own job, so recording and
// testing a fix never holds up a refresh.
//
//   one matching new address ('fix')  a branch with the config change and a fresh recording of the
//                                      source at its new address, the config and replay tests run on
//                                      it, a pull request, and auto-merge turned on when they pass.
//                                      The owner is told after, with a "Source moved" issue assigned
//                                      to him (GitHub's app pings his phone) and closed at once: it
//                                      fixed itself, there is nothing for him to do.
//   none, or several ('flag')          the issue alone, left open: a person picks the new address.
//
// A fix whose tests fail stays an open pull request for review, and the issue says so.
//
// The recording matters: test/replay.test.mjs replays every source against its cassette, keyed on
// its URLs, so a new address without a new recording would turn main red the moment it merged.
// The recording is made the canary's way (lib/canary.js runCanary: robots.txt, 1 s per host, a
// request budget, personal data cleaned out) and must replay to what it read live.
//
// Every command goes through `sh(cmd, args, { cwd })` -> { code, out }, so the tests run it with
// a fake GitHub and git (test/moved-act.test.mjs).
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { runCanary } from './canary.js';
import { resolveSources } from './registry.js';
import { today } from './time.js';

/** Tests run on a fix's branch before it may merge by itself: the config loads, and every recording replays. */
export const GATE_TESTS = ['test/registry.test.mjs', 'test/sources.test.mjs', 'test/replay.test.mjs'];
/** The label on a "Reader broke" issue (the repair job looks for it). */
export const READER_LABEL = 'reader-fix';
/** Requests one fix's recording may make (the canary's per-unit budget). */
export const RECORD_BUDGET = 250;

/** The fixed source, resolved from its region's new sources.json text (as lib/registry.js loadSources would). */
export function fixedSource(text, id, region) {
  const cfg = JSON.parse(text);
  const fixed = { region: region.id, timezone: region.timezone };
  const { sources } = resolveSources({ ...cfg, defaults: { ...(cfg.defaults ?? {}), ...fixed } }, { fixed });
  const s = sources.find((x) => x.id === id);
  if (!s) throw new RangeError(`no source "${id}" in the fixed config`);
  return s;
}

/**
 * Record the fixed source at its new address into `dir`/schedule/<id>/ (the canary's way).
 * Returns { ok, count?, error? }. A source that needs a browser has no recording to update.
 */
export async function recordFix(source, { fetch, now = new Date(), dir, gapMs } = {}) {
  if (source.adapter.needsBrowser !== false) return { ok: true, skipped: 'needs a browser, so it has no recording' };
  const unit = {
    id: `schedule:${source.id}`, kind: 'schedule',
    run: ({ fetch: f, now: n }) => source.adapter.scrape({ browser: null, ref: today(n, source.timezone), options: source.options, timezone: source.timezone, fetch: f, ...(f.recordedAt ? { delayMs: 0 } : {}) }),
  };
  const { outcomes } = await runCanary([unit], { fetch, now, dir, budget: { max: RECORD_BUDGET, used: 0 }, unitMax: RECORD_BUDGET, ...(gapMs != null ? { gapMs } : {}) });
  const o = outcomes[0];
  return o.ok ? { ok: true, count: o.count } : { ok: false, error: o.error };
}

const ok = (r) => r.code === 0;
const lastLine = (s) => String(s ?? '').trim().split('\n').filter(Boolean).at(-1) ?? '';

/**
 * Turn auto-merge on for a pull request, or merge it now when there is nothing to wait for
 * (Skelly's main has no required checks, so GitHub's auto-merge refuses a PR that is already
 * clean; a pull request opened by the workflow's token starts no checks of its own anyway, and
 * the gate tests already ran). Returns 'merged', 'auto' (GitHub will merge it) or 'open'.
 */
export function autoMerge(sh, pr) {
  ok(sh('gh', ['pr', 'merge', pr, '--auto', '--squash', '--delete-branch'])) || sh('gh', ['pr', 'merge', pr, '--squash', '--delete-branch']);
  const view = sh('gh', ['pr', 'view', pr, '--json', 'state,autoMergeRequest']);
  let state = {};
  try { state = JSON.parse(view.out); } catch { /* unreadable: treat as open */ }
  return state.state === 'MERGED' ? 'merged' : state.autoMergeRequest ? 'auto' : 'open';
}

/** The open issue with exactly this title, or ''. */
function openIssue(sh, title) {
  const r = sh('gh', ['issue', 'list', '--state', 'open', '--search', `in:title "${title}"`, '--json', 'number,title', '--jq', `[.[] | select(.title == ${JSON.stringify(title)})][0].number // empty`]);
  return ok(r) ? r.out.trim() : '';
}

/**
 * Tell the owner. `done`: it fixed itself (the issue is assigned, so he is pinged, and closed at
 * once); otherwise the issue stays open for him. An open issue for the same source is commented on.
 */
export function tell(sh, { title, bodyFile, done, closeNote, label }) {
  const open = openIssue(sh, title);
  if (open) {
    sh('gh', ['issue', 'comment', open, '--body-file', bodyFile]);
    if (done) sh('gh', ['issue', 'close', open, '--comment', closeNote]);
    return open;
  }
  if (label) sh('gh', ['label', 'create', label, '--force', '--color', 'd93f0b', '--description', 'A reader broke: the repair job is on it (lib/reader-fix.js)']);
  const made = sh('gh', ['issue', 'create', '--title', title, '--body-file', bodyFile, '--assignee', process.env.GITHUB_REPOSITORY_OWNER ?? '@me', ...(label ? ['--label', label] : [])]);
  const url = lastLine(made.out);
  if (done && url) sh('gh', ['issue', 'close', url, '--comment', closeNote]);
  return url;
}

/**
 * Act on one run's findings. `rows` is moved-report.json; `fixOf(id)` the fix
 * ({ file, text }) or null; `cassetteOf(id)` the folder holding that fix's fresh recording
 * (schedule/<id>/ inside it) or null; `repo` is the checkout (its node_modules are linked into
 * each fix's worktree); `tmp` a scratch folder. Returns [{ id, result, pr?, issue? }].
 */
export function actOnMoved({ rows, fixOf, cassetteOf, sh, repo, tmp, runUrl = '', log = () => {} }) {
  const done = [];
  for (const row of rows) {
    const bodyFile = join(tmp, `${row.id}-body.md`);
    let body = row.body;
    const title = `Source moved: ${row.id}`;
    if (row.status === 'reader') {
      writeFileSync(bodyFile, `${body}\nWhat it answered is saved as a cassette with the last good sessions; the repair job (lib/reader-fix.js) asks Claude for a reader fix and merges it only if the fixed reader finds the last good sessions again in that answer.${runUrl ? `\n\nRun: ${runUrl}` : ''}\n`);
      done.push({ id: row.id, result: 'reader', issue: tell(sh, { title: `Reader broke: ${row.id}`, bodyFile, done: false, label: READER_LABEL }) });
      continue;
    }
    const fix = row.hasFix ? fixOf(row.id) : null;
    if (!fix) {
      writeFileSync(bodyFile, `${body}${runUrl ? `\nRun: ${runUrl}\n` : ''}`);
      done.push({ id: row.id, result: 'flagged', issue: tell(sh, { title, bodyFile, done: false }) });
      continue;
    }
    const branch = `moved/${row.id}`;
    if (ok(sh('git', ['ls-remote', '--exit-code', '--heads', 'origin', branch]))) {
      log(`${row.id}: ${branch} is already waiting; leaving it`);
      done.push({ id: row.id, result: 'waiting' });
      continue;
    }
    // A worktree of main, so the scrape's data files never ride along.
    const wt = join(tmp, `wt-${row.id}`);
    sh('git', ['fetch', '-q', 'origin', 'main']);
    if (!ok(sh('git', ['worktree', 'add', '-q', '-B', branch, wt, 'origin/main']))) {
      writeFileSync(bodyFile, `${body}\nThe fix couldn't be put on a branch (git worktree failed); see the run.${runUrl ? ` ${runUrl}` : ''}\n`);
      done.push({ id: row.id, result: 'flagged', issue: tell(sh, { title, bodyFile, done: false }) });
      continue;
    }
    JSON.parse(fix.text); // never write a broken config
    mkdirSync(dirname(join(wt, fix.file)), { recursive: true });
    writeFileSync(join(wt, fix.file), fix.text);
    const files = [fix.file];
    const rec = cassetteOf(row.id);
    // Every source whose reading changed (a move to another platform changes the one it joins).
    for (const id of fix.sources ?? [row.id]) {
      const cassette = `test/cassettes/schedule/${id}`;
      if (!rec || !existsSync(join(rec, 'schedule', id, 'cassette.json'))) continue;
      rmSync(join(wt, cassette), { recursive: true, force: true });
      mkdirSync(join(wt, cassette), { recursive: true });
      cpSync(join(rec, 'schedule', id), join(wt, cassette), { recursive: true });
      files.push(cassette);
    }
    if (!existsSync(join(wt, 'node_modules')) && existsSync(join(repo, 'node_modules'))) symlinkSync(join(repo, 'node_modules'), join(wt, 'node_modules'), 'dir');
    const gate = sh('node', ['--test', '--import', './test/support/no-network.mjs', ...GATE_TESTS], { cwd: wt });
    const passed = ok(gate);
    sh('git', ['add', '--', ...files], { cwd: wt });
    sh('git', ['commit', '-q', '-m', `New address for ${row.name} (its schedule moved)`], { cwd: wt });
    sh('git', ['push', '-q', 'origin', branch], { cwd: wt });
    sh('git', ['worktree', 'remove', '--force', wt]);
    const gateLine = passed
      ? `Checks on the branch passed: the config loads and every recording replays (${GATE_TESTS.join(', ')}).`
      : `Checks on the branch failed, so this waits for a review:\n\n\`\`\`\n${String(gate.out ?? '').split('\n').filter((l) => /^not ok|# fail|Error/.test(l)).slice(0, 12).join('\n')}\n\`\`\``;
    const recNote = files.length > 1 ? '' : '\nNo fresh recording of the new address was made, so the replay test may need one (run the Canary workflow for this source).\n';
    writeFileSync(bodyFile, `${body}\n${gateLine}\n${recNote}`);
    const made = sh('gh', ['pr', 'create', '--base', 'main', '--head', branch, '--title', `New address for ${row.name}`, '--body-file', bodyFile, '--assignee', process.env.GITHUB_REPOSITORY_OWNER ?? '@me']);
    const pr = ok(made) ? lastLine(made.out) : '';
    let merge = 'open';
    if (pr && passed) merge = autoMerge(sh, pr);
    if (merge === 'merged') sh('gh', ['workflow', 'run', 'scrape.yml', '--ref', 'main']); // a merge by the workflow's token starts no push run
    const fixedItself = merge !== 'open';
    const note = merge === 'merged'
      ? `Fixed itself: ${pr} merged, and a fresh scrape is reading the new address. Nothing to do.`
      : merge === 'auto' ? `Fixing itself: auto-merge is on for ${pr}. Nothing to do.`
        : pr ? `A fix is waiting for a review: ${pr}` : `The fix is on branch \`${branch}\`, but a pull request couldn't be opened (${lastLine(made.out) || 'gh pr create failed'}).`;
    writeFileSync(bodyFile, `${body}\n${gateLine}\n${recNote}\n${note}\n${runUrl ? `\nRun: ${runUrl}\n` : ''}`);
    const issue = tell(sh, { title: fixedItself ? `${title} (fixed itself)` : title, bodyFile, done: fixedItself, closeNote: note });
    log(`${row.id}: ${note}`);
    done.push({ id: row.id, result: merge === 'merged' ? 'merged' : merge === 'auto' ? 'auto-merge' : 'review', pr, issue });
  }
  return done;
}

/**
 * The whole job (scripts/moved-act.mjs): in `dir` (the checkout), read moved-report.json and
 * moved-fixes/<id>.json, record each fix's source at its new address, then act on every row.
 */
export async function runMovedAct({ dir, fetch, sh, regions, tmp, runUrl = '', log = () => {}, gapMs, now = new Date() }) {
  const read = (p) => (existsSync(join(dir, p)) ? JSON.parse(readFileSync(join(dir, p), 'utf8')) : null);
  const rows = read('moved-report.json') ?? [];
  const fixOf = (id) => read(`moved-fixes/${id}.json`);
  const byId = new Map(regions.map((r) => [r.id, r]));
  const recordings = new Map();
  for (const row of rows.filter((r) => r.hasFix && fixOf(r.id))) {
    const rec = join(tmp, `rec-${row.id}`);
    const fix = fixOf(row.id);
    for (const id of fix.sources ?? [row.id]) {
      let r;
      try { r = await recordFix(fixedSource(fix.text, id, byId.get(row.region)), { fetch, dir: rec, gapMs, now }); }
      catch (e) { r = { ok: false, error: e?.message ?? String(e) }; }
      log(`record ${id}: ${r.ok ? r.skipped ?? `${r.count} sessions` : r.error}`);
      if (r.ok && !r.skipped) recordings.set(row.id, rec);
    }
  }
  return actOnMoved({ rows, fixOf, cassetteOf: (id) => recordings.get(id) ?? null, sh, repo: dir, tmp, runUrl, log });
}
