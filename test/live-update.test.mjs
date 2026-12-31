// Over-the-air updates for the iOS app (web/live-update.js, scripts/app-update.mjs,
// scripts/native-fingerprint.mjs). The guards: an update never reaches an app whose native side
// it wasn't built for, the plugin never talks to Capgo, and an update zip carries no data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkForUpdate, UPDATE_URL } from '../web/live-update.js';
import { remoteUrl } from '../web/native-app.js';
import { androidVersion, GRADLE, manifest, marketingVersion, PBXPROJ } from '../scripts/app-update.mjs';
import { ANDROID_RECORD, androidFingerprint, fingerprint, RECORD } from '../scripts/native-fingerprint.mjs';
import { APP_LEAVES_OUT } from '../vite.config.js';

const SHA = 'a'.repeat(64);
const good = { version: 'bbbbbbbbbbbb', native: '1.0', url: 'https://skellyevents.com/app/skelly-bbbbbbbbbbbb.zip', sha256: SHA };

function fakeUpdater({ native = '1.0', bundles = [], ready = true, downloadFails = false } = {}) {
  const calls = [];
  return {
    calls,
    async notifyAppReady() { calls.push('ready'); if (!ready) throw new Error('not implemented'); },
    async current() { return { bundle: { id: 'builtin', version: 'builtin' }, native }; },
    async list() { return { bundles }; },
    async download(o) { calls.push(['download', o]); if (downloadFails) throw new Error('offline'); return { id: 'new-id', version: o.version }; },
    async next(o) { calls.push(['next', o.id]); },
  };
}
const serve = (body, ok = true) => async (url, init) => {
  assert.equal(url, UPDATE_URL);
  assert.equal(init.cache, 'no-store');
  return { ok, json: async () => body };
};

test('a newer build for this native version is downloaded and queued for the next open', async () => {
  const updater = fakeUpdater();
  assert.equal(await checkForUpdate({ updater, fetchFn: serve(good), build: 'cccccccccccc' }), 'downloaded');
  assert.deepEqual(updater.calls, ['ready', ['download', { url: good.url, version: good.version, checksum: SHA }], ['next', 'new-id']]);
});

test('notifyAppReady comes first, before any request', async () => {
  const updater = fakeUpdater();
  let fetched = false;
  await checkForUpdate({ updater, fetchFn: async (...a) => { assert.deepEqual(updater.calls, ['ready']); fetched = true; return serve(good)(...a); }, build: 'c' });
  assert.ok(fetched);
});

test('an update built for another native version never installs', async () => {
  const updater = fakeUpdater({ native: '1.1' });
  assert.equal(await checkForUpdate({ updater, fetchFn: serve(good), build: 'c' }), 'other-native');
  assert.deepEqual(updater.calls, ['ready']);
});

test('Android matches its own version, never the iPhone\'s', async () => {
  const both = { ...good, native: '1.14', nativeAndroid: '1.0' };
  assert.equal(await checkForUpdate({ updater: fakeUpdater({ native: '1.0' }), fetchFn: serve(both), build: 'c', android: true }), 'downloaded');
  assert.equal(await checkForUpdate({ updater: fakeUpdater({ native: '1.14' }), fetchFn: serve(both), build: 'c', android: true }), 'other-native');
  assert.equal(await checkForUpdate({ updater: fakeUpdater({ native: '1.0' }), fetchFn: serve(both), build: 'c' }), 'other-native');
  assert.equal(await checkForUpdate({ updater: fakeUpdater({ native: '1.0' }), fetchFn: serve({ ...good, native: '1.0' }), build: 'c', android: true }), 'other-native', 'a manifest from before Android');
});

test('Android native code that changes needs a new versionName (android/native-version.json)', () => {
  const record = JSON.parse(readFileSync(ANDROID_RECORD, 'utf8'));
  assert.equal(androidFingerprint(), record.fingerprint, 'The Android app\'s native side changed: bump versionName in android/app/build.gradle, then run npm run native:version.');
  assert.equal(androidVersion(readFileSync(GRADLE, 'utf8')), record.versionName, 'versionName changed: run npm run native:version to record it.');
});

