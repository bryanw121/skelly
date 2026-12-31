#!/usr/bin/env node
// What the iOS app's native side is made of, as one hash: every tracked file under ios/ (but the
// Swift checks, which aren't in the app, and the app icon), capacitor.config.json, and the versions of the native
// packages. An over-the-air update (web/live-update.js) only replaces web code, so it may only go
// to app builds whose native side matches: ios/native-version.json records the fingerprint for the
// app's MARKETING_VERSION, and test/live-update.test.mjs fails when they drift apart.
//
// The Android app (android/) has a version and a record of its own (android/native-version.json), so a
// change to one app never asks for a build of the other.
//
//   node scripts/native-fingerprint.mjs           print the fingerprint (iOS)
//   node scripts/native-fingerprint.mjs --write   record both (after bumping MARKETING_VERSION, or versionName in android/app/build.gradle)
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { androidVersion, GRADLE, marketingVersion, PBXPROJ } from './app-update.mjs';

export const RECORD = 'ios/native-version.json';
export const ANDROID_RECORD = 'android/native-version.json';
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
  return Object.keys(all).filter((k) => /^@(capacitor|capgo)\//.test(k) && k !== '@capacitor/android').sort().map((k) => `${k}@${all[k]}`);
}

/** A file as the iPhone app sees it: capacitor.config.json's "android" part isn't in it. */
function iosBytes(root, f) {
  const raw = readFileSync(`${root}/${f}`);
  if (f !== 'capacitor.config.json') return raw;
  const { android: _, ...rest } = JSON.parse(raw);
  return JSON.stringify(rest, null, 2) + '\n';
}

/** The Android app's native side: its project, its part of the Capacitor settings, and its packages. */
export function androidFingerprint(root = '.') {
  const h = createHash('sha256');
  const files = execFileSync('git', ['ls-files', 'android'], { cwd: root, encoding: 'utf8' }).split('\n').filter((f) => f && f !== ANDROID_RECORD).sort();
  for (const f of files) h.update(`${f}\0`).update(readFileSync(`${root}/${f}`)).update('\0');
  const { ios: _, ...config } = JSON.parse(readFileSync(`${root}/capacitor.config.json`, 'utf8'));
  const pkg = JSON.parse(readFileSync(`${root}/package.json`, 'utf8')).dependencies;
  const packages = ['@capacitor/android', '@capacitor/core', ...config.android.includePlugins].map((k) => `${k}@${pkg[k]}`);
  h.update(JSON.stringify(config)).update(packages.join('\n'));
  return h.digest('hex').slice(0, 16);
}

export function fingerprint(root = '.') {
  const h = createHash('sha256');
  for (const f of nativeFiles(root)) h.update(`${f}\0`).update(iosBytes(root, f)).update('\0');
  h.update(nativePackages(JSON.parse(readFileSync(`${root}/package.json`, 'utf8'))).join('\n'));
  return h.digest('hex').slice(0, 16);
}

function main() {
  const fp = fingerprint();
  if (process.argv.includes('--write')) {
    const marketing = marketingVersion(readFileSync(PBXPROJ, 'utf8'));
    writeFileSync(RECORD, JSON.stringify({ marketingVersion: marketing, fingerprint: fp }, null, 2) + '\n');
    console.log(`${RECORD}: ${marketing} = ${fp}`);
    const android = { versionName: androidVersion(readFileSync(GRADLE, 'utf8')), fingerprint: androidFingerprint() };
    writeFileSync(ANDROID_RECORD, JSON.stringify(android, null, 2) + '\n');
    console.log(`${ANDROID_RECORD}: ${android.versionName} = ${android.fingerprint}`);
  } else console.log(fp);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
