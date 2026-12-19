// The site and /v1 list the same events (#330). Dec 19 2026: the database was loaded once a day
// while the site's files were rebuilt with every refresh, and four events were in the feed twice
// (two of them in two cities), which the database, keyed by id, kept once. Real migrations on
// PGlite; no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { wrapPglite, migrate } from '../lib/db.js';
import { writeEvents } from '../lib/events.js';
import { splitEvents } from '../lib/events-split.js';
import { oneEach, publishedEvents } from '../lib/event-publish.js';
import { newApiKey } from '../lib/gate.js';
import { createHandler } from '../api/v1.js';

const NOW = Date.parse('2026-12-19T18:00:00Z');
const regions = [
  { id: 'austin', name: 'Austin, TX', state: 'TX', timezone: 'America/Chicago', center: [30.27, -97.74], radiusKm: 60, towns: [{ name: 'Austin' }, { name: 'Manor' }] },
  { id: 'dallas', name: 'Dallas, TX', state: 'TX', timezone: 'America/Chicago', center: [32.78, -96.8], radiusKm: 80, towns: [{ name: 'Dallas' }, { name: 'Fort Worth' }] },
];
const ev = (id, extra) => ({ id, category: 'seasonal', title: id, venue: 'Hall', city: null, startDate: '2026-12-20', sourceUrl: `https://x.test/${id}`, source: 'Instagram @a', account: 'a', region: 'austin', ...extra });
const pin = { austin: { lat: 30.29, lng: -97.55 }, dallas: { lat: 32.75, lng: -97.35 } };

test('two copies of one event: the surest place stays, then the city its account posts from', () => {
  const twice = [
    ev('manor', { region: 'dallas', startTime: '11:00', endTime: '14:00', firstSeen: '2026-12-10' }),
    ev('manor', { title: 'Manor Holiday Festival', ...pin.austin, located: 'address' }),
    ev('fort-worth', { region: 'dallas', lat: 32.74, lng: -96.83, located: 'source' }),
    ev('fort-worth', { region: 'dallas', ...pin.dallas, located: 'address' }),
    ev('flipstone', { account: 'f', region: 'austin' }),
    ev('flipstone', { account: 'f', region: 'dallas' }),
    ev('flip-2', { account: 'f', region: 'dallas' }),
    ev('tie', { price: 'Free' }), ev('tie', { price: '$5' }),
  ];
  const { events, dropped } = oneEach(twice);
  assert.deepEqual(events.map((e) => [e.id, e.region]), [['manor', 'austin'], ['fort-worth', 'dallas'], ['flipstone', 'dallas'], ['flip-2', 'dallas'], ['tie', 'austin']]);
  assert.deepEqual([events[0].title, events[0].startTime, events[0].endTime, events[0].firstSeen], ['Manor Holiday Festival', '11:00', '14:00', '2026-12-10'], 'takes the hours it had none of');
  assert.equal(events[1].lat, pin.dallas.lat, 'the street address, not a borrowed pin');
  assert.equal(events[4].price, 'Free', 'a tie keeps the first');
  assert.equal(dropped.length, 4);
  assert.match(dropped[0], /Manor Holiday Festival: listed twice, kept austin over dallas/);
  assert.deepEqual(oneEach(events), { events, dropped: [] }, 'nothing left to do the second time');
  const noId = [{ title: 'x' }, { title: 'y' }];
  assert.equal(oneEach(noId).events.length, 2, 'events without an id are left alone');
  assert.deepEqual(oneEach(undefined).events, []);
});