test('the running build is the latest: nothing to do', async () => {
  const updater = fakeUpdater();
  assert.equal(await checkForUpdate({ updater, fetchFn: serve(good), build: good.version }), 'current');
});

test('downloaded on an earlier launch: queued again, not downloaded twice', async () => {
  const updater = fakeUpdater({ bundles: [{ id: 'old-id', version: good.version, status: 'success' }] });
  assert.equal(await checkForUpdate({ updater, fetchFn: serve(good), build: 'c' }), 'queued');
  assert.deepEqual(updater.calls, ['ready', ['next', 'old-id']]);
});

test('an app without the updater, a missing or odd manifest, or a failed download change nothing', async () => {
  assert.equal(await checkForUpdate({ updater: fakeUpdater({ ready: false }), fetchFn: serve(good), build: 'c' }), 'no-plugin');
  assert.equal(await checkForUpdate({ updater: fakeUpdater(), fetchFn: serve(good, false), build: 'c' }), 'no-manifest');
  for (const bad of [{ ...good, url: 'http://evil.example/x.zip' }, { ...good, sha256: 'nope' }, { ...good, native: undefined }, null]) {
    const updater = fakeUpdater();
    assert.equal(await checkForUpdate({ updater, fetchFn: serve(bad), build: 'c' }), 'bad-manifest');
    assert.deepEqual(updater.calls, ['ready']);
  }
  const failing = fakeUpdater({ downloadFails: true });
  assert.equal(await checkForUpdate({ updater: failing, fetchFn: serve(good), build: 'c' }), 'failed');
  assert.ok(!failing.calls.some((c) => c[0] === 'next'));
});

test('the manifest names the zip on the site, by commit', () => {
  assert.deepEqual(manifest({ version: 'bbbbbbbbbbbb', native: '1.0', sha256: SHA }), good);
  assert.throws(() => manifest({ version: '../x', native: '1.0', sha256: SHA }));
});

test('native code that changes needs a new MARKETING_VERSION (ios/native-version.json)', () => {
  const record = JSON.parse(readFileSync(RECORD, 'utf8'));
  const marketing = marketingVersion(readFileSync(PBXPROJ, 'utf8'));
  assert.equal(fingerprint(), record.fingerprint,
    'The iOS app\'s native side changed (ios/, capacitor.config.json or a native package). Over-the-air updates must not reach '
    + 'builds without it: bump MARKETING_VERSION in the Xcode project, then run npm run native:version.');
  assert.equal(marketing, record.marketingVersion, 'MARKETING_VERSION changed: run npm run native:version to record it.');
  assert.throws(() => marketingVersion('MARKETING_VERSION = 1.0;\nMARKETING_VERSION = 1.1;'));
});

test('the updater never contacts Capgo and checks only when Skelly asks', () => {
  const c = JSON.parse(readFileSync('capacitor.config.json', 'utf8')).plugins.CapacitorUpdater;
  assert.equal(c.autoUpdate, false);
  assert.equal(c.statsUrl, '');
  assert.equal(c.updateUrl, '');
  assert.equal(c.channelUrl, '');
});

test('the app build (and so an update zip) leaves out what it fetches from the site', () => {
  assert.deepEqual([...APP_LEAVES_OUT].sort(), ['data', 'maps']);
  const loc = new URL('capacitor://localhost/index.html');
  for (const d of APP_LEAVES_OUT) assert.equal(remoteUrl(`/${d}/x.json`, loc), `https://skellyevents.com/${d}/x.json`);
});

