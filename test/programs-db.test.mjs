// Leagues and tournaments in the database and /v1/programs (#330: vteam reads them with a partner
// key instead of GitHub Pages). Real migrations on PGlite; no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { wrapPglite, migrate } from '../lib/db.js';
import { writePrograms, queryPrograms, stateOf, persistPrograms } from '../lib/programs-db.js';
import { newApiKey } from '../lib/gate.js';
import { createHandler } from '../api/v1.js';

const NOW = Date.parse('2026-12-06T18:00:00Z');
const prog = (id, region, extra = {}) => ({ id, kind: 'league', sport: 'volleyball', region, state: 'TX', source_id: 'src', title: id, org: 'Org', registration_deadline: '2026-12-20', ...extra });
const feed = (at, programs, sources = [{ id: 'src', ok: true }]) => ({ feedVersion: 1, generatedAt: at, sources, programs });

async function freshDb() {
  const db = wrapPglite(new PGlite());
  await migrate(db, { log: () => {} });
  return db;
}

test('a build replaces the programs; a failed source keeps its rows; an empty build deletes nothing', async () => {
  const db = await freshDb();
  await writePrograms(db, feed('2026-12-06T06:00:00Z', [prog('a', 'austin'), prog('b', 'austin'), prog('nagva', null), prog('h', 'houston')]));
  assert.deepEqual((await writePrograms(db, feed('2026-12-06T06:00:00Z', []))).skipped, true, 'the same build twice is a no-op');
  await writePrograms(db, feed('2026-12-06T18:00:00Z', [prog('a', 'austin'), prog('x', 'austin', { source_id: 'other' }), prog('nagva', null), prog('h', 'houston')]));
  const ids = async () => (await db.query('select id from programs order by id')).map((r) => r.id);
  assert.deepEqual(await ids(), ['a', 'h', 'nagva', 'x'], 'b left the feed');
  await writePrograms(db, feed('2026-12-07T06:00:00Z', [prog('a', 'austin')], [{ id: 'src', ok: true }, { id: 'other', ok: false }]));
  assert.ok((await ids()).includes('x'), "a failed source's last good rows stay");
  await writePrograms(db, feed('2026-12-07T18:00:00Z', []));
  assert.ok((await ids()).length > 0, 'an empty build deletes nothing');
});

test("a city's programs include its state's statewide ones; sport filters", async () => {
  const db = await freshDb();
  await writePrograms(db, feed('2026-12-06T06:00:00Z', [prog('a', 'austin'), prog('p', 'austin', { sport: 'pickleball' }), prog('nagva', null), prog('wa', null, { state: 'WA' }), prog('h', 'houston')]));
  const r = await queryPrograms(db, { region: 'austin', state: 'TX', sport: 'volleyball' });
  assert.deepEqual(r.programs.map((p) => p.id), ['a', 'nagva']);
  assert.equal(r.generatedAt, '2026-12-06T06:00:00.000Z');
  assert.deepEqual(stateOf({ name: 'Austin, TX' }), 'TX');
  assert.equal(stateOf({ name: 'Nowhere' }), null);
  assert.deepEqual(await persistPrograms({ url: null, feed: {} }), { skipped: true });
});

const call = (handler, path, headers = {}) => new Promise((resolve, reject) => {
  const server = createServer((req, res) => handler(req, res));
  server.listen(0, '127.0.0.1', () => {
    const req = request({ host: '127.0.0.1', port: server.address().port, path, headers: { 'x-real-ip': '203.0.113.5', ...headers } }, (res) => {
      let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => { server.close(); resolve({ status: res.statusCode, json: JSON.parse(t) }); });
    });
    req.on('error', reject); req.end();
  });
});

test('/v1/programs: a partner key pages through a city and its state', async () => {
  const db = await freshDb();
  await writePrograms(db, feed('2026-12-06T06:00:00Z', [...Array.from({ length: 3 }, (_, i) => prog(`a${i}`, 'austin')), prog('nagva', null)]));
  const { key, hash } = newApiKey();
  await db.query("insert into api_keys (id, hash, prefix, label, plan) values ('key_v', $1, $2, 'vteam', 'partner')", [hash, key.slice(0, 7)]);
  const regions = [{ id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago' }];
  const handler = createHandler({ db, env: { GATE_SECRET: 'test-secret' }, now: () => new Date(NOW), regions, log: () => {} });
  const auth = { authorization: `Bearer ${key}` };
  const first = await call(handler, '/v1/programs?city=austin&sport=volleyball&limit=3', auth);
  assert.equal(first.status, 200);
  assert.deepEqual([first.json.total, first.json.data.length, first.json.next], [4, 3, 'o3']);
  assert.equal(first.json.generatedAt, '2026-12-06T06:00:00.000Z');
  const second = await call(handler, `/v1/programs?city=austin&sport=volleyball&limit=3&cursor=${first.json.next}`, auth);
  assert.deepEqual([second.json.data.length, second.json.next], [1, null]);
  assert.equal((await call(handler, '/v1/programs?sport=volleyball', auth)).status, 400, 'a city is required');
  assert.ok((await call(handler, '/v1', auth)).json.endpoints.some((e) => e.startsWith('/v1/programs')));
});
