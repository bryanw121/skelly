// skellyevents.com/<city> (vercel.json): the city's built page with its next events in the HTML
// (lib/city-page.js says why, and what may be in it). Vercel's edge keeps each answer half an hour.
import { readFile } from 'node:fs/promises';
import { repoPath } from '../lib/paths.js';
import { OTHER_PAGES } from '../lib/seo.js';
import { loadRegions } from '../lib/regions.js';
import { nextEvents, withEvents } from '../lib/city-page.js';
import { createReserve, vercelStore } from '../lib/reserve.js';

const FRESH = 'public, max-age=0, s-maxage=1800, stale-while-revalidate=1800', SOON = 'public, max-age=0, s-maxage=300';

export function createHandler({ reserve, now = () => new Date(), regions = null, page = (id) => readFile(repoPath(`dist/${id}.html`), 'utf8'), log = console.warn } = {}) {
  let cities = regions;
  return async function handler(req, res) {
    const id = new URL(req.url, 'http://local').searchParams.get('city') ?? '';
    const send = (status, body = '') => { res.statusCode = status; res.end(req.method === 'HEAD' ? '' : body); };
    const go = (status, to) => { res.setHeader('location', to); res.setHeader('cache-control', SOON); send(status); };
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('allow', 'GET, HEAD'); return send(405); }
    // /sources, /support and /privacy: each page has one address.
    if (OTHER_PAGES.includes(`${id}.html`)) return go(308, `/${id}.html`);
    const city = (cities ??= loadRegions().map((r) => r.info)).find((c) => c.id === id);
    if (!city) { res.setHeader('content-type', 'text/plain; charset=utf-8'); return send(404, 'Not found'); }
    let html;
    try { html = await page(id); } catch (e) { log(`city: ${id} has no page: ${e?.message ?? e}`); return go(302, `/?region=${id}&view=events`); }
    let events = [];
    try {
      const at = now(), copy = await reserve.read(id, at.getTime());
      events = nextEvents(copy?.parts?.events?.rows, { now: at, timeZone: city.timezone ?? city.timeZone });
      html = withEvents(html, events, id);
    } catch (e) { log(`city: ${id} without its events: ${e?.message ?? e}`); events = []; }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.setHeader('cache-control', events.length ? FRESH : SOON);
    send(200, html);
  };
}

export default createHandler({ reserve: createReserve({ open: () => vercelStore() }) });
