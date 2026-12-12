// The repair path for a reader that broke (lib/moved.js diagnose(): every address answers, but the
// reader can't read the answer any more). scrape.yml's `moved` job runs it after the scrape:
//
//   1. prepareRepair()  puts what the source answered (a cleaned cassette), its last good sessions and
//                       what broke into test/cassettes/reader/<id>/. test/reader-cassettes.test.mjs
//                       replays every folder there and fails until the reader finds the last good
//                       sessions again, so the cassette is the fix's test, and stays a guard after.
//   2. Claude Code      fixes the reader (.github/reader-fix-prompt.md), offline, from the cassette.
//   3. finishRepair()   run from a clean copy of main (never the working tree Claude edited):
//                       checkReaderFix() replays the cassette through the fixed reader and applies
//                       the same session-match rule as a moved address (lib/moved.js matchReport:
//                       MATCH_SHARE of what it reads, at least MIN_MATCHES, are last good sessions).
//                       It may merge by itself only when that passes, `npm test` passes, and only
//                       readers, their tests and recordings changed (AUTO_SCOPE). Otherwise the pull
//                       request waits for a review. The owner is told after either way, on the
//                       "Reader broke: <id>" issue.
//
// Commands go through `sh(cmd, args, { cwd })` -> { code, out } (faked in test/reader-fix.test.mjs).
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MATCH_SHARE, MIN_MATCHES, matchReport } from './moved.js';
import { today } from './time.js';
import { autoMerge, tell } from './moved-act.js';
import { loadCassette, replay } from '../test/support/cassette.mjs';

/** Where the cassettes of broken readers live (each is also a test: test/reader-cassettes.test.mjs). */
export const READER_CASSETTES = 'test/cassettes/reader';
/** What a fix may change and still merge by itself: readers, their tests, fixtures and recordings. */
export const AUTO_SCOPE = /^(scripts\/adapters\/[^/]+\.mjs|scripts\/sanitize-fixtures\.mjs|test\/parsers\.test\.mjs|test\/fixtures\/.+|test\/cassettes\/(reader|schedule)\/.+)$/;

/**
 * Put the first saved break in `readers` (moved-fixes/readers/<id>/ from the scrape) into the
 * checkout `work`, skipping any whose fix is `waiting(id)`. Returns { id, about } or null when there is none.
 */
export function prepareRepair({ work, readers, waiting = () => false }) {
  // A fix already waiting on its branch (a review, or auto-merge) is not asked for again each day.
  const ids = existsSync(readers) ? readdirSync(readers).filter((id) => existsSync(join(readers, id, 'cassette', 'cassette.json')) && !waiting(id)).sort() : [];
  if (!ids.length) return null;
  const id = ids[0];
  const to = join(work, READER_CASSETTES, id);
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  cpSync(join(readers, id, 'cassette'), to, { recursive: true });
  for (const f of ['last-good.json', 'about.json']) cpSync(join(readers, id, f), join(to, f));
  return { id, about: JSON.parse(readFileSync(join(to, 'about.json'), 'utf8')) };
}

/**
 * Replay a reader cassette through a reader and judge it against its last good sessions.
 * `source` is { adapter (module), options, timezone }. -> { ok, report, count, error? }
 */
export async function checkReaderFix({ dir, id, source }) {
  const folder = join(dir, id);
  let lastGood = [];
  try { lastGood = JSON.parse(readFileSync(join(folder, 'last-good.json'), 'utf8')); } catch { /* none: nothing can match */ }
  try {
    const { meta } = loadCassette(id, { dir });
    const now = new Date(meta.now);
    const r = await source.adapter.scrape({ browser: null, ref: today(now, source.timezone), options: source.options ?? {}, timezone: source.timezone, fetch: replay(id, { dir }), delayMs: 0 });
    const sessions = r.sessions ?? [];
    const report = matchReport(sessions, lastGood);
    return { ok: report.ok, report, count: sessions.length };
  } catch (e) {
    return { ok: false, report: matchReport([], lastGood), count: 0, error: e?.message ?? String(e) };
  }
}

/**
 * The source `id` as configured in checkout `work`, read with `work`'s own (fixed) reader:
 * `config` is the resolved source from lib/registry.js (options, timezone, adapter module).
 */
export async function workSource(work, config, adapters) {
  const name = Object.keys(adapters).find((k) => adapters[k] === config.adapter);
  if (!name) throw new RangeError(`no adapter file for ${config.id}`);
  const adapter = await import(`${pathToFileURL(join(work, 'scripts/adapters', `${name}.mjs`)).href}?fix=${Date.now()}`);
  return { ...config, adapter };
}

/** The fixed reader's answer becomes the source's recording too, so test/replay.test.mjs replays the new format. */
export function refreshRecording(work, id, count) {
  const from = join(work, READER_CASSETTES, id);
  const to = join(work, 'test/cassettes/schedule', id);
  const c = JSON.parse(readFileSync(join(from, 'cassette.json'), 'utf8'));
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  for (const r of c.requests) cpSync(join(from, r.body), join(to, r.body));
  writeFileSync(join(to, 'cassette.json'), `${JSON.stringify({ ...c, meta: { unit: `schedule:${id}`, now: c.meta.now, count } }, null, 1)}\n`);
}

