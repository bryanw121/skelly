// Both phone apps are recognised as the app everywhere (Dec 31 2026). The Android app's page is on
// https://localhost, which every "not http(s), so it's the app" check took for a local copy of the site:
// it would have asked itself for its events. One file decides, and nothing else looks at the protocol.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { appPage, androidPage } from '../web/app-page.ts';
import { hasPush, inApp, remoteUrl } from '../web/native-app.js';
import { offPages } from '../web/pages.js';
import { reportingOn } from '../web/usage.js';
import { v1Base } from '../web/v1.ts';
import { useAndroidLocation } from '../web/app-location.ts';

const IPHONE = new URL('capacitor://localhost/index.html'), ANDROID = new URL('https://localhost/index.html');
const SITES = ['https://skellyevents.com/', 'http://localhost:5173/', 'http://127.0.0.1:8080/', 'https://bryanw121.github.io/skelly/', 'file:///x/index.html'].map((u) => new URL(u));

test('both apps are apps, and no website is', () => {
  for (const app of [IPHONE, ANDROID]) {
    assert.equal(appPage(app), true); assert.equal(inApp(app), true);
    assert.equal(offPages(app), true, 'maps and pictures come from GitHub Pages');
    assert.equal(v1Base(app), 'https://skellyevents.com/v1/');
    assert.equal(remoteUrl('/v1/events?city=austin', app), 'https://skellyevents.com/v1/events?city=austin');
    assert.equal(remoteUrl('/assets/app.js', app), null);
    assert.equal(reportingOn({ protocol: app.protocol, hostname: app.hostname, webdriver: false, pref: null, owner: null }), true);
  }
  for (const site of SITES) assert.equal(appPage(site), false, site.href);
  assert.equal(androidPage(IPHONE), false);
});

test('only the app that can notify loads push: registering on Android without Firebase crashes the app', () => {
  assert.equal(hasPush(IPHONE), true);
  assert.equal(hasPush(ANDROID), false);
  const config = JSON.parse(readFileSync('capacitor.config.json', 'utf8'));
  assert.ok(!config.android.includePlugins.includes('@capacitor/push-notifications'), 'set up Firebase first, then let hasPush() say yes on Android');
  assert.match(readFileSync('web/main.ts', 'utf8'), /inApp: document\.documentElement\.classList\.contains\('app-push'\)/, 'no bell without it');
});

test('no other file decides by the protocol what is the app', () => {
  const bad = readdirSync('web', { recursive: true }).map(String).filter((f) => /\.(js|ts|tsx)$/.test(f) && !/app-page\.ts$/.test(f))
    .filter((f) => /\(https\?/.test(readFileSync(`web/${f}`, 'utf8').replace(/^\s*(\/\/|\*).*$/gm, '')) && /\.protocol/.test(readFileSync(`web/${f}`, 'utf8')));
  assert.deepEqual(bad, [], 'use appPage() from web/app-page.ts');
});

test('the service worker stays out of the apps: a kept copy would hide an over-the-air update', () => {
  assert.match(readFileSync('web/shell.ts', 'utf8'), /\|\| appPage\(\) \|\|/);
});

test('the Android app says whether location is allowed; other permissions still ask the web view', async () => {
  const nav = { permissions: { query: async (d) => ({ state: `web:${d.name}` }) } };
  assert.equal(useAndroidLocation({}, nav), false);
  let status = 'prompt';
  assert.equal(useAndroidLocation({ SkellyAndroid: { locationStatus: () => status } }, nav), true);
  assert.equal((await nav.permissions.query({ name: 'geolocation' })).state, 'prompt');
  status = 'granted';
  assert.equal((await nav.permissions.query({ name: 'geolocation' })).state, 'granted');
  assert.equal((await nav.permissions.query({ name: 'camera' })).state, 'web:camera');
});

test('the Android app: what it asks for, and what only its own code does', () => {
  const manifest = readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8');
  assert.deepEqual([...manifest.matchAll(/uses-permission android:name="android\.permission\.([A-Z_]+)"/g)].map((m) => m[1]).sort(),
    ['ACCESS_COARSE_LOCATION', 'ACCESS_FINE_LOCATION', 'INTERNET'], 'a new permission changes the Data safety answers in Play Console: update them first');
  const java = readFileSync('android/app/src/main/java/com/skellyevents/skelly/MainActivity.java', 'utf8');
  assert.match(java, /OnBackPressedCallback/, 'without it Back closes the app from any screen');
  assert.match(java, /web\.goBack\(\)/);
  assert.match(java, /setDownloadListener/, 'without it the calendar file link does nothing');
  assert.match(readFileSync('android/app/build.gradle', 'utf8'), /minifyEnabled false/, 'shrinking crashed the store build on launch, and drops what the page calls by name');
  assert.equal(JSON.parse(readFileSync('capacitor.config.json', 'utf8')).appId, 'com.skellyevents.skelly');
  assert.match(readFileSync('android/app/build.gradle', 'utf8'), /applicationId "com\.skellyevents\.skelly"/, 'Play never lets this change');
});
