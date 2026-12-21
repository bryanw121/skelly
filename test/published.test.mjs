import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadPublished, PUBLISHED_URL } from '../lib/check.js';

const dir = mkdtempSync(join(tmpdir(), 'schelagg-pub-'));
const bundled = join(dir, 'schedule.json');
writeFileSync(bundled, JSON.stringify({ sessions: [{ id: 'bundled-1' }] }));
const json = (body, ok = true) => async () => ({ ok, json: async () => body });

test('published schedule: the GitHub Pages copy wins when it answers', async () => {
  let asked;
  const map = await loadPublished({ path: bundled, fetch: async (url) => { asked = url; return json({ sessions: [{ id: 'live-1' }, { id: 'live-2' }] })(); } });
  assert.equal(asked, PUBLISHED_URL);
  assert.deepEqual([...map.keys()], ['live-1', 'live-2']);
});

test('published schedule: falls back to the bundled copy when Pages fails or sends junk', async () => {
  for (const f of [
    async () => { throw new Error('offline'); },
    json({}, false),
    json({ nope: true }),
  ]) {
    const map = await loadPublished({ path: bundled, fetch: f });
    assert.deepEqual([...map.keys()], ['bundled-1']);
  }
});

test('published schedule: empty when neither copy loads', async () => {
  const map = await loadPublished({ path: join(dir, 'missing.json'), fetch: async () => { throw new Error('offline'); } });
  assert.equal(map.size, 0);
});

// The old data branch: Vercel must never deploy it.
test('vercel never deploys the data branch', () => {
  const cfg = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.equal(cfg.git?.deploymentEnabled?.data, false);
  assert.equal(cfg.ignoreCommand, undefined, 'skipped builds still count against the deployment limit');
});

// Dec 4, 2026: branch previews used up Vercel's daily deployment limit ("Deployment rate limited,
// retry in 24 hours"), so the gate merged to main never went live. Only main deploys; a rule that
// turns another branch on (Vercel deploys when any matching rule is true) needs a reason here.
test('vercel deploys main only: no branch previews eat the daily limit', () => {
  const rules = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')).git?.deploymentEnabled;
  assert.equal(rules?.['**'], false, 'every branch off by default');
  assert.deepEqual(Object.entries(rules).filter(([, on]) => on).map(([b]) => b), ['main']);
});
