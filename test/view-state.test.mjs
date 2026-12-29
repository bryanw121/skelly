// What the page has open, kept on the device and in the address (web/view-state.ts, moved out of app.js, #191).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addressOf, createViewState } from '../web/view-state.ts';

const WEEK = ['2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25'];
const SITE = 'https://skellyevents.com/';
const CTX = { week: WEEK, today: WEEK[0], oneCity: false, here: true, openEvent: null, mapMayOpen: true };
const keep = (saved) => { const box = { vatx: saved && JSON.stringify(saved) }; return { box, getItem: (k) => box[k] ?? null, setItem: (k, v) => { box[k] = v; } }; };
const open = (search = '', saved = null) => { const store = keep(saved); return { ...createViewState({ search, storage: () => store, week: WEEK }), saved: () => JSON.parse(store.box.vatx) }; };
const address = (v, ctx = {}, href = SITE) => new URL(addressOf(v.state, href, { ...CTX, ...ctx }, v.link.place)).search;

test('a bare first visit is Events today; what was kept comes back; a broken save or no storage is a first visit', () => {
  const first = open();
  assert.deepEqual([first.state.section, first.state.evWhen, first.state.sport, first.state.region, first.state.place], ['events', 'today', 'volleyball', null, null]);
  const back = open('', { region: 'dallas', sport: 'pickleball', tab: 'advanced', view: 'booking', section: 'sports', showAll: true, host: 'ACES', evWhat: ['food', 'gone'], evFar: 10, evFree: true });
  assert.deepEqual([back.state.region, back.state.sport, back.state.tab, back.state.view, back.state.section, back.state.showAll, back.state.host], ['dallas', 'pickleball', 'advanced', 'booking', 'sports', true, 'ACES']);
  assert.deepEqual([back.state.evWhat, back.state.evFar, back.state.evFree], [['food'], 10, true], 'a filter the site no longer has is dropped');
  const odd = open('', { sport: 'curling', tab: 'clay', view: 'nope', section: 'nope', evFar: 7 });
  assert.deepEqual(odd.state, first.state);
  assert.deepEqual(open('', { surf: 'sand', view: 'signups', kind: 'nagva' }).state.tab, 'sand', 'a save from before skating');
  assert.deepEqual(open('', { view: 'signups', kind: 'nagva' }).state.view, 'tournaments');
  const off = createViewState({ search: '', week: WEEK, storage: () => { throw new Error('blocked'); } });
  off.save();
  assert.deepEqual(off.state, first.state);
});

test('a link wins over what was kept, and a schedule link opens Sports', () => {
  const kept = { region: 'dallas', sport: 'pickleball', tab: 'advanced', section: 'events' };
  const v = open('?region=austin&sport=volleyball&court=sand&day=2026-12-21', kept);
  assert.deepEqual([v.state.section, v.state.region, v.state.sport, v.state.tab, v.state.di, v.state.to], ['sports', 'austin', 'volleyball', 'sand', 2, 2]);
  assert.equal(open('?sport=volleyball', kept).state.tab, 'all', 'another sport\'s level is not carried over');
  assert.deepEqual([open('?kind=nagva').state.host, open('?host=ACES').state.host, open('?view=signups&kind=tournament').state.view], ['NAGVA', 'ACES', 'tournaments']);
  assert.equal(open('?view=nope', { section: 'saved' }).state.section, 'saved');
  assert.deepEqual([open('?view=openplay&q=roots').state.spQ, open('?view=events&q=tea').state.evQ], ['roots', 'tea']);
  const old = open('?view=events&type=popup&tag=asian-inspired&weekend=1');
  assert.deepEqual([old.state.evWhat, old.state.evWhen], [['popups', 'asian'], 'weekend'], 'old Events links');
});

test('an event link clears the kept filters on screen only, and is not read as an event on Sports', () => {
  const v = open('?view=events&event=e1', { evWhat: ['food'] });
  assert.deepEqual([v.link.event, v.state.evWhat, v.state.evLink], ['e1', [], true]);
  v.save();
  assert.deepEqual(v.saved().evWhat, ['food']);
  assert.equal(open('?view=openplay&event=e1').link.event, null);
});

