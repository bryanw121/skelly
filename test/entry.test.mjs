// The page's entry (web/main.ts) is type-checked, and stays a place where parts are connected (#191).
// Until Dec 19 2026 it was web/app.js, which nothing checked: a helper moved out while something still
// called it built fine and broke only when that line ran.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { loadRegions } from '../lib/regions.js';

const web = new URL('../web/', import.meta.url);
const read = (f) => readFileSync(new URL(f, web), 'utf8');

test('the page starts from type-checked code, and no file opts out of the checks', () => {
  assert.deepEqual([...read('index.html').matchAll(/<script type="module" src="([^"]+)"/g)].map((m) => m[1]), ['main.ts']);
  assert.match(readFileSync(new URL('../package.json', import.meta.url), 'utf8'), /"typecheck": "tsc/);
  assert.match(readFileSync(new URL('../.github/workflows/test.yml', import.meta.url), 'utf8'), /npm run typecheck/, 'CI runs it on every PR');
  const off = readdirSync(web, { recursive: true }).filter((f) => /\.tsx?$/.test(f) && /@ts-(nocheck|ignore|expect-error)/.test(read(f.replaceAll('\\', '/'))));
  assert.deepEqual(off, []);
});

// The plain .js files left. They only go: new code is TypeScript. Remove a name when its file moves.
const OLD_JS = ['calendar', 'day-grid', 'events-ui', 'fold', 'home', 'link-filters', 'live-update', 'location-rules', 'native-app', 'pages', 'rail', 'resume-view', 'saved', 'search', 'sources', 'sport-days', 'usage-page', 'usage', 'when'];
test('no new plain JavaScript in web/: it isn\'t type-checked', () => {
  assert.deepEqual(readdirSync(web, { recursive: true }).filter((f) => f.endsWith('.js')).sort(), OLD_JS.map((n) => `${n}.js`).sort());
});

test('the entry only connects parts: no drawing, no loading, no markup in it', () => {
  const src = read('main.ts');
  assert.doesNotMatch(src, /innerHTML|createElement|\bfetch\(/);
  assert.deepEqual(src.match(/^\s*(export )?(async )?function \w+/gm) ?? [], [], 'give it its own file, with a test');
  assert.ok(src.split('\n').length <= 200, 'main.ts is growing: move what it decides into a part');
});

test('the page never falls back to one covered city or its time zone', () => {
  const regions = loadRegions().map((r) => r.info), quoted = new RegExp(`['"](${[...new Set(regions.flatMap((r) => [r.id, r.timezone]))].join('|')})['"]`);
  assert.match("data.region?.id ?? 'austin'", quoted);
  // How feeds from before cities are read (the first feed was one city's). Only goes down.
  const OLD_FEEDS = ['events-data.ts', 'events-ui.js', 'sources.js'];
  const code = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  const named = readdirSync(web, { recursive: true }).map((f) => f.replaceAll('\\', '/')).filter((f) => /\.(js|tsx?)$/.test(f) && quoted.test(code(read(f)))).sort();
  assert.deepEqual(named, OLD_FEEDS);
});
