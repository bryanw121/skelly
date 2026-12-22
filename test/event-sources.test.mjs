// Listing-site events (lib/event-sources.js), from JSON-LD copied off AllEvents' Austin markets
// page and Visit Austin's events page on Nov 18, 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classify, isWanted, jsonLdEvents, mergeEvents, readEventSources, sameEvent, tidyTitle, toFeedEvent } from '../lib/event-sources.js';

const page = (f) => readFileSync(new URL(`./fixtures/events/${f}.html`, import.meta.url), 'utf8');
const REGION = { id: 'austin', center: [30.2672, -97.7431], radiusKm: 60, city: 'Austin' };
const TODAY = '2026-11-18';
const feedOf = (f, source = 'AllEvents') => jsonLdEvents(page(f)).map((o) => toFeedEvent(o, { source, region: REGION, today: TODAY })).filter(Boolean);

test('AllEvents markets: markets kept with their pins, classes and talks dropped, titles tidied', () => {
  assert.equal(jsonLdEvents(page('allevents-markets')).length, 15);
  const evs = feedOf('allevents-markets');
  assert.deepEqual(evs.map((e) => e.title), [
    'The Front Market', 'Full Moon Austin Witches Market @ The Brewtorium', 'Vibe Artisan Markets',
    'Full Moon Austin Witches Market @ Buzz Mill', 'Full Moon Austin Witches Market @ Yarrow & Sage South',
    'Austin Art & Craft Marketplace', 'Austin Holiday Handmade Expo', 'Kids Markets At Zach Theater',
  ]);
  const front = evs[0];
  assert.deepEqual([front.startDate, front.endDate, front.venue, front.city, front.kind, front.located, front.region], ['2026-11-21', '2026-11-22', 'Moody Amphitheater, 1400 Trinity St', 'Austin', 'popup', 'source', 'austin']);
  assert.ok(Number.isFinite(front.lat) && Number.isFinite(front.lng));
  assert.match(front.sourceUrl, /^https:\/\/allevents\.in\/austin\/the-front-market\//);
  assert.equal(evs.find((e) => /Handmade/.test(e.title)).kind, 'seasonal', 'holiday → seasonal');
  assert.equal(evs.find((e) => /Handmade/.test(e.title)).venue, '6100 Airport Boulevard', 'no "6100 Airport Blvd, 6100 Airport Boulevard"');
});

test('Visit Austin: its event list (no coordinates; the geocoder places them later)', () => {
  const evs = feedOf('visit-austin-events', 'Visit Austin');
  assert.deepEqual(evs.map((e) => [e.title, e.startDate, e.endDate, e.kind, e.venue]), [
    ['A Christmas Affair', '2026-11-18', '2026-11-22', 'seasonal', 'Palmer Events Center'],
    ['Miracle on 5th Street Christmas Pop-Up Bar', '2026-11-12', '2026-12-30', 'seasonal', 'The Eleanor'],
    ['Peppermint in the Park', '2026-11-12', '2027-01-03', 'seasonal', 'COTALAND'],
  ]);
  assert.ok(evs.every((e) => !('lat' in e)));
});

test('what is kept, and how it is sorted into kinds and tags', () => {
  assert.ok(isWanted('Holiday Vibe Market'));
  assert.ok(isWanted('Tiny Loaf pop-up'));
  assert.ok(!isWanted('In-person class: French Patisserie: From Scratch'));
  assert.ok(!isWanted('Business & Trade Summit 2026'));
  assert.ok(!isWanted('Comedy Night'), 'not a market, fair, festival or seasonal thing');
  assert.deepEqual(classify('Matcha pop-up at SoCo'), { kind: 'popup', tags: ['asian-inspired'] });
  assert.deepEqual(classify('Trail of Lights'), { kind: 'seasonal', tags: [] });
  assert.deepEqual(classify('Lunar New Year Night Market'), { kind: 'seasonal', tags: ['asian-inspired'] });
  assert.equal(tidyTitle('Full Moon Austin Witches Market @ The Brewtorium! ✨ Nov. 21'), 'Full Moon Austin Witches Market @ The Brewtorium');
  assert.equal(tidyTitle('Vibe Artisan Markets | AUSTIN'), 'Vibe Artisan Markets');
  assert.equal(tidyTitle('JAPAN Fes Texas Unlimited | All-You-Can-Eat Japanese Festival'), 'JAPAN Fes Texas Unlimited');
  assert.equal(tidyTitle('Austin Wine Festival - 40+ Types of Wine to Try Included'), 'Austin Wine Festival');
  assert.equal(tidyTitle('Pop-Up | Night'), 'Pop-Up | Night', 'a one-word name keeps its tail');
  assert.ok(!isWanted('The Peterson Brothers Live: Post-Thanksgiving Bash at The Continental Club'));
  assert.ok(!isWanted("Home Cookin': Holiday Recipes & Stories"));
  assert.ok(!isWanted('Friendsgiving: Make & Share a Holiday Meal Together'));
});

test('past events, far-away pins and non-https links are dropped', () => {
  const base = { '@type': 'Event', name: 'Night Market', url: 'https://example.test/e', location: { name: 'Plaza', geo: { latitude: 30.27, longitude: -97.74 } } };
  assert.ok(toFeedEvent({ ...base, startDate: '2026-11-20' }, { source: 'X', region: REGION, today: TODAY }));
  assert.equal(toFeedEvent({ ...base, startDate: '2026-11-01' }, { source: 'X', region: REGION, today: TODAY }), null);
  assert.equal(toFeedEvent({ ...base, startDate: '2026-11-20', location: { name: 'Dallas Plaza', geo: { latitude: 32.78, longitude: -96.8 } } }, { source: 'X', region: REGION, today: TODAY }), null);
  assert.equal(toFeedEvent({ ...base, startDate: '2026-11-20', url: 'http://example.test/e' }, { source: 'X', region: REGION, today: TODAY }), null);
});

test('sameEvent and mergeEvents: one listing per event, the other copy\'s pin borrowed, other feeds\' events kept', () => {
  const affairVA = { title: 'A Christmas Affair', startDate: '2026-11-18', endDate: '2026-11-22', venue: 'Palmer Events Center', source: 'Visit Austin', sourceUrl: 'https://www.austintexas.org/event/a-christmas-affair/387371/' };
  const affairIG = { title: 'A Christmas Affair', startDate: '2026-11-19', endDate: '2026-11-22', venue: 'Palmer Events Center, 900 Barton Springs Rd', source: 'Instagram @someone', sourceUrl: 'https://www.instagram.com/p/x/', lat: 30.26, lng: -97.75, located: 'address', price: '$25/day' };
  const brew = { title: 'Full Moon Austin Witches Market @ The Brewtorium', startDate: '2026-11-21', lat: 30.32592, lng: -97.7, source: 'AllEvents', sourceUrl: 'https://allevents.in/a' };
  const buzz = { title: 'Full Moon Austin Witches Market @ Buzz Mill', startDate: '2026-11-21', lat: 30.24173, lng: -97.72, source: 'AllEvents', sourceUrl: 'https://allevents.in/b' };
  assert.ok(sameEvent(affairVA, affairIG), 'overlapping dates, same title');
  assert.ok(!sameEvent(brew, buzz), 'same series, two places');
  const old = { title: 'Old Market', startDate: '2026-11-01', source: 'Instagram @x', sourceUrl: 'https://www.instagram.com/p/old/' };
  const muse = { title: 'Tiny Loaf Asian Milk Bread', startDate: '2026-11-21', endDate: '2026-11-29', source: 'Instagram', sourceUrl: 'https://www.instagram.com/p/y/' };
  const out = mergeEvents({ events: [affairIG, old, muse] }, [{ id: 'visit-austin', ok: true, events: [affairVA] }, { id: 'allevents-austin', ok: true, events: [brew, buzz] }], TODAY, ['Visit Austin', 'AllEvents']);
  assert.deepEqual(out.map((e) => e.title), ['A Christmas Affair', 'Full Moon Austin Witches Market @ Buzz Mill', 'Full Moon Austin Witches Market @ The Brewtorium', 'Tiny Loaf Asian Milk Bread']);
  const affair = out[0];
  assert.equal(affair.source, 'Visit Austin', 'the listing wins');
  assert.deepEqual([affair.lat, affair.venue, affair.price], [30.26, 'Palmer Events Center, 900 Barton Springs Rd', '$25/day'], 'borrowed pin, address and price');
  // A listing without a pin keeps the pin its last copy had, even from the same source.
  const pep = { title: 'Peppermint in the Park', startDate: '2026-11-12', endDate: '2027-01-03', venue: 'COTALAND', source: 'Visit Austin', sourceUrl: 'https://www.austintexas.org/event/p/1/' };
  const again = mergeEvents({ events: [{ ...pep, venue: 'COTALAND, 9201 Circuit of the Americas Blvd', lat: 30.13, lng: -97.64, located: 'address' }] }, [{ id: 'visit-austin', ok: true, events: [pep] }], TODAY, ['Visit Austin']);
  assert.deepEqual([again.length, again[0].lat, again[0].venue], [1, 30.13, 'COTALAND, 9201 Circuit of the Americas Blvd']);
  // A source that failed keeps its last events.
  const kept = mergeEvents({ events: [{ ...brew, sourceId: 'allevents-austin' }] }, [{ id: 'allevents-austin', ok: false, events: [] }], TODAY, ['AllEvents']);
  assert.equal(kept.length, 1);
});

test('readEventSources: each page read, a source fails only when all its pages do', async () => {
  const pages = { 'https://a.test/1': page('allevents-markets') };
  const get = async (u) => (pages[u] ? { ok: true, status: 200, text: pages[u] } : { ok: false, status: 404, text: '' });
  const [a, b] = await readEventSources({ sources: [
    { id: 'a', name: 'AllEvents', urls: ['https://a.test/1', 'https://a.test/2'] },
    { id: 'b', name: 'Other', urls: ['https://b.test/1'] },
  ] }, { get, today: TODAY, regions: [{ id: 'austin', name: 'Austin, TX', center: REGION.center, radiusKm: 60 }] });
  assert.deepEqual([a.ok, a.events.length, b.ok, b.events.length], [true, 8, false, 0]);
  assert.match(b.error, /404/);
});

test('isWanted: food gatherings (cook-offs, supper clubs, food trucks) are kept; classes and sign-up pages are not', async () => {
  const { isWanted } = await import('../lib/event-sources.js');
  assert.equal(isWanted("BT's 12th Annual Gumbo Cookoff"), true);
  assert.equal(isWanted('Sunday Supper Club at the Farm'), true);
  assert.equal(isWanted('Food Truck Friday'), true);
  assert.equal(isWanted("Jo's 20th Chili Cook-Off – Team Registration"), false, 'a sign-up page, not the event');
  assert.equal(isWanted('In-person class: Pasta Fresca'), false);
});

test('pageHours / fillHours: a listing event with no hours gets them from its own page, once', async () => {
  const { pageHours, fillHours } = await import('../lib/event-sources.js');
  const page = (start, end) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'Event', name: 'Market', startDate: start, endDate: end })}</script>`;
  assert.deepEqual(pageHours(page('2026-11-21T11:00:00-06:00', '2026-11-21T16:00:00-06:00'), '2026-11-21'), { startTime: '11:00', endTime: '16:00' });
  assert.deepEqual(pageHours(page('2026-11-21T17:00:00Z'), '2026-11-21'), {}, 'a UTC time is not the local hour');
  assert.deepEqual(pageHours(page('2026-11-21T00:00:00-06:00'), '2026-11-21'), {}, 'midnight is "no time given"');
  assert.deepEqual(pageHours(page('2026-11-22T11:00:00-06:00'), '2026-11-21'), {}, 'another day\'s event');
  const now = Date.parse('2026-11-19T12:00:00Z');
  const events = [
    { title: 'A', startDate: '2026-11-21', sourceUrl: 'https://x.test/a' },
    { title: 'B', startDate: '2026-11-21', sourceUrl: 'https://x.test/b' },
    { title: 'C', startDate: '2026-11-21', startTime: '09:00', sourceUrl: 'https://x.test/c' },
    { title: 'D', startDate: '2026-11-21', sourceUrl: 'https://blocked.test/d' },
  ];
  const asked = [];
  const get = async (url) => { asked.push(url); return { ok: true, text: url.endsWith('/a') ? page('2026-11-21T11:00:00-06:00') : '<p>nothing</p>' }; };
  const allowed = async (url) => !url.includes('blocked');
  const cache = {};
  assert.equal(await fillHours(events, cache, { get, allowed, now }), 2);
  assert.deepEqual(asked, ['https://x.test/a', 'https://x.test/b'], 'not the one with hours, not the one robots.txt closes');
  assert.equal(events[0].startTime, '11:00');
  assert.equal(events[1].startTime, undefined);
  // The next run asks nothing again; three days on, the page without hours is asked once more.
  const again = [{ title: 'A', startDate: '2026-11-21', sourceUrl: 'https://x.test/a' }, { title: 'B', startDate: '2026-11-21', sourceUrl: 'https://x.test/b' }];
  assert.equal(await fillHours(again, cache, { get, allowed, now: now + 3600e3 }), 0);
  assert.equal(again[0].startTime, '11:00', 'from the cache');
  assert.equal(await fillHours(again, cache, { get, allowed, now: now + 4 * 864e5 }), 1);
});

// One Instagram post can announce several dates or places (a pop-up's whole
// schedule in one flyer). The equal-URL shortcut in sameEvent used to run before
// the date and distance guards, so mergeEvents collapsed those rows into one —
// 16 DFW events were lost that way overnight on Nov 20→21, 2026.
test('sameEvent: one post announcing several dates is several events', () => {
  const url = 'https://www.instagram.com/p/Df4ys-Sgi2q/';
  const sat = { title: 'Mo Matcha pop-up', startDate: '2026-11-21', venue: 'Cedar Studio Tour, Dallas', source: 'Instagram @momatcha.dtx', sourceUrl: url };
  const sun = { title: 'Mo Matcha pop-up', startDate: '2026-11-22', venue: 'Concord Church, Dallas', source: 'Instagram @momatcha.dtx', sourceUrl: url };
  assert.ok(!sameEvent(sat, sun), 'same post, different dates');
  const both = mergeEvents({ events: [sun] }, [{ id: 's', ok: true, events: [sat] }], '2026-11-21', ['Other']);
  assert.equal(both.length, 2, 'both dates survive the merge');
});

test('sameEvent: one post, one date, two places with pins >1km apart is two events', () => {
  const url = 'https://www.instagram.com/p/Df4ys-Sgi2q/';
  const irving = { title: 'Mo Matcha pop-up', startDate: '2026-11-21', venue: '3601 Regent Blvd, Irving', lat: 32.88, lng: -96.95, source: 'Instagram @momatcha.dtx', sourceUrl: url };
  const dallas = { title: 'Mo Matcha pop-up', startDate: '2026-11-21', venue: 'Cedar Studio Tour, Dallas', lat: 32.78, lng: -96.8, source: 'Instagram @momatcha.dtx', sourceUrl: url };
  assert.ok(!sameEvent(irving, dallas), 'same post and date, two places');
  const both = mergeEvents({ events: [dallas] }, [{ id: 's', ok: true, events: [irving] }], '2026-11-21', ['Other']);
  assert.equal(both.length, 2, 'both places survive the merge');
});

test('sameEvent: the same post re-read for the same date and place still merges', () => {
  const url = 'https://www.instagram.com/p/Df4ys-Sgi2q/';
  const sat = { title: 'Mo Matcha pop-up', startDate: '2026-11-21', venue: 'Cedar Studio Tour, Dallas', source: 'Instagram @momatcha.dtx', sourceUrl: url };
  const again = { ...sat, title: 'Mo Matcha Pop-Up!' };
  assert.ok(sameEvent(sat, again), 'true duplicate re-scrape, title tweak and all');
  const one = mergeEvents({ events: [again] }, [{ id: 's', ok: true, events: [sat] }], '2026-11-21', ['Other']);
  assert.equal(one.length, 1);
});

test('sameEvent: similar titles on one date at different venues stay two events', () => {
  // List-only rows from different posts: title overlap (2 of 4 words) is under
  // the same-date threshold, so the title path keeps them apart.
  const cedar = { title: 'Mo Matcha at Cedar Studio Tour', startDate: '2026-11-22', source: 'Instagram @momatcha.dtx', sourceUrl: 'https://www.instagram.com/p/a/' };
  const concord = { title: 'Mo Matcha at Concord Church', startDate: '2026-11-22', source: 'Instagram @momatcha.dtx', sourceUrl: 'https://www.instagram.com/p/b/' };
  assert.ok(!sameEvent(cedar, concord), 'similar titles, different venues');
});

test('mergeEvents: a read that failed for one region still adds what the others found, and keeps the last copy', () => {
  const ev = (id, title, region) => ({ id, title, venue: 'Park', startDate: '2099-01-02', source: 'Weekly markets', sourceId: 'weekly-markets', region });
  const previous = { events: [ev('m-h', 'Heights Bazaar', 'houston')] };
  // Houston had no answer (ok: false); Austin's market is new this run.
  const out = mergeEvents(previous, [{ id: 'weekly-markets', ok: false, error: 'houston: timeout', events: [ev('m-a', 'Mueller Farmers Market', 'austin')] }], TODAY, ['Weekly markets']);
  assert.deepEqual(out.map((e) => e.id).sort(), ['m-a', 'm-h']);
});

test('mergeEvents: an event its source stops listing stays, unconfirmed, until 3 reads in a row and a day have missed it (#231)', () => {
  const ev = { id: 'e1', title: 'Holiday Market', startDate: '2026-12-05', source: 'AllEvents', sourceId: 'allevents-austin', sourceUrl: 'https://allevents.in/m' };
  const other = { id: 'e2', title: 'Other Fair', startDate: '2026-12-06', source: 'AllEvents', sourceId: 'allevents-austin', sourceUrl: 'https://allevents.in/o' };
  const run = (prev, today) => mergeEvents({ events: prev }, [{ id: 'allevents-austin', ok: true, events: [other] }], today, ['AllEvents']);
  const first = run([ev, other], '2026-11-28');
  const kept = first.find((e) => e.id === 'e1');
  assert.deepEqual([kept.missedReads, kept.unconfirmedSince], [1, '2026-11-28'], 'one read missed it: kept');
  const second = run(first, '2026-11-28');
  assert.deepEqual(second.find((e) => e.id === 'e1').missedReads, 2);
  const third = run(second, '2026-11-28');
  assert.ok(third.find((e) => e.id === 'e1'), 'three misses on the same day: still kept, a day hasn\'t passed');
  const fourth = run(third, '2026-11-29');
  assert.equal(fourth.find((e) => e.id === 'e1'), undefined, 'gone after 3+ misses and a day');
  // Listed again: it comes back clean, without the marks.
  const back = mergeEvents({ events: second }, [{ id: 'allevents-austin', ok: true, events: [other, ev] }], '2026-11-29', ['AllEvents']);
  const again = back.find((e) => e.id === 'e1');
  assert.deepEqual([again.missedReads, again.unconfirmedSince], [undefined, undefined]);
  // A past event isn't held, and another source's events aren't affected.
  const past = run([{ ...ev, startDate: '2026-11-20' }], '2026-11-28');
  assert.equal(past.find((e) => e.id === 'e1'), undefined);
});

test('readEventSources follow: a listing\'s linked event pages are read (robots.txt and the cap respected)', async () => {
  const { FOLLOW_MAX } = await import('../lib/event-sources.js');
  const ld = (o) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;
  const at = { '@type': 'Place', name: 'Zilker Park', address: { '@type': 'PostalAddress', streetAddress: '2100 Barton Springs Rd', addressLocality: 'Austin' } };
  const listing = `${ld({ '@type': 'ItemList', itemListElement: [{ '@type': 'ListItem', item: { '@type': 'Event', name: 'Holiday Market', url: 'https://v.test/event/holiday-market/1001/', startDate: '2026-12-19', location: at } }] })}
    <a href="/event/holiday-market/1001/">again</a> <a href="/event/trail-of-lights/1002/">Trail</a> <a href="https://v.test/event/blocked-lights/1003/">x</a>
    <a href="/event/gone-market/1004/">x</a> <a href="/events/december/">a list, not an event</a> <a href="https://other.test/event/x/1005/">elsewhere</a>`;
  const pages = {
    'https://v.test/events/': listing,
    // An event page's own data, with no url: the page's address is the link.
    'https://v.test/event/trail-of-lights/1002/': ld({ '@type': 'Event', name: 'Austin Trail of Lights', startDate: '2026-12-10', endDate: '2026-12-23', location: at }),
    'https://v.test/event/blocked-lights/1003/': ld({ '@type': 'Event', name: 'Blocked Lights', startDate: '2026-12-10', location: at }),
  };
  const asked = [];
  const get = async (u) => { asked.push(u); return pages[u] ? { ok: true, status: 200, text: pages[u] } : { ok: false, status: 404, text: '' }; };
  const allowed = async (u) => !u.includes('blocked');
  const src = { id: 'v', name: 'Visit Test', urls: ['https://v.test/events/'], follow: '^/event/[^/]+/\\d+/$' };
  const regions = [{ id: 'austin', name: 'Austin, TX', center: REGION.center, radiusKm: 60 }];
  const [r] = await readEventSources({ sources: [src] }, { get, today: TODAY, regions, allowed });
  assert.equal(r.ok, true, 'a missing event page does not fail the source');
  assert.deepEqual(r.events.map((e) => e.title).sort(), ['Austin Trail of Lights', 'Holiday Market']);
  assert.equal(r.events.find((e) => e.title === 'Austin Trail of Lights').sourceUrl, 'https://v.test/event/trail-of-lights/1002/');
  assert.deepEqual(asked, ['https://v.test/events/', 'https://v.test/event/trail-of-lights/1002/', 'https://v.test/event/gone-market/1004/'],
    'not the listed one again, not one robots.txt closes, not another site, not a list page');
  // Without a robots.txt answer nothing is followed; and a run reads at most FOLLOW_MAX event pages.
  asked.length = 0;
  await readEventSources({ sources: [src] }, { get, today: TODAY, regions });
  assert.deepEqual(asked, ['https://v.test/events/']);
  const many = Array.from({ length: FOLLOW_MAX + 5 }, (_, i) => `<a href="/event/e/${2000 + i}/">e</a>`).join('');
  asked.length = 0;
  await readEventSources({ sources: [src] }, { get: async (u) => { asked.push(u); return { ok: true, text: u.endsWith('/events/') ? many : '' }; }, today: TODAY, regions, allowed: async () => true });
  assert.equal(asked.length, 1 + FOLLOW_MAX);
});

test('readEventSources follow: what happened to the event pages is said, and none read is a failed read (#518)', async () => {
  const { followNote } = await import('../lib/event-sources.js');
  const { markShortAnswers } = await import('../lib/hedging.js');
  const ld = (o) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;
  const at = { '@type': 'Place', name: 'Zilker Park', address: { '@type': 'PostalAddress', streetAddress: '2100 Barton Springs Rd', addressLocality: 'Austin' } };
  const featured = (n) => ({ '@type': 'ListItem', item: { '@type': 'Event', name: `Holiday Market ${n}`, url: `https://v.test/event/holiday-market-${n}/${900 + n}/`, startDate: '2026-12-19', location: at } });
  const listing = `${ld({ '@type': 'ItemList', itemListElement: [1, 2, 3].map(featured) })}
    ${[1, 2, 3, 4].map((i) => `<a href="/event/linked-${i}/${1000 + i}/">x</a>`).join(' ')}`;
  const src = { id: 'v', name: 'Visit Test', urls: ['https://v.test/events/'], follow: '^/event/[^/]+/\\d+/$' };
  const regions = [{ id: 'austin', name: 'Austin, TX', center: REGION.center, radiusKm: 60 }];
  const blocked = async (u) => (u.endsWith('/events/') ? { ok: true, status: 200, text: listing } : { ok: false, status: 403, text: '' });
  // Every linked page refused: the 3 featured events alone are not a good read, whatever last time had.
  const [r] = await readEventSources({ sources: [src] }, { get: blocked, today: TODAY, regions, allowed: async () => true });
  assert.equal(r.ok, false);
  assert.equal(r.events.length, 3, 'what was read still counts');
  assert.deepEqual(r.followed, { links: 4, read: 0, closed: 0, failed: 4, last: 403 });
  assert.match(r.error, /none of its 4 event pages read/);
  assert.equal(followNote(r.followed), 'event pages: 0 of 4 read, 4 failed (last: 403)');
  // robots.txt closing them is said too.
  const [c] = await readEventSources({ sources: [src] }, { get: blocked, today: TODAY, regions, allowed: async (u) => u.endsWith('/events/') });
  assert.equal(followNote(c.followed), 'event pages: 0 of 4 read, 4 closed by robots.txt');
  // A short answer names its event pages, so the issue it opens says where to look.
  const some = async (u) => (u.endsWith('/events/') ? { ok: true, status: 200, text: listing } : u.includes('linked-1') ? { ok: true, status: 200, text: '' } : { ok: false, status: 429, text: '' });
  const [s] = await readEventSources({ sources: [src] }, { get: some, today: TODAY, regions, allowed: async () => true });
  assert.equal(s.ok, true);
  const before = { events: Array.from({ length: 7 }, (_, i) => ({ sourceId: 'v', startDate: '2026-12-20', title: `e${i}` })) };
  const [short] = markShortAnswers([s], before, TODAY);
  assert.equal(short.error, 'short answer: 3 upcoming events, 7 last time (kept the last ones); event pages: 1 of 4 read, 3 failed (last: 429)');
});

