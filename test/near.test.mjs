import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frameAround, inBox, milesBetween, nearestTown, townGroups } from '../lib/near.js';

const TOWNS = [
  { name: 'Plano', center: [33.02, -96.7] },
  { name: 'Frisco', center: [33.15, -96.82] },
  { name: 'Dallas', center: [32.78, -96.8] },
];
const PLANO = [33.02, -96.7];

test('milesBetween: Plano to Dallas is about 18 miles', () => {
  assert.ok(Math.abs(milesBetween(PLANO, [32.78, -96.8]) - 17.6) < 0.5);
  assert.equal(milesBetween(PLANO, PLANO), 0);
});

test('nearestTown: the closest town, or null without towns', () => {
  assert.equal(nearestTown(TOWNS, [33.03, -96.71]).name, 'Plano');
  assert.equal(nearestTown(TOWNS, [33.16, -96.83]).name, 'Frisco');
  assert.equal(nearestTown([], PLANO), null);
  assert.equal(nearestTown(undefined, PLANO), null);
  assert.equal(nearestTown([{ name: 'Nowhere' }], PLANO), null, 'a town without a center is skipped');
});

test('inBox: west, south, east, north', () => {
  const box = [-97.5, 32.4, -96.3, 33.4];
  assert.equal(inBox(box, PLANO), true);
  assert.equal(inBox(box, [30.27, -97.74]), false);
  assert.equal(inBox(null, PLANO), false);
});

test('frameAround: holds the nearest dozen, between 5 and 15 miles', () => {
  const near = Array.from({ length: 12 }, (_, i) => ({ lat: 33.02 + i * 0.01, lng: -96.7 })); // up to ~7.6 mi north
  const f = frameAround(PLANO, [...near, { lat: 32.78, lng: -96.8 }]);
  assert.equal(f.radiusMi, 8);
  assert.equal(f.inside, 12);
  const [[w, s], [e, n]] = f.bounds;
  assert.ok(w < -96.7 && e > -96.7 && s < 33.02 && n > 33.02);
  assert.ok(Math.abs(n - 33.02 - 8 / 69.05) < 1e-9);
  assert.equal(frameAround(PLANO, [{ lat: 33.021, lng: -96.7 }]).radiusMi, 5, 'never tighter than 5 miles');
  assert.equal(frameAround(PLANO, [{ lat: 32.0, lng: -96.7 }]).radiusMi, 15, 'never wider than 15 miles');
  assert.equal(frameAround(PLANO, []).radiusMi, 5, 'nothing nearby: 5 miles');
  assert.equal(frameAround(PLANO, [{ lat: null, lng: 1 }]).inside, 0, 'places without coordinates are skipped');
});

test('townGroups: places counted by nearest town, busiest first, far ones left out', () => {
  const g = townGroups(TOWNS, [
    { lat: 33.02, lng: -96.71 }, { lat: 33.03, lng: -96.69 },
    { lat: 33.15, lng: -96.82, count: 3 },
    { lat: 32.79, lng: -96.8 },
    { lat: 30.27, lng: -97.74 }, // Austin: too far from every town
    { lat: NaN, lng: -96.7 },
  ]);
  assert.deepEqual(g.map((t) => [t.name, t.count]), [['Frisco', 3], ['Plano', 2], ['Dallas', 1]]);
  assert.deepEqual(g[1].center, [33.02, -96.7]);
  assert.deepEqual(townGroups([], [{ lat: 1, lng: 1 }]), []);
});
