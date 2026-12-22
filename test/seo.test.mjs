// What Google reads (lib/seo.js). Until Dec 22 2026 the site was one page titled "Skelly" with no
// robots.txt, sitemap or canonical address, and the GitHub Pages copy looked like a second site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { repoPath } from '../lib/paths.js';
import { SITE, cityPage, homePage, seoCities, sitemap } from '../lib/seo.js';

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

test('a city page opens its city; the home page still picks the nearest', () => {
  assert.ok(cityPage(html, cities[0]).includes(`./?region=${cities[0].id}&view=events`));
  assert.doesNotMatch(homePage(html, cities), /region=/);
});

test('vercel.json serves /<city> after every other address, and robots.txt names the sitemap', () => {
  const { rewrites } = JSON.parse(readFileSync(repoPath('vercel.json'), 'utf8'));
  assert.deepEqual(rewrites.at(-1), { source: '/:city([a-z-]+)', destination: '/:city.html' });
  for (const c of cities) {
    assert.match(c.id, /^[a-z-]+$/, 'the rewrite must match the city');
    assert.ok(!existsSync(repoPath(`web/${c.id}.html`)) && !['data', 'app', 'maps', 'api'].includes(c.id));
  }
  assert.ok(readFileSync(repoPath('public/robots.txt'), 'utf8').includes(`Sitemap: ${SITE}/sitemap.xml`));
});
