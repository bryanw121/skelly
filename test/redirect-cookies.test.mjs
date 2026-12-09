// Redirects that need a cookie (lib/http.js followRedirects). Volleyball Austin's LeagueApps page
// set a cookie and redirected to itself until it came back; fetch's own redirect handling drops
// cookies, so every scrape failed with "redirect count exceeded" (#380, #382, #388, Dec 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { followRedirects, get, MAX_REDIRECTS } from '../lib/http.js';

const reply = (status, headers = {}, body = '') => new Response(status >= 300 && status < 400 ? null : body, { status, headers });

test('a page that redirects until its cookie comes back loads', async () => {
  const calls = [];
  const fake = async (url, init) => {
    calls.push({ url, cookie: init.headers.cookie ?? null, redirect: init.redirect });
    if (init.headers.cookie?.includes('session=abc')) return reply(200, {}, '<h1>Open plays</h1>');
    return reply(302, { location: '/events/1-open-plays', 'set-cookie': 'session=abc; Path=/; HttpOnly' });
  };
  const res = await get('https://example.test/events/1-open-plays', { fetch: fake });
  assert.equal(res.status, 200);
  assert.equal(res.text, '<h1>Open plays</h1>');
  assert.deepEqual(calls.map((c) => c.cookie), [null, 'session=abc']);
  assert.ok(calls.every((c) => c.redirect === 'manual'), 'redirects are followed by us, with the cookies');
});

test('cookies from several hops are all sent; relative and absolute locations both work', async () => {
  const seen = [];
  const fake = async (url, init) => {
    seen.push([url, init.headers.cookie ?? '']);
    if (url.endsWith('/a')) return reply(301, { location: 'https://example.test/b', 'set-cookie': 'one=1' });
    if (url.endsWith('/b')) return reply(303, { location: '/c', 'set-cookie': 'two=2; Secure' });
    return reply(200, {}, 'done');
  };
  const res = await followRedirects(fake, 'https://example.test/a');
  assert.equal(res.status, 200);
  assert.deepEqual(seen, [['https://example.test/a', ''], ['https://example.test/b', 'one=1'], ['https://example.test/c', 'one=1; two=2']]);
});

test('a real loop still gives up, with the same error as before', async () => {
  let n = 0;
  const fake = async () => { n++; return reply(302, { location: '/again' }); };
  await assert.rejects(() => followRedirects(fake, 'https://example.test/x'), (e) => e.cause?.message === 'redirect count exceeded');
  assert.equal(n, MAX_REDIRECTS + 1);
});

test('a 304 (not modified) is an answer, not a redirect', async () => {
  const res = await followRedirects(async () => reply(304), 'https://example.test/x');
  assert.equal(res.status, 304);
});
