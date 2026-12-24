// What Google reads (lib/seo.js). Until Dec 22 2026 the site was one page titled "Skelly" with no
// robots.txt, sitemap or canonical address, and the GitHub Pages copy looked like a second site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { repoPath } from '../lib/paths.js';
import { OTHER_PAGES, SITE, checkCityPages, checkSearch, cityPage, homePage, otherPage, seoCities, sitemap } from '../lib/seo.js';

const html = readFileSync(repoPath('web/index.html'), 'utf8');
const cities = seoCities();
const canonical = (h) => [...h.matchAll(/<link rel="canonical" href="([^"]+)"/g)].map((m) => m[1]);

test('every city in config/regions has a page of its own in the sitemap', () => {
  const folders = readdirSync(repoPath('config/regions'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  assert.deepEqual(cities.map((c) => c.id).sort(), folders);
  const map = sitemap(cities);
  for (const c of cities) assert.ok(map.includes(`<loc>${SITE}/${c.id}</loc>`), c.id);
  assert.ok(!map.includes('usage'), 'the Usage page is private');
});

test('each page has one title, one description and one address, its own', () => {
  const pages = [['/', homePage(html, cities)], ...cities.map((c) => [`/${c.id}`, cityPage(html, c)])];
  for (const [path, page] of pages) {
    assert.deepEqual(canonical(page), [`${SITE}${path}`]);
    assert.equal(page.match(/<title>/g).length, 1);
    assert.equal(page.match(/<meta name="description"/g).length, 1);
  }
  assert.equal(new Set(pages.map(([, p]) => /<title>([^<]*)/.exec(p)[1])).size, pages.length);
});

test('every page links to every city, and Sources, Support and Privacy name their one address', () => {
  for (const page of [homePage(html, cities), cityPage(html, cities[0], cities)]) for (const c of cities) assert.ok(page.includes(`<a href="/${c.id}">`), c.id);
  for (const f of OTHER_PAGES) assert.deepEqual(canonical(otherPage(readFileSync(repoPath(`web/${f}`), 'utf8'), f)), [`${SITE}/${f}`]);
});

test('a city page opens its city; the home page still picks the nearest', () => {
  assert.ok(cityPage(html, cities[0]).includes(`./?region=${cities[0].id}&view=events`));
  assert.doesNotMatch(homePage(html, cities), /region=/);
});

test('vercel.json serves /<city> after every other address, and robots.txt names the sitemap', () => {
  const { rewrites } = JSON.parse(readFileSync(repoPath('vercel.json'), 'utf8'));
  assert.deepEqual(rewrites.at(-1), { source: '/:city([a-z-]+)', destination: '/api/city?city=:city' });
  for (const c of cities) {
    assert.match(c.id, /^[a-z-]+$/, 'the rewrite must match the city');
    assert.ok(!existsSync(repoPath(`web/${c.id}.html`)) && !['data', 'app', 'maps', 'api'].includes(c.id));
  }
  assert.ok(readFileSync(repoPath('public/robots.txt'), 'utf8').includes(`Sitemap: ${SITE}/sitemap.xml`));
});

test('checkSearch: fails when the named address redirects, or a page is missing', async () => {
  const site = (at, body) => ({ fetch: async (u) => { const r = new Response(body(new URL(u).pathname)); Object.defineProperty(r, 'url', { value: at + new URL(u).pathname }); return r; } });
  const pages = (p) => (p === '/' ? homePage(html, cities) : sitemap(cities));
  assert.equal((await checkSearch('https://skellyevents.com', site(SITE, pages))).ok, true);
  const moved = await checkSearch('https://skellyevents.com', site('https://skellyevents.com', pages));
  assert.equal(moved.ok, false);
  assert.match(moved.detail, /answers at https:\/\/skellyevents\.com/);
  assert.equal((await checkSearch(SITE, site(SITE, () => 'nope'))).ok, false);
});

test('checkCityPages: fails when a city answers without events, without links, or not at all', async () => {
  const two = [{ id: 'austin' }, { id: 'dallas' }], good = '<div data-served></div><a href="/austin"></a><a href="/dallas"></a>';
  const site = (dallas, status = 200) => ({ fetch: async (u) => (u.endsWith('/dallas') ? new Response(dallas, { status }) : new Response(good)) });
  assert.equal((await checkCityPages('https://x.test', two, site(good))).ok, true);
  for (const [body, status, why] of [['<p>Loading</p>', 200, /no events/], ['<div data-served></div>', 200, /no links/], ['', 404, /404/]]) assert.match((await checkCityPages('https://x.test', two, site(body, status))).detail, why);
});
