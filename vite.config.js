// The site's build: page source in web/, static files (data/, maps/, vendor/) in public/, copied
// as they are; the result in dist/, which GitHub Pages and Vercel publish. Relative asset paths
// (base './') so the same build works at skellyevents.com/ and at github.io/skelly/.
// `npm run dev` also answers /api/* with the same handlers Vercel runs (as server.js does).
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { fileURLToPath } from 'node:url';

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
 *  app.js; the website's build never mentions it, so the site's first load stays inside
 *  web/perf-budget.json (test/app-build.test.mjs checks both). */
const appOnly = (mode) => ({
  name: 'skelly-app-only',
  transformIndexHtml: {
    order: 'pre',
    handler: (html) => mode !== 'app' ? html
      : html.replace('<script type="module" src="app.js">', '<script type="module" src="native-app.js"></script>\n<script type="module" src="app.js">'),
  },
});

export default defineConfig(({ mode }) => ({
  root: 'web',
  publicDir: '../public',
  base: './',
  plugins: [preact(), api(), appOnly(mode)],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    target: 'es2022', // app.js waits for the data at the top level
    rollupOptions: { input: { index: web('index.html'), sources: web('sources.html'), usage: web('usage.html'), privacy: web('privacy.html'), support: web('support.html') } },
  },
}));
