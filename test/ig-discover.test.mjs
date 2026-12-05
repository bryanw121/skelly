// Instagram organizer discovery for every city (lib/ig-discover.js, Dec 4 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addAccounts, candidates, handlesFromUrls, judge, regionQueries, QUERY_TEMPLATES } from '../lib/ig-discover.js';
import { loadRegions } from '../lib/regions.js';

test('every region gets its own queries, from its name and two biggest towns; a new city needs nothing', () => {
  for (const r of loadRegions().map((x) => x.info)) {
    const q = regionQueries(r);
    assert.equal(q.length, QUERY_TEMPLATES.length + 4, r.id);
    assert.ok(q[0].includes(r.name.split(',')[0].split(' ')[0]), r.id);
  }
  assert.deepEqual(regionQueries({ name: 'Fort Collins, CO', towns: [{ name: 'Fort Collins' }, { name: 'Loveland' }] }).slice(-2), ['Loveland pop up market instagram', 'Loveland night market vendors instagram']);
  assert.match(regionQueries({ name: 'Fort Collins, CO' })[0], /"Fort Collins"/);
});

test('queries never rely on site: (search ignores it)', () => {
  for (const t of QUERY_TEMPLATES) assert.doesNotMatch(t, /site:/);
});

test('handlesFromUrls: profiles only, not posts or pages', () => {
  assert.deepEqual(handlesFromUrls([
    'https://www.instagram.com/fremontsundaymarket/', 'https://instagram.com/Seattle.Night_Market?hl=en', 'https://www.instagram.com/p/AbC123/',
    'https://www.instagram.com/explore/tags/market/', 'https://evil-instagram.com/x/', 'not a url', 'https://www.instagram.com/reel/Xyz/',
  ]), ['fremontsundaymarket', 'seattle.night_market']);
});

test('candidates: new handles only, each with the region that found it, capped', () => {
  const found = [{ region: 'seattle', handles: ['a', 'b', 'c'] }, { region: 'austin', handles: ['c', 'd'] }];
  const c = candidates(found, { listed: ['A'], skip: ['b'], tried: { d: { at: '2026-11-01' } }, today: '2026-12-04', max: 5 });
  assert.deepEqual(c, [{ handle: 'c', region: 'seattle' }]);
  const later = candidates(found, { tried: { d: { at: '2026-08-01' } }, today: '2026-12-04', max: 2 });
  assert.deepEqual(later.map((x) => x.handle), ['a', 'b'], 'tried 90+ days ago is asked again; capped');
});

test('judge: readable with upcoming events is added; the rest remembered; not-asked waits', () => {
  const cands = [{ handle: 'good', region: 'seattle' }, { handle: 'quiet', region: 'seattle' }, { handle: 'personal', region: 'seattle' }, { handle: 'later', region: 'seattle' }];
  const r = { read: ['good', 'quiet'], skipped: ['personal'], events: [{ source: 'Instagram @good' }, { source: 'Instagram @good' }] };
  const j = judge(cands, r, { today: '2026-12-04', cityOf: () => 'Seattle' });
  assert.deepEqual(j.add, [{ handle: 'good', region: 'seattle', city: 'Seattle', events: 2 }]);
  assert.deepEqual(Object.fromEntries(Object.entries(j.tried).map(([h, t]) => [h, t.result])), { good: 'added', quiet: 'no events', personal: 'not readable' });
});

test('addAccounts keeps config/instagram.json valid and one account per line', () => {
  const text = readFileSync(new URL('../config/instagram.json', import.meta.url), 'utf8');
  const out = addAccounts(text, [{ handle: 'newmarket', region: 'seattle', city: 'Seattle' }, { handle: 'fremontsundaymarket', region: 'seattle' }]);
  const cfg = JSON.parse(out);
  assert.equal(cfg.accounts.filter((a) => a.handle === 'newmarket').length, 1);
  assert.equal(cfg.accounts.filter((a) => a.handle === 'fremontsundaymarket').length, 1, 'already listed: not twice');
  assert.match(out, /\n\s*\{ "handle": "newmarket", "region": "seattle", "city": "Seattle" \}\n/);
  assert.equal(addAccounts(text, []), text);
});

