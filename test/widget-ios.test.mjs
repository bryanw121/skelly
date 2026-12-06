// The iPhone widget (ios/App/SkellyWidget) reads data/widget/<region>.json and data/index.json and
// draws art from its asset catalog. A field the Swift models require, or an art name the code asks
// for, that goes missing would leave the widget blank, so these break the build first (Dec 5 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { widgetFeed } from '../lib/widget.js';

const swift = readFileSync(new URL('../ios/App/SkellyWidget/Feed.swift', import.meta.url), 'utf8');
const assets = new URL('../ios/App/SkellyWidget/Assets.xcassets/', import.meta.url);

/** The non-optional `let` fields of a Swift struct in Feed.swift. */
const required = (name) => {
  const start = swift.indexOf('{', swift.indexOf(`struct ${name}`));
  let depth = 0, end = start;
  for (; end < swift.length; end++) { if (swift[end] === '{') depth++; else if (swift[end] === '}' && --depth === 0) break; }
  const body = swift.slice(start + 1, end);
  return [...body.matchAll(/let (\w+): ([^;\n]+)/g)].filter((m) => !m[2].replace(/\/\/.*/, '').trim().endsWith('?')).map((m) => m[1]);
};

test('the widget feed has every field the iPhone widget requires', () => {
  const region = { id: 'r', name: 'R', timezone: 'America/Chicago' };
  const now = Date.parse('2026-12-06T18:00:00Z');
  const feed = widgetFeed({
    region, now,
    events: [{ id: 'e', region: 'r', title: 'T', kind: 'popup', startDate: '2026-12-06', lat: 1, lng: 2 }],
    occurrences: [{ id: 'o', region: 'r', session_id: 's', sport: 'volleyball', title: 'Open play', starts_at: '2026-12-06T20:00:00Z' }],
    sessions: [{ id: 's', venueId: 'v' }], venues: [{ id: 'v', name: 'Gym', lat: 1, lng: 2 }],
  });
  for (const f of required('WidgetFeed')) assert.ok(f in feed, `feed.${f}`);
  for (const f of required('RegionRef')) assert.ok(f in feed.region, `region.${f}`);
  for (const f of required('FeedEvent')) assert.ok(f in feed.events[0], `event.${f}`);
  for (const f of required('FeedSession')) assert.ok(f in feed.sessions.volleyball[0], `session.${f}`);
  assert.ok(required('FeedEvent').includes('url') && required('FeedSession').includes('starts'), 'the Swift parse found the fields');
});

test('the city list has what the widget needs to find the nearest city', () => {
  const pipeline = readFileSync(new URL('../lib/pipeline.js', import.meta.url), 'utf8');
  const line = pipeline.split('\n').find((l) => l.includes('index.regions.push'));
  assert.ok(line, 'lib/pipeline.js writes data/index.json regions');
  for (const f of ['id', 'name', 'timezone', 'center']) assert.match(line, new RegExp(`\\b${f}:`), `index regions carry ${f}`);
});

test('every art name the widget asks for is in its asset catalog, and every asset is used', () => {
  const asked = new Set([...swift.matchAll(/"(art-[a-z-]+)"/g)].map((m) => m[1]));
  const have = new Set(readdirSync(assets).filter((d) => d.endsWith('.imageset')).map((d) => d.replace('.imageset', '')));
  assert.ok(asked.size >= 8);
  for (const a of asked) assert.ok(have.has(a), `${a} has no imageset`);
  for (const h of have) assert.ok(asked.has(h), `${h} is in the catalog but nothing draws it`);
  for (const h of have) assert.ok(existsSync(new URL(`${h}.imageset/${h}.svg`, assets)), `${h}.svg`);
});

// Dec 5 2026: the widget's background and empty state were hardcoded dark, unreadable in light
// mode. Outside the posters (own art + dark fade, so white text is right there), colours come
// from Palette, which has a light and a dark value.
test('widget colours outside the posters follow light and dark mode', () => {
  const src = readFileSync(new URL('../ios/App/SkellyWidget/SkellyWidget.swift', import.meta.url), 'utf8');
  const cut = (s, from, to) => { const a = s.indexOf(from), b = s.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return s.slice(0, a) + s.slice(b); };
  let rest = cut(src, 'struct Poster: View', 'enum Palette');
  rest = cut(rest, 'enum Palette', 'struct EmptyState');
  for (const bad of [/\.white\b/, /\.black\b/, /Color\(red:/, /\.foregroundStyle\(\.(primary|secondary)\)/]) {
    assert.doesNotMatch(rest, bad, `fixed colour outside the posters: ${bad}`);
  }
  assert.match(src, /containerBackground\(Palette\.panel/);
});
