// Over-the-air updates for the phone apps (Dec 6 2026, Bryan: self-hosted, nothing shown).
//
// Every site publish also puts the app's web files at skellyevents.com/app/ (pages.yml,
// scripts/app-update.mjs): a zip and update.json {version, native, url, sha256}. At launch the app
// confirms the running bundle started (else the plugin rolls back to the last good one), reads
// update.json, and when it names a newer build for this native version, downloads it in the
// background; the plugin switches to it the next time the app is opened from the background.
// Native code (the widget, plugins) still needs an App Store build: `native` is the app's
// MARKETING_VERSION, `nativeAndroid` the Android app's versionName, and test/live-update.test.mjs fails when native files change without a bump.

export const UPDATE_URL = 'https://skellyevents.com/app/update.json';

/** This bundle's build, baked in by vite (`define`); `dev` outside a release build. */
export const BUILD = typeof __APP_BUILD__ === 'string' ? __APP_BUILD__ : 'dev';

const isManifest = (m) =>
  m && typeof m.version === 'string' && typeof m.native === 'string'
  && typeof m.url === 'string' && /^https:\/\//.test(m.url) && /^[0-9a-f]{64}$/.test(m.sha256 ?? '');

/**
 * One check. `updater` is the CapacitorUpdater plugin (or a fake in tests). Never throws: an update
 * that can't be checked or fetched is simply tried again on the next launch. Returns what happened.
 */
export async function checkForUpdate({ updater, fetchFn = fetch, build = BUILD, android = false } = {}) {
  try {
    // First, before any request: the bundle that's running works (the plugin rolls back otherwise).
    await updater.notifyAppReady();
  } catch {
    return 'no-plugin'; // a build without the updater (TestFlight builds 1-6)
  }
  try {
    const res = await fetchFn(UPDATE_URL, { cache: 'no-store' });
    if (!res.ok) return 'no-manifest';
    const m = await res.json();
    if (!isManifest(m)) return 'bad-manifest';
    const { native } = await updater.current();
    if ((android ? m.nativeAndroid : m.native) !== native) return 'other-native';
    if (m.version === build) return 'current';
    // Already downloaded on an earlier launch: just make sure it's the one queued.
    const { bundles = [] } = await updater.list();
    const have = bundles.find((b) => b.version === m.version && b.status !== 'error');
    const bundle = have ?? await updater.download({ url: m.url, version: m.version, checksum: m.sha256 });
    await updater.next({ id: bundle.id });
    return have ? 'queued' : 'downloaded';
  } catch {
    return 'failed';
  }
}
