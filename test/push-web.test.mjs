// Push notifications in the iOS app (#376): when the ask card shows, what's sent, where a tap
// goes, and that the native build can receive push at all.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readState, writeState, shouldAsk, body, tapTarget, DEFAULTS } from '../web/push-rules.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

test('the ask card shows on the first save only, until answered', () => {
  assert.equal(shouldAsk(DEFAULTS, true), true);
  assert.equal(shouldAsk(DEFAULTS, false), false, 'removing something never asks');
  assert.equal(shouldAsk({ ...DEFAULTS, asked: true }, true), false);
  assert.equal(shouldAsk({ ...DEFAULTS, token: 'ab' }, true), false);
  const s = mem();
  assert.deepEqual(readState(s), DEFAULTS);
  writeState({ ...DEFAULTS, asked: true, minutes: 120 }, s);
  assert.equal(readState(s).minutes, 120);
  assert.deepEqual(readState({ getItem: () => '{bad' }), DEFAULTS);
});

test('what the server gets, and a tap only opens a page of the app', () => {
  assert.deepEqual(body({ ...DEFAULTS, token: 't' }, [1]), { token: 't', remind: true, remindMinutes: 60, changes: true, saved: [1] });
  assert.equal(tapTarget('region=austin&view=events&event=evt-1'), 'index.html?region=austin&view=events&event=evt-1');
  assert.equal(tapTarget('https://evil.example'), null);
  assert.equal(tapTarget(42), null);
});

test('the iOS app can receive push: entitlement, signing, delegate, plugin (#376)', () => {
  assert.match(read('ios/App/App/App.entitlements'), /<key>aps-environment<\/key>\s*<string>production<\/string>/);
  const pbx = read('ios/App/App.xcodeproj/project.pbxproj');
  assert.equal(pbx.match(/CODE_SIGN_ENTITLEMENTS = App\/App\.entitlements;/g)?.length, 2, 'Debug and Release');
  const tf = read('.github/workflows/testflight.yml');
  assert.match(tf, /codesign --force --sign - --entitlements ios\/App\/App\/App\.entitlements/, 'the unsigned archive gets its entitlements before export');
  assert.match(tf, /grep -q aps-environment/);
  const del = read('ios/App/App/AppDelegate.swift');
  assert.match(del, /capacitorDidRegisterForRemoteNotifications/);
  assert.match(del, /capacitorDidFailToRegisterForRemoteNotifications/);
  assert.match(read('ios/App/CapApp-SPM/Package.swift'), /CapacitorPushNotifications/);
  assert.deepEqual(JSON.parse(read('capacitor.config.json')).plugins.PushNotifications.presentationOptions, ['alert', 'sound']);
  assert.match(read('web/native-app.js'), /if \(hasPush\(\)\) import\('\.\/push\.ts'\)/, 'loaded only in the app that can notify');
  const onSave = /addEventListener\('skelly:saved'[^]*?\n  \}\);/.exec(read('web/push.ts'))?.[0] ?? '';
  assert.match(onSave, /showAsk\(\)/);
  assert.doesNotMatch(onSave, /enable\(|requestPermissions/, 'a save shows the card; iOS is asked only from a tap on Remind me');
});
