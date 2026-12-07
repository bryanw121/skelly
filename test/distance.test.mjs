// Distance from the viewer (web/distance.ts, moved out of app.js, #191).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDistance, feltMiles, fmtMiles, milesBetween, UNSURE_MILES } from '../web/distance.ts';

test('miles to a venue, the building it is in, a point; nothing without a location', () => {
  const venues = { gym: { id: 'gym', lat: 30.3, lng: -97.7 }, court: { id: 'court', parent: 'gym' }, nowhere: { id: 'nowhere' } };
  let here = { lat: 30.2672, lng: -97.7431 };
  const d = createDistance({ here: () => here, venue: (id) => venues[id] ?? null });
  const mi = d.milesTo('gym');
  assert.ok(mi > 3 && mi < 4, `about 3.5 mi, got ${mi}`);
  assert.equal(d.milesTo('court'), mi, 'a court is as far as its building');
  assert.equal(d.milesTo('nowhere'), null);
  assert.equal(d.milesTo(null), null);
  assert.equal(d.placeMiles({ events: [1], lat: 30.3, lng: -97.7, id: 'x' }), mi);
  assert.equal(Math.round(milesBetween({ lat: 30.2672, lng: -97.7431 }, 32.7767, -96.797)), 182, 'Austin to Dallas');
  here = null;
  assert.equal(d.milesTo('gym'), null);
  assert.equal(d.milesToCoords(30.3, -97.7), null);
});

test('a venue of maybes feels farther; miles are written short', () => {
  assert.equal(feltMiles([{ f: { k: 'unverified' } }, { f: { k: 'stale' } }], 1), 1 + UNSURE_MILES);
  assert.equal(feltMiles([{ f: { k: 'unverified' } }, { f: { k: 'ok' } }], 1), 1);
  assert.deepEqual([fmtMiles(0.5), fmtMiles(3.21), fmtMiles(12.6)], ['<1 mi', '3.2 mi', '13 mi']);
});
