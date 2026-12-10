#!/usr/bin/env node
// Carry out an "add-source" issue (see api/add-source.js): read the one JSON line in its body,
// run the same check again from here, and write the config change. Nothing in the issue is
// trusted beyond { input, target, region }; what gets written is derived by lib/add-source.js.
//
//   ISSUE_BODY='…```json {"input":"…","target":"volleyball","region":"austin"} ```…' node scripts/add-source.mjs
//   node scripts/add-source.mjs '<input>' <target> <region>        the same, by hand (add --dry to only check)
//
// Prints one line of JSON: { status, title, detail, label, found, upcoming, steps, changed, files, units }. Exit 0 when the config was
// changed or already had it; 1 when the source can't be added (the reason is in `detail`).
import { existsSync, readFileSync } from 'node:fs';
import { get } from '../lib/http.js';
import { handlesFromUrls } from '../lib/ig-discover.js';
import { applyPlan, checkSource } from '../lib/add-source.js';
import { loadAddConfig, planFiles } from '../lib/add-source-config.js';

const args = process.argv.slice(2).filter((a) => a !== '--dry');
const dry = process.argv.includes('--dry');
let ask;
if (args.length >= 3) ask = { input: args[0], target: args[1], region: args[2] };
else {
  const m = /```json\s*(\{[^\n]*\})\s*```/.exec(process.env.ISSUE_BODY ?? '');
  try { ask = m && JSON.parse(m[1]); } catch { ask = null; }
}
const say = (o, code) => { console.log(JSON.stringify(o)); process.exit(code); };
if (!ask || typeof ask.input !== 'string' || typeof ask.target !== 'string' || typeof ask.region !== 'string') say({ status: 'no', title: "Couldn't add it.", detail: 'The request had no { input, target, region } to read.' }, 1);

const config = loadAddConfig();
// Names and Instagram accounts are looked up through Meta's API: only here, where the token is.
const ig = process.env.IG_ACCESS_TOKEN ? { token: process.env.IG_ACCESS_TOKEN, igUserId: process.env.IG_USER_ID || config.instagram.igUserId } : null;
// What a web search found for a name (the workflow's search step): only its URLs are used.
let search = null;
if (process.env.ADD_SOURCE_SEARCH && existsSync(process.env.ADD_SOURCE_SEARCH)) {
  let urls = [];
  try { urls = JSON.parse(readFileSync(process.env.ADD_SOURCE_SEARCH, 'utf8')).urls ?? []; } catch { /* nothing usable */ }
  urls = urls.filter((u) => typeof u === 'string' && /^https:\/\/[^\s]{4,300}$/.test(u)).slice(0, 30);
  const social = /(^|\.)(instagram|facebook|tiktok|twitter|x|yelp|google|linktr|youtube|threads|pinterest|reddit)\.(com|ee)$/i;
  search = { handles: handlesFromUrls(urls), sites: [...new Set(urls.filter((u) => { try { return !social.test(new URL(u).hostname); } catch { return false; } }).map((u) => `${new URL(u).origin}/`))].slice(0, 3) };
}
const result = await checkSource(ask, { get, config, ig, search });
const answer = ({ status, title, detail, label, found, upcoming, steps, needsLink, searchable }) => ({ status, title, detail, label, found, upcoming, steps, needsLink, searchable });
if (result.status === 'have') say({ ...answer(result), changed: false }, 0);
if (result.status === 'later') say({ ...answer(result), status: 'no', title: "Couldn't add it.", detail: 'Instagram lookups need the IG_ACCESS_TOKEN secret, and it is not set here.' }, 1);
if (result.status !== 'ok') say(answer(result), 1);
const reg = config.regions.find((r) => r.info.id === ask.region);
const { files, write, paths } = planFiles(ask.region);
const eventsBefore = files.events;
const changed = [];
for (const plan of result.plans ?? [result.plan]) {
  const done = applyPlan({ city: reg.info.name.split(',')[0], ...plan }, files);
  if (done.changed) { files[done.file] = done.text; changed.push(paths[done.file]); if (!dry) write(done.file, done.text); }
}
// New Events sources need a recording before the tests pass (test/replay.test.mjs, "every reader
// has a recording"): the workflow records these units with the canary before it tests.
const ids = (text) => new Set(JSON.parse(text).sources.map((x) => x.id));
const after = ids(files.events);
const before = ids(eventsBefore);
const units = dry ? [] : [...after].filter((id) => !before.has(id)).map((id) => `events:${id}`);
say({ ...answer(result), changed: changed.length > 0, files: changed, units }, 0);
