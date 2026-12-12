// The repair path for a broken reader (lib/moved-job.js saveReaderBreak, lib/reader-fix.js): the
// broken answer becomes a cassette with the last good sessions, a fixed reader is judged on it by
// the session-match rule, and only a passing, in-scope fix merges by itself. Replays
// test/cassettes/moved/reader-broke; git and GitHub are faked.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { replay } from './support/cassette.mjs';
import * as daysmart from '../scripts/adapters/daysmart.mjs';
import { runMoved, saveReaderBreak } from '../lib/moved-job.js';
import { actOnMoved, READER_LABEL } from '../lib/moved-act.js';
import { AUTO_SCOPE, READER_CASSETTES, checkReaderFix, finishRepair, prepareRepair, runFinish } from '../lib/reader-fix.js';

const NOW = new Date('2026-11-23T18:00:00Z');
const REF = '2026-11-23';
const options = { company: 'chaparralice', eventTypes: { 6: { title: 'Public Skate', type: 'Public skate' }, 13: { title: 'Adult Skate', type: 'Adult skate' } }, resources: { 1: 'Northcross Rink' }, venue: 'Chaparral Ice', city: 'Austin' };
const rink = { id: 'rink', name: 'Rink', region: 'testville', timezone: 'America/Chicago', adapter: daysmart, options };
// The fix Claude would write: read the renamed fields.
const fixed = { ...daysmart, scrape: (a) => daysmart.scrape({ ...a, fetch: async (u, i) => { const r = await a.fetch(u, i); const t = (await r.text()).replaceAll('"starts_at"', '"start"').replaceAll('"ends_at"', '"end"'); return { ...r, ok: r.ok, status: r.status, text: async () => t }; } }) };
const dirs = [];
const temp = () => { const d = mkdtempSync(join(tmpdir(), 'reader-fix-')); dirs.push(d); return d; };
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const lastGood = async () => (await daysmart.scrape({ ref: REF, options, fetch: replay('moved/api-last-good'), delayMs: 0 })).sessions.map((s) => ({ ...s, sourceId: 'rink' }));

/** A broken reader, found by the moved run and saved the way find-moved saves it. */
async function savedBreak() {
  const schedule = { sources: [{ id: 'rink', ok: false, error: 'DaySmart chaparralice: no matching public sessions in 14 days' }], sessions: await lastGood() };
  const run = await runMoved({ schedule, sources: [rink], readConfig: () => '', fetch: replay('moved/reader-broke'), now: NOW });
  assert.equal(run.outcomes.length, 1);
  assert.equal(run.outcomes[0].status, 'reader');
  const readers = temp();
  saveReaderBreak(readers, run.outcomes[0], { now: NOW });
  return { readers, row: run.outcomes[0] };
}

function fakeSh(answers = {}) {
  const calls = [];
  const sh = (cmd, args, opts = {}) => {
    const line = [cmd, ...args].join(' ');
    calls.push({ line, cwd: opts.cwd });
    const hit = Object.keys(answers).find((k) => line.startsWith(k));
    return hit ? answers[hit] : { code: 0, out: '' };
  };
  return Object.assign(sh, { calls, ran: (p) => calls.filter((c) => c.line.startsWith(p)) });
}
const github = (changed, extra = {}) => ({
  'git diff --cached --name-only': { code: 0, out: changed.join('\n') },
  'npm test': { code: 0, out: '' },
  'gh pr create': { code: 0, out: 'https://github.com/o/r/pull/9\n' },
  'gh pr view': { code: 0, out: '{"state":"MERGED"}' },
  'gh issue list': { code: 0, out: '5\n' },
  ...extra,
});

