// The Austin list opened with posts that weren't events or weren't in Austin (Dec 21 2026). The
// titles, places and accounts here are the ones that were live that day.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isNotAnEvent, saysNothing, tidyPosts } from '../lib/event-posts.js';
import { publishedEvents } from '../lib/event-publish.js';
import { readInstagramAccounts } from '../lib/event-fixes.js';
import { loadRegions } from '../lib/regions.js';

const regions = loadRegions().map((r) => r.info);
let n = 0;
const post = (title, venue, handle, name = handle, extra = {}) => ({ id: `p${++n}`, title, venue, city: 'Austin', region: 'austin', kind: 'seasonal', startDate: '2026-12-19', source: `Instagram @${handle}`, description: `Posted by ${name} on Instagram. See the post for details.`, ...extra });
const run = (events, opts = {}) => tidyPosts(events, { regions, accounts: ['waterloorecords'], defaultRegion: 'austin', ...opts });
const shown = (r) => r.events.map((e) => [e.title, e.region]);

test('posts that are not events are left out', () => {
  for (const t of ['PHOTOGRAPHER NEEDED', '2026 VOLUNTEER BIKE ASSEMBLY', 'EAST TEXAS, WE NEED YOUR HELP', 'We have made the tough choice to having to CANCEL tomorrow Sundays Market due to', 'CALLING ALL MAKERS, CREATORS & VINTAGE VENDORS', 'VENDOR SPOTLIGHT: THE GOOD POUCH', 'CHRISTMAS GIVEAWAY', 'We want to send a huge THANK YOU to McFly’s Pub', 'Please Share']) assert.ok(isNotAnEvent(t), t);
  for (const t of ['Holiday Vendor Market', 'Winter Market', 'Makers Fair', 'GIVEAWAY + THE CUTEST CHRISTMAS TEA TIME', 'Free Sunday market in East Austin']) assert.ok(!isNotAnEvent(t), t);
});

test('a post is in a city only when something says so', () => {
  const r = run([
    post('NASHVILLE, let’s finish that holiday shopping', 'Assembly Food Hall at Fifth + Broadway', 'happily_ever_sip_and_shop', 'Happily Ever Sip & Shop'),
    post('Holiday Vendor Market Weekend', 'Assembly Food Hall', 'happily_ever_sip_and_shop', 'Happily Ever Sip & Shop'),
    post('SAN ANTONIO, THIS IS OUR LAST POP-UP IN YOUR CITY FOR 2026', 'theweekendmarketatarborpark', 'crankygrannys', 'Best Cinnamon Rolls|Austin,TX'),
    post('DALLAS, THIS IS OUR LAST POP-UP IN YOUR CITY FOR 2026', 'the_market_on_the_strip', 'crankygrannys', 'Best Cinnamon Rolls|Austin,TX'),
    post('Holiday market', 'Houston Farmers Market on Airline', 'thevintagepops', 'The Vintage Pops'),
    post('Santa market', 'Stillwater RV Resort', 'localvendormarket', 'Local Vendor Market'),
    post('Free Week party', 'Free Week', 'waterloorecords', 'Waterloo Records'),                      // listed by hand
    post('Winter market', 'Contracommon', 'contracommon', 'CONTRA/COMMON', { lat: 30.3, lng: -97.9 }), // pinned
    post('Merry market', 'the Merry Makers Market', 'contracommon', 'CONTRA/COMMON', { startDate: '2026-12-22' }), // its other post is
    post('Art market', 'The Shops', 'discoverclearfork', 'Clearfork', { region: 'dallas' }),            // placed there by discovery
  ]);
  assert.deepEqual(shown(r), [
    ['DALLAS, THIS IS OUR LAST POP-UP IN YOUR CITY FOR 2026', 'dallas'], ['Holiday market', 'houston'],
    ['Free Week party', 'austin'], ['Winter market', 'austin'], ['Merry market', 'austin'], ['Art market', 'dallas'],
  ]);
  assert.match(r.changes.join('\n'), /in Nashville, not a city Skelly covers/);
});

test("a street named after a city isn't that city", () => {
  assert.deepEqual(shown(run([post('Singles mixer', 'The Kennedy | 3210 W Dallas St', 'houstonhotspots', 'Marissa | Houston, TX', { region: 'houston' })])), [['Singles mixer', 'houston']]);
});

test("one account's posts about one day and place are one event, under the title that says most", () => {
  const at = (t, x) => post(t, '10135 Jensen Dr, Houston, TX 77093', 'giftshack_markets', 'Gift Shack Markets', { region: 'houston', ...x });
  const r = run([at('THIS SUNDAY', { startTime: '11:00', endTime: '16:00' }), at('Holiday Posada'), at('What a year'), at('Night market', { startTime: '19:00' }), at('Holiday Posada', { startDate: '2026-12-27' })]);
  assert.deepEqual(r.events.map((e) => [e.title, e.startDate, e.startTime]), [['Holiday Posada', '2026-12-19', '11:00'], ['Night market', '2026-12-19', '19:00'], ['Holiday Posada', '2026-12-27', undefined]]);
});

test('a title that says nothing is replaced with what and where', () => {
  for (const t of ['YOU GUYS', 'Happy almost weekend, Austin', 'Ft', 'Want in', 'Tis the season']) assert.ok(saysNothing(t), t);
  for (const t of ['Lake Austin Lights', 'Our next Twilight Market is January 23', 'Omotenashi ATX', 'Peppermint in the Park']) assert.ok(!saysNothing(t), t);
  const r = run([
    post('Happy almost weekend, Austin', 'Cedar Park Market Days', 'popabout.austin', 'Popabout Austin', { kind: 'popup' }),
    post('YOU GUYS', '633 Hobson Ln', 'shop_atx', 'The Shop | Vintage'),
    post('Come see us, you will love it', '201 Brazos Street, Austin', 'atxwithmegan', 'Megan | Austin Creator'),
    post('**Winter market**', '**The Hall ATX**', 'x_atx'),
  ]);
  assert.deepEqual(r.events.map((e) => e.title), ['Event at Cedar Park Market Days', 'Holiday event at The Shop', 'Holiday event at 201 Brazos Street', 'Winter market']);
});

test('events with their own description are untouched, and a second pass changes nothing', () => {
  const listing = { ...post('YOU GUYS', 'Hall', 'a'), source: 'AllEvents', description: 'A party.' };
  const found = { ...post('Matcha, you and me', 'Hall', 'a'), description: 'Matcha pop-up at the hall.' };
  assert.deepEqual(run([listing, found]), { events: [listing, found], changes: [] });
  const once = run([post('YOU GUYS', '1 Main St', 'shop_atx', 'The Shop')]);
  assert.deepEqual(run(once.events), { events: once.events, changes: [] });
});

test('the site and the database both publish cleaned posts', () => {
  const ig = readInstagramAccounts();
  assert.ok(ig.accounts.length > 10 && ig.defaultRegion);
  const { events, log } = publishedEvents([post('PHOTOGRAPHER NEEDED', 'Hall', 'x_atx'), post('Winter market', 'Hall', 'x_atx')], { regions, today: '2026-12-19', instagram: ig });
  assert.deepEqual(events.map((e) => e.title), ['Winter market']);
  assert.match(log.join('\n'), /post: PHOTOGRAPHER NEEDED: not an event/);
  for (const f of ['split-events', 'load-events']) assert.match(readFileSync(new URL(`../scripts/${f}.mjs`, import.meta.url), 'utf8'), /publishedEvents\([\s\S]*?instagram: readInstagramAccounts\(\)/, f);
});
