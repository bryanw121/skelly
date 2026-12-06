#!/usr/bin/env node
// What the iOS app's native side is made of, as one hash: every tracked file under ios/ (but the
// Swift checks, which aren't in the app, and the app icon), capacitor.config.json, and the versions of the native
// packages. An over-the-air update (web/live-update.js) only replaces web code, so it may only go
// to app builds whose native side matches: ios/native-version.json records the fingerprint for the
// app's MARKETING_VERSION, and test/live-update.test.mjs fails when they drift apart.
//
//   node scripts/native-fingerprint.mjs           print the fingerprint
//   node scripts/native-fingerprint.mjs --write   record it (after bumping MARKETING_VERSION)
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { marketingVersion, PBXPROJ } from './app-update.mjs';

export const RECORD = 'ios/native-version.json';
export const APP_ICON = 'ios/App/App/Assets.xcassets/AppIcon.appiconset/';

/** Files that make up the native app (tracked, so local build output never counts). */
export function nativeFiles(root = '.') {
  const tracked = execFileSync('git', ['ls-files', 'ios', 'capacitor.config.json'], { cwd: root, encoding: 'utf8' })
    .split('\n').filter(Boolean);
  // The app icon is a picture the web code never sees: a new one needs a store build, not a new
  // native version for over-the-air updates.
  return tracked.filter((f) => !f.startsWith('ios/checks/') && !f.startsWith(APP_ICON) && f !== RECORD).sort();
}

export function nativePackages(pkg) {
  const all = { ...pkg.dependencies, ...pkg.devDependencies };
  return Object.keys(all).filter((k) => /^@(capacitor|capgo)\//.test(k)).sort().map((k) => `${k}@${all[k]}`);
}

export function fingerprint(root = '.') {
  const h = createHash('sha256');
  for (const f of nativeFiles(root)) h.update(`${f}\0`).update(readFileSync(`${root}/${f}`)).update('\0');
  h.update(nativePackages(JSON.parse(readFileSync(`${root}/package.json`, 'utf8'))).join('\n'));
  return h.digest('hex').slice(0, 16);
}

function main() {
  const fp = fingerprint();
  if (process.argv.includes('--write')) {
    const marketing = marketingVersion(readFileSync(PBXPROJ, 'utf8'));
    writeFileSync(RECORD, JSON.stringify({ marketingVersion: marketing, fingerprint: fp }, null, 2) + '\n');
    console.log(`${RECORD}: ${marketing} = ${fp}`);
  } else console.log(fp);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