test('a broken reader is saved as a cleaned cassette with its last good sessions and what broke', async () => {
  const { readers } = await savedBreak();
  const c = JSON.parse(readFileSync(join(readers, 'rink/cassette/cassette.json'), 'utf8'));
  assert.ok(c.requests.length >= 1 && c.requests.every((r) => r.status === 200 && existsSync(join(readers, 'rink/cassette', r.body))));
  assert.equal(c.meta.unit, 'schedule:rink');
  const good = JSON.parse(readFileSync(join(readers, 'rink/last-good.json'), 'utf8'));
  assert.equal(good.length, 6);
  assert.ok(good.every((s) => !('sourceId' in s)));
  assert.deepEqual(JSON.parse(readFileSync(join(readers, 'rink/about.json'), 'utf8')).missing, ['start', 'end']);
});

test('the moved job opens a labelled "Reader broke" issue for it, never a pull request', async () => {
  const { row } = await savedBreak();
  const sh = fakeSh({ 'gh issue list': { code: 0, out: '' }, 'gh issue create': { code: 0, out: 'https://github.com/o/r/issues/5\n' } });
  const tmp = temp();
  const [d] = actOnMoved({ rows: [{ ...row, outcome: undefined }], fixOf: () => null, cassetteOf: () => null, sh, repo: tmp, tmp });
  assert.equal(d.result, 'reader');
  assert.match(sh.ran('gh issue create')[0].line, new RegExp(`Reader broke: rink .*--label ${READER_LABEL}`));
  assert.equal(sh.ran('gh label create reader-fix').length, 1);
  assert.equal(sh.ran('gh pr').length + sh.ran('git').length, 0);
  assert.match(readFileSync(join(tmp, 'rink-body.md'), 'utf8'), /saved as a cassette/);
});

test('the fixed reader passes the session-match rule on the broken-day answer; the broken one does not', async () => {
  const { readers } = await savedBreak();
  const work = temp();
  assert.equal(prepareRepair({ work, readers }).id, 'rink');
  assert.equal(prepareRepair({ work, readers: join(work, 'none') }), null);
  // A fix already waiting on its branch isn't asked for again.
  assert.equal(prepareRepair({ work: temp(), readers, waiting: (id) => id === 'rink' }), null);
  const dir = join(work, READER_CASSETTES);
  const broken = await checkReaderFix({ dir, id: 'rink', source: rink });
  assert.equal(broken.ok, false);
  assert.match(broken.error, /no matching public sessions/);
  const good = await checkReaderFix({ dir, id: 'rink', source: { ...rink, adapter: fixed } });
  assert.equal(good.ok, true);
  assert.equal(good.count, 6);
  assert.equal(good.report.matched, 6);
  const none = await checkReaderFix({ dir: join(work, 'nowhere'), id: 'rink', source: rink });
  assert.equal(none.ok, false);
});

test('finishRepair: in scope, tests pass and the sessions match -> merged, recording refreshed, owner told after', async () => {
  const { readers } = await savedBreak();
  const work = join(temp(), 'work');
  mkdirSync(work);
  prepareRepair({ work, readers });
  const check = await checkReaderFix({ dir: join(work, READER_CASSETTES), id: 'rink', source: { ...rink, adapter: fixed } });
  const sh = fakeSh(github(['scripts/adapters/daysmart.mjs', 'test/cassettes/reader/rink/cassette.json', 'test/cassettes/schedule/rink/cassette.json']));
  const out = finishRepair({ sh, work, id: 'rink', check, summary: 'Renamed fields.' });
  assert.equal(out.result, 'merged');
  assert.ok(out.gates.every((g) => g.startsWith('- ✅')));
  // The source's own recording now holds the new format, at the fixed reader's count.
  const rec = JSON.parse(readFileSync(join(work, 'test/cassettes/schedule/rink/cassette.json'), 'utf8'));
  assert.deepEqual(rec.meta, { unit: 'schedule:rink', now: NOW.toISOString(), count: 6 });
  assert.ok(sh.ran('git checkout -q -b reader-fix/rink').length);
  assert.ok(sh.ran('gh pr merge https://github.com/o/r/pull/9 --auto').length);
  assert.ok(sh.ran('gh workflow run scrape.yml').length);
  assert.ok(sh.ran('gh issue comment 5').length && sh.ran('gh issue close 5').length);
});