/** Every event /v1 lists for a city, page by page, over HTTP. */
async function fromApi(handler, city, key) {
  const server = createServer((req, res) => { req.headers['x-real-ip'] ??= '203.0.113.5'; handler(req, res); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const out = [];
  try {
    let cursor = null;
    do {
      const r = await (await fetch(`http://127.0.0.1:${server.address().port}/v1/events?city=${city}&to=2027-02-28&limit=2${cursor ? `&cursor=${cursor}` : ''}`, { headers: { 'x-api-key': key } })).json();
      out.push(...r.data);
      cursor = r.next;
    } while (cursor);
  } finally { server.close(); }
  return out;
}

test("every city's events are the same in the site's files and in /v1", async () => {
  const feed = { feedVersion: 1, generatedAt: new Date(NOW).toISOString(), events: [
    ev('manor', { region: 'dallas' }), ev('manor', { ...pin.austin, located: 'address' }),
    ev('late', { startTime: '20:00', endTime: '14:00', endDate: '2026-12-23' }), // a run's end isn't a day's close
    ev('moved', { venue: '1 Main St, Fort Worth, TX' }),                            // written under the wrong city
    ev('jersey', { venue: '1 Main St, Hillsborough, NJ 08844' }),                   // in no covered state
    ev('days', { endDate: '2026-12-27' }), ev('plain'),
  ] };
  const checked = [{ title: 'Lights', venue: 'Garden', sourceUrl: 'https://x.test/lights', dates: ['2026-12-21', '2026-12-22'], region: 'dallas', ...pin.dallas }];
  const { events, log } = publishedEvents(feed.events, { eventDays: [{ sourceUrl: 'https://x.test/days', dates: ['2026-12-20', '2026-12-27'] }], checked, regions, today: '2026-12-19' });
  assert.deepEqual([...new Set(log.map((l) => l.split(':')[0]))], ['listed days', 'checked by hand', 'placed', 'once']);
  const { files } = splitEvents({ ...feed, events });

  const db = wrapPglite(new PGlite());
  await migrate(db, { log: () => {} });
  await writeEvents(db, { events, at: feed.generatedAt });
  const { key, hash } = newApiKey();
  await db.query("insert into api_keys (id, hash, prefix, label, plan) values ('key_t', $1, $2, 'test', 'partner')", [hash, key.slice(0, 7)]);
  const handler = createHandler({ db, env: { GATE_SECRET: 's' }, now: () => new Date(NOW), regions, log: () => {} });
  const byId = (list) => [...list].sort((a, b) => a.id.localeCompare(b.id));
  for (const city of ['austin', 'dallas']) {
    assert.ok(files[city].events.length >= 2);
    assert.deepEqual(byId(await fromApi(handler, city, key)), byId(files[city].events), city);
  }
});

test('the deploy publishes each event once', () => {
  const dir = mkdtempSync(join(tmpdir(), 'publish-'));
  writeFileSync(join(dir, 'events.json'), JSON.stringify({ feedVersion: 1, generatedAt: new Date(NOW).toISOString(), events: [ev('a', { region: 'dallas' }), ev('a', { ...pin.austin, located: 'address' })] }));
  const none = mkdtempSync(join(tmpdir(), 'none-')); mkdirSync(join(none, 'austin'));
  execFileSync(process.execPath, ['scripts/split-events.mjs', dir], { env: { ...process.env, CHECKED_EVENTS_DIR: none } });
  assert.deepEqual(readdirSync(join(dir, 'regions')), ['austin']);
  assert.equal(JSON.parse(readFileSync(join(dir, 'events.json'), 'utf8')).events.length, 1, 'the whole feed too');
});

// The guard for the once-a-day load: a workflow that publishes events also loads them, after its
// push and from a fresh pull, so the database never holds an older copy than the data branch.
test('every workflow that publishes events loads them into the database too', () => {
  const dir = new URL('../.github/workflows/', import.meta.url);
  let seen = 0;
  for (const f of readdirSync(dir).filter((n) => /\.ya?ml$/.test(n))) {
    const y = readFileSync(new URL(f, dir), 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    if (!/node scripts\/events\.mjs/.test(y)) continue;
    seen++;
    const push = y.indexOf('data-branch.sh push'), load = y.indexOf('node scripts/load-events.mjs'), pull = y.lastIndexOf('data-branch.sh pull', load);
    assert.ok(push > 0 && load > push && pull > push, `${f}: after "data-branch.sh push", pull again and run scripts/load-events.mjs`);
  }
  assert.ok(seen, 'no workflow builds the events any more: drop this test');
});
