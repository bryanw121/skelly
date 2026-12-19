// The Leagues and Tournaments tabs (web/programs.ts, moved out of app.js, #191): which ones a city
// lists, what each card says, and the heads-up over the day's list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPrograms, stillListed } from '../web/programs.ts';
import { current } from '../lib/programs/feed.js';
import { program } from '../lib/programs/common.js';
import { loadRegions } from '../lib/regions.js';
import { addDays } from '../web/dates.ts';

const FRI = '2026-11-20';
const AUSTIN = { id: 'austin', name: 'Austin, TX', stateName: 'Texas' };
const p = (id, extra = {}) => ({ ...program({ id, kind: 'league', org: 'Club', source_id: id, title: id, region: 'austin', state: 'TX', starts_on: '2026-12-06', ends_on: '2027-01-10', weekdays: ['Sunday'], status: 'open', ...extra }), checked_at: 'x' });
const cup = (id, extra = {}) => p(id, { kind: 'tournament', starts_on: '2026-12-05', ends_on: '2026-12-05', ...extra });
const tab = (programs, { region = AUSTIN, sport = 'volleyball', today = FRI } = {}) => createPrograms({ st: { sport }, feed: () => ({ generatedAt: 'x', programs }), region: () => region, today: () => today, ago: () => '2 hr ago' });
const ids = (rows) => rows.map((x) => x.id);
const card = (extra, opts) => tab([], opts).view(p('x', extra));
const groups = (list, kind, opts) => { const t = tab(list, opts); return t.sections(kind, t.list(kind)).filter((s) => s.cards.length).map((s) => [s.title, ...s.cards.map((c) => c.key)]); };

test('a sign-up that closed yesterday is gone today, though the feed is from yesterday', () => {
  const list = [p('closed', { registration_deadline: addDays(FRI, -1) }), p('last day', { registration_deadline: FRI }), p('over', { starts_on: '2026-10-01', ends_on: addDays(FRI, -1) })];
  assert.deepEqual(ids(tab(list).list('league')), ['last day'], 'app.js kept "closed", with "-1 days left"');
  assert.deepEqual(groups(list, 'league'), [['Closing this week', 'last day']]);
});

test('the page drops exactly what the next feed build would', () => {
  const days = [null, addDays(FRI, -1), FRI, addDays(FRI, 1)];
  for (const ends_on of days) for (const registration_deadline of days) assert.equal(stillListed({ ends_on, registration_deadline }, FRI), current({ ends_on, registration_deadline }, FRI), `${ends_on} ${registration_deadline}`);
});

test('no card ever counts down to a day that has passed', () => {
  for (let n = -10; n <= 10; n++) for (const key of ['registration_deadline', 'price_changes_on']) {
    for (const s of tab([p('x', { [key]: addDays(FRI, n), team_price: '$100' })]).list('league').map(tab([]).view)) assert.doesNotMatch(s.badge, /-\d/, `${key} ${n}`);
  }
});

test('an early-bird price is shown through its last day; after it, the sign-up page has the price', () => {
  const early = (n) => card({ team_price: '$400', individual_price: '$60', price_note: 'Early bird', price_changes_on: addDays(FRI, n) });
  assert.deepEqual([early(5).badge, early(1).badge, early(0).badge], ['', 'Price goes up after tomorrow', 'Early bird ends today']);
  assert.deepEqual(early(0).prices, [{ amount: '$400', per: 'team' }, { amount: '$60', per: 'free agent' }]);
  assert.deepEqual(early(0).notes, ['Early bird until Fri, Nov 20; the price goes up after.']);
  assert.deepEqual([early(-1).badge, early(-1).prices, early(-1).notes], ['', [], []]);
  assert.deepEqual(card({ individual_price: '$60' }).prices, [{ amount: '$60', per: 'per player' }]);
});

test('how long sign-up stays open, and what a closed or full one says', () => {
  const at = (n, extra) => { const c = card({ registration_deadline: addDays(FRI, n), ...extra }); return [c.badge, c.deadline]; };
  assert.deepEqual([at(0), at(1), at(7), at(8)], [['Last day to sign up', 'Sign up by Fri, Nov 20'], ['1 day left', 'Sign up by Sat, Nov 21'], ['7 days left', 'Sign up by Fri, Nov 27'], ['', 'Sign up by Sat, Nov 28']]);
  assert.deepEqual([at(1, { status: 'waitlist' }), at(1, { status: 'full' }), at(1, { status: 'closed' })], [['1 day left', 'Waitlist'], ['', 'Full'], ['', 'Registration closed']]);
  assert.equal(at(30, { status: 'closed', registration_opens: '2026-12-01' })[1], 'Opens Tue, Dec 1');
  const full = card({ status: 'full', signup_url: 'https://club.test/x' });
  assert.deepEqual([full.dim, full.signup], [true, { url: 'https://club.test/x', label: 'See details', aria: "See x on Club's site" }]);
});

