// In the scrape (scrape.yml): sources of any feed, in any city, that answer but list nothing (or
// far less than usual), as scrape-failures/quiet.md, which becomes a "Sources went quiet" issue
// (lib/quiet.js). Keeps each source's yield in public/data/source-yield.json between runs.
//   node scripts/check-quiet.mjs [data dir] [now ms]
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoPath } from '../lib/paths.js';
import { loadRegions } from '../lib/regions.js';
import { nextYield, quietOnPurpose, quietReport, quietSources } from '../lib/quiet.js';

const dir = process.argv[2] ?? repoPath('public/data');
const now = Number(process.argv[3] ?? Date.now());
const read = (f) => { try { return JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { return null; } };

// Every feed's sources: each city's schedule, the leagues and tournaments, the events.
const rows = [];
const add = (feed, region, sources) => { for (const s of sources ?? []) if (s?.id) rows.push({ feed, region: region ?? s.region ?? null, id: s.id, name: s.name, ok: s.ok !== false, count: Number(s.count) || 0, ...(s.partial ? { partial: true } : {}) }); };
const regionsDir = join(dir, 'regions');
for (const id of existsSync(regionsDir) ? readdirSync(regionsDir) : []) add('schedule', id, read(join('regions', id, 'schedule.json'))?.sources);
add('programs', null, read('programs.json')?.sources?.map((s) => ({ ...s, region: s.regions?.join(', ') })));
add('events', null, read('events-sources.json')?.sources);

// Empty on purpose: paused, or held by `quietUntil` in its config (until that day).
const skip = new Set();
const today = new Date(now).toISOString().slice(0, 10);
const configs = [...loadRegions().map((r) => r.sources?.sources), ...['programs', 'events'].map((f) => { try { return JSON.parse(readFileSync(repoPath(`config/${f}.json`), 'utf8')).sources; } catch { return []; } })];
for (const list of configs) for (const s of list ?? []) if (quietOnPurpose(s, today)) skip.add(s.id);

const state = nextYield(read('source-yield.json')?.sources, rows, now);
writeFileSync(join(dir, 'source-yield.json'), `${JSON.stringify({ updatedAt: new Date(now).toISOString(), sources: state }, null, 1)}\n`);
const md = quietReport(quietSources(state, rows, now, skip));
mkdirSync(repoPath('scrape-failures'), { recursive: true });
writeFileSync(repoPath('scrape-failures/quiet.md'), md);
console.log(md || `All ${rows.length} sources list something.`);