test('sameEvent / mergeEvents: listings from two cities are never one event, so no pin or venue crosses cities', () => {
  // Dec 2026: Visit Austin's Miracle on 5th Street took a Tacoma church's pin and was listed in Seattle.
  const miracle = { title: 'A Christmas Miracle Pop-Up Bar', startDate: '2026-11-12', endDate: '2026-12-30', venue: 'The Eleanor', source: 'Visit Austin', sourceId: 'visit-austin', sourceUrl: 'https://www.austintexas.org/event/miracle/380007/', region: 'austin' };
  const tacoma = { title: 'A Christmas Miracle', startDate: '2026-12-20', venue: 'Pacific Center Church, 3211 112th St E', source: 'AllEvents', sourceId: 'allevents-seattle', sourceUrl: 'https://allevents.in/tacoma/a-christmas-miracle/1', region: 'seattle', lat: 47.25, lng: -122.44, located: 'source', startTime: '18:30' };
  assert.equal(sameEvent(miracle, { ...tacoma, region: 'austin' }), true, 'the titles alone would match');
  assert.equal(sameEvent(miracle, tacoma), false);
  const out = mergeEvents({ events: [] }, [{ id: 'visit-austin', ok: true, events: [miracle] }, { id: 'allevents-seattle', ok: true, events: [tacoma] }], TODAY, ['Visit Austin', 'AllEvents']);
  const m = out.find((e) => e.sourceId === 'visit-austin');
  assert.deepEqual([m.region, m.lat, m.venue, m.startTime], ['austin', undefined, 'The Eleanor', undefined]);
  // A copy poisoned by an earlier run heals: the last feed's Seattle copy lends nothing.
  const healed = mergeEvents({ events: [{ ...miracle, region: 'seattle', lat: 47.25, lng: -122.44, located: 'source', venue: tacoma.venue }] }, [{ id: 'visit-austin', ok: true, events: [miracle] }], TODAY, ['Visit Austin']);
  assert.deepEqual([healed[0].region, healed[0].lat, healed[0].venue], ['austin', undefined, 'The Eleanor']);
});

