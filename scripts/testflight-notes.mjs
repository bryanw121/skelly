#!/usr/bin/env node
// Fill a TestFlight build's "What to Test" with what changed since the last uploaded build
// (lib/release-notes.js). Run by .github/workflows/testflight.yml after the upload:
//   node scripts/testflight-notes.mjs --build <CFBundleVersion> --since <sha> [--wait 1800]
// Env: ASC_KEY (the .p8 text), ASC_KEY_ID, ASC_ISSUER. Waits for Apple to list the build.
import { createSign } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { releaseNotes } from '../lib/release-notes.js';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const BUILD = arg('build'), SINCE = arg('since'), WAIT = Number(arg('wait', 1800)), BUNDLE = arg('bundle', 'com.skellyevents.skelly');
const { ASC_KEY, ASC_KEY_ID, ASC_ISSUER } = process.env;

const b64u = (b) => Buffer.from(b).toString('base64url');
function token() {
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: 'ES256', kid: ASC_KEY_ID, typ: 'JWT' }));
  const body = b64u(JSON.stringify({ iss: ASC_ISSUER, iat: now, exp: now + 15 * 60, aud: 'appstoreconnect-v1' }));
  const sig = createSign('SHA256').update(`${head}.${body}`).sign({ key: ASC_KEY, dsaEncoding: 'ieee-p1363' });
  return `${head}.${body}.${b64u(sig)}`;
}
async function asc(path, init = {}) {
  const r = await fetch(`https://api.appstoreconnect.apple.com${path}`, { ...init, headers: { authorization: `Bearer ${token()}`, 'content-type': 'application/json', ...init.headers } });
  const j = r.status === 204 ? null : await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${init.method ?? 'GET'} ${path.split('?')[0]}: HTTP ${r.status} ${JSON.stringify(j?.errors?.[0]?.detail ?? '')}`);
  return j;
}

const titles = SINCE
  ? execFileSync('git', ['log', '--pretty=%s', `${SINCE}..HEAD`], { encoding: 'utf8' }).split('\n')
  : execFileSync('git', ['log', '--pretty=%s', '-20'], { encoding: 'utf8' }).split('\n');
const notes = releaseNotes(titles);
console.log(notes);
if (!ASC_KEY || !BUILD) { console.log('(no key or build number: notes not sent)'); process.exit(0); }

const app = (await asc(`/v1/apps?filter[bundleId]=${encodeURIComponent(BUNDLE)}&limit=1`)).data?.[0];
if (!app) throw new Error(`no app with bundle id ${BUNDLE}`);
let build = null;
for (const end = Date.now() + WAIT * 1000; !build && Date.now() < end;) {
  build = (await asc(`/v1/builds?filter[app]=${app.id}&filter[version]=${encodeURIComponent(BUILD)}&limit=1`)).data?.[0] ?? null;
  if (!build) await new Promise((r) => setTimeout(r, 30_000));
}
if (!build) { console.log(`::warning::Build ${BUILD} wasn't listed within ${WAIT}s; its notes weren't set.`); process.exit(0); }
const existing = (await asc(`/v1/builds/${build.id}/betaBuildLocalizations`)).data?.find((l) => l.attributes.locale === 'en-US');
if (existing) {
  await asc(`/v1/betaBuildLocalizations/${existing.id}`, { method: 'PATCH', body: JSON.stringify({ data: { type: 'betaBuildLocalizations', id: existing.id, attributes: { whatsNew: notes } } }) });
} else {
  await asc('/v1/betaBuildLocalizations', { method: 'POST', body: JSON.stringify({ data: { type: 'betaBuildLocalizations', attributes: { locale: 'en-US', whatsNew: notes }, relationships: { build: { data: { type: 'builds', id: build.id } } } } }) });
}
console.log(`Set "What to Test" on build ${BUILD}.`);
