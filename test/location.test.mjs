// "Use my location" follows the phone (Nov 29: it read one position and kept it for a day, so
// "Using your location" went on saying where you'd been).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cityAfterFix, metersBetween, movedEnough, nearestRegion, MOVE_M } from '../web/location-rules.js';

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
