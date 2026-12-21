// The stand-in for the organizers' pictures when the Actions cache is empty (#330): the published site's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchPublishedAvatars } from '../lib/avatars-standin.js';

const site = 'https://example.test/skelly/';
const run = async (answers) => {
  const dir = join(mkdtempSync(join(tmpdir(), 'skelly-avatars-')), 'avatars'), asked = [];
  const fetch = async (url) => {
    asked.push(url);
    const a = answers[url.replace(`${site}data/avatars/`, '')];
    const now = Array.isArray(a) ? a.shift() : a;
    if (now instanceof Error) throw now;
    return typeof now === 'number' ? new Response('', { status: now }) : now === undefined ? new Response('', { status: 404 }) : new Response(now);
  };
  return { dir, asked, out: fetchPublishedAvatars({ site, dir, fetch, wait: async () => {} }) };
};
const entry = (file) => ({ file, name: 'x', fetchedAt: '2026-12-16T22:21:01.947Z' });

test('avatars stand-in: every published picture and its index come back; one that is gone is left out, to be read again', async () => {
  const index = { a: entry('a.jpg'), 'b.c': entry('b.c.png'), gone: entry('gone.jpg'), bad: entry('../x.jpg'), odd: {} };
  const r = await run({ 'index.json': JSON.stringify(index), 'a.jpg': [new Error('reset'), 'A'], 'b.c.png': [503, 'B'] });
  assert.equal(await r.out, 2);
  assert.deepEqual(readdirSync(r.dir).sort(), ['a.jpg', 'b.c.png', 'index.json']);
  assert.equal(readFileSync(join(r.dir, 'a.jpg'), 'utf8'), 'A');
  assert.deepEqual(JSON.parse(readFileSync(join(r.dir, 'index.json'), 'utf8')), { a: index.a, 'b.c': index['b.c'] });
  assert.ok(!r.asked.some((u) => u.includes('..')));
});

test('avatars stand-in: a site that doesn\'t answer is a failure, never "no pictures"', async () => {
  const down = await run({ 'index.json': 503 });
  await assert.rejects(down.out, /index\.json: HTTP 503/);
  const half = await run({ 'index.json': JSON.stringify({ a: entry('a.jpg'), b: entry('b.jpg') }), 'a.jpg': 'A', 'b.jpg': 500 });
  await assert.rejects(half.out, /b\.jpg: HTTP 500/);
  assert.ok(!existsSync(join(half.dir, 'index.json')));
});

test('avatars stand-in: a site that never published any has none', async () => {
  assert.equal(await (await run({})).out, 0);
});
