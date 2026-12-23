// A bot check is a page that can't be read, never a change (lib/bot-check.js; Hanovers, Dec 23).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { botCheck } from '../lib/bot-check.js';
import { repoPath } from '../lib/paths.js';

test('botCheck: knows the common bot checks by their words, in HTML or in kept text', () => {
  // What Hanovers' events page answered on Dec 23, as the watcher kept it.
  assert.equal(botCheck('One moment, please...\nPlease wait while your request is being verified...'), 'SiteGround');
  assert.equal(botCheck('<meta http-equiv="refresh" content="0;/.well-known/sgcaptcha/?r=%2F">'), 'SiteGround');
  assert.equal(botCheck('<title>Just a moment...</title><script src="/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1"></script>'), 'Cloudflare');
  assert.equal(botCheck('<title>Attention Required! | Cloudflare</title>'), 'Cloudflare');
  assert.equal(botCheck('<script src="/_Incapsula_Resource?SWJIYLWA=1"></script>'), 'Imperva');
  assert.equal(botCheck('<div id="px-captcha"></div>'), 'PerimeterX');
});

test('botCheck: a real event page is not one', () => {
  for (const page of [
    '<h1>Hanovers Open Play Volleyball</h1><p>Every Friday and Sunday, 6–11 PM, $5 a player, 21+.</p>',
    'Open play. Please wait for the host to check you in. Your request to join is verified at the door.',
    '', null, undefined,
  ]) assert.equal(botCheck(page), null, String(page));
});

// The pattern, not only the watcher: anything that notices a page changed by comparing what it read
// must first know a bot check isn't the page.
test('every file that diffs a fetched page checks for a bot check first', () => {
  const files = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); } else if (/\.(m?js|ts)$/.test(e.name)) files.push(p);
    }
  };
  for (const d of ['lib', 'scripts', 'api']) walk(repoPath(d));
  const diffing = files.filter((f) => !f.endsWith('page-diff.js') && /\bpageDiff\(/.test(readFileSync(f, 'utf8')));
  assert.ok(diffing.length >= 1, 'the watcher (lib/pipeline.js) diffs pages');
  for (const f of diffing) assert.match(readFileSync(f, 'utf8'), /\bbotCheck\(/, `${f} diffs pages without botCheck`);
});
