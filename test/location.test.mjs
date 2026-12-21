// "Use my location" follows the phone (Nov 29: it read one position and kept it for a day, so
// "Using your location" went on saying where you'd been).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cityAfterFix, locateOnOpen, metersBetween, movedEnough, nearestRegion, startFrom, MOVE_M } from '../web/location-rules.js';

const R = [{ id: 'austin', center: [30.2672, -97.7431] }, { id: 'dallas', center: [32.7767, -96.797] }, { id: 'houston', center: [29.7604, -95.3698] }];
const DOMAIN = { lat: 30.4021, lng: -97.7253 }, DALLAS = { lat: 32.78, lng: -96.8 }, TEMPLE = { lat: 31.098, lng: -97.343 };

test('metersBetween and movedEnough: jitter stays put, a real move counts', () => {
  assert.ok(Math.abs(metersBetween({ lat: 30, lng: -97 }, { lat: 30.001, lng: -97 }) - 111) < 2);
  assert.equal(movedEnough(null, DOMAIN), true);
  assert.equal(movedEnough(DOMAIN, { lat: DOMAIN.lat + 0.0005, lng: DOMAIN.lng }), false, '~55 m');
  assert.equal(movedEnough(DOMAIN, { lat: DOMAIN.lat + 0.002, lng: DOMAIN.lng }), true, `~220 m > ${MOVE_M}`);
});

test('nearestRegion', () => {
  assert.equal(nearestRegion(R, DOMAIN).id, 'austin');
  assert.equal(nearestRegion(R, DALLAS).id, 'dallas');
  assert.equal(nearestRegion([], DALLAS), null);
});

test('cityAfterFix: the nearest city on the first fix; afterwards only when the phone goes to another city', () => {
  assert.deepEqual(cityAfterFix({ regions: R, current: 'dallas', lastNearest: null, at: DOMAIN, first: true }), { switchTo: 'austin', nearest: 'austin' });
  // A city picked by hand (Dallas) while the phone stays in Austin: left alone.
  assert.deepEqual(cityAfterFix({ regions: R, current: 'dallas', lastNearest: 'austin', at: DOMAIN, first: false }), { switchTo: null, nearest: 'austin' });
  // Driving north: once Dallas is nearer, it switches.
  assert.equal(cityAfterFix({ regions: R, current: 'austin', lastNearest: 'austin', at: TEMPLE, first: false }).switchTo, null, 'Temple is still nearer Austin');
  assert.deepEqual(cityAfterFix({ regions: R, current: 'austin', lastNearest: 'austin', at: DALLAS, first: false }), { switchTo: 'dallas', nearest: 'dallas' });
  // One city: never switches.
  assert.equal(cityAfterFix({ regions: [R[0]], current: 'austin', lastNearest: 'austin', at: DALLAS, first: false }).switchTo, null);
});

test('locateOnOpen: Skelly checks where the phone is when it opens (Dec 5 2026)', () => {
  const base = { linked: false, pickedByHand: false, turnedOff: false, askedBefore: false, permission: 'prompt', automated: false };
  assert.equal(locateOnOpen(base), 'ask', 'first open asks once');
  assert.equal(locateOnOpen({ ...base, permission: 'unknown' }), 'ask', 'no permissions API');
  assert.equal(locateOnOpen({ ...base, askedBefore: true }), 'network', 'never prompts again on open');
  assert.equal(locateOnOpen({ ...base, permission: 'granted', askedBefore: true }), 'follow', 'allowed: follows the phone');
  assert.equal(locateOnOpen({ ...base, permission: 'denied' }), 'network');
  assert.equal(locateOnOpen({ ...base, linked: true, permission: 'granted' }), 'stay', "a shared link's city wins");
  assert.equal(locateOnOpen({ ...base, pickedByHand: true, permission: 'granted' }), 'follow', 'a picked city holds until the phone changes cities (startFrom)');
  assert.equal(locateOnOpen({ ...base, pickedByHand: true }), 'stay', 'and brings up no prompt');
  assert.equal(locateOnOpen({ ...base, turnedOff: true, permission: 'granted' }), 'nearest', '📍 turned off stays off');
  assert.equal(locateOnOpen({ ...base, turnedOff: true }), 'network', 'and never prompts');
  assert.equal(locateOnOpen({ ...base, automated: true }), 'network', 'test browsers keep the old first visit');
  assert.equal(locateOnOpen({ ...base, automated: true, permission: 'granted' }), 'nearest');
});

test('startFrom: every way into Skelly shows the new city once the phone has changed cities (Dec 21 2026)', () => {
  const none = { openedBy: 'bare', picked: false, oldPick: false, phoneCity: null };
  const opens = (o, current, at) => cityAfterFix({ regions: R, current, at, ...startFrom({ ...none, ...o }) }).switchTo;
  for (const openedBy of ['bare', 'own', 'link-again']) for (const picked of [false, true]) {
    assert.equal(opens({ openedBy, picked, phoneCity: 'austin' }, 'austin', DALLAS), 'dallas', `${openedBy}, picked ${picked}: Austin to Dallas`);
  }
  // The phone hasn't gone anywhere: a picked, resumed or linked city stays; a bare open is the phone's.
  assert.equal(opens({ picked: true, phoneCity: 'austin' }, 'houston', DOMAIN), null);
  assert.equal(opens({ openedBy: 'own', phoneCity: 'austin' }, 'houston', DOMAIN), null);
  assert.equal(opens({ openedBy: 'link-again', phoneCity: 'austin' }, 'houston', DOMAIN), null);
  assert.equal(opens({ phoneCity: 'austin' }, 'houston', DOMAIN), 'austin');
  assert.equal(opens({ openedBy: 'link', phoneCity: 'austin' }, 'houston', DALLAS), null, 'a link that was just opened shows its city');
  // Saved before the phone's city was kept: starts over once instead of sticking.
  assert.equal(opens({ picked: true, oldPick: true }, 'austin', DALLAS), 'dallas');
  assert.equal(opens({ openedBy: 'own' }, 'austin', DALLAS), 'dallas');
  assert.equal(opens({ picked: true }, 'austin', DALLAS), null, 'a pick made without a known location stays');
});
