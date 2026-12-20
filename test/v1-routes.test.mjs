// vteam's import called https://skellyevents.com/v1/ (with the slash) for the city list and got a
// 404 (Dec 7 2026), so its first run on the API failed. Every spelling of the API's paths must
// reach the function: /v1, /v1/, /v1/<route>.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const rewrites = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')).rewrites;
/** Where a path goes: the first rewrite that takes it, as on Vercel. */
const goesTo = (path) => {
  for (const r of rewrites) {
    // As path-to-regexp reads them: "/:x*" is zero or more whole segments, so "/v1/:route*" does
    // not match "/v1/" (that is what 404'd); ":x(...)" is what the brackets say.
    const names = [], re = r.source.replace(/\/:(\w+)(\*|\([^)]*\))?/g, (_, name, how) => { names.push(name); return how === '*' ? '(?:/((?:[^/]+/)*[^/]+))?' : `/${how ?? '([^/]+)'}`; });
    const m = new RegExp(`^${re}$`).exec(path);
    if (m) return names.reduce((to, name, i) => to.replace(new RegExp(`:${name}\\*?`), m[i + 1] ?? ''), r.destination);
  }
  return null;
};
const toApi = (path) => !!goesTo(path)?.startsWith('/api/v1');

test('/v1, /v1/ and /v1/<route> all reach the API', () => {
  for (const p of ['/v1', '/v1/', '/v1/event-index', '/v1/sessions', '/v1/programs', '/v1/cities', '/v1/places', '/v1/sources', '/v1/courts', '/v1/token']) assert.ok(toApi(p), `${p} reaches /api/v1`);
});

// #330: people's calendar apps keep asking at the address they were given before Dec 20 2026.
test('a calendar and a widget reach the API at their address and at their old one, and no rule caches either', () => {
  for (const p of ['/v1/calendar/austin/ice_skating.ics', '/data/regions/austin/ice_skating.ics']) assert.equal(goesTo(p), '/api/v1?route=calendar/austin/ice_skating.ics', p);
  for (const p of ['/v1/widget/austin.json', '/data/widget/austin.json']) assert.equal(goesTo(p), '/api/v1?route=widget/austin.json', `${p}: where installed iPhone widgets ask`);
  assert.match(goesTo('/data/regions/austin/schedule.json'), /github\.io.*\/data\/regions\/austin\/schedule\.json$/);
  const { headers } = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  const cached = (p) => headers.some((h) => new RegExp(`^${h.source}$`).test(p));
  assert.deepEqual([cached('/data/regions/austin/ice_skating.ics'), cached('/data/widget/austin.json'), cached('/data/regions/austin/schedule.json'), cached('/data/index.json')], [false, false, true, true]);
});