// The pattern behind every "a shared link opened something else" bug: whatever the address says must
// read back as the same screen, and writing it again must change nothing.
const SCREENS = {
  'Events today': '?view=events',
  'Events, filtered': '?region=austin&view=events&when=weekend&what=food&what=night&far=5&free=1',
  'Events on a day, searched, at a time': '?region=austin&view=events&on=2026-12-24&q=tea&from=12%3A00&to=17%3A00',
  'Events by tag, on the map': '?region=austin&view=events&topic=matcha&layout=map&place=v1',
  'open play': '?region=austin&view=openplay',
  'open play on a day, one court type, searched': '?region=austin&view=openplay&day=2026-12-21&court=sand&q=roots',
  'open play over days at a time': '?region=austin&sport=pickleball&view=openplay&day=2026-12-20..2026-12-22&court=advanced&from=17%3A00&to=24%3A00',
  'court booking on the map': '?region=austin&view=booking&day=2026-12-20&layout=map&place=v1',
  'leagues by host': '?region=austin&view=leagues&host=ACES',
  Saved: '?region=austin&view=saved',
};
for (const [name, search] of Object.entries(SCREENS)) {
  test(`the address says what is on screen and opens it again: ${name}`, () => {
    const v = open(search), again = address(v);
    assert.equal(again, search, 'a link opens as itself');
    assert.deepEqual(open(again).state, v.state, 'and reads back as the same screen');
    assert.equal(address(v, {}, SITE + again), again, 'writing it twice changes nothing');
  });
}

test('every screen\'s address replaces every other\'s: nothing is left over, and other parts stay', () => {
  for (const from of Object.values(SCREENS)) for (const to of Object.values(SCREENS)) {
    const got = new URL(addressOf(open(to).state, `${SITE}${from}&utm=x`, CTX, open(to).link.place)).searchParams;
    assert.equal(got.get('utm'), 'x');
    got.delete('utm'); got.sort();
    const want = new URLSearchParams(to); want.sort();
    assert.equal(String(got), String(want), `${from} → ${to}`);
  }
});

test('the address leaves out what does not apply: one city, no location, no map, the open event', () => {
  const v = open('?region=austin&view=events&far=5&layout=map');
  assert.equal(address(v, { oneCity: true, here: false, mapMayOpen: false }), '?view=events');
  assert.equal(address(v, { openEvent: 'e1', mapMayOpen: false }), '?region=austin&view=events&far=5&event=e1');
  v.state.place = 'v2';
  assert.match(address(v), /place=v2$/);
  const leagues = open('?view=leagues&from=12:00&to=17:00&q=x');
  assert.equal(address(leagues), '?view=leagues', 'leagues ignore the time and the search');
});

test('syncUrl writes only a changed address', (t) => {
  const wrote = [];
  globalThis.location = { href: SITE }; globalThis.history = { replaceState: (st, b, href) => { wrote.push(href); globalThis.history.state = st; globalThis.location.href = href; } };
  t.after(() => { delete globalThis.location; delete globalThis.history; });
  const v = open();
  v.syncUrl(CTX); v.syncUrl(CTX);
  assert.deepEqual(wrote, [`${SITE}?view=events`]);
});

test('openedBy: a fresh link, that page reloaded, Skelly\'s own address and a bare one are told apart (Dec 21 2026)', () => {
  const by = (search, entry) => createViewState({ search, entry, week: WEEK, storage: () => ({ getItem: () => null, setItem() {} }) }).openedBy;
  assert.equal(by('', null), 'bare');
  assert.equal(by('?region=austin', null), 'link');
  assert.equal(by('?region=austin', { city: 'link' }), 'link-again');
  assert.equal(by('?region=austin', { city: 'own' }), 'own');
});

test('Been to has its own address, kept by Saved only', () => {
  const v = open('?view=saved&show=been');
  assert.equal(v.state.been, true);
  assert.match(address(v), /view=saved&show=been/);
  v.state.section = 'events';
  assert.doesNotMatch(address(v), /show=/);
  assert.equal(open('?view=events&show=been').state.been, false);
});
