// The live check of /v1 (scripts/live-gate-check.mjs, every 6 hours and after deploys): the gate
// answers, hands visitor tokens only to the site, serves a city with a token, never lets the CDN
// cache an answer, and makes a script without a token wait. Pure apart from the injected fetch.

/** Run every check against `base` (https://skellyevents.com). [{ name, ok, detail }]. */
export async function checkGate(base, { fetch: f = globalThis.fetch, burst = 11 } = {}) {
  const out = [];
  const add = (name, ok, detail = '') => out.push({ name, ok: !!ok, detail });
  const get = async (path, headers = {}) => {
    const r = await f(`${base}${path}`, { headers: { 'user-agent': 'skelly-live-gate-check', ...headers } });
    let body = null;
    try { body = await r.json(); } catch { /* not JSON */ }
    return { status: r.status, headers: r.headers, body };
  };
  const index = await get('/v1');
  add('GET /v1 lists cities', index.status === 200 && Array.isArray(index.body?.cities) && index.body.cities.length > 0, `status ${index.status}`);
  const city = index.body?.cities?.[0] ?? 'austin';
  const tok = await get('/v1/token', { origin: base });
  add('the site gets a visitor token', tok.status === 200 && /^v1\./.test(tok.body?.token ?? ''), `status ${tok.status}${tok.body?.error ? `: ${tok.body.error}` : ''}`);
  const other = await get('/v1/token', { origin: 'https://copycat.example' });
  add('other sites get no token', other.status === 403, `status ${other.status}`);
  const ev = await get(`/v1/events?city=${city}&limit=5`, { 'x-skelly-visitor': tok.body?.token ?? '' });
  add(`events for ${city} with a token`, ev.status === 200 && Array.isArray(ev.body?.data), `status ${ev.status}${ev.body?.error ? `: ${ev.body.error}` : ''}`);
  add('answers are never cached by the CDN', /no-store/.test(ev.headers.get?.('cache-control') ?? ''), ev.headers.get?.('cache-control') ?? 'no header');
  let waited = null;
  for (let i = 0; i < burst && !waited; i++) {
    const r = await get(`/v1/events?city=${city}&limit=1`);
    if (r.status === 429) waited = r;
  }
  add('a script without a token is made to wait', waited && Number(waited.headers.get?.('retry-after')) > 0, waited ? `429 after the limit, retry-after ${waited.headers.get('retry-after')}` : `no 429 in ${burst} calls`);
  return out;
}
