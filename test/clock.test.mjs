// web/clock.ts: the page redraws as time passes, so it never keeps listing what has ended (Dec 15 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regionNow, watchClock, REDRAW_MIN } from '../web/clock.ts';

test('regionNow is the city\'s day and minute, wherever the viewer is', () => {
  const at = new Date('2026-12-16T03:30:00Z');
  assert.deepEqual(regionNow('America/Chicago', at), { iso: '2026-12-15', minutes: 21 * 60 + 30 });
  assert.deepEqual(regionNow('America/Los_Angeles', at), { iso: '2026-12-15', minutes: 19 * 60 + 30 });
});

function fake() {
  let tick = () => {};
  const on = {};
  const doc = { visibilityState: 'visible', addEventListener: (k, f) => { on[k] = f; } };
  const win = { addEventListener: (k, f) => { on[k] = f; } };
  return { doc, win, on, setInterval: (f) => { tick = f; }, tick: () => tick() };
}

test('redraws every few minutes on screen, at midnight, and on coming back; never when nothing moved', () => {
  let now = { iso: '2026-12-15', minutes: 14 * 60 };
  let draws = 0;
  const f = fake();
  watchClock(() => now, () => { draws++; }, f);
  f.tick(); assert.equal(draws, 0, 'same minute: no redraw');
  now = { ...now, minutes: now.minutes + REDRAW_MIN - 1 }; f.tick(); assert.equal(draws, 0);
  now = { ...now, minutes: now.minutes + 1 }; f.tick(); assert.equal(draws, 1, `${REDRAW_MIN} minutes on: redraw`);
  now = { iso: '2026-12-16', minutes: 0 }; f.tick(); assert.equal(draws, 2, 'a new day: redraw at once');
  f.doc.visibilityState = 'hidden'; now = { ...now, minutes: 300 }; f.tick(); assert.equal(draws, 2, 'hidden: no work');
  f.doc.visibilityState = 'visible'; f.on.visibilitychange(); assert.equal(draws, 3, 'back on screen hours later: redraw');
  f.on.pageshow(); f.on.focus(); assert.equal(draws, 3, 'nothing moved since');
  now = { ...now, minutes: 301 }; f.on.focus(); assert.equal(draws, 4, 'returning: any minute counts');
});

test('web/main.ts keeps the page on the clock', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../web/main.ts', import.meta.url), 'utf8');
  assert.match(src, /watchClock\(/, 'main.ts must redraw as time passes (web/clock.ts), or ended events stay listed');
});