test('app-update.mjs packages a build: zip, checksum and update.json; refuses a build with data', async () => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, mkdirSync, writeFileSync, existsSync } = await import('node:fs');
  const { createHash } = await import('node:crypto');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'app-update-'));
  const from = join(dir, 'app'); const to = join(dir, 'site', 'app');
  mkdirSync(from);
  writeFileSync(join(from, 'index.html'), '<!doctype html>');
  execFileSync(process.execPath, ['scripts/app-update.mjs', '--from', from, '--to', to, '--version', 'bbbbbbbbbbbbffff']);
  const m = JSON.parse(readFileSync(join(to, 'update.json'), 'utf8'));
  assert.equal(m.version, 'bbbbbbbbbbbb');
  assert.equal(m.native, marketingVersion(readFileSync(PBXPROJ, 'utf8')));
  assert.equal(m.nativeAndroid, androidVersion(readFileSync(GRADLE, 'utf8')));
  assert.equal(m.sha256, createHash('sha256').update(readFileSync(join(to, 'skelly-bbbbbbbbbbbb.zip'))).digest('hex'));

  mkdirSync(join(from, 'data'));
  assert.throws(() => execFileSync(process.execPath, ['scripts/app-update.mjs', '--from', from, '--to', join(dir, 'out2'), '--version', 'cccccccccccc'], { stdio: 'pipe' }), /must not carry it/);
  assert.ok(!existsSync(join(dir, 'out2', 'update.json')));
});

test('native-fingerprint.mjs prints the recorded fingerprint', async () => {
  const { execFileSync } = await import('node:child_process');
  const out = execFileSync(process.execPath, ['scripts/native-fingerprint.mjs'], { encoding: 'utf8' }).trim();
  assert.equal(out, JSON.parse(readFileSync(RECORD, 'utf8')).fingerprint);
});

test('zip.mjs writes a zip unzip reads back exactly', async (t) => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { zipFolder, crc32 } = await import('../scripts/zip.mjs');
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
  const dir = mkdtempSync(join(tmpdir(), 'zip-'));
  mkdirSync(join(dir, 'in', 'assets'), { recursive: true });
  writeFileSync(join(dir, 'in', 'index.html'), '<!doctype html><p>héllo</p>');
  writeFileSync(join(dir, 'in', 'assets', 'a.js'), 'x'.repeat(5000));
  const zip = zipFolder(join(dir, 'in'));
  assert.deepEqual(zip, zipFolder(join(dir, 'in')), 'the same folder makes the same zip');
  writeFileSync(join(dir, 'out.zip'), zip);
  try { execFileSync('unzip', ['-v'], { stdio: 'ignore' }); } catch { t.skip('no unzip on this machine'); return; }
  execFileSync('unzip', ['-q', join(dir, 'out.zip'), '-d', join(dir, 'out')]);
  assert.equal(readFileSync(join(dir, 'out', 'index.html'), 'utf8'), '<!doctype html><p>héllo</p>');
  assert.equal(readFileSync(join(dir, 'out', 'assets', 'a.js'), 'utf8'), 'x'.repeat(5000));
});

test('skellyevents.com serves the app update that Pages publishes (vercel.json)', () => {
  // The site is Vercel; pages.yml publishes the update to GitHub Pages, like /data. Without the
  // rewrite, update.json was a 404 on skellyevents.com and no app ever updated (Dec 6 2026).
  const v = JSON.parse(readFileSync('vercel.json', 'utf8'));
  const path = new URL(UPDATE_URL).pathname;
  const rule = v.rewrites.find((r) => path.startsWith(r.source.replace(':path*', '')));
  assert.ok(rule, `vercel.json has no rewrite for ${path}`);
  assert.match(rule.destination, /^https:\/\/bryanw121\.github\.io\/skelly\/app\//);
  assert.equal(new URL(manifest({ version: 'bbbbbbbbbbbb', native: '1.0', sha256: SHA }).url).hostname, 'skellyevents.com');
});

test('the app icon and the site icons come from one drawing (design/skelly-icon.svg)', () => {
  assert.equal(readFileSync('public/icon.svg', 'utf8'), readFileSync('design/skelly-icon.svg', 'utf8'), 'public/icon.svg is a copy of design/skelly-icon.svg');
  for (const page of ['index', 'sources', 'usage', 'privacy', 'support']) {
    const html = readFileSync(`web/${page}.html`, 'utf8');
    assert.match(html, /<link rel="icon" href="icon\.svg"/, `web/${page}.html has the tab icon`);
    assert.match(html, /<link rel="apple-touch-icon" href="apple-touch-icon\.png"/, `web/${page}.html has the home-screen icon`);
  }
});
