// The App Store rating box (Dec 23 2026): who is asked, how often, and that both sides agree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { asked, counted, due, NONE, readRate, writeRate } from '../web/rate-rules.ts';
import { rateSaved } from '../web/rate.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
const saves = (list) => list.reduce((s, [k, d]) => counted(s, k, d), NONE);

test('asked on the third thing saved, over two or more days', () => {
  assert.equal(due(saves([['a', '2026-12-01'], ['b', '2026-12-02']]), '2026-12-02'), false, 'two saves');
  assert.equal(due(saves([['a', '2026-12-01'], ['b', '2026-12-01'], ['c', '2026-12-01']]), '2026-12-01'), false, 'all on the first day');
  assert.equal(due(saves([['a', '2026-12-01'], ['a', '2026-12-02'], ['a', '2026-12-03']]), '2026-12-03'), false, 'one thing, off and on');
  assert.equal(due(saves([['a', '2026-12-01'], ['b', '2026-12-01'], ['c', '2026-12-04']]), '2026-12-04'), true);
});

test('not again for 120 days, and only after more saves', () => {
  const after = asked('2026-12-04');
  const more = [['d', '2026-12-05'], ['e', '2026-12-06'], ['f', '2026-12-07']].reduce((s, [k, d]) => counted(s, k, d), after);
  assert.equal(due(more, '2027-04-02'), false);
  assert.equal(due(more, '2027-04-03'), true);
  assert.equal(due(after, '2028-01-01'), false);
  const s = mem(); writeRate(more, s);
  assert.deepEqual(readRate(s), more);
  assert.deepEqual(readRate({ getItem: () => '{bad' }), NONE);
});

/** A phone whose third save is this one, with or without the app's handler. */
function phone(t, { open = false, fails = false, app = true } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const got = [], store = mem();
  writeRate(saves([['a', '2026-12-01'], ['b', '2026-12-02']]), store);
  const old = { localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'), document: globalThis.document, webkit: globalThis.webkit };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: store });
  globalThis.document = { hidden: false, querySelector: () => (open ? {} : null) };
  globalThis.webkit = app ? { messageHandlers: { skellyReview: { postMessage: async (w) => { got.push(w); if (fails) throw new Error('no window'); } } } } : undefined;
  t.after(() => { if (old.localStorage) Object.defineProperty(globalThis, 'localStorage', old.localStorage); else delete globalThis.localStorage; globalThis.document = old.document; globalThis.webkit = old.webkit; });
  return { got, store };
}
const settle = async (t) => { t.mock.timers.tick(1500); await new Promise(setImmediate); };

test('the page asks a moment after the save, once', async (t) => {
  const { got, store } = phone(t);
  rateSaved(false, { id: 'c' }); await settle(t); assert.deepEqual(got, [], 'un-saving never asks');
  rateSaved(true, { id: 'c' }); assert.deepEqual(got, []);
  await settle(t); assert.deepEqual(got, ['ask']);
  assert.ok(readRate(store).askedAt);
  rateSaved(true, { id: 'd' }); await settle(t); assert.equal(got.length, 1);
});

test('never over an open sheet or card; a failed ask is not counted; an older app is left alone', async (t) => {
  for (const o of [{ open: true }, { fails: true }, { app: false }]) await t.test(JSON.stringify(o), async (t2) => {
    const { got, store } = phone(t2, o);
    rateSaved(true, { id: 'c' }); await settle(t2);
    assert.equal(got.length, o.fails ? 1 : 0);
    assert.equal(readRate(store).askedAt, null);
  });
});

test("Apple's own box, from the app's own page only, and never part of the website", () => {
  const swift = read('ios/App/App/CapacitorView.swift');
  assert.match(swift, /addScriptMessageHandler\(review, contentWorld: \.page, name: "skellyReview"\)/);
  assert.match(swift, /class PageReview[^]*?securityOrigin\.host == "localhost"[^]*?requestReview\(in: scene\)/);
  assert.match(read('web/push.ts'), /rateSaved\(added, item\)/);
  for (const f of ['web/main.ts', 'web/events-tab.tsx', 'web/native-app.js']) assert.doesNotMatch(read(f), /rate(?:-rules)?\.ts/, f);
});
