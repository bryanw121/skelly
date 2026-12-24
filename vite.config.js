// The site's build: page source in web/, static files (data/, maps/, vendor/) in public/, copied
// as they are; the result in dist/, which GitHub Pages and Vercel publish. Relative asset paths
// (base './') so the same build works at skellyevents.com/ and at github.io/skelly/.
// `npm run dev` also answers /api/* with the same handlers Vercel runs (as server.js does).
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { fileURLToPath } from 'node:url';
import { rmSync } from 'node:fs';
import { OTHER_PAGES, cityPage, homePage, otherPage, seoCities, sitemap } from './lib/seo.js';
import { join } from 'node:path';

const web = (f) => fileURLToPath(new URL(`./web/${f}`, import.meta.url));

/** /api/<name> → api/<name>.js's default handler, in the dev server only. */
const api = () => ({
  name: 'skelly-api',
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      const name = /^\/api\/([a-z-]+)(?:\?|$)/.exec(req.url ?? '')?.[1];
      if (!name) return next();
      try {
        const mod = await import(fileURLToPath(new URL(`./api/${name}.js`, import.meta.url)));
        await mod.default(req, res);
      } catch (e) { if (e.code === 'ERR_MODULE_NOT_FOUND') return next(); res.statusCode = 500; res.end(JSON.stringify({ error: e.message })); }
    });
  },
});

/** The iOS app's build (`vite build --mode app`, npm run build:app) loads web/native-app.js before
 *  main.ts; the website's build never mentions it, so the site's first load stays inside
 *  web/perf-budget.json (test/app-build.test.mjs checks both). */
/** Folders of public/ the app's build leaves out (it fetches them from the site). */
export const APP_LEAVES_OUT = ['data', 'maps'];

const appOnly = (mode) => ({
  name: 'skelly-app-only',
  // The app fetches /data and /maps from skellyevents.com (web/native-app.js), so its build carries
  // no copy: data leaves only through the gate, and an over-the-air update zip is code alone.
  writeBundle(options) {
    if (mode !== 'app' || !options.dir) return;
    for (const d of APP_LEAVES_OUT) rmSync(join(options.dir, d), { recursive: true, force: true });
  },
  transformIndexHtml: {
    order: 'pre',
    handler: (html) => mode !== 'app' ? html
      : html.replace('<script type="module" src="main.ts">', '<script type="module" src="native-app.js"></script>\n<script type="module" src="main.ts">'),
  },
});

/** The notes in web/*.html are for whoever edits them: pages go out without (1.4 KB of the first load, web/perf-budget.json). */
const noNotes = { name: 'skelly-no-notes', transformIndexHtml: { order: 'post', handler: (html) => html.replace(/\s*<!--[^]*?-->/g, '') } };

/** What Google reads (lib/seo.js): the home page's tags, a page per city in config/regions, and sitemap.xml. The app's build has none of it. */
const search = (mode) => ({
  name: 'skelly-search',
  enforce: 'post',
  generateBundle(_, bundle) {
    if (mode === 'app') return;
    const index = bundle['index.html'], cities = seoCities();
    const html = String(index.source);
    for (const c of cities) this.emitFile({ type: 'asset', fileName: `${c.id}.html`, source: cityPage(html, c, cities) });
    for (const f of OTHER_PAGES) bundle[f].source = otherPage(String(bundle[f].source), f);
    index.source = homePage(html, cities);
    this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap(cities) });
  },
});

export default defineConfig(({ mode }) => ({
  root: 'web',
  publicDir: '../public',
  base: './',
  plugins: [preact(), api(), appOnly(mode), noNotes, search(mode)],
  // Which build a bundle is (web/live-update.js compares it with skellyevents.com/app/update.json).
  define: { __APP_BUILD__: JSON.stringify((process.env.APP_BUILD || 'dev').slice(0, 12)) },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    target: 'es2022', // main.ts waits for the data at the top level
    rollupOptions: { input: { index: web('index.html'), sources: web('sources.html'), usage: web('usage.html'), privacy: web('privacy.html'), support: web('support.html') } },
  },
}));
