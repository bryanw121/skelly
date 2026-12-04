// Events under the right city (Dec 4, 2026): a Richardson pop-up was listed under Austin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeEvent, placeEvents, townNamed, stateNamed } from '../lib/event-region.js';
import { loadRegions } from '../lib/regions.js';

const REGIONS = loadRegions().map((r) => r.info);
const ev = (o) => ({ id: 'e', title: 'Pop-up', startDate: '2026-12-05', region: 'austin', city: 'Austin', ...o });

test('an address in a covered town moves the event there, whatever its city field says', () => {
  const p = placeEvent(ev({ venue: '514 Lockwood Dr, Richardson, TX 75080' }), REGIONS);
  assert.equal(p.region, 'dallas'); assert.equal(p.city, 'Richardson');
  assert.equal(placeEvent(ev({ venue: '3711 Autry Park Dr, HTX' }), REGIONS).region, 'houston', 'a nickname counts');
  assert.equal(placeEvent(ev({ venue: '741 Dalton Ln, Austin', lat: 29.75, lng: -95.36 }), REGIONS).lat, undefined, 'an Austin address keeps Austin and loses its Houston pin');
});

test('a pin decides when the address names no town; a pin outside its region goes', () => {
  assert.equal(placeEvent(ev({ venue: 'Communion Neighborhood Cooperative', lat: 32.952, lng: -96.737 }), REGIONS).region, 'dallas');
  const wrongPin = placeEvent(ev({ region: 'dallas', city: null, venue: '1251 State Street, Richardson, TX', lat: 29.743, lng: -95.775, located: 'source' }), REGIONS);
  assert.equal(wrongPin.region, 'dallas'); assert.equal(wrongPin.lat, undefined); assert.equal(wrongPin.located, undefined);
});

test('a state no city covers is dropped; an Austin event stays as it was', () => {
  assert.equal(stateNamed(ev({ venue: 'Flounder Brewing | 2 Clerico Lane, Hillsborough, NJ' })), 'NJ');
  assert.equal(placeEvent(ev({ venue: '2 Clerico Lane, Hillsborough, NJ', lat: 30.27, lng: -97.74 }), REGIONS), null);
  const fine = ev({ venue: 'Example Hall, 100 Congress Ave', lat: 30.27, lng: -97.74 });
  assert.equal(placeEvent(fine, REGIONS), fine, 'unchanged (same object)');
  assert.equal(townNamed(ev({ venue: 'Spring Market at the Manor' }), REGIONS), null, 'a town word alone is not an address');
  assert.equal(placeEvents([fine, ev({ venue: 'x, NJ' })], REGIONS).events.length, 1);
});

// The guard for the pattern: no published event sits in a region its own address contradicts.
test('every event in a feed is placed: nothing left under the wrong city', () => {
  const feed = [ev({ venue: '514 Lockwood Dr, Richardson, TX 75080' }), ev({ region: 'houston', venue: '100 W Abram St, Arlington, TX', lat: 29.76, lng: -95.37 })];
  for (const e of placeEvents(feed, REGIONS).events) {
    const named = townNamed(e, REGIONS);
    if (named) assert.equal(e.region, named.region, e.venue);
    const r = REGIONS.find((x) => x.id === e.region);
    if (Number.isFinite(e.lat)) assert.ok(Math.hypot(e.lat - r.center[0], e.lng - r.center[1]) < 1.5, 'pin near its city');
  }
});

test('the rest: state names, nicknames, the city field, and a region of its own state', () => {
  assert.equal(stateNamed(ev({ venue: 'Main St, Tulsa, Oklahoma' })), 'OK');
  assert.equal(stateNamed(ev({ venue: '100 Main St, Austin, TX 78701' })), 'TX');
  assert.equal(stateNamed(ev({ venue: null })), null);
  assert.equal(placeEvent(ev({ venue: 'Somewhere downtown', city: 'Plano' }), REGIONS).region, 'dallas', 'the city field, last');
  assert.equal(placeEvent(ev({ region: undefined, venue: 'Somewhere', city: 'Nowhere' }), REGIONS).region, undefined, 'nothing to go on: unchanged');
  const wa = [{ id: 'seattle', state: 'WA', nicknames: ['SEA'], center: [47.6, -122.33], radiusKm: 60, towns: [{ name: 'Seattle', center: [47.6, -122.33] }] }];
  assert.equal(placeEvent(ev({ venue: '1 Pike St, Seattle, WA 98101' }), wa).region, 'seattle');
  assert.equal(placeEvent(ev({ venue: 'Pop-up · SEA' }), wa).region, 'seattle');
  assert.equal(placeEvent(ev({ venue: 'Uptown, NY' }), wa), null);
  assert.equal(placeEvent(ev({ venue: 'Market', lat: 47.61, lng: -122.3 }), wa).city, 'Seattle', 'a pin names its nearest town');
});
