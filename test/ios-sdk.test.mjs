// ITMS-90725 (Dec 6 2026): Skelly's TestFlight upload was built with the iOS 26.5 SDK on
// macos-latest; from April 2027 App Store Connect only takes the iOS 27 SDK or later. Every
// workflow that runs xcodebuild runs on GitHub's per-Xcode image at or above the floor, and checks
// the SDK it actually got before building.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const MIN_XCODE = 27;
const dir = new URL('../.github/workflows/', import.meta.url);

test('every workflow that builds the iOS app uses an Xcode image at or above the App Store floor, and checks its SDK', () => {
  const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
  const builders = files.filter((f) => /xcodebuild\s+-(project|workspace)/.test(readFileSync(new URL(f, dir), 'utf8')));
  assert.ok(builders.length >= 2, 'testflight.yml and ios-app.yml build the app');
  for (const f of builders) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    const labels = [...src.matchAll(/runs-on:\s*([\w.-]+)/g)].map((m) => m[1]);
    const mac = labels.filter((l) => /^(macos|xcode)/.test(l));
    assert.ok(mac.length, `${f}: runs on a Mac`);
    for (const l of mac) {
      const v = /^xcode-(\d+)/.exec(l)?.[1];
      assert.ok(v && +v >= MIN_XCODE, `${f}: runs-on ${l}; use xcode-${MIN_XCODE} or newer (macos-latest's default Xcode lags the App Store floor)`);
    }
    assert.match(src, new RegExp(`MIN=${MIN_XCODE}\\b`), `${f}: checks the iOS SDK it got is ${MIN_XCODE} or newer`);
  }
});
