// #257: "Near …" named the wrong town (Pflugerville at the Domain): the nearest town *centre*
// isn't the town you're in. Every town in config/regions has real places that must read as it
// (a new town needs at least one here: the last test checks), plus the cases that went wrong.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { nearestTown } from '../lib/near.js';

const REGIONS = Object.fromEntries(readdirSync('config/regions').map((id) => [id, JSON.parse(readFileSync(`config/regions/${id}/region.json`, 'utf8'))]));

// [region, place, [lat, lng], the town it must read as]
const PLACES = [
  ['austin', 'The Domain', [30.4021, -97.7253], 'Austin'], // was Pflugerville (Nov 29)
  ['austin', 'Texas State Capitol', [30.2747, -97.7404], 'Austin'],
  ['austin', 'Zilker Park', [30.2669, -97.7729], 'Austin'],
  ['austin', 'Dell Diamond', [30.5273, -97.6309], 'Round Rock'],
  ['austin', 'H-E-B Center', [30.5306, -97.8215], 'Cedar Park'],
  ['austin', 'Southwestern University', [30.6325, -97.6658], 'Georgetown'],
  ['austin', 'Lake Pflugerville', [30.457, -97.585], 'Pflugerville'],
  ['austin', 'Downtown Pflugerville', [30.4393, -97.6196], 'Pflugerville'],
  ['austin', 'Leander station', [30.5875, -97.856], 'Leander'],
  ['austin', 'Texas State University', [29.8889, -97.9384], 'San Marcos'],
  ['austin', 'Kyle City Hall', [29.9894, -97.8772], 'Kyle'],
  ['austin', 'Downtown Buda', [30.0822, -97.8422], 'Buda'],
  ['austin', 'Lakeway City Hall', [30.3624, -97.9822], 'Lakeway'],
  ['austin', 'Hill Country Galleria', [30.3086, -97.9396], 'Bee Cave'],
  ['austin', 'Downtown Manor', [30.341, -97.557], 'Manor'],
  ['austin', 'Hutto Co-op District', [30.5427, -97.5467], 'Hutto'],
  ['austin', 'Downtown Dripping Springs', [30.1902, -98.0867], 'Dripping Springs'],
  ['dallas', 'Reunion Tower', [32.7755, -96.8089], 'Dallas'],
  ['dallas', 'Deep Ellum', [32.7843, -96.7838], 'Dallas'],
  ['dallas', 'White Rock Lake', [32.8257, -96.7208], 'Dallas'],
  ['dallas', 'Sundance Square', [32.7553, -97.3307], 'Fort Worth'],
  ['dallas', 'Legacy West', [33.0794, -96.827], 'Plano'],
  ['dallas', 'Downtown Plano', [33.0198, -96.6989], 'Plano'],
  ['dallas', 'The Star', [33.11, -96.8285], 'Frisco'],
  ['dallas', 'McKinney square', [33.1976, -96.6153], 'McKinney'],
  ['dallas', 'Allen Premium Outlets', [33.1193, -96.673], 'Allen'],
  ['dallas', 'UT Dallas', [32.9858, -96.7501], 'Richardson'],
  ['dallas', 'Downtown Garland', [32.9132, -96.6389], 'Garland'],
  ['dallas', 'Las Colinas', [32.87, -96.94], 'Irving'],
  ['dallas', 'AT&T Stadium', [32.7473, -97.0945], 'Arlington'],
  ['dallas', 'Grand Prairie City Hall', [32.7459, -96.9978], 'Grand Prairie'],
  ['dallas', 'UNT', [33.2075, -97.1526], 'Denton'],
  ['dallas', 'Old Town Lewisville', [33.0462, -96.9942], 'Lewisville'],
  ['dallas', 'Carrollton City Hall', [32.9756, -96.89], 'Carrollton'],
  ['dallas', 'Main Street Grapevine', [32.9343, -97.0781], 'Grapevine'],
  ['dallas', 'Downtown Mansfield', [32.5632, -97.1417], 'Mansfield'],
  ['dallas', 'Addison Circle', [32.958, -96.829], 'Addison'],
  ['dallas', 'Mesquite City Hall', [32.7668, -96.5992], 'Mesquite'],
  ['houston', 'The Galleria', [29.7395, -95.4638], 'Houston'],
  ['houston', 'Downtown Houston', [29.7604, -95.3698], 'Houston'],
  ['houston', 'NRG Stadium', [29.6847, -95.4107], 'Houston'],
  ['seattle', 'Pike Place Market', [47.6097, -122.3422], 'Seattle'],
  ['seattle', 'Bellevue Square', [47.6159, -122.2034], 'Bellevue'],
  ['seattle', 'Redmond Town Center', [47.6711, -122.1188], 'Redmond'],
  ['seattle', 'Kirkland waterfront', [47.6762, -122.2094], 'Kirkland'],
  ['seattle', 'Downtown Bothell', [47.7623, -122.2054], 'Bothell'],
  ['seattle', 'Shoreline City Hall', [47.7563, -122.3418], 'Shoreline'],
  ['seattle', 'Alderwood Mall', [47.8317, -122.2677], 'Lynnwood'],
  ['seattle', 'Edmonds ferry dock', [47.8131, -122.3858], 'Edmonds'],
  ['seattle', 'Everett Station', [47.9751, -122.1974], 'Everett'],
  ['seattle', 'Chateau Ste. Michelle', [47.7287, -122.1495], 'Woodinville'],
  ['seattle', 'The Landing, Renton', [47.4985, -122.2033], 'Renton'],
  ['seattle', 'Westfield Southcenter', [47.4589, -122.2584], 'Tukwila'],
  ['seattle', 'Burien Town Square', [47.4692, -122.3454], 'Burien'],
  ['seattle', 'Kent Station', [47.3823, -122.2337], 'Kent'],
  ['seattle', 'Auburn Station', [47.3071, -122.2307], 'Auburn'],
  ['seattle', 'The Commons, Federal Way', [47.3135, -122.3133], 'Federal Way'],
  ['seattle', 'Tacoma Dome', [47.2366, -122.4269], 'Tacoma'],
  ['seattle', 'Issaquah Highlands', [47.5432, -122.0168], 'Issaquah'],
  ['seattle', 'Sammamish Commons', [47.6166, -122.0362], 'Sammamish'],
  ['seattle', 'Mercer Island Town Center', [47.5707, -122.2238], 'Mercer Island'],
  ['houston', 'Sugar Land Town Square', [29.5958, -95.615], 'Sugar Land'],
  ['houston', 'Downtown Katy', [29.7858, -95.8245], 'Katy'],
  ['houston', 'The Woodlands Mall', [30.1617, -95.4626], 'The Woodlands'],
  ['houston', 'Pearland Town Center', [29.556, -95.389], 'Pearland'],
  ['houston', 'Pearland City Hall', [29.5636, -95.286], 'Pearland'],
  ['houston', 'Old Town Spring', [30.0799, -95.4172], 'Spring'],
  ['houston', 'Cypress', [29.9691, -95.6972], 'Cypress'],
  ['houston', 'Pasadena City Hall', [29.6911, -95.2091], 'Pasadena'],
  ['houston', 'League City', [29.5075, -95.0949], 'League City'],
  ['houston', 'Downtown Humble', [29.9988, -95.2622], 'Humble'],
  ['houston', 'Missouri City', [29.6186, -95.5377], 'Missouri City'],
  ['houston', 'Baytown', [29.7355, -94.9774], 'Baytown'],
  ['houston', 'Downtown Conroe', [30.3119, -95.4561], 'Conroe'],
  ['houston', 'Friendswood', [29.5294, -95.201], 'Friendswood'],
  ['houston', 'The Strand', [29.3069, -94.7929], 'Galveston'],
];

test('real places read as the town they are in', () => {
  const wrong = PLACES.map(([r, place, at, want]) => [place, nearestTown(REGIONS[r].towns, at)?.name, want]).filter(([, got, want]) => got !== want);
  assert.deepEqual(wrong, []);
});

test('every town in config/regions has a real place above (add one with a new town)', () => {
  const missing = Object.entries(REGIONS).flatMap(([id, r]) => (r.towns ?? []).map((t) => `${id}: ${t.name}`))
    .filter((k) => !PLACES.some(([r, , , t]) => `${r}: ${t}` === k));
  assert.deepEqual(missing, []);
});
