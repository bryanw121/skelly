// One crawl session around a job (the scrape, the events job): load config/hosts.json and the last
// run's public/data/host-health.json, run the job with lib/http.js applying them, then save the
// hosts' health, add this run to public/data/crawl-stats.json, and put the table in the job
// summary (#231, steps 1, 5 and 6).
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { repoPath } from './paths.js';
import { startCrawl, endCrawl } from './http.js';
import { statsTable } from './crawl.js';
import { prunePages } from './revisit.js';

const readJson = (p, d) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return d; } };
const KEEP_RUNS = 50;

/**
 * Run `job` inside a crawl session named `name` ('scrape', 'events'). Returns the job's result;
 * the session's files are written even when the job throws.
 */
export async function withCrawl(name, job, { configPath = repoPath('config/hosts.json'), dataDir = repoPath('public/data'), summaryFile = process.env.GITHUB_STEP_SUMMARY, clock = Date.now, log = console.log } = {}) {
  const healthPath = join(dataDir, 'host-health.json'), statsPath = join(dataDir, 'crawl-stats.json');
  const pagesPath = join(dataDir, 'page-cache.json'), robotsPath = join(dataDir, 'robots-delays.json');
  startCrawl({ config: readJson(configPath, {}), health: readJson(healthPath, {}), clock, pages: readJson(pagesPath, {}), robots: readJson(robotsPath, {}) });
  try {
    return await job();
  } finally {
    const { health, stats, pages, robots } = endCrawl();
    const now = clock();
    mkdirSync(dirname(healthPath), { recursive: true });
    writeFileSync(healthPath, `${JSON.stringify(health, null, 1)}\n`);
    writeFileSync(pagesPath, `${JSON.stringify(prunePages(pages, now))}\n`);
    writeFileSync(robotsPath, `${JSON.stringify(robots, null, 1)}\n`);
    const prev = readJson(statsPath, { runs: [] });
    const runs = [{ job: name, at: new Date(now).toISOString(), hosts: stats }, ...(prev.runs ?? [])].slice(0, KEEP_RUNS);
    writeFileSync(statsPath, `${JSON.stringify({ runs }, null, 1)}\n`);
    const table = statsTable(stats, health, now);
    const backing = Object.keys(health).filter((h) => Date.parse(health[h].notBefore) > now);
    if (backing.length) log(`Backing off: ${backing.map((h) => `${h} until ${health[h].notBefore} (${health[h].last})`).join('; ')}`);
    if (summaryFile && table) appendFileSync(summaryFile, `\n### Requests per site (${name})\n\n${table}\n`);
  }
}
