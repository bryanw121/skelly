// The iPhone app answers for the page's location (web/app-location.ts, Dec 21 2026): the web view's own
// permission is forgotten on every start, so the app never noticed a new city after its first launch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { useAppLocation } from '../web/app-location.ts';

const app = (answers) => { const asked = []; return { asked, win: { webkit: { messageHandlers: { skellyLocation: { postMessage: async (w) => { asked.push(w); const a = answers[w]; if (a instanceof Error) throw a; return a; } } } } } }; };

test('allowed in the app: the page sees granted and gets the phone\'s place, on every start', async () => {
  const { win } = app({ status: 'granted', fix: { lat: 32.78, lng: -96.8, accuracy: 100 } }), nav = {};
  assert.equal(useAppLocation(win, nav), true);
  assert.equal((await nav.permissions.query({ name: 'geolocation' })).state, 'granted');
  const pos = await new Promise((ok, no) => nav.geolocation.getCurrentPosition(ok, no));
  assert.deepEqual([pos.coords.latitude, pos.coords.longitude], [32.78, -96.8]);
});

test('a watch answers at once and asks again; none after clearWatch', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { win, asked } = app({ status: 'granted', fix: { lat: 1, lng: 2, accuracy: 3 } }), nav = {};
  useAppLocation(win, nav);
  let n = 0;
  const id = nav.geolocation.watchPosition(() => { n++; });
  await new Promise(setImmediate); assert.equal(n, 1);
  t.mock.timers.tick(60e3); await new Promise(setImmediate); assert.equal(n, 2);
  nav.geolocation.clearWatch(id);
  t.mock.timers.tick(300e3); await new Promise(setImmediate);
  assert.equal(n, 2); assert.equal(asked.length, 2);
});

test('no: denied is code 1 (location goes off), no signal is code 2 (it stays on)', async () => {
  for (const [status, code] of [['denied', 1], ['granted', 2]]) {
    const { win } = app({ status, fix: new Error('x') }), nav = {};
    useAppLocation(win, nav);
    assert.equal((await new Promise((r) => nav.geolocation.getCurrentPosition(() => r({}), r))).code, code);
  }
});

test('an app build without it keeps the web view\'s own', () => {
  const nav = { geolocation: 'own' };
  assert.equal(useAppLocation({}, nav), false);
  assert.equal(nav.geolocation, 'own');
});

test('both sides use the same name and words, set up before the page starts', () => {
  const swift = readFileSync(new URL('../ios/App/App/CapacitorView.swift', import.meta.url), 'utf8');
  const web = readFileSync(new URL('../web/app-location.ts', import.meta.url), 'utf8');
  assert.match(swift, /func capacitorDidLoad\(\) \{\s+webView\?\.configuration\.userContentController\.addScriptMessageHandler\(location, contentWorld: \.page, name: "skellyLocation"\)/);
  assert.match(web, /messageHandlers\?\.skellyLocation/);
  for (const w of ['status', 'granted', 'denied', 'prompt', 'lat', 'lng', 'accuracy']) assert.ok(swift.includes(`"${w}"`), w);
});