test('mergeEvents: when two sources list one event, the more trusted source\'s dates win', async () => {
  const { sourceTrust } = await import('../lib/event-sources.js');
  const trust = sourceTrust({ sources: [
    { id: 'allevents-austin', urls: ['https://allevents.in/austin/markets'] },
    { id: 'visit-austin', urls: ['https://www.austintexas.org/events/'] },
  ] });
  assert.deepEqual([trust['allevents-austin'], trust.instagram, trust['visit-austin']], [1, 2, 3]);
  const ae = { title: 'Armadillo Christmas Bazaar', startDate: '2026-11-24', endDate: '2026-12-23', startTime: '18:30', venue: 'Palmer Events Center, 900 Barton Springs Rd', lat: 30.26, lng: -97.75, located: 'source', source: 'AllEvents', sourceId: 'allevents-austin', sourceUrl: 'https://allevents.in/austin/armadillo/1', region: 'austin' };
  const va = { title: 'Armadillo Christmas Bazaar', startDate: '2026-12-12', endDate: '2026-12-21', venue: 'Palmer Events Center', source: 'Visit Austin', sourceId: 'visit-austin', sourceUrl: 'https://www.austintexas.org/event/armadillo-christmas-bazaar/380009/', region: 'austin' };
  const results = [{ id: 'allevents-austin', ok: true, events: [ae] }, { id: 'visit-austin', ok: true, events: [va] }];
  const [m] = mergeEvents({ events: [] }, results, TODAY, ['AllEvents', 'Visit Austin'], trust);
  assert.deepEqual([m.source, m.startDate, m.endDate], ['Visit Austin', '2026-12-12', '2026-12-21']);
  assert.deepEqual([m.lat, m.venue], [30.26, 'Palmer Events Center, 900 Barton Springs Rd'], 'still borrows the pin and address');
  // Every AllEvents source, configured or added for a city, is ranked as an aggregator.
  const { readFileSync } = await import('node:fs');
  const { withCityListings } = await import('../lib/event-sources.js');
  const config = JSON.parse(readFileSync(new URL('../config/events.json', import.meta.url), 'utf8'));
  const all = withCityListings(config, [{ id: 'newcity', name: 'New City' }]);
  const t = sourceTrust(all);
  for (const s of all.sources) if ((s.urls ?? []).some((u) => u.includes('allevents.in'))) assert.equal(t[s.id], 1, s.id);
});
