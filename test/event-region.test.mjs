// Events under the right city (Dec 4, 2026): a Richardson pop-up was listed under Austin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeEvent, placeEvents, townNamed, stateNamed, accountRegion } from '../lib/event-region.js';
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

// Dec 6, 2026: 14 Instagram posts from Houston, Dallas, Fort Worth and Seattle accounts sat under
// Austin, placed there by an address the reader filled in ("…, Austin") or a pin geocoded in Austin.
const post = (handle, name, o = {}) => ev({ source: `Instagram @${handle}`, description: `Posted by ${name} on Instagram. See the post for details.`, ...o });
test('an Instagram account that names its city places its posts there, over a filled-in address or an Austin pin', () => {
  const cases = [
    [post('seattlecenter', 'Seattle Center', { venue: 'HOPE Outdoor Gallery, 741 Dalton Ln, Austin' }), 'seattle', 'Seattle'],
    [post('himoricafe.htx', 'Hīmori Cafe | Houston, Texas', { venue: 'Beauty Shop (MKT Heights)' }), 'houston', 'Houston'],
    [post('theblossommarkethtx', 'The Blossom Market', { venue: 'POST Houston | X-Atrium' }), 'houston', null],
    [post('houstonheritageholidaymarket', 'Houston Heritage Holiday Market', { venue: 'Sam Houston Park | 1100 Bagby St' }), 'houston', 'Houston'],
    [post('marriottdallasuptown', 'Marriott Dallas Uptown', { venue: "Y'all Plaza" }), 'dallas', 'Dallas'],
    [post('fortworthcommunitymarket', 'Fort Worth Community Market', { venue: 'MASS Gallery, 705 Gunter St', lat: 30.25776, lng: -97.70264 }), 'dallas', 'Fort Worth'],
  ];
  for (const [e, region, city] of cases) {
    const p = placeEvent(e, REGIONS);
    assert.equal(p.region, region, e.source);
    if (city) assert.equal(p.city, city, e.source);
    assert.equal(p.lat, undefined, `${e.source}: no Austin pin left`);
  }
});

test('an account\'s city never beats an address with its state, a non-Instagram source, or a word that only looks like a town', () => {
  assert.equal(placeEvent(post('houstonpopupqueen', 'Pop-up Queen', { venue: 'Waterloo Records, 600 N Lamar Blvd, Austin, TX' }), REGIONS).region, 'austin', 'touring: the address says Austin, TX');
  assert.equal(placeEvent(ev({ source: 'AllEvents', description: 'Posted by Her Market | Houston ★ on Instagram.', venue: '1100 E 5th St', lat: 30.264, lng: -97.732 }), REGIONS).region, 'austin');
  assert.equal(accountRegion(post('springfling.market', 'Spring Fling Market'), REGIONS), null, '"Spring" is a word');
  assert.equal(accountRegion(post('austintodallasmarkets', 'Austin to Dallas Markets'), REGIONS), null, 'two cities: no answer');
  assert.deepEqual(accountRegion(post('popupmarketdtx', 'Pop-Up Market'), REGIONS), { region: 'dallas', town: null }, 'a nickname at the end of a handle');
  assert.equal(accountRegion(post('matxacafe', 'Matxa'), REGIONS), null, 'a nickname inside a word is not one');
});

test('a nickname is a place only when it stands alone: "SEA LIFE Grapevine" is not Seattle (Dec 6, 2026)', () => {
  const sealife = ev({ region: 'dallas', city: null, venue: 'SEA LIFE Grapevine, 3000 Grapevine Mills Pkwy', source: 'Visit Plano / Visit Fort Worth' });
  assert.equal(placeEvent(sealife, REGIONS).region, 'dallas');
  assert.equal(townNamed(ev({ venue: 'Sea Star Cafe, 100 Main St' }), REGIONS), null);
  assert.equal(placeEvent(ev({ venue: '3711 Autry Park Dr, HTX' }), REGIONS).region, 'houston', 'still a place at the end');
  assert.equal(placeEvent(ev({ venue: 'ATX | Zilker Park' }), REGIONS).region, 'austin');
  assert.equal(accountRegion(post('seaworldsanantonio', 'SeaWorld San Antonio'), REGIONS), null, 'a handle that starts with a word, not a city');
  assert.deepEqual(accountRegion(post('htx.markets', 'Markets'), REGIONS), { region: 'houston', town: null });
});
