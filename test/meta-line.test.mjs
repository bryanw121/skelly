// The Sports tab's meta line (web/meta-line.ts, moved out of app.js, #191).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { metaLine, listWords } from '../web/meta-line.ts';

const base = {
  schedule: { generatedAt: '2026-12-06T18:00:00Z', sources: [{ id: 'a', name: 'Gym A', ok: true }, { id: 'b', ok: false }, { id: 'p', sport: 'pickleball', ok: true }], sessions: [{ sourceId: 'manual' }] },
  courts: { fetchedAt: '2026-12-06T17:00:00Z' }, sport: 'volleyball', sportLabel: 'Volleyball', sportFooter: 'Check before you go.',
  regionId: 'dallas', regionCourts: [{ facilities: [{ name: 'Court 1' }], note: 'Note.' }], now: Date.parse('2026-12-06T18:01:00Z'),
  sourcesPage: 'sources.html', ago: (iso) => `ago(${iso.slice(11, 16)})`, clock: (iso) => iso.slice(11, 16),
};

test('the older refresh, the sources link, failures, hand-checked pages', () => {
  const m = metaLine(base);
  assert.equal(m.asof, 'Last updated ago(17:00)', 'the older of sessions and courts');
  assert.deepEqual(m.sourcesLink, { href: 'sources.html?region=dallas', text: '2 sources' });
  assert.match(m.sourceStatus, /couldn't read: b\./);
  assert.equal(m.footer, 'Sources: Gym A, b and hand-checked pages. Check before you go.');
  assert.match(m.calNote, /^Blue is a public session.* Note\. Checked 61 min ago\.$/);
});

test('a sport with no sources; no courts', () => {
  const m = metaLine({ ...base, sport: 'ice_skating', courts: null, regionCourts: [], schedule: { ...base.schedule, sessions: [] } });
  assert.equal(m.sourcesLink, null);
  assert.match(m.sourceStatus, /hand-checked/);
  assert.equal(m.calNote, '');
  assert.equal(m.footer, 'Check before you go.');
  assert.deepEqual([listWords([]), listWords(['a']), listWords(['a', 'b', 'c'])], ['', 'a', 'a, b and c']);
});
