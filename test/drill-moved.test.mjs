// The live drill's scenarios (lib/drill-moved.js), run here on recordings instead of the network:
// the real config's sources, recorded answers (moved/*, frozen), and 404 for every address the drill
// makes up. The drill itself runs live by hand (drill-moved.yml); this keeps its code honest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replay } from './support/cassette.mjs';
import { activeSources, loadSources } from '../lib/registry.js';
import { brokenReader, drill, drillAddress, drillApi, drillMarkdown, drillPlatform, drillReader } from '../lib/drill-moved.js';

const sources = activeSources(loadSources().sources);
const regionConfig = (id) => JSON.parse(readFileSync(`config/regions/${id}/sources.json`, 'utf8'));
const notFound = { ok: false, status: 404, url: '', headers: new Headers({ 'content-type': 'text/html' }), text: async () => 'Not found', json: async () => ({}) };
/** Recordings first; a day DaySmart probe with nothing on it; 404 for anything else (made-up addresses). */
const net = (names) => {
  const r = replay(names);
  return async (u, i) => {
    try { return await r(u, i); } catch (e) {
      if (e.name !== 'UnrecordedRequest') throw e;
      if (/\/api\/v1\/events\?/.test(String(u))) return { ...notFound, ok: true, status: 200, text: async () => '{"meta":{},"data":[]}' };
      return { ...notFound, url: String(u) };
    }
  };
};
const at = (cassette) => new Date(JSON.parse(readFileSync(`test/cassettes/${cassette}/cassette.json`, 'utf8')).meta.now);

test('address: a Meetup feed at a renamed address finds its way back through the group page, and is recorded', async () => {
  const r = await drillAddress({ sources, fetch: net(['moved/meetup-volleyball', 'moved/drill-meetup-group']), now: at('moved/meetup-volleyball'), gapMs: 0 });
  assert.equal(r.ok, true, r.note);
  assert.equal(r.found, 'https://www.meetup.com/austin-indoor-volleyball-meetup-group/events/ical/');
  assert.match(r.note, /recorded the new address/);
});

test('api: a DaySmart endpoint at /v0 finds /v1 by a version bump', async () => {
  const r = await drillApi({ sources, fetch: net('moved/daysmart-rink'), now: at('moved/daysmart-rink') });
  assert.equal(r.ok, true, r.note);
  assert.equal(r.found, 'https://apps.daysmartrecreation.com/dash/jsonapi/api/v1/events');
});

test('reader: a broken reader is caught, its answer saved, and only the real reader passes it', async () => {
  const r = await drillReader({ sources, fetch: net('moved/daysmart-rink'), now: at('moved/daysmart-rink') });
  assert.equal(r.ok, true, r.note);
  assert.match(r.note, /broken reader fails it, the real reader passes it/);
});

test('platform: a Reclub club configured as a closed Meetup group is found on Reclub and put back', async () => {
  const r = await drillPlatform({ sources, fetch: net('moved/reclub-clubs'), now: at('moved/reclub-clubs'), regionConfig });
  assert.equal(r.ok, true, r.note);
  assert.equal(r.found, 'https://reclub.co/clubs/@vex_volleyball');
});

test('drill: every scenario reports, a failure is a row (never a crash), and the report says nothing changed', async () => {
  const rows = await drill({ sources: [], fetch: net('moved/reclub-clubs'), now: new Date('2026-12-05T12:00:00Z'), regionConfig });
  assert.deepEqual(rows.map((r) => [r.scenario, r.ok]), [['address', false], ['api', false], ['reader', false], ['platform', false]]);
  const thrown = await drill({ sources: null, fetch: null, now: new Date(), regionConfig });
  assert.ok(thrown.every((r) => !r.ok && /threw/.test(r.note)));
  const md = drillMarkdown([...rows, { scenario: 'x', source: 's', ok: true, found: 'f', report: '2 of 2', note: 'a|b' }], { requests: 3 });
  assert.match(md, /1 of 5 passed · 3 requests\. Nothing in the repository was changed\./);
  assert.match(md, /a\\\|b/);
  // The broken reader really is broken: same answer, no sessions.
  const ds = sources.find((s) => s.id === 'chaparral-ice');
  await assert.rejects(brokenReader(ds.adapter).scrape({ ref: '2026-11-23', options: ds.options, fetch: replay('moved/daysmart-rink'), delayMs: 0 }), /no matching public sessions/);
});
