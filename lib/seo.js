// What Google reads of the site: titles, descriptions, one address per page, a page per city
// (skellyevents.com/<city>) and the sitemap. Built from config/regions by vite.config.js, so a new
// city gets its page by being added there. The pages carry no events: data leaves only through /v1.
// test/seo.test.mjs.
import { readFileSync, readdirSync } from 'node:fs';
import { repoPath } from './paths.js';

// With www: the short address redirects there, and Google ignores a canonical that redirects.
export const SITE = 'https://www.skellyevents.com';
/** Pages besides the home page and the cities. The Usage page stays out (it says noindex). */
export const OTHER_PAGES = ['sources.html', 'support.html', 'privacy.html'];

/** The covered cities: { id, name }, the name without its state. */
export function seoCities(dir = repoPath('config/regions')) {
  return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory())
    .map((d) => JSON.parse(readFileSync(`${dir}/${d.name}/region.json`, 'utf8')))
    .map((r) => ({ id: r.id, name: r.name.split(',')[0] })).sort((a, b) => a.name.localeCompare(b.name));
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const list = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

// No og: tags: link previews fall back to these, and the home page is at its size budget (web/perf-budget.json).
function withTags(html, { title, description, path }) {
  const tags = [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description)}">`,
    `<link rel="canonical" href="${SITE}${path}">`,
  ].join('\n');
  const bare = html.replace(/<meta name="description"[^>]*>\s*/, '');
  if (!/<title>[^<]*<\/title>/.test(bare)) throw new Error('index.html has no <title> to replace');
  return bare.replace(/<title>[^<]*<\/title>/, () => tags);
}

export const homePage = (html, cities) => withTags(html, {
  title: `Skelly: events and open play in ${list(cities.map((c) => c.name))}`,
  description: `What's on near you in ${list(cities.map((c) => c.name))}: pop-ups, night markets and seasonal events, plus volleyball, pickleball and ice skating.`,
  path: '/',
});

/** The same page, opened on this city's events. The address becomes the usual one, so a link shared after picking another city doesn't say this one. */
export function cityPage(html, { id, name }) {
  const page = withTags(html, {
    title: `${name} events, pop-ups and open play this week | Skelly`,
    description: `Things to do in ${name}: pop-ups, night markets, farmers markets and seasonal events, plus volleyball and pickleball open play, courts and leagues.`,
    path: `/${id}`,
  });
  const open = `<script>new URLSearchParams(location.search).has('region')||history.replaceState(null,'','./?region=${id}&view=events')</script>`;
  return page.replace('</title>', () => `</title>\n${open}`);
}

export const sitemap = (cities) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${['', ...cities.map((c) => c.id), ...OTHER_PAGES].map((p) => `<url><loc>${SITE}/${p}</loc></url>`).join('\n')}
</urlset>
`;

/**
 * On the live site (scripts/live-gate-check.mjs): the address Google is told is the one that answers.
 * Dec 22 2026: the canonicals and the sitemap named skellyevents.com, which redirects to www.
 */
export async function checkSearch(base, { fetch: f = globalThis.fetch } = {}) {
  const headers = { 'user-agent': 'skelly-live-gate-check' };
  const [home, map] = await Promise.all(['/', '/sitemap.xml'].map(async (p) => { const r = await f(`${base}${p}`, { headers }); return { url: r.url, status: r.status, text: await r.text() }; }));
  const named = [/<link rel="canonical" href="([^"]+)"/.exec(home.text)?.[1], ...[...map.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])];
  const at = home.url ? new URL(home.url).origin : base;
  const wrong = named.length < 2 || !named[0] ? `no canonical or no sitemap (status ${home.status}, ${map.status})` : named.find((u) => new URL(u).origin !== at);
  return { name: 'Google is told the address the site answers at', ok: !wrong, detail: wrong ? `${wrong}; the site answers at ${at}` : `${named.length - 1} pages at ${at}` };
}