const ok = (r) => r.code === 0;

/**
 * After Claude: decide, branch, test, open the pull request, merge it when every gate passes, and
 * tell the owner. `check` is checkReaderFix() of the fixed reader. Returns { result, pr?, gates }.
 */
/** The branch a source's reader fix goes on (one at a time: prepareRepair skips a source whose branch exists). */
export const fixBranch = (id) => `reader-fix/${id}`;

export function finishRepair({ sh, work, id, check, summary = '', runUrl = '' }) {
  const title = `Reader broke: ${id}`;
  const bodyFile = join(work, '..', `reader-fix-${id}.md`);
  if (check.ok) refreshRecording(work, id, check.count);
  sh('git', ['add', '-A', '--', 'scripts', 'test', 'lib', 'config'], { cwd: work });
  const changed = sh('git', ['diff', '--cached', '--name-only'], { cwd: work }).out.split('\n').map((l) => l.trim()).filter(Boolean);
  if (!changed.some((f) => !f.startsWith(`${READER_CASSETTES}/`) && !f.startsWith('test/cassettes/schedule/'))) {
    writeFileSync(bodyFile, `The repair job found no reader change to make.\n\n${summary}\n${runUrl ? `\nRun: ${runUrl}\n` : ''}`);
    tell(sh, { title, bodyFile, done: false });
    return { result: 'no-change', gates: [] };
  }
  const gates = [];
  const pass = (good, text) => { gates.push(`- ${good ? '✅' : '❌'} ${text}`); return good; };
  const scope = changed.filter((f) => !AUTO_SCOPE.test(f));
  const inScope = pass(!scope.length, scope.length ? `Changes outside readers, their tests and recordings need a review: ${scope.join(', ')}` : 'Only readers, their tests and recordings changed');
  const tests = pass(ok(sh('npm', ['test'], { cwd: work })), 'Unit and integration tests (`npm test`)');
  const r = check.report;
  const matched = pass(check.ok, `The fixed reader finds the last good sessions in the new answer: ${r.matched} of ${r.total} match (needs ${Math.round(100 * MATCH_SHARE)}% of them and at least ${MIN_MATCHES})${check.error ? `; it failed: ${check.error}` : ''}`);
  const mergeable = inScope && tests && matched;
  const branch = fixBranch(id);
  sh('git', ['checkout', '-q', '-b', branch], { cwd: work });
  sh('git', ['commit', '-q', '-m', `Read ${id}'s new format`, '-m', gates.join('\n')], { cwd: work });
  sh('git', ['push', '-q', 'origin', branch], { cwd: work });
  writeFileSync(bodyFile, `## Gates\n${gates.join('\n')}\n\n${summary}\n${runUrl ? `\nRun: ${runUrl}\n` : ''}`);
  const made = sh('gh', ['pr', 'create', '--base', 'main', '--head', branch, '--title', `Read ${id}'s new format`, '--body-file', bodyFile, '--assignee', process.env.GITHUB_REPOSITORY_OWNER ?? '@me']);
  const pr = ok(made) ? made.out.trim().split('\n').at(-1) : '';
  const merge = pr && mergeable ? autoMerge(sh, pr) : 'open';
  if (merge === 'merged') sh('gh', ['workflow', 'run', 'scrape.yml', '--ref', 'main']);
  const note = merge === 'merged' ? `Fixed itself: ${pr} merged; a fresh scrape is reading it now. Nothing to do.`
    : merge === 'auto' ? `Fixing itself: auto-merge is on for ${pr}. Nothing to do.`
      : pr ? `A reader fix is waiting for a review: ${pr}` : `The fix is on branch \`${branch}\`, but a pull request couldn't be opened.`;
  writeFileSync(bodyFile, `${note}\n\n${gates.join('\n')}\n${runUrl ? `\nRun: ${runUrl}\n` : ''}`);
  tell(sh, { title, bodyFile, done: merge !== 'open', closeNote: note });
  return { result: merge === 'open' ? 'review' : merge, pr, gates };
}

/**
 * The finish step (scripts/reader-fix.mjs finish), run from a clean copy of main: the source as
 * main configures it, read with `work`'s fixed reader, judged on its cassette, then finishRepair().
 */
export async function runFinish({ work, id, sources, adapters, sh, runUrl = '' }) {
  const config = sources.find((s) => s.id === id);
  if (!config) throw new RangeError(`no source "${id}"`);
  const source = await workSource(work, config, adapters);
  const check = await checkReaderFix({ dir: join(work, READER_CASSETTES), id, source });
  const summaryFile = join(work, 'reader-fix-summary.md');
  const summary = existsSync(summaryFile) ? readFileSync(summaryFile, 'utf8') : "Claude didn't leave a summary; see the run.";
  return finishRepair({ sh, work, id, check, summary, runUrl });
}
