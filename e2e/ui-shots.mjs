// The phone and computer screenshots every UI pull request gets (#259, ui-shots.yml): Events,
// Sports (Open play, Court bookings, Leagues, and scrolled), Map and Saved, light and dark, on the real
// published data, so the review looks at what people will see. Also measures what the Nov 29
// feedback was about and prints a table (docs/ui-checklist.md has the rest of the list).
//
//   npx vite build, then the published data into dist/data and a maps.json (ui-shots.yml)
//   node e2e/ui-shots.mjs [dist dir] [out dir]           (defaults: dist, ui-shots)
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { chromium } from 'playwright';
import { OFFLINE } from './offline.mjs';

const DIST = process.argv[2] ?? 'dist', OUT = process.argv[3] ?? 'ui-shots';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  let file = join(DIST, path);
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!existsSync(file)) { res.statusCode = 404; return res.end(); }
  res.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream');
  res.end(readFileSync(file));
}).listen(0);
const base = `http://localhost:${server.address().port}`;

const VIEWS = [
  ['events', '/?view=events'],
  ['sports-openplay', '/?view=openplay'],
  ['sports-courts', '/?view=booking'],
  ['sports-leagues', '/?view=leagues'],
  ['sports-scrolled', '/?view=openplay', async (p) => { await p.evaluate(() => scrollTo(0, 400)); await p.waitForTimeout(300); await p.evaluate(() => scrollTo(0, 900)); }],
  ['map', '/?view=openplay&layout=map'],
  ['saved', '/?view=saved'],
  ['been', '/?view=saved&show=been'],
];
const SIZES = [['phone', { width: 375, height: 812 }, true], ['computer', { width: 1280, height: 800 }, false]];

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: [...OFFLINE] });
const rows = [], errors = [];
for (const scheme of ['light', 'dark']) {
  for (const [size, viewport, phone] of SIZES) {
    const ctx = await browser.newContext({ viewport, colorScheme: scheme, isMobile: phone, hasTouch: phone, timezoneId: 'America/Chicago', locale: 'en-US' });
    await ctx.addInitScript(() => { try { localStorage.setItem('skelly.tabsSeen', '1'); localStorage.setItem('skelly.usage', 'off'); } catch {} window.__lt = []; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push(Math.round(e.duration)); }).observe({ type: 'longtask', buffered: true }); } catch {} });
    for (const [name, url, act] of VIEWS) {
      const p = await ctx.newPage();
      p.on('pageerror', (e) => errors.push(`${name} ${size} ${scheme}: ${e.message}`));
      await p.route(/^(?!http:\/\/localhost)/, (r) => r.abort()); // the data is served from dist/data
      await p.goto(base + url);
      await p.waitForTimeout(2500);
      if (act) await act(p);
      await p.waitForTimeout(400);
      const file = `${name}-${size}-${scheme}.png`;
      await p.screenshot({ path: join(OUT, file) });
      if (scheme === 'light') {
        const m = await p.evaluate(() => {
          const h = document.querySelector('header')?.getBoundingClientRect().height ?? 0, bar = document.getElementById('tabBar');
          const barH = bar && getComputedStyle(bar).display !== 'none' ? bar.getBoundingClientRect().height : 0; // fixed: no offsetParent
          const loading = [...document.querySelectorAll('.loading')].filter((e) => e.offsetParent).length;
          return { controls: Math.round((100 * (h + barH)) / innerHeight), loading, sideways: document.documentElement.scrollWidth > innerWidth + 1, freeze: Math.max(0, ...(window.__lt ?? [])) };
        });
        rows.push([name, size, `${m.controls}%`, m.loading ? `**${m.loading}**` : '0', m.sideways ? '**yes**' : 'no', `${m.freeze} ms`, file]);
      }
      await p.close();
    }
    await ctx.close();
  }
}
await browser.close();
server.close();
const md = ['| Screen | Size | Controls (header + bar) | Loading lines left | Scrolls sideways | Longest freeze | Shot |', '|---|---|---:|---:|---|---:|---|',
  ...rows.map((r) => `| ${r.join(' | ')} |`), '', errors.length ? `**Page errors:**\n${errors.map((e) => `- ${e}`).join('\n')}` : 'No page errors.',
  '', 'All screenshots (light and dark) are in the **ui-shots** artifact. Review them against docs/ui-checklist.md.'].join('\n');
writeFileSync(join(OUT, 'summary.md'), md + '\n');
console.log(md);
if (errors.length) process.exitCode = 1;
