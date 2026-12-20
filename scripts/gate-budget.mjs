#!/usr/bin/env node
// Is the gate close to its budget? (Dec 5 2026; lib/gate-budget.js.) Reads today, yesterday and the
// month so far, writes a table to the run summary, and fails at half of any part of today or the
// month (yesterday: only when it ran out), so the run's email reaches the owner before free callers
// are turned away or Neon's free month runs out.
// Read-only.   DATABASE_URL=… node scripts/gate-budget.mjs
import { appendFileSync } from 'node:fs';
import { readBudget, judgeBudget } from '../lib/gate-budget.js';

const url = process.env.DATABASE_URL;
if (!url) { console.log('::warning::DATABASE_URL is not set; the budget was not checked.'); process.exit(1); }
const { default: postgres } = await import('postgres');
const sql = postgres(url, { max: 1, prepare: false, connect_timeout: 15, onnotice: () => {} });
let result;
try {
  result = judgeBudget(await readBudget({ query: (text, params) => sql.unsafe(text, params) }));
} finally {
  await sql.end({ timeout: 5 });
}
const table = `| period | what | used | budget | share |\n|---|---|---|---|---|\n${result.rows.map((r) => `| ${r.period} | ${r.what} | ${r.used} | ${r.budget} | ${r.share} |`).join('\n')}\n`;
const summary = `## Gate budget\n\n${table}\n${result.problems.length ? `**Needs a look:**\n${result.problems.map((p) => `- ${p}`).join('\n')}\n\nRaise BUDGET in lib/gate.js only if the month still fits Neon's free plan (100 CU-hours, 5 GB).\n` : 'Nothing needs a look: today and the month are under half, and yesterday stayed inside its budget.\n'}`;
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
if (result.problems.length) {
  for (const p of result.problems) console.log(`::error::${p}`);
  process.exit(1);
}
