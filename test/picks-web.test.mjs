// Picked for you in the iOS app (#416): what the phone remembers of its saves, when the card on
// Saved offers alerts, Edit picks, an alert's tap, and what the server is sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { factsOf } from '../lib/picks.js';
import { tasteRoom } from '../web/taste-room.ts';
import { canPick, counts, pickEvents, setWent, starters, wentLike, NONE, readPicks, writePicks, setSaved, vote, voteOn, catchUp, taste, shouldOffer, drop, add, addable, forget, tapped, outcome, picksBody, traitLabel } from '../web/picks-rules.ts';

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

test('the card offering alerts is drawn only in the app: an empty place in the page, filled by app code the website never loads', () => {
  assert.match(read('web/components/Saved.tsx'), /p\.act\.bell \? <div class="pick-slot" ref=\{slot\('saved'\)\} \/> : null/, 'Saved leaves its place only in the app');
  assert.doesNotMatch(read('web/taste.ts') + read('web/events-tab.tsx'), /from '\.\/(picks|push)\.ts'/, 'the taste both share never pulls the alerts in');
  assert.match(read('web/push.ts'), /from '\.\/picks\.ts'/);
  assert.match(read('web/push.ts'), /picksTapped\(to, a\.notification\.title\);\n    if \(to\) location\.href = to;/, 'the tap is noted before the page opens');
  assert.match(read('web/push.ts'), /!state\.remind && !state\.changes && !picksOn\(\)/, 'picks alone keep the phone registered');
  // That the website's build has none of it: test/app-build.test.mjs.
  assert.match(read('web/privacy.html'), /Picked for you/, 'the privacy page says what picks send');
});

// Dec 28 2026: Picked for you on Events, from what they saved, went to and tapped.
const saved = (id, title, date, o = {}) => ({ kind: 'event', id, title, venue: 'Canopy, 916 Springdale Rd', date, lat: 30.27, lng: -97.69, ...o });
const picksFrom = (s, events, o = {}) => pickEvents(s, events, { from: T, dayOf: (e) => e.startDate, skip: () => false, milesOf: () => null, ...o }).map((e) => e.id);

test('going counts on top of saving, and "I didn\'t go" takes it back', () => {
  let s = setSaved(NONE, ev('a'), 'austin', T, true);
  assert.equal(canPick(taste(s)), false, 'one save is no taste');
  s = setWent(s, saved('a', 'Winter Flea Market', '2026-12-26'), 'austin', true);
  assert.deepEqual(taste(s).map((t) => t.id), ['topic:vintage'], 'saved and gone to: its kind, but one event is no pattern of days or places');
  assert.deepEqual(counts(s, 'topic:vintage'), { went: 1, saved: 0 });
  assert.equal(wentLike(s, factsOf(ev('b'), T), 'b'), 1);
  assert.equal(wentLike(s, factsOf(ev('a'), T), 'a'), 0, 'not itself');
  assert.equal(canPick(taste(setWent(s, saved('a', 'Winter Flea Market', '2026-12-26'), 'austin', false))), false);
});

test('the row: their kinds first by how much fits, then the soonest; never what is saved, been to or "Not for me"', () => {
  const s = two();
  const list = [
    ev('late', { startDate: '2027-01-02' }), ev('soon', { startDate: '2026-12-27' }),
    ev('far', { startDate: '2026-12-22', price: '$20', lat: 31, lng: -98 }), // vintage only: fits less, though it is first
    ev('food', { title: 'Ramen night', description: 'Noodles', startDate: '2026-12-26' }), // free, near, a weekend, but not their kind
  ];
  assert.deepEqual(picksFrom(s, list), ['soon', 'late', 'far']);
  assert.deepEqual(picksFrom(s, list, { skip: (e) => e.id === 'soon' }), ['late', 'far']);
  assert.ok(!picksFrom(vote(s, list[0], 'austin', T, -1), list).includes('late'));
  assert.deepEqual(picksFrom(s, list, { dayOf: (e) => (e.startDate < '2027-01-01' ? e.startDate : null) }), ['soon', 'far'], 'only on the days on screen');
  assert.deepEqual(picksFrom(NONE, list), [], 'nothing known, nothing picked');
  assert.deepEqual(picksFrom(add(NONE, 'topic:food'), list), ['food'], 'one tapped kind is enough');
  assert.equal(picksFrom(s, Array.from({ length: 30 }, (_, i) => ev(`n${i}`))).length, 10);
});

test('"What are you into?" offers the kinds this city has most of, and nothing when there are too few to choose from', () => {
  const list = [ev('1'), ev('2'), ev('3', { title: 'Ramen pop-up', description: 'Noodles' }), ev('4', { title: 'Matcha morning', description: '' })];
  assert.equal(starters(list, T)[0].id, 'topic:vintage');
  assert.ok(starters(list, T).length >= 3);
  assert.deepEqual(starters([ev('1')], T), []);
});

test('the top of Events keeps room before the taste code is here, for the part that will draw', () => {
  const room = (o) => tasteRoom(() => ({ getItem: (k) => (o[k] === undefined ? null : JSON.stringify(o[k])) }));
  assert.equal(room({}), 'start');
  assert.equal(room({ 'skelly.picks': { noStart: true } }), null, 'closed for good');
  assert.equal(room({ 'skelly.saved': [{}] }), null);
  assert.equal(room({ 'skelly.picks': { added: ['topic:food'] } }), 'picks');
  assert.equal(room({ 'skelly.picks': { likes: [{}, {}] } }), 'picks');
  assert.equal(tasteRoom(() => { throw new Error('storage off'); }), null);
});
