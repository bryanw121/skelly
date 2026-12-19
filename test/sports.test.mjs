// How a sport's sessions are labelled and filtered (web/sports.ts, moved out of app.js, #191).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byOf, levelBands, SPORTS, sportOf, tabOf, tabsOf } from '../web/sports.ts';

test('pickleball levels: words first, then DUPR numbers, then "Level N"; none stated is none', () => {
  const of = (title, level) => levelBands({ title, level });
  assert.deepEqual(of('Beginner & Intermediate open play 3.5'), ['beginner', 'intermediate'], 'words win over numbers');
  assert.deepEqual([of('Novice night'), of('Intro hour'), of('', 'Advanced')], [['beginner'], ['beginner'], ['advanced']]);
  assert.deepEqual([of('Open play 2.5'), of('Open play 3.0-3.5'), of('4.0+')], [['beginner'], ['intermediate'], ['advanced']]);
  assert.deepEqual(of('3.25+'), ['intermediate', 'advanced'], 'a plus spans upward');
  assert.deepEqual([of('Level 1'), of('Level 3'), of('Level 4')], [['beginner'], ['intermediate'], ['advanced']]);
  assert.deepEqual([of('Open play'), of('Open play $5')], [[], []], 'a price is not a level');
  const { match } = SPORTS.pickleball.filter;
  assert.deepEqual([match({ title: 'Open play' }, 'advanced'), match({ title: 'Beginner' }, 'advanced')], [true, false], 'no level shows under every level');
});

test('a session\'s label: its court type, its type in a sport without tabs, or what is missing', () => {
  assert.equal(tabOf({ sport: 'volleyball', surface: 'sand' }).label, 'Sand');
  assert.deepEqual(tabOf({ sport: 'ice_skating', type: 'Public skate' }), { label: 'Public skate', c: 'var(--rink)' });
  assert.deepEqual([tabOf({ surface: 'unspecified' }).label, tabOf({ surface: 'clay' }).label, tabOf({}).label], ['Court type unlisted', 'clay', 'Other']);
  assert.deepEqual([sportOf({ sport: 'curling' }), sportOf({}), byOf({ sport: 'ice_skating' })], ['volleyball', 'volleyball', null]);
  assert.deepEqual([Object.keys(tabsOf('pickleball')), Object.keys(tabsOf('volleyball'))], [['beginner', 'intermediate', 'advanced'], ['indoor', 'sand', 'grass']], 'pickleball filters by level');
});
