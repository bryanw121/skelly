import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyLinkFilters, filtersToSave, keptFilters } from '../web/link-filters.js';

const mine = { evWhat: ['popups'], evFar: null, evFree: false };

test('link filters: a link\'s filters are not saved over the visitor\'s own', () => {
  const kept = keptFilters({ ...mine, evLink: false });
  assert.deepEqual(filtersToSave({ evWhat: ['food'], evFar: 5, evFree: true, evLink: true }, kept), mine);
  assert.deepEqual(filtersToSave({ evWhat: [], evFar: null, evFree: false, evLink: true }, kept), mine, 'an ?event= link clears them on screen only');
});

test('link filters: once the visitor changes a filter, what is on screen is saved', () => {
  assert.deepEqual(filtersToSave({ evWhat: ['food', 'night'], evFar: null, evFree: false, evLink: false }, keptFilters({ ...mine })), { evWhat: ['food', 'night'], evFar: null, evFree: false });
});

test('link filters: every place the address sets an Events filter marks it as the link\'s, and every control that changes one clears the mark', () => {
  // The pattern, not just the bug: a new ?param that sets evWhat/evFar/evFree without evLink would be saved again.
  const app = readFileSync(new URL('../web/view-state.ts', import.meta.url), 'utf8');
  for (const line of app.split('\n').filter((l) => /state\.(evWhat|evFar|evFree)\s*=(?!=)/.test(l) && !/s\.ev(What|Far|Free)/.test(l))) {
    assert.match(line, /state\.evLink = true/, `sets a filter from the address without marking it: ${line.trim()}`);
  }
  assert.match(app, /filtersToSave\(state, kept\)/, 'save() writes through filtersToSave');
  const tab = readFileSync(new URL('../web/events-tab.tsx', import.meta.url), 'utf8');
  for (const line of tab.split('\n').filter((l) => /st\.(evWhat|evFar|evFree)\s*=(?!=)/.test(l))) {
    assert.match(line, /st\.evLink = false/, `changes a filter without making it the visitor's own: ${line.trim()}`);
  }
});

test('link filters: ?what=, ?far= and ?free= are shown and marked as the link\'s', () => {
  const st = { ...mine, evLink: false };
  applyLinkFilters(st, { what: ['food', 'food'], far: '10', free: '1' });
  assert.deepEqual(st, { evWhat: ['food'], evFar: 10, evFree: true, evLink: true });
  const none = { ...mine, evLink: false };
  applyLinkFilters(none, { what: [] });
  assert.deepEqual(none, { ...mine, evLink: false }, 'a link without filters changes nothing');
});