test('when it is on', () => {
  assert.deepEqual(card({ weekdays: ['Sunday', 'Monday'] }).when, { bold: 'Sundays & Mondays', text: 'Sun, Dec 6 – Sun, Jan 10' });
  assert.deepEqual(card({ weekdays: [], ends_on: null }).when, { bold: '', text: 'from Sun, Dec 6' });
  assert.deepEqual(card({ ends_on: null, starts_on: FRI }).when, { bold: 'Sundays', text: 'Fri, Nov 20' });
  assert.deepEqual(tab([]).view(cup('c', { ends_on: '2026-12-06' })).when, { bold: 'Sat, Dec 5 – Sun, Dec 6', text: '' });
  assert.equal(card({ starts_on: null }).when, null);
});

test('who, where and the details, from what the page says; only https links', () => {
  const c = card({ surface: 'sand', series: 'nagva', venue: 'Courts', address: '1 Main St', city: 'Waco', region: null, format: 'Coed 4s', waitlist_on: FRI, source_url: 'https://club.test', signup_url: 'javascript:alert(1)',
    divisions: [{ name: 'A', cap: 12, confirmed: 7 }, { name: 'B', cap: 8 }, { name: 'BB', confirmed: 3 }, { name: 'C' }] });
  assert.deepEqual([c.kind, c.org, c.signup, c.source, c.checked], ['League · Sand · NAGVA', 'Club · Courts · Waco', null, 'https://club.test', 'Checked 2 hr ago']);
  assert.deepEqual(c.divisions.map((d) => d.teams), ['7 of 12 teams confirmed', 'up to 8', '3 confirmed', '']);
  assert.deepEqual([c.notes, c.place], [['Coed 4s', 'New teams go on a waitlist from Fri, Nov 20.'], { address: '1 Main St', to: 'Courts, 1 Main St' }]);
  assert.deepEqual([card({ city: 'Austin', venue: 'Gym' }).org, card({ address: '1 Main St' }).place.to], ['Club · Gym', '1 Main St']);
});

test('leagues go by deadline; tournaments by month, then the rest of the state', () => {
  const list = [p('later', { registration_deadline: '2026-12-20' }), p('soon', { registration_deadline: addDays(FRI, 2) }), p('full', { status: 'full' }), p('unknown', { status: null }), p('dallas', { region: 'dallas' }), p('pickle', { sport: 'pickleball' }),
    cup('jan', { starts_on: '2027-01-09', ends_on: '2027-01-09' }), cup('dec'), cup('tba', { starts_on: null, ends_on: null }), cup('waco', { region: null }), cup('waco first', { region: null, starts_on: '2026-11-28' }), cup('houston', { region: 'houston' }), cup('tulsa', { region: null, state: 'OK' })];
  assert.deepEqual(groups(list, 'league'), [['Closing this week', 'soon'], ['Open', 'later', 'unknown'], ['Not open yet, full or closed', 'full']]);
  assert.deepEqual(groups(list, 'tournament'), [['December 2026', 'dec'], ['January 2027', 'jan'], ['Date to be announced', 'tba'], ['Elsewhere in Texas', 'waco first', 'waco']]);
  assert.deepEqual(ids(tab(list, { sport: 'pickleball' }).list('league')), ['pickle']);
  const tulsa = { id: 'okc', name: 'Oklahoma City, OK' };
  assert.deepEqual(groups(list, 'tournament', { region: tulsa }), [['Elsewhere in the state', 'tulsa']], 'data from before stateName');
  assert.deepEqual(tab(list).hosts([p('a'), p('b', { org: 'Zed' }), p('c', { org: 'Zed' }), p('d', { org: 'Ace' })]), [['Zed', 2], ['Ace', 1], ['Club', 1]]);
});

test('every city names its state, so a new one needs no code', () => {
  for (const { info } of loadRegions()) assert.ok(info.stateName, `config/regions/${info.id}/region.json: add "stateName" (the Tournaments tab's "Elsewhere in …")`);
});

test("the day's heads-up: a sign-up closing today, else a price ending today, only here and only if open", () => {
  const closing = { registration_deadline: FRI }, price = { price_changes_on: FRI };
  const of = (...list) => tab(list).headsUp();
  assert.deepEqual(of(p('A', closing)), { to: 'leagues', lead: 'Sign-ups closing today:', text: 'A' });
  assert.deepEqual(of(cup('B', price)), { to: 'tournaments', lead: "Last day at today's price:", text: 'B' });
  assert.deepEqual(of(p('A', closing), cup('C', closing), cup('B', price)), { to: 'leagues', lead: 'Sign-ups closing today:', text: '2 leagues and tournaments' });
  assert.equal(of(p('A', { ...closing, status: 'full' }), cup('W', { ...closing, region: null }), p('later')), null);
});