test('every city has an AllEvents listing without config; a configured one is kept as it is', async () => {
  const { withCityListings } = await import('../lib/event-sources.js');
  const regions = [{ id: 'austin' }, { id: 'denver' }, { id: 'nyc', allevents: 'new-york' }];
  const cfg = { sources: [{ id: 'allevents-austin', region: 'austin', urls: ['https://allevents.in/austin/markets'] }] };
  const out = withCityListings(cfg, regions);
  assert.deepEqual(out.sources.map((s) => s.id), ['allevents-austin', 'allevents-denver', 'allevents-nyc']);
  assert.ok(out.sources[2].urls.every((u) => u.startsWith('https://allevents.in/new-york/')));
  assert.equal(out.sources[0], cfg.sources[0]);
  // The real config already lists one for each city (no new reads, so no new recordings).
  const real = JSON.parse(readFileSync(new URL('../config/events.json', import.meta.url), 'utf8'));
  assert.equal(withCityListings(real, loadRegions().map((r) => r.info)).sources.length, real.sources.length);
  assert.deepEqual(withCityListings(undefined, []), { sources: [] });
});

test('runDiscovery: search results to new config lines and state, stopping at the hour\'s limit', async () => {
  const { runDiscovery } = await import('../lib/ig-discover.js');
  const regions = [{ id: 'seattle', name: 'Seattle, WA', towns: [] }, { id: 'austin', name: 'Austin, TX', towns: [] }];
  const text = '{\n "accounts": [\n  { "handle": "old" }\n ]\n}\n';
  const urlsByQuery = { 'Seattle night market vendors instagram': ['https://www.instagram.com/goodmarket/', 'https://www.instagram.com/quietone/', 'https://www.instagram.com/old/'], 'Austin night market vendors instagram': ['https://www.instagram.com/atxone/'] };
  const asked = [];
  const read = async (region, city, handles) => {
    asked.push([region, city, handles]);
    if (region === 'seattle') return { ok: true, read: handles, skipped: [], events: [{ source: 'Instagram @goodmarket' }], limited: true, error: 'allowance 96% used' };
    return { ok: true, read: handles, skipped: [], events: [] };
  };
  const out = await runDiscovery({ urlsByQuery, regions, text, state: {}, today: '2026-12-04', read });
  assert.deepEqual(asked, [['seattle', 'Seattle', ['goodmarket', 'quietone']]], 'stops after the limit; Austin waits');
  assert.deepEqual(out.adds.map((a) => a.handle), ['goodmarket']);
  assert.equal(JSON.parse(out.text).accounts.length, 2);
  assert.deepEqual(Object.keys(out.state.tried).sort(), ['goodmarket', 'quietone']);
  assert.ok(out.lines.some((l) => /96% used/.test(l)));
  const none = await runDiscovery({ urlsByQuery: {}, regions, text, state: { tried: {} }, today: '2026-12-04', read });
  assert.equal(none.text, text);
  assert.equal(none.handlesFound, 0);
  assert.equal(out.handlesFound, 4, 'every profile link found, listed ones included');
});

test('the script: --plan writes the queries; --results with nothing found changes nothing', async () => {
  const { execFileSync } = await import('node:child_process');
  const { existsSync, rmSync, writeFileSync, mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const root = (await import('node:url')).fileURLToPath(new URL('..', import.meta.url));
  const files = ['discover-ig-queries.json', 'discover-ig-state.json', 'discover-ig-added.json'].map((f) => join(root, f));
  const before = readFileSync(join(root, 'config/instagram.json'), 'utf8');
  try {
    execFileSync(process.execPath, ['scripts/discover-instagram.mjs', '--plan'], { cwd: root, env: { ...process.env, BRAVE_SEARCH_API_KEY: '' } });
    assert.ok(JSON.parse(readFileSync(files[0], 'utf8')).length >= 10);
    const results = join(mkdtempSync(join(tmpdir(), 'ig-')), 'urls.json');
    writeFileSync(results, JSON.stringify({ q: ['https://www.instagram.com/p/AbC/', 42] }));
    const run = (await import('node:child_process')).spawnSync(process.execPath, ['scripts/discover-instagram.mjs', '--results', results], { cwd: root, env: { ...process.env, IG_ACCESS_TOKEN: '', BRAVE_SEARCH_API_KEY: '', GITHUB_STEP_SUMMARY: '' } });
    assert.match(run.stdout.toString(), /0 handles found, 0 new to ask/);
    assert.match(run.stdout.toString(), /::error::No Instagram links/);
    assert.equal(run.status, 1, 'finding no links at all fails the run');
    assert.equal(readFileSync(join(root, 'config/instagram.json'), 'utf8'), before);
    assert.match(execFileSync(process.execPath, ['scripts/discover-instagram.mjs'], { cwd: root, env: { ...process.env, BRAVE_SEARCH_API_KEY: '' } }).toString(), /nothing to search with/);
  } finally {
    for (const f of files) if (existsSync(f)) rmSync(f);
    writeFileSync(join(root, 'config/instagram.json'), before);
  }
});
