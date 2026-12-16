// Guard (Dec 2026): Visit Austin's December list named Trail of Lights, The Nutcracker and a dozen
// more holiday events, but described only three of them in its structured data; the rest were
// plain links, and Skelly showed 13 events in Austin on Monday Dec 21. Any listing page in the
// recordings that links to three or more of its own site's event pages it doesn't describe must
// have `follow` set (and the pattern must catch them), so a source can't quietly cover a fraction of its list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { CASSETTES } from './support/cassette.mjs';
import { eventLinks, jsonLdEvents } from '../lib/event-sources.js';

// One event's own page: a slug and a numeric id ("/event/austin-trail-of-lights/389246/").
const EVENT_PAGE = /^\/events?\/[^/]+\/\d{4,}\/?$/;
const config = JSON.parse(readFileSync(new URL('../config/events.json', import.meta.url), 'utf8'));

test('a listing source that links to event pages it does not describe follows them', () => {
  let checked = 0;
  for (const src of config.sources) {
    const dir = join(CASSETTES, 'events', src.id);
    if (!existsSync(join(dir, 'cassette.json'))) continue;
    const { requests } = JSON.parse(readFileSync(join(dir, 'cassette.json'), 'utf8'));
    for (const r of requests) {
      if (!(src.urls ?? []).includes(r.url) || typeof r.body !== 'string' || !existsSync(join(dir, r.body))) continue;
      const html = readFileSync(join(dir, r.body), 'utf8');
      checked++;
      const described = new Set(jsonLdEvents(html).map((o) => String(o.url ?? o['@id'] ?? '').split('#')[0].replace(/\/?$/, '/')));
      const missed = eventLinks(html, r.url, EVENT_PAGE).filter((u) => !described.has(u.replace(/\/?$/, '/')));
      if (missed.length < 3) continue;
      assert.ok(src.follow, `${src.id}: ${r.url} links to ${missed.length} event pages it doesn't describe (${missed.slice(0, 3).join(', ')}…); set "follow" in config/events.json`);
      const followed = eventLinks(html, r.url, new RegExp(src.follow));
      assert.deepEqual(missed.filter((u) => !followed.includes(u)), [], `${src.id}: "follow" misses some of its event pages`);
    }
  }
  assert.ok(checked > 10, 'the recordings were read');
});
