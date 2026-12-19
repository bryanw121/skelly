#!/usr/bin/env node
// Build public/data/programs.json: leagues and tournaments open for sign-up (runProgramsJob in
// lib/programs-job.js, over lib/programs/feed.js), and with DATABASE_URL set, write it to the
// database for /v1/programs (lib/programs-db.js).
//
//   node scripts/programs.mjs            build now
//   node scripts/programs.mjs --if-due   build only if the last build is 11+ hours old (the
//                                        scrape workflow runs this every tick; it builds twice a day)
//   node scripts/programs.mjs --dry      print a summary, write nothing
//   node scripts/programs.mjs --now      build now (the same as no flag)
import { runProgramsJob } from '../lib/programs-job.js';
import { persistPrograms } from '../lib/programs-db.js';
import { connect } from '../lib/db.js';
import { existsSync, readFileSync } from 'node:fs';
import { programParts } from '../lib/city-parts.js';
import { loadRegions } from '../lib/regions.js';
import { repoPath } from '../lib/paths.js';

const args = new Set(process.argv.slice(2));
const { feed } = await runProgramsJob({ ifDue: args.has('--if-due'), dry: args.has('--dry') });
// Not due: the last build is written instead (a no-op once the database has it), so a new or
// emptied database fills on the next tick rather than at the next build.
const file = repoPath('public/data/programs.json');
const latest = feed ?? (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);
if (!args.has('--dry')) await persistPrograms({ url: process.env.DATABASE_URL, feed: latest, parts: latest ? programParts(latest, { regions: loadRegions().map((r) => r.info) }) : [], open: connect });
