// Guard (Dec 2026): the API read an event's listed days from `ev.days`, but the feed writes them
// as `dates`, so a pop-up listed for Dec 5 and Jan 2 showed on every day between. Every field the
// readers take off an event must be one the event writers actually set.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
// Everything that builds or changes an event in the feed (public/data/events.json).
const WRITERS = ['lib/event-sources.js', 'lib/instagram.js', 'lib/markets.js', 'lib/event-fixes.js', 'lib/schedule-feeds.js',
  'lib/event-region.js', 'lib/avatars.js', 'lib/hedging.js', 'lib/events-job.js', 'lib/geocode-events-job.js'].map(src).join('\n');
// Code that reads event rows, naming the row `ev`.
const READERS = ['lib/v1-views.js', 'web/events-ui.js', 'web/components/EventCard.tsx', 'web/components/EventSheet.tsx', 'web/components/EventsHome.tsx'];

// Read on purpose though no writer sets it today: a neighbourhood a hand-made listing may carry.
const OPTIONAL = new Set(['area']);
/** Whether the writers set `key` on something: `key:`, `.key =`, `'key'`, `{ key, …}`. */
const written = (key) => new RegExp(`((^|[{,(])\\s*${key}\\s*:|\\.${key}\\s*=[^=]|\\[['"]${key}['"]\\]|['"]${key}['"]\\s*[,\\]]|[{,]\\s*${key}\\s*[,}])`, 'm').test(WRITERS);

test('every event field a reader uses is one the feed writers set', () => {
  assert.equal(written('days'), false, 'the old field name must not count as written');
  assert.equal(written('dates'), true);
  for (const f of READERS) {
    const keys = [...new Set([...src(f).matchAll(/\bev\??\.([A-Za-z_]\w*)\b/g)].map((m) => m[1]))];
    assert.ok(keys.length, `${f}: reads no ev.* fields; update READERS`);
    assert.deepEqual(keys.filter((k) => !written(k) && !OPTIONAL.has(k)), [], `${f} reads fields no writer sets`);
  }
});
