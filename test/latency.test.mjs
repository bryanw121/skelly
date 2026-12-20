// Guards from the latency audit (Dec 7 2026): what made the map slow, and why the iPhone app
// reported nothing to measure it with.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reportingOn } from '../web/usage.js';

const view = readFileSync('web/map/view.ts', 'utf8');

test('the map scripts download side by side, still run in order', () => {
  const loader = view.slice(view.indexOf('function loadLibs()'), view.indexOf('return libs;'));
  assert.doesNotMatch(loader, /\.then\(\(\) => add\(/, 'a script loaded after another one: three downloads in a row before the first tile');
  assert.match(loader, /async: false/, 'without async = false, side-by-side scripts could run out of order');
  assert.match(view, /MAP_SCRIPTS = \['vendor\/map\/maplibre-gl\.js', 'vendor\/map\/pmtiles\.js', 'vendor\/map\/basemaps\.js'\]/);
});

test('label fonts are asked for before the map is created, not after its first tiles', () => {
  const at = (s) => { const i = view.indexOf(s); assert.ok(i >= 0, s); return i; };
  assert.ok(at('glyphUrls(base, layers(') < at('view = new gl.Map('));
});

test('glyphUrls: the first range of each font the labels use, once each', async () => {
  const { glyphUrls } = await import('../web/map/glyphs.ts');
  const urls = glyphUrls('https://x/maps/', [{ layout: { 'text-font': ['Noto Sans Regular'] } }, { layout: { 'text-font': ['Noto Sans Regular'] } }, { layout: { 'text-font': ['Noto Sans Medium'] } }, {}]);
  assert.deepEqual(urls, ['https://x/maps/fonts/Noto%20Sans%20Regular/0-255.pbf', 'https://x/maps/fonts/Noto%20Sans%20Medium/0-255.pbf']);
});

test('the iPhone app warms the map scripts; a link that opens on the map starts them at once', () => {
  const tab = readFileSync('web/map-tab.ts', 'utf8'), preload = tab.slice(tab.indexOf('function preload()'), tab.indexOf('function preload()') + 800);
  assert.match(preload, /bundledLibs\(\)/, 'in the app the scripts are bundled: warm them whatever the screen size');
  assert.match(tab, /get\('layout'\) === 'map'\) void load\(\)\.then\(\(m\) => m\?\.warm\(\)\)/);
  assert.doesNotMatch(tab, /^import \{[^}]*\} from '\.\/map\/view'/m, 'the map\'s code is not part of a list\'s first load (#330)');
});

test('usage reporting is on in the iPhone app as well as on skellyevents.com', () => {
  const base = { webdriver: false, pref: null, owner: null };
  assert.equal(reportingOn({ ...base, protocol: 'capacitor:', hostname: 'localhost' }), true, 'the app counted nothing before Dec 7 2026');
  assert.equal(reportingOn({ ...base, protocol: 'https:', hostname: 'skellyevents.com' }), true);
  assert.equal(reportingOn({ ...base, protocol: 'https:', hostname: 'bryanw121.github.io' }), false, 'Pages has no /api/hit');
  assert.equal(reportingOn({ ...base, protocol: 'file:', hostname: '' }), false);
  assert.equal(reportingOn({ ...base, protocol: 'http:', hostname: 'localhost' }), false);
  assert.equal(reportingOn({ ...base, protocol: 'capacitor:', hostname: 'localhost', webdriver: true }), false, 'tests stay out of the stats');
  assert.equal(reportingOn({ ...base, protocol: 'https:', hostname: 'skellyevents.com', owner: '1' }), false, "the owner's devices aren't counted");
});
