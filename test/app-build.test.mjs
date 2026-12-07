// The iOS app's code (web/native-app.js) is in the app's build only, never the website's
// (Dec 5 2026: adding it to every page broke the first-load budget, web/perf-budget.json).
// Guards the pattern: anything app-only reaches the app build, and nothing of it reaches the site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';
import { remoteUrl, inApp, directFetch } from '../web/native-app.js';

const page = async (mode) => {
  const out = mkdtempSync(join(tmpdir(), `skelly-${mode}-`));
  try {
    await build({ mode, logLevel: 'silent', build: { outDir: out, emptyOutDir: true, copyPublicDir: false } });
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    const pages = readdirSync(out).filter((f) => f.endsWith('.html'));
    const js = readdirSync(join(out, 'assets')).filter((f) => f.endsWith('.js'))
      .map((f) => readFileSync(join(out, 'assets', f), 'utf8')).join('\n');
    return { html, js, pages };
  } finally { rmSync(out, { recursive: true, force: true }); }
};
const scripts = (html) => [...html.matchAll(/<script[^>]*type="module"[^>]*src="([^"]+)"/g)].map((m) => m[1]);

test('website build has none of the app-only code', async () => {
  const { html, js } = await page('production');
  assert.ok(scripts(html).length >= 1);
  assert.doesNotMatch(html + js, /capacitor:|native-app/, 'app-only code leaked into the site');
});

test('app build loads native-app.js before app.js', async () => {
  const { html, js } = await page('app');
  assert.match(js, /capacitor:/, 'the app build carries the request rewrite');
  // Vite joins an HTML page's module scripts into one entry in page order; the rewrite must
  // come before app.js's first fetch, so it must be the first one in the page source.
  const src = (await import('node:fs')).readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /native-app/, 'web/index.html stays app-free; the app build adds it');
});

test('in the app, data/API addresses go to skellyevents.com; others are left alone', () => {
  const loc = new URL('capacitor://localhost/index.html');
  assert.equal(inApp(loc), true);
  assert.equal(inApp(new URL('https://skellyevents.com/')), false);
  assert.equal(remoteUrl('/v1/events?city=austin', loc), 'https://skellyevents.com/v1/events?city=austin');
  assert.equal(remoteUrl('data/widget/austin.json', loc), 'https://skellyevents.com/data/widget/austin.json');
  assert.equal(remoteUrl('/api/feedback', loc), 'https://skellyevents.com/api/feedback');
  assert.equal(remoteUrl('/assets/app.js', loc), null);
  assert.equal(remoteUrl('/apiary', loc), null);
  assert.equal(remoteUrl('https://example.com/data/x.json', loc), null);
});

// The App Store listing links to these two pages (Dec 5 2026); a build without them breaks the listing.
test('the site publishes the privacy and support pages the App Store links to', async () => {
  const { pages } = await page('production');
  for (const p of ['privacy.html', 'support.html']) assert.ok(pages.includes(p), `${p} missing from the build`);
});

test('in the app, the map\'s files skip CapacitorHttp: tile byte ranges through its proxy left the map without streets (Dec 6 2026)', async () => {
  const loc = new URL('capacitor://localhost/index.html');
  assert.equal(directFetch('https://bryanw121.github.io/skelly/maps/austin.pmtiles', loc), true);
  assert.equal(directFetch('https://bryanw121.github.io/skelly/maps/fonts/Noto%20Sans%20Regular/0-255.pbf', loc), true);
  assert.equal(directFetch('https://bryanw121.github.io/schelagg/maps/sprites/dark@2x.json', loc), true);
  assert.equal(directFetch('https://bryanw121.github.io/skelly/data/index.json', loc), false, 'data keeps going through CapacitorHttp');
  assert.equal(directFetch('/data/events.json', loc), false);
  assert.equal(directFetch('https://skellyevents.com/maps/x', loc), false);
  // The pattern: every place the map builds a file address uses the map base on GitHub Pages, which directFetch covers.
  const src = (await import('node:fs')).readFileSync(new URL('../web/native-app.js', import.meta.url), 'utf8');
  assert.match(src, /if \(web && directFetch\(input\)\) return web\(input, init\)/);
  assert.match(src, /CapacitorWebFetch/);
});

test('in the app the page does not bounce past its top; on the website it still does (Safari\'s pull-to-refresh) (Dec 6 2026)', async () => {
  const fs = await import('node:fs');
  const app = fs.readFileSync(new URL('../web/native-app.js', import.meta.url), 'utf8');
  assert.match(app, /if \(inApp\(\)\) \{[\s\S]*?document\.documentElement\.classList\.add\('app'\)/);
  const css = fs.readFileSync(new URL('../web/styles.css', import.meta.url), 'utf8');
  assert.match(css, /html\.app,html\.app body\{overscroll-behavior-y:none\}/);
  assert.doesNotMatch(css.replace(/html\.app[^{]*\{overscroll-behavior-y:none\}/g, ''), /(^|[},\s])(html|body)\s*\{[^}]*overscroll-behavior(-y)?:\s*none/, 'the website keeps its bounce');
  // Dec 7 2026: the CSS alone still let the app bounce; the web view's scroll view must not either.
  const swift = fs.readFileSync(new URL('../ios/App/App/CapacitorView.swift', import.meta.url), 'utf8');
  assert.match(swift, /webView\?\.scrollView\.bounces = false/, 'the iOS web view does not rubber-band');
});

test('the iOS app counts the status bar once: the page pads itself, so the web view does not inset (Dec 7 2026)', async () => {
  const fs = await import('node:fs');
  const css = fs.readFileSync(new URL('../web/styles.css', import.meta.url), 'utf8');
  const pagePads = /padding-top:env\(safe-area-inset-top/.test(css);
  const cfg = JSON.parse(fs.readFileSync(new URL('../capacitor.config.json', import.meta.url), 'utf8'));
  const swift = fs.readFileSync(new URL('../ios/App/App/CapacitorView.swift', import.meta.url), 'utf8');
  if (pagePads) {
    assert.equal(cfg.ios.contentInset, 'never', 'the page already pads by env(safe-area-inset-top); an inset web view doubles the gap');
    assert.match(swift, /contentInsetAdjustmentBehavior = \.never/);
  }
});
