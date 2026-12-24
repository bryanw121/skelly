#!/usr/bin/env node
// Check /v1 on the live site (lib/gate-check.js). Exits 1 when any check fails, so the workflow
// emails; the job summary lists each check.
import { appendFileSync } from 'node:fs';
import { checkGate } from '../lib/gate-check.js';
import { checkCityPages, checkSearch, seoCities } from '../lib/seo.js';

const base = (process.argv[2] ?? process.env.SITE_URL ?? 'https://skellyevents.com').replace(/\/$/, '');
const results = await checkGate(base, { justDeployed: process.env.GITHUB_EVENT_NAME === 'push' });
results.push(await checkSearch(base).catch((e) => ({ name: 'Google is told the address the site answers at', ok: false, detail: e.message })));
results.push(await checkCityPages(base, seoCities()).catch((e) => ({ name: 'Each city\'s page has its next events for Google', ok: false, detail: e.message })));
const lines = results.map((r) => `${r.ok ? '✅' : '❌'} ${r.name}${r.detail ? ` (${r.detail})` : ''}`);
console.log(lines.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## /v1 on ${base}\n\n${lines.map((l) => `- ${l}`).join('\n')}\n`);
if (results.some((r) => !r.ok)) process.exitCode = 1;
