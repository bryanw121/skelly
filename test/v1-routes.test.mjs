// vteam's import called https://skellyevents.com/v1/ (with the slash) for the city list and got a
// 404 (Dec 7 2026), so its first run on the API failed. Every spelling of the API's paths must
// reach the function: /v1, /v1/, /v1/<route>.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const rewrites = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')).rewrites;
const toApi = (path) => rewrites.some((r) => {
  // As path-to-regexp reads them: "/:x*" is zero or more whole segments, so "/v1/:route*" does
  // not match "/v1/" (that is what 404'd).
  const re = new RegExp(`^${r.source.replace(/\/:\w+\*/g, '(?:/[^/]+)*').replace(/:\w+/g, '[^/]+')}$`);
  return re.test(path) && r.destination.startsWith('/api/v1');
});

test('/v1, /v1/ and /v1/<route> all reach the API', () => {
  for (const p of ['/v1', '/v1/', '/v1/event-index', '/v1/sessions', '/v1/programs', '/v1/cities', '/v1/places', '/v1/sources', '/v1/courts', '/v1/token']) assert.ok(toApi(p), `${p} reaches /api/v1`);
});
