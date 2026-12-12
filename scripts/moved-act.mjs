// scrape.yml's `moved` job: act on what scripts/find-moved.mjs found (lib/moved-act.js). For each
// proposed fix, record the source at its new address (the canary's way) and open a pull request
// with auto-merge on when its checks pass; for each flag, an issue.
//
//   node scripts/moved-act.mjs            reads moved-report.json and moved-fixes/ from the scrape job
import { mkdtempSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repoPath } from '../lib/paths.js';
import { loadRegions } from '../lib/regions.js';
import { runMovedAct } from '../lib/moved-act.js';

const sh = (cmd, args, { cwd } = {}) => {
  const r = spawnSync(cmd, args, { cwd: cwd ?? repoPath('.'), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
};
const { GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: run } = process.env;
const done = await runMovedAct({
  dir: repoPath('.'), fetch: globalThis.fetch, sh, regions: loadRegions().map((r) => r.info),
  tmp: mkdtempSync(join(tmpdir(), 'moved-')), runUrl: run ? `${server}/${repo}/actions/runs/${run}` : '', log: console.log,
});
console.log(JSON.stringify(done));
