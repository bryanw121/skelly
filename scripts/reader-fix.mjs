// The repair job for a broken reader (lib/reader-fix.js), in scrape.yml's `moved` job.
//
//   node scripts/reader-fix.mjs prepare                    the first saved break -> test/cassettes/reader/<id>/
//                                                          (prints id=<id> for the workflow)
//   node <clean main>/scripts/reader-fix.mjs finish <work> <id>
//                                                          judge <work>'s fixed reader, then branch,
//                                                          pull request and merge when every gate passes
import { appendFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { repoPath } from '../lib/paths.js';
import { ADAPTERS, loadSources } from '../lib/registry.js';
import { fixBranch, prepareRepair, runFinish } from '../lib/reader-fix.js';

const [step, work, id] = process.argv.slice(2);
if (step === 'prepare') {
  const waiting = (id) => spawnSync('git', ['ls-remote', '--exit-code', '--heads', 'origin', fixBranch(id)], { cwd: repoPath('.') }).status === 0;
  const got = prepareRepair({ work: repoPath('.'), readers: repoPath('moved-fixes/readers'), waiting });
  console.log(got ? `id=${got.id}` : 'no broken reader to repair');
  if (got && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `id=${got.id}\n`);
} else if (step === 'finish' && work && id) {
  const sh = (cmd, args, { cwd } = {}) => {
    const r = spawnSync(cmd, args, { cwd: cwd ?? resolve(work), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
  };
  const { GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: run } = process.env;
  const out = await runFinish({ work: resolve(work), id, sources: loadSources().sources, adapters: ADAPTERS, sh, runUrl: run ? `${server}/${repo}/actions/runs/${run}` : '' });
  console.log(JSON.stringify(out));
} else {
  console.error('usage: node scripts/reader-fix.mjs prepare | finish <work> <id>');
  process.exit(2);
}