test('finishRepair never merges a fix that misses the sessions, fails tests or reaches past the readers', async () => {
  const { readers } = await savedBreak();
  const work = join(temp(), 'work');
  mkdirSync(work);
  prepareRepair({ work, readers });
  const good = await checkReaderFix({ dir: join(work, READER_CASSETTES), id: 'rink', source: { ...rink, adapter: fixed } });
  const bad = await checkReaderFix({ dir: join(work, READER_CASSETTES), id: 'rink', source: rink });
  const cases = [
    [bad, github(['scripts/adapters/daysmart.mjs'])],
    [good, github(['scripts/adapters/daysmart.mjs'], { 'npm test': { code: 1, out: 'fail' } })],
    [good, github(['scripts/adapters/daysmart.mjs', 'lib/moved.js'])],
  ];
  for (const [check, answers] of cases) {
    const sh = fakeSh(answers);
    const out = finishRepair({ sh, work, id: 'rink', check });
    assert.equal(out.result, 'review', out.gates.join('\n'));
    assert.equal(sh.ran('gh pr merge').length, 0);
    assert.equal(sh.ran('gh issue close').length, 0);
    assert.ok(out.gates.some((g) => g.startsWith('- ❌')));
  }
  // Claude changed nothing but the cassettes: no pull request, a note on the issue.
  const sh = fakeSh(github(['test/cassettes/reader/rink/cassette.json']));
  assert.equal(finishRepair({ sh, work, id: 'rink', check: bad }).result, 'no-change');
  assert.equal(sh.ran('gh pr').length, 0);
  assert.ok(sh.ran('gh issue comment 5').length);
  // A pull request that can't be opened leaves the branch and says so.
  const noPr = fakeSh(github(['scripts/adapters/daysmart.mjs'], { 'gh pr create': { code: 1, out: 'not permitted' } }));
  assert.equal(finishRepair({ sh: noPr, work, id: 'rink', check: good }).result, 'review');
});

test('AUTO_SCOPE: readers, their tests and recordings only', () => {
  for (const f of ['scripts/adapters/daysmart.mjs', 'test/parsers.test.mjs', 'test/fixtures/a.json', 'test/cassettes/reader/x/1.json', 'test/cassettes/schedule/x/cassette.json', 'scripts/sanitize-fixtures.mjs']) assert.ok(AUTO_SCOPE.test(f), f);
  for (const f of ['lib/moved.js', 'lib/reader-fix.js', 'test/reader-cassettes.test.mjs', '.github/workflows/scrape.yml', 'scripts/adapters/sub/x.mjs', 'config/regions/austin/sources.json']) assert.ok(!AUTO_SCOPE.test(f), f);
});

test("runFinish judges the work tree's own reader for the source main configures", async () => {
  const { readers } = await savedBreak();
  const work = join(temp(), 'work');
  mkdirSync(join(work, 'scripts'), { recursive: true });
  symlinkSync(join(process.cwd(), 'scripts/adapters'), join(work, 'scripts/adapters'), 'dir');
  prepareRepair({ work, readers });
  const sh = fakeSh(github(['scripts/adapters/daysmart.mjs']));
  const out = await runFinish({ work, id: 'rink', sources: [rink], adapters: { daysmart }, sh });
  // The work tree's daysmart reader is the unfixed one, so it waits for a review.
  assert.equal(out.result, 'review');
  assert.match(out.gates.join('\n'), /0 of 0 match/);
  await assert.rejects(runFinish({ work, id: 'nope', sources: [rink], adapters: { daysmart }, sh }), /no source "nope"/);
  await assert.rejects(runFinish({ work, id: 'rink', sources: [{ ...rink, adapter: fixed }], adapters: { daysmart }, sh }), /no adapter file/);
});
