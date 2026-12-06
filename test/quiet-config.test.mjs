// Dec 6, 2026: eight sources had listed nothing for days ("Sources went quiet", #292). Some were
// broken (Houston's ACTIVE filter matched none of its programs), most were empty on purpose
// (between seasons). An empty-on-purpose source is held with a date, never forever, so it comes
// back for a look; and every ACTIVE source's filter must match a program in its own recording.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { loadRegions } from '../lib/regions.js';
import { QUIET_HOLD_DAYS, quietOnPurpose } from '../lib/quiet.js';
import { programLinks } from '../scripts/adapters/active.mjs';

const json = (f) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
const sources = [
  ...loadRegions().flatMap((r) => r.sources?.sources ?? []),
  ...json('config/programs.json').sources,
  ...json('config/events.json').sources,
];

test('quietOnPurpose: paused, or held until a day', () => {
  assert.equal(quietOnPurpose({ paused: 'why' }, '2026-12-06'), true);
  assert.equal(quietOnPurpose({ quietUntil: '2027-01-15' }, '2027-01-15'), true);
  assert.equal(quietOnPurpose({ quietUntil: '2027-01-15' }, '2027-01-16'), false, 'reported again the day after');
  assert.equal(quietOnPurpose({ options: { quietUntil: '2027-01-15' } }, '2027-01-01'), true);
  assert.equal(quietOnPurpose({ quietOk: true }, '2026-12-06'), false, 'no "quiet forever"');
  assert.equal(quietOnPurpose({ quietUntil: 'soon' }, '2026-12-06'), false);
});

test('a quiet hold has a reason and ends within the limit', () => {
  const limit = new Date(Date.now() + QUIET_HOLD_DAYS * 864e5).toISOString().slice(0, 10);
  for (const s of sources) {
    assert.ok(!('quietOk' in s) && !('quietOk' in (s.options ?? {})), `${s.id}: use quietUntil with a date, not quietOk`);
    const until = s.quietUntil ?? s.options?.quietUntil;
    if (until === undefined) continue;
    assert.match(until, /^\d{4}-\d{2}-\d{2}$/, `${s.id}: quietUntil is YYYY-MM-DD`);
    assert.ok(until <= limit, `${s.id}: quietUntil ${until} is more than ${QUIET_HOLD_DAYS} days away`);
    assert.ok(typeof s._quiet === 'string' && s._quiet.length > 10, `${s.id}: say why in _quiet`);
  }
});

test("every ACTIVE source's filter matches a program in its own recording", () => {
  const active = sources.filter((s) => s.adapter === 'active');
  assert.ok(active.length >= 3);
  for (const s of active) {
    const dir = new URL(`./cassettes/schedule/${s.id}/`, import.meta.url);
    if (!existsSync(dir)) continue;
    const pages = readdirSync(dir).filter((f) => f.endsWith('.html')).map((f) => readFileSync(new URL(f, dir), 'utf8'));
    const all = pages.flatMap((h) => programLinks(h, '.'));
    if (!all.length) continue; // the recording has no programs at all
    const kept = pages.flatMap((h) => programLinks(h, s.options?.include));
    assert.ok(kept.length, `${s.id}: its include filter matches none of ${all.length} programs listed: ${all.slice(0, 3).join(', ')}`);
  }
});
