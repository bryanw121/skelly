#!/usr/bin/env node
// Packages the iOS app's web files as an over-the-air update (web/live-update.js), at publish time:
//
//   APP_BUILD=<sha> npx vite build --mode app --outDir dist-app
//   node scripts/app-update.mjs --from dist-app --to dist/app --version <sha>
//
// writes <to>/skelly-<version>.zip and <to>/update.json {version, native, nativeAndroid, url, sha256}. `native` is
// the app's MARKETING_VERSION from the Xcode project: an update only reaches app builds with the
// same one (`nativeAndroid`: the Android app's versionName, the same way). Only the latest update is published (the Pages site is rebuilt each time), so this adds
// one zip (about 1.5 MB) to the site, not one per publish.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipFolder } from './zip.mjs';

export const SITE = 'https://skellyevents.com';
export const PBXPROJ = 'ios/App/App.xcodeproj/project.pbxproj';

/** The app's MARKETING_VERSION; every build configuration must agree. */
export function marketingVersion(pbxproj) {
  const all = [...new Set([...pbxproj.matchAll(/MARKETING_VERSION = ([^;]+);/g)].map((m) => m[1].trim()))];
  if (all.length !== 1) throw new Error(`Expected one MARKETING_VERSION in ${PBXPROJ}, found ${JSON.stringify(all)}`);
  return all[0];
}

export const GRADLE = 'android/app/build.gradle';
/** The Android app's versionName. */
export function androidVersion(gradle) {
  const all = [...gradle.matchAll(/^\s*versionName "([^"]+)"/gm)].map((m) => m[1]);
  if (all.length !== 1) throw new Error(`Expected one versionName in ${GRADLE}, found ${JSON.stringify(all)}`);
  return all[0];
}

export function manifest({ version, native, nativeAndroid, sha256 }) {
  if (!/^[0-9a-f]{7,40}$/.test(version)) throw new Error(`version should be a commit hash, got ${version}`);
  return { version, native, ...(nativeAndroid && { nativeAndroid }), url: `${SITE}/app/skelly-${version}.zip`, sha256 };
}

function main() {
  const args = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map((a) => a.trim().split(/\s+/)));
  const from = resolve(args.from ?? 'dist-app');
  const to = resolve(args.to ?? 'dist/app');
  const version = String(args.version ?? '').slice(0, 12);
  if (!existsSync(join(from, 'index.html'))) throw new Error(`${from} has no index.html: build the app first`);
  for (const d of ['data', 'maps']) {
    if (existsSync(join(from, d))) throw new Error(`${from}/${d} exists: the app's build must not carry it (APP_LEAVES_OUT, vite.config.js)`);
  }
  mkdirSync(to, { recursive: true });
  const zip = join(to, `skelly-${version}.zip`);
  const bytes = zipFolder(from);
  writeFileSync(zip, bytes);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const native = marketingVersion(readFileSync(PBXPROJ, 'utf8'));
  const m = manifest({ version, native, nativeAndroid: androidVersion(readFileSync(GRADLE, 'utf8')), sha256 });
  writeFileSync(join(to, 'update.json'), JSON.stringify(m, null, 2) + '\n');
  console.log(`App update ${m.version} for iOS ${m.native} and Android ${m.nativeAndroid}: ${m.url}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
