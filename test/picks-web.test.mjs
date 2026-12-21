// Picked for you in the iOS app (#416): what the phone remembers of its saves, when the card on
// Saved offers alerts, Edit picks, an alert's tap, and what the server is sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NONE, readPicks, writePicks, setSaved, vote, voteOn, catchUp, taste, shouldOffer, drop, add, addable, forget, tapped, outcome, picksBody, traitLabel } from '../web/picks-rules.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const T = '2026-12-21';
const ev = (id, o = {}) => ({ id, title: 'Winter Flea Market', description: 'Vintage vendors', venue: 'Canopy, 916 Springdale Rd', startDate: '2026-12-26', price: 'Free', lat: 30.27, lng: -97.69, ...o });
const two = () => setSaved(setSaved(NONE, ev('a'), 'austin', T, true), ev('b', { title: 'Thrift pop-up' }), 'austin', T, true);

test('saves add up to traits on the phone; the card offers alerts once, from two saves in common', () => {
  const one = setSaved(NONE, ev('a'), 'austin', T, true);
  assert.equal(shouldOffer(one), false, 'one save');
  assert.deepEqual(taste(two()).map(traitLabel), ['Vintage', 'Weekends', 'Near Canopy', 'Free']);
  assert.equal(shouldOffer(two()), true);
  assert.equal(shouldOffer({ ...two(), asked: true }), false, '"Not now" is the answer');
  assert.equal(shouldOffer({ ...two(), on: true }), false);
  assert.deepEqual(setSaved(two(), ev('b'), 'austin', T, false).likes.map((x) => x.id), ['a'], '♡ off forgets it');
  const s = { getItem: () => '{bad' };
  assert.deepEqual(readPicks(s), NONE);
  const m = new Map(); writePicks(two(), { setItem: (k, v) => m.set(k, v) });
  assert.equal(JSON.parse(m.get('skelly.picks')).likes.length, 2);
});

test('More like this and Not for me tune them; the same tap again takes it back', () => {
  let s = vote(two(), ev('c', { title: 'Vintage rave', price: '$20', startDate: '2026-12-28' }), 'austin', T, -1);
  assert.equal(voteOn(s, 'c'), -1);
  assert.ok(!taste(s).some((t) => t.id === 'topic:vintage'), 'it lowers what that event has');
  s = vote(s, ev('c'), 'austin', T, -1);
  assert.equal(voteOn(s, 'c'), 0);
  assert.deepEqual(s.likes.map((x) => x.id), ['a', 'b'], 'nothing left of it');
  assert.equal(outcome(vote(two(), ev('a'), 'austin', T, 1), 'a'), 'you saved it');
  assert.equal(outcome(vote(NONE, ev('z'), 'austin', T, 1), 'z'), 'you asked for more like it');
});

test('Edit picks: ✕ drops a trait for good, + Add offers the rest; Forget my picks keeps Saved out of it', () => {
  const s = drop(two(), 'near');
  assert.ok(!taste(s).some((t) => t.id === 'near'));
  assert.ok(!taste(setSaved(s, ev('c'), 'austin', T, true)).some((t) => t.id === 'near'), 'a new save brings nothing dropped back');
  assert.ok(addable(s).some((t) => t.id === 'near'), 'the dropped place can come back');
  assert.ok(taste(add(s, 'near')).some((t) => t.id === 'near'));
  assert.ok(taste(add(two(), 'topic:food')).some((t) => t.id === 'topic:food'));
  assert.ok(!addable(two()).some((t) => t.id === 'topic:vintage'), 'what is on already isn\'t offered');
  const saved = [{ kind: 'event', id: 'a', title: 'Winter Flea Market', date: '2026-12-26', region: 'austin' }];
  const gone = forget(saved);
  assert.deepEqual([gone.on, gone.likes.length], [false, 0]);
  assert.equal(catchUp(gone, saved, T).likes.length, 0, 'what was saved then isn\'t counted again');
  assert.equal(catchUp(NONE, [...saved, { kind: 'session', id: 's', title: 'Open play', date: T }], T).likes.length, 1, 'saves from before this are counted, events only');
});

test('an alert\'s tap is remembered for its event sheet; the server gets only the traits, and only while on', () => {
  assert.equal(tapped(NONE, 'index.html?region=austin&view=events&event=evt-1', 'x'), null, 'a reminder is no pick');
  const s = tapped(NONE, 'index.html?region=austin&view=events&event=evt-1&pick=1', 'New: Winter Flea');
  assert.deepEqual(s.lately, [{ id: 'evt-1', title: 'Winter Flea' }]);
  assert.equal(picksBody(two(), 'austin'), null);
  const b = picksBody({ ...two(), on: true }, 'dallas');
  assert.deepEqual(Object.keys(b), ['on', 'quiet', 'regions', 'traits']);
  assert.deepEqual(b.regions, ['austin'], 'the cities it saves in, not the one on screen');
  assert.doesNotMatch(JSON.stringify(b), /Winter Flea|Thrift/, 'no titles leave the phone');
  assert.deepEqual(picksBody({ ...NONE, on: true, added: ['topic:food'] }, 'dallas').regions, ['dallas']);
});

test('the parts only the app draws: empty places in the page, filled by app code the website never loads', () => {
  assert.match(read('web/components/Saved.tsx'), /p\.act\.bell \? <div class="pick-slot" ref=\{slot\('saved'\)\} \/> : null/, 'Saved leaves its place only in the app');
  assert.equal(read('web/components/EventSheet.tsx').match(/inApp\(\) \? <div class="pick-slot"/g)?.length, 2);
  assert.match(read('web/push.ts'), /from '\.\/picks\.ts'/);
  assert.match(read('web/push.ts'), /picksTapped\(to, a\.notification\.title\);\n    if \(to\) location\.href = to;/, 'the tap is noted before the page opens');
  assert.match(read('web/push.ts'), /!state\.remind && !state\.changes && !picksOn\(\)/, 'picks alone keep the phone registered');
  // That the website's build has none of it: test/app-build.test.mjs.
  assert.match(read('web/privacy.html'), /Picked for you/, 'the privacy page says what picks send');
});
