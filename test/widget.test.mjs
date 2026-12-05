import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { eventLink, runWidgetFeeds, sessionLink, widgetFeed } from '../lib/widget.js';

const NOW = Date.parse('2026-11-28T16:00:00Z'); // Sat Nov 28, 10am in Texas
const DALLAS = { id: 'dallas', name: 'Dallas–Fort Worth, TX', towns: [{ name: 'Plano', center: [33.02, -96.7] }] };
const ev = (id, o = {}) => ({ id, title: `Event ${id}`, kind: 'popup', region: 'dallas', startDate: '2026-11-28', lat: 33.031234567, lng: -96.7, venue: 'A Place', city: 'Plano', ...o });

test('widgetFeed: the next week\'s events with a place, soonest first, slimmed', () => {
  const f = widgetFeed({ region: DALLAS, now: NOW, events: [
    ev('later', { startDate: '2026-12-01', startTime: '18:00', endTime: '21:00' }),
    ev('today', { startTime: '10:00', avatar: 'avatars/x.jpg', description: 'long text the widget never shows' }),
    ev('ongoing', { startDate: '2026-11-20', endDate: '2026-12-13', startTime: '11:00', endTime: '11:00' }),
    ev('past', { startDate: '2026-11-20' }),
    ev('far', { startDate: '2026-12-12' }), // beyond a week
    ev('nopin', { lat: null }),
    ev('houston', { region: 'houston' }),
  ] });
  assert.deepEqual(f.events.map((e) => e.id), ['ongoing', 'today', 'later']);
  assert.deepEqual(f.events[1], { id: 'today', title: 'Event today', kind: 'popup', start: '2026-11-28', time: '10:00', venue: 'A Place', city: 'Plano', lat: 33.03123, lng: -96.7, avatar: 'avatars/x.jpg', url: eventLink('dallas', 'today') });
  assert.equal(f.events[0].end, '2026-12-13');
  assert.equal(f.events[0].endTime, undefined, 'an end time equal to the start is left out');
  assert.equal(f.events[2].endTime, '21:00');
  assert.deepEqual([f.v, f.region, f.towns, f.generatedAt], [1, { id: 'dallas', name: 'Dallas–Fort Worth, TX' }, DALLAS.towns, '2026-11-28T16:00:00.000Z']);
  assert.equal(eventLink('dallas', 'evt 1'), 'https://skellyevents.com/?region=dallas&view=events&event=evt%201');
});

test('widgetFeed: sessions by sport, at venues with a place, not canceled, from 3 hours ago to a week out', () => {
  const occ = (id, o = {}) => ({ id, session_id: 's1', sport: 'volleyball', region: 'dallas', title: 'Open play', venue: 'Gym', city: 'Coppell', starts_at: '2026-11-28T23:00:00.000Z', ends_at: '2026-11-29T02:00:00.000Z', canceled: false, signup_url: 'https://example.test/s', ...o });
  const f = widgetFeed({ region: DALLAS, now: NOW, sessions: [{ id: 's1', venueId: 'g' }, { id: 's2', venueId: 'nowhere' }], venues: [{ id: 'g', name: 'Gym', lat: 32.95, lng: -96.94 }, { id: 'nowhere', name: 'No pin' }],
    occurrences: [
      occ('b', { starts_at: '2026-11-30T00:00:00.000Z', sport: 'pickleball', signup_url: 'http://insecure.test/' }),
      occ('a', { level: 'All levels', price: '$5' }),
      occ('started', { starts_at: '2026-11-28T14:00:00.000Z' }), // 2 hours ago: still on
      occ('old', { starts_at: '2026-11-28T10:00:00.000Z' }),
      occ('canceled', { canceled: true }),
      occ('nopin', { session_id: 's2' }),
      occ('later', { starts_at: '2026-12-09T00:00:00.000Z' }),
      occ('elsewhere', { region: 'austin' }),
    ] });
  assert.deepEqual(Object.keys(f.sessions).sort(), ['pickleball', 'volleyball']);
  assert.deepEqual(f.sessions.volleyball.map((s) => s.id), ['started', 'a']);
  assert.deepEqual(f.sessions.volleyball[1], { id: 'a', title: 'Open play', starts: '2026-11-28T23:00:00.000Z', ends: '2026-11-29T02:00:00.000Z', venue: 'Gym', city: 'Coppell', lat: 32.95, lng: -96.94, level: 'All levels', price: '$5', url: 'https://example.test/s' });
  assert.equal(f.sessions.pickleball[0].url, sessionLink('dallas', 'pickleball', '2026-11-29'), 'a non-https sign-up falls back to the site, on its day in Dallas (6 PM Nov 29, not the UTC Nov 30)');
});

test('runWidgetFeeds: one file per city from the published feeds', () => {
  const dir = mkdtempSync(join(tmpdir(), 'skelly-widget-'));
  after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'events.json'), JSON.stringify({ events: [ev('x')] }));
  mkdirSync(join(dir, 'regions', 'dallas'), { recursive: true });
  writeFileSync(join(dir, 'regions', 'dallas', 'schedule.json'), JSON.stringify({ sessions: [{ id: 's1', venueId: 'g' }], venues: [{ id: 'g', lat: 32.9, lng: -96.9 }] }));
  writeFileSync(join(dir, 'regions', 'dallas', 'occurrences.json'), JSON.stringify({ occurrences: [{ id: 'o', session_id: 's1', sport: 'volleyball', region: 'dallas', starts_at: '2026-11-29T00:00:00.000Z', title: 'Open' }] }));
  const counts = runWidgetFeeds({ dataDir: dir, regions: [DALLAS, { id: 'nowhere', name: 'Nowhere' }], now: NOW });
  assert.deepEqual(counts, { dallas: { events: 1, sessions: 1 } });
  const f = JSON.parse(readFileSync(join(dir, 'widget', 'dallas.json'), 'utf8'));
  assert.equal(f.events[0].id, 'x');
  assert.equal(existsSync(join(dir, 'widget', 'nowhere.json')), false, 'a city with nothing published gets no file');
  const empty = mkdtempSync(join(tmpdir(), 'skelly-widget-'));
  after(() => rmSync(empty, { recursive: true, force: true }));
  assert.deepEqual(runWidgetFeeds({ dataDir: empty, regions: [DALLAS], now: NOW }), {}, 'no feeds yet: nothing written');
});

test('scripts/widget-feed.mjs writes the files and says how many', () => {
  const dir = mkdtempSync(join(tmpdir(), 'skelly-widget-'));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const soon = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  writeFileSync(join(dir, 'events.json'), JSON.stringify({ events: [ev('soon', { startDate: soon })] }));
  const out = execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/widget-feed.mjs', import.meta.url)), '--data', dir], { encoding: 'utf8' });
  assert.match(out, /widget\/dallas\.json: 1 events, 0 sessions/);
  assert.equal(JSON.parse(readFileSync(join(dir, 'widget', 'dallas.json'), 'utf8')).events[0].id, 'soon');
});
