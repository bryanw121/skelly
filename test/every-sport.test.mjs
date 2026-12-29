// Every city has every sport (Dec 28 2026: Houston and Seattle had no pickleball or skating at all, and
// Dallas no skating, and nothing said so). For each sport the site has, each city's config needs a
// source that runs, or hand-checked sessions still in season. A new city, or a new sport, fails here
// until it has one. Whether a source that runs lists anything is the quiet-source report's job.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { activeSources, loadSources } from '../lib/registry.js';
import { SPORT_ATTRIBUTES } from '../lib/session.js';

const { sources, manuals, regions } = loadSources();
const byHand = manuals.flatMap((m) => JSON.parse(readFileSync(new URL(`../${m.file}`, import.meta.url), 'utf8')).sessions.map((s) => ({ sport: m.sport, ...s, region: m.region })));

test('every city has a source, or hand-checked sessions, for every sport', () => {
  const sports = Object.keys(SPORT_ATTRIBUTES);
  assert.ok(sports.length >= 3 && regions.length >= 4);
  const running = activeSources(sources);
  const missing = regions.flatMap((r) => sports.filter((sport) => !running.some((s) => s.region === r.id && s.sport === sport) && !byHand.some((s) => s.region === r.id && s.sport === sport)).map((sport) => `${r.id}: ${sport}`));
  assert.deepEqual(missing, []);
});
