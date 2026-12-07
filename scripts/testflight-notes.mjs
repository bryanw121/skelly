#!/usr/bin/env node
// Fill a TestFlight build's "What to Test" with what changed since the last uploaded build
// (lib/release-notes.js, lib/asc-notes.js). Run by .github/workflows/testflight.yml after the upload:
//   node scripts/testflight-notes.mjs --build <CFBundleVersion> --since <sha> [--wait 1800]
// Env: ASC_KEY (the .p8 text), ASC_KEY_ID, ASC_ISSUER.
import { execFileSync } from 'node:child_process';
import { releaseNotes } from '../lib/release-notes.js';
import { setWhatToTest } from '../lib/asc-notes.js';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const BUILD = arg('build'), SINCE = arg('since');
const range = SINCE ? [`${SINCE}..HEAD`] : ['-20'];
const notes = releaseNotes(execFileSync('git', ['log', '--pretty=%s', ...range], { encoding: 'utf8' }).split('\n'));
console.log(notes);
const { ASC_KEY, ASC_KEY_ID, ASC_ISSUER } = process.env;
if (!ASC_KEY || !BUILD) { console.log('(no key or build number: notes not sent)'); process.exit(0); }
const result = await setWhatToTest({ notes, build: BUILD, bundle: arg('bundle', 'com.skellyevents.skelly'), key: ASC_KEY, keyId: ASC_KEY_ID, issuer: ASC_ISSUER, waitMs: Number(arg('wait', 1800)) * 1000 });
console.log(result === 'not-listed' ? `::warning::Build ${BUILD} wasn't listed in time; its notes weren't set.` : `"What to Test" ${result} on build ${BUILD}.`);
