// Site end to end: starts the real dev server (server.js on a free port), opens the page in
// Chromium with the clock fixed at Sunday Oct 25 2026, 5pm in Austin, and answers the data
// files from the synthetic schedule / courts below. Every request that isn't to our server
// (Google Fonts, venues) is aborted, and /api/* never reaches the real handlers' network.
//
//   npm run test:e2e                     needs `npx playwright install chromium` once
//   CHROMIUM_PATH=/path/to/chrome ...    use an already-installed Chromium instead (set it in .env)
import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { splitEvents } from '../lib/events-split.js';
import { eventIndex, searchIds } from '../lib/event-index.js';
import { programParts, scheduleParts } from '../lib/city-parts.js';
import { placeRows, sourceRows } from '../lib/city-parts-db.js';
import { occurrenceDate, toOccurrences } from '../lib/occurrences.js';
import { chromium } from 'playwright';
import { nextEvents, withEvents } from '../lib/city-page.js';
import { stillOn } from '../web/home.js';
import { repoPath, loadEnv } from '../lib/paths.js';
import { OFFLINE } from './offline.mjs';

loadEnv();

const CLOCK = new Date('2026-10-25T22:00:00Z'); // Sun Oct 25, 5:00pm CDT
const TODAY = '2026-10-25';
const TOMORROW = '2026-10-26';
const SIGNUP = 'https://example.test/signup';

// --- fixture data (synthetic: no real hosts or people) ------------------------------------

const base = { sport: 'volleyball', region: 'austin', timezone: 'America/Chicago', verifiedAt: TODAY };
const SESSIONS = [
  { ...base, id: 'vw-morning', sourceId: 'volleyworld', date: TODAY, start: '09:00', end: '11:00', title: 'Morning Adult Training', venue: 'Volleyworld (Georgetown)', city: 'Georgetown', surface: 'indoor', type: 'Training', signup: { url: `${SIGNUP}/morning`, label: 'Book on Volleyworld' }, source: `${SIGNUP}/morning` },
  { ...base, id: 'sand-now', sourceId: 'atxbeach', date: TODAY, start: '16:00', end: '18:00', title: 'Afternoon Sand Open Play', venue: 'ATX Beach', city: 'North Austin', surface: 'sand', type: 'Open play', price: '$10', signup: { url: `${SIGNUP}/sand-now`, label: 'Drop in', dropIn: true }, source: `${SIGNUP}/sand-now` },
  { ...base, id: 'vw-canceled', sourceId: 'volleyworld', date: TODAY, start: '17:30', end: '19:00', title: 'Canceled Adult Training', venue: 'Volleyworld (Georgetown)', city: 'Georgetown', surface: 'indoor', type: 'Training', canceled: true, signup: { url: `${SIGNUP}/canceled`, label: 'Book on Volleyworld' }, source: `${SIGNUP}/canceled` },
  { ...base, id: 'vw-evening', sourceId: 'volleyworld', date: TODAY, start: '18:00', end: '20:00', title: 'Evening Indoor Open Gym', venue: 'Volleyworld (Pflugerville)', city: 'Pflugerville', surface: 'indoor', type: 'Open play', level: 'Adults', capacity: 12, spotsLeft: 3, signup: { url: `${SIGNUP}/evening`, label: 'Book on Volleyworld' }, source: `${SIGNUP}/evening` },
  { ...base, id: 'reclub-TREE01', sourceId: 'reclub', date: TODAY, start: '19:00', end: '22:00', title: 'Sunday Coed Net Volleyball', venue: 'Roots · Treehouse Gym', city: 'N. Austin', surface: 'indoor', type: 'Open play', facility: 'treehouse', checkFailed: TODAY, signup: { url: `${SIGNUP}/reclub`, label: 'Sign up on Reclub' }, source: `${SIGNUP}/reclub` },
  { ...base, id: 'manual-sand-sun', sourceId: 'manual', days: ['Sun'], start: '19:00', end: '22:00', title: 'Sunday Sand Social', venue: 'ATX Beach', city: 'North Austin', surface: 'sand', type: 'Open play', verifiedAt: '2026-10-20', sourceChanged: TODAY, signup: { url: `${SIGNUP}/social`, label: 'RSVP' }, source: `${SIGNUP}/social` },
  { ...base, id: 'manual-league', sourceId: 'manual', days: ['Sun'], start: null, end: null, title: 'Sunday Indoor League', venue: 'Volleyworld (Pflugerville)', city: 'Pflugerville', surface: 'indoor', type: 'League', source: `${SIGNUP}/league` },
  { ...base, sport: 'ice_skating', id: 'rink-public', sourceId: 'rink', date: TODAY, start: '14:00', end: '16:00', title: 'Public Skating', venue: 'Example Ice Rink', city: 'Cedar Park', surface: 'indoor', type: 'Public skate', rink: 'Silver Rink', price: '$14 · skates $6', signup: { url: `${SIGNUP}/rink`, label: 'Public skating info' }, source: `${SIGNUP}/rink` },
  { ...base, sport: 'ice_skating', id: 'rink-late', sourceId: 'rink', date: TODAY, start: '16:30', end: '17:30', title: 'Evening Session', venue: 'Example Ice Rink', city: 'Cedar Park', surface: 'indoor', type: 'Public skate', rink: 'Silver Rink', signup: { url: `${SIGNUP}/rink-late`, label: 'Public skating info' }, source: `${SIGNUP}/rink-late` },
  { ...base, sport: 'ice_skating', id: 'rink-adult', sourceId: 'rink', date: TODAY, start: '19:30', end: '21:00', title: 'Adult Skate', venue: 'Example Ice Rink', city: 'Cedar Park', surface: 'indoor', type: 'Adult skate', rink: 'Gold Rink', signup: { url: `${SIGNUP}/rink-adult`, label: 'Rink calendar' }, source: `${SIGNUP}/rink-adult` },
  { ...base, sport: 'ice_skating', id: 'pop-up', sourceId: 'manual', days: ['Sun'], start: '18:00', end: '21:00', title: 'Holiday Rink', venue: 'Example Plaza Rink', city: 'Downtown', surface: 'outdoor', type: 'Public skate', signup: { url: `${SIGNUP}/pop-up`, label: 'Timed tickets' }, source: `${SIGNUP}/pop-up` },
  { ...base, id: 'aces-moved', sourceId: 'aces', date: TOMORROW, start: '20:00', end: '22:00', title: 'ACES Monday Open Play', venue: 'Volleyworld (Pflugerville)', city: 'Pflugerville', surface: 'indoor', type: 'Open play', status: 'rescheduled', previousStart: `${TOMORROW} 19:30`, alsoOn: [{ sourceId: 'reclub', id: 'reclub-DUP', title: 'ACES Monday', signup: { url: `${SIGNUP}/reclub-dup` } }], signup: { url: `${SIGNUP}/aces`, label: 'Sign up' }, source: `${SIGNUP}/aces` },
  { ...base, id: 'vw-monday', sourceId: 'volleyworld', date: TOMORROW, start: '19:30', end: '21:00', title: 'Monday Night Training', venue: 'Volleyworld (Georgetown)', city: 'Georgetown', surface: 'indoor', type: 'Training', signup: { url: `${SIGNUP}/monday`, label: 'Book on Volleyworld' }, source: `${SIGNUP}/monday` },
];
const SCHEDULE = {
  schemaVersion: 2,
  generatedAt: '2026-10-25T21:13:00.000Z',
  sources: [
    { id: 'volleyworld', name: 'Volleyworld', sport: 'volleyball', region: 'austin', ok: true, count: 4, checkedAt: '2026-10-25T21:12:00.000Z' },
    { id: 'reclub', name: 'Reclub', sport: 'volleyball', region: 'austin', ok: false, error: 'HTTP 503', kept: 1, checkedAt: '2026-10-25T21:12:30.000Z' },
    { id: 'rink', name: 'Example Ice Rink', sport: 'ice_skating', region: 'austin', ok: true, count: 2, checkedAt: '2026-10-25T21:12:40.000Z' },
  ],
  sessions: SESSIONS,
  publicCourts: { note: 'Free, first come first served.', courts: [
    { park: 'Lakeside Park', surface: 'sand', courts: 2, lights: true },
    { park: 'Riverside Field', surface: 'grass', courts: 1 },
  ] },
};
/** The cities, for tests that aren't about them: one. */
const ONE_CITY = { generatedAt: '2026-10-25T21:13:00.000Z', regions: [{ id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago', center: [30.2672, -97.7431], sports: ['volleyball', 'pickleball', 'ice_skating'] }] };
const COURTS = {
  fetchedAt: '2026-10-25T21:55:00.000Z', from: TODAY, days: 7, errors: [],
  venues: [{
    id: 'treehouse', region: 'austin', calendar: 'https://treehousegym.skedda.com/booking', calendarDay: 'https://treehousegym.skedda.com/booking?viewdate={date}', hours: Array(7).fill(['06:00', '23:00']),
    facilities: [{ id: 'treehouse', name: 'Roots · Treehouse Gym', city: 'N. Austin', surface: 'indoor', courts: [
      { name: 'Court #1', days: { [TODAY]: [['19:00', '22:00']] } }, // lines up with reclub-TREE01: open to sign up
      { name: 'Court #2', days: { [TODAY]: [['08:00', '10:00']] } }, // a private booking
    ] }],
  }],
};

const OWNER_KEY = 'good-owner-key-1';
const USAGE_STATS = {
  days: 7,
  summary: { online_now: 3, visitors: 41, visits: 77, returning_pct: 29, busiest_minute: 5, busiest_at: 'Sat 11/21 11:02 am', searches: 12 },
  daily: Array.from({ length: 7 }, (_, i) => ({ day: `2026-11-${String(16 + i).padStart(2, '0')}`, visitors: i + 2, visits: i + 4 })),
  uses: [{ what: 'Events', visitors: 30 }, { what: 'Volleyball', visitors: 12 }],
  cities: [{ place: 'Austin, TX', visitors: 33 }, { place: 'Houston, TX', visitors: 8 }],
  searches: [{ q: 'roller skating', searches: 4, results: 0 }, { q: 'matcha', searches: 3, results: 5 }],
  outs: [{ link: 'Instagram', taps: 9 }],
  devices: [{ device_type: 'Phone', visitors: 35 }, { device_type: 'Computer', visitors: 6 }],
};

// --- server, browser, per-test page -------------------------------------------------------

let server, origin, browser, context, page, apiCalls;

before(async () => {
  server = spawn(process.execPath, [repoPath('server.js')], { env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  origin = await new Promise((resolve, reject) => {
    let out = '';
    server.stdout.on('data', (d) => {
      out += d;
      const port = out.match(/localhost:(\d+)/)?.[1];
      if (port) resolve(`http://127.0.0.1:${port}`);
    });
    server.on('exit', (code) => reject(new Error(`server.js exited (${code}): ${out}`)));
  });
  // WebGL for the Map view: headless Chrome only offers it through SwiftShader when asked.
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: [...OFFLINE, '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
});

after(async () => {
  await browser?.close();
  server?.kill();
});

/** A fresh page (own localStorage) with data answered by `data` and the clock fixed. */
const titlesWithVenue = async () => (await page.locator('#list .sx-row .hm-m').allTextContents()).map((m) => m.split(' · ')[1]);

let pageErrors = [];
let dataCalls = []; // the data files the page asked for
let hits = []; // /api/hit batches the page sent (usage metrics)
// The app defaults to Events; the sports tests open an explicit sports view (/?view=openplay
// or a sport/region link, which the app also reads as sports). `waitFor` is what the page
// shows when its data arrives (the events list in the Events view, the session list in Sports).
async function open({ where = null, programs = null, schedule = SCHEDULE, courts = COURTS, events = null, apiCourts = { status: 500, body: '{"error":"down"}' }, index = ONE_CITY, regions = {}, occurrences = {}, maps = null, url = '/?view=openplay', timezoneId = 'America/Los_Angeles', clock = CLOCK, geolocation = null, touch = false, usage = false, locateOnOpen = false, split = false, setup = null, waitFor = '#list .sx-row, #list .error, #list .empty' } = {}) {
  // The service worker would fetch around page.route's fixtures: off here, on in its own test (#258).
  context = await browser.newContext({ serviceWorkers: 'block', timezoneId, locale: 'en-US', ...(geolocation ? { geolocation, permissions: ['geolocation'] } : {}), ...(touch ? { hasTouch: true } : {}) }); // viewer elsewhere: the page still shows Austin time
  page = await context.newPage();
  pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.clock.setFixedTime(clock);
  apiCalls = []; hits = []; dataCalls = [];
  if (usage) await page.addInitScript(() => localStorage.setItem('skelly.usage', 'on'));
  if (locateOnOpen) await page.addInitScript(() => localStorage.setItem('skelly.locateOnOpen', 'on')); // test browsers skip it otherwise
  await page.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.origin !== origin) return route.abort(); // fonts, venues: never leave the machine
    const json = (v, status = 200) => route.fulfill({ status, contentType: 'application/json', body: typeof v === 'string' ? v : JSON.stringify(v) });
    if (u.pathname === '/api/usage') { // the owner's Usage page: one good key
      const key = JSON.parse(route.request().postData() || '{}').key;
      if (key !== OWNER_KEY) return json({ error: 'wrong-key' }, 401);
      return json(USAGE_STATS);
    }
    if (u.pathname === '/api/hit') { hits.push(JSON.parse(route.request().postData() || '{}')); return route.fulfill({ status: 204 }); }
    if (u.pathname.startsWith('/api/')) {
      apiCalls.push(u.pathname + u.search);
      if (u.pathname === '/api/courts') return json(apiCourts.body, apiCourts.status);
      if (u.pathname === '/api/where') return json({ region: where }); // the nearest covered city, as the site's server would say
      return json({ id: u.searchParams.get('session'), status: 'changed', changes: ['start'] }); // any live check
    }
    if (u.pathname.startsWith('/data/')) dataCalls.push(u.pathname);
    // `index: null`: the list of cities didn't load, so the page uses the combined schedule.
    if (u.pathname === '/data/index.json') return index ? json(index) : route.fulfill({ status: 404, body: 'Not found' });
    // The events feed per city, as pages.yml publishes it (#258): only when the test asks.
    const evr = u.pathname.match(/^\/data\/regions\/([a-z-]+)\/events\.json$/);
    if (evr) return split && events && splitEvents(events).files[evr[1]] ? json(splitEvents(events).files[evr[1]]) : route.fulfill({ status: 404, body: 'Not found' });
    if (u.pathname === '/data/events-summary.json') return split && events ? json(splitEvents(events).summary) : route.fulfill({ status: 404, body: 'Not found' });
    const reg = u.pathname.match(/^\/data\/regions\/([a-z-]+)\/schedule\.json$/);
    if (reg && index === ONE_CITY) return schedule ? json(schedule) : json('{"error":"nope"}', 500);
    if (reg) return regions[reg[1]] ? json(regions[reg[1]]) : route.fulfill({ status: 404, body: 'Not found' });
    const occ = u.pathname.match(/^\/data\/regions\/([a-z-]+)\/occurrences\.json$/);
    if (occ) return occurrences[occ[1]] ? json(occurrences[occ[1]]) : route.fulfill({ status: 404, body: 'Not found' });
    if (u.pathname === '/data/schedule.json') return schedule ? json(schedule) : json('{"error":"nope"}', 500);
    if (u.pathname === '/data/courts.json') return courts ? json(courts) : route.fulfill({ status: 404, body: 'Not found' });
    if (u.pathname === '/data/programs.json') return programs ? json(programs) : route.fulfill({ status: 404, body: 'Not found' });
    if (u.pathname === '/data/events.json') return events ? json(events) : route.fulfill({ status: 404, body: 'Not found' });
    // Map view: maps.json says which regions have a map; the map file, fonts and icons aren't served
    // (pins and the place panel don't need them).
    if (u.pathname === '/maps/maps.json') return maps ? json(maps) : route.fulfill({ status: 404, body: 'Not found' });
    if (u.pathname.startsWith('/maps/')) return route.fulfill({ status: 404, body: 'Not found' });
    return route.continue(); // index.html, its scripts and styles.css from server.js
  });
  if (setup) await setup(page); // a test's own routes, over the ones above
  await page.goto(`${origin}${url}`);
  await page.locator(waitFor).first().waitFor({ state: 'attached' });
}

beforeEach(() => { apiCalls = []; });
afterEach(async () => { await context?.close(); context = null; });

const rows = () => page.locator('#list .sx-row');
const titles = () => page.locator('#list .sx-row .sx-title').allTextContents();
const row = (title) => page.locator('#list .sx-row', { has: page.locator('.sx-title', { hasText: title }) });
/** A session's sheet (#280): tap its row (opening "ended earlier today" if it's folded there); the sheet says the rest. */
async function detail(title) {
  if (!(await row(title).isVisible()) && await page.locator('#list details.earlier:not([open]) > summary').count()) await page.locator('#list details.earlier > summary').click();
  await row(title).locator('.hm-open').click();
  const s = page.locator('#sessionSheet');
  await s.locator('.es-title').waitFor();
  return s;
}
const closeDetail = async () => { await page.keyboard.press('Escape'); await page.locator('#sessionSheet').waitFor({ state: 'hidden' }); };
/** What a session's sheet says in one place (its freshness pill, price line, …), then closed. */
async function sheetText(title, sel) { const t = await (await detail(title)).locator(sel).first().textContent(); await closeDetail(); return t; }
const tab = (k) => page.locator(`#tabs [data-tab="${k}"]`);
/** Level / court type is in Sports' Filters sheet (#280): open it, tap the option (it closes). */
async function pick(k) {
  await page.locator('#spFiltersBtn').click();
  await tab(k).click();
  await page.locator('#spFiltersSheet').waitFor({ state: 'hidden' });
}
/** 📅 on Events or Sports: open the calendar, tap a date or a range's two days ('a..b', #350), then Show. */
async function pickWhen(scope, v) {
  await page.locator(`${scope} [data-daypick]`).click();
  const s = page.locator('#dayPickSheet');
  await s.locator('.dp-grid').waitFor();
  for (const d of v.split('..')) {
    while (!(await s.locator(`[data-dp="${d}"]`).count())) await s.locator('[aria-label="Next month"]').click();
    await s.locator(`[data-dp="${d}"]`).click();
  }
  await s.locator('.dp-go').click();
  await s.waitFor({ state: 'hidden' });
}
/** Sports' day: Today is a chip; any other day of the week is in the 📅 calendar (its di-th open day). */
async function pickDay(di) {
  if (di === 0) { if (await page.locator('#spWhen [data-dayclear]').count()) await page.locator('#spWhen [data-dayclear]').click(); return; } // today: ✕ on a picked day
  await page.locator('#spWhen [data-daypick]').click();
  const s = page.locator('#dayPickSheet');
  await s.locator('.dp-day:not(:disabled)').nth(di).click();
  await s.locator('.dp-go').click();
  await s.waitFor({ state: 'hidden' });
}
/** Whether the Filters sheet offers a level / court type here. */
const levelOffered = () => page.evaluate(() => !document.getElementById('levelPart').hidden);
/** A sport is picked from the chips at the top of Sports (#249). */
async function pickSport(k) {
  if (!(await page.locator('#sportHead').isVisible())) await goTab('sports');
  await page.locator(`#sportsOpts [data-sport="${k}"]`).click();
}
/** A section in the sections bar (the header's on a computer, the bottom bar on a phone): events, sports, map, saved. */
/** A section in the bar; 'map' is the floating Map button on a phone. A computer has no button (the map
 *  is beside the list), so there the full map opens the way a shared ?layout=map link does. */
async function goTab(t) {
  if (t === 'map' && (page.viewportSize()?.width ?? 0) >= 1000) {
    const u = new URL(page.url()); u.searchParams.set('layout', 'map');
    await page.goto(u.href);
    return page.locator('#mapCard').waitFor();
  }
  return page.locator(`[data-tab-go="${t}"]:visible`).click();
}
/** 📍: Near Plano ▾ opens Where?, and "Use my location" (#nearest) shares it (tapped again: stops). */
async function locate() {
  if (!(await page.locator('#citySheet').isVisible())) await page.locator('#placeBtn').click();
  await page.locator('#nearest').click();
}
/** A city picked in Where? (it closes). */
async function pickCity(id) {
  await page.locator('#placeBtn').click();
  await page.locator(`#cityOpts [data-city="${id}"]`).click();
  await page.locator('#citySheet').waitFor({ state: 'hidden' });
}
/** The city picked in Where? */
const cityOn = () => page.evaluate(() => document.querySelector('#cityOpts [aria-current]')?.dataset.city ?? null);
/** The Events home (#249): its rows' and tiles' titles, its day headings, and what shows once it has drawn. */
const rowTitles = () => page.locator('#events .hm-row .hm-t').allTextContents();
const tileTitles = () => page.locator('#events .hm-tile .hm-tile-t').allTextContents();
const dayHeads = () => page.locator('#events .hm-sec .hm-day').allTextContents();
const EV_WAIT = '#events .hm-tile, #events .hm-row, #events .empty, #events .ev-away';
/** Which section the sections bar says is open. */
const tabOn = () => page.evaluate(() => [...document.querySelectorAll('[data-tab-go]')].find((a) => a.getAttribute('aria-current') === 'page' && a.offsetParent)?.dataset.tabGo ?? null);
/** Each option's name and count ("Beginner3"), without its description line. */
const tabTexts = () => page.locator('#tabs .tab').evaluateAll((bs) => bs.map((b) => b.querySelector('.lbl').firstChild.textContent + b.querySelector('.n').textContent));

const PICKLE_SCHEDULE = { ...SCHEDULE, venues: [{ id: 'rec', name: 'Example Rec Center', address: '123 Main St, Suite A & B, Austin, TX 78701' }], sessions: [
  ...SESSIONS,
  { ...base, sport: 'pickleball', id: 'pickle-indoor', sourceId: 'manual', venueId: 'rec', venue: 'Example Rec Center', city: 'Austin',
    title: 'Indoor pickleball', type: 'Open play', surface: 'indoor', days: ['Sun'], start: '10:00', end: '12:00',
    startsOn: TODAY, validUntil: TODAY, source: `${SIGNUP}/pickle`, signup: { url: `${SIGNUP}/pickle`, label: 'Venue details' } },
  { ...base, sport: 'pickleball', id: 'pickle-outdoor', sourceId: 'manual', venue: 'Example Park', city: 'Austin',
    title: 'Outdoor pickleball', type: 'Open play', surface: 'outdoor', date: TODAY, start: '16:00', end: '18:00', source: `${SIGNUP}/pickle-park` },
] };

test('site: pickleball deep link, filters, directions and copy address keep sports separate', async () => {
  await open({ schedule: PICKLE_SCHEDULE, url: '/?sport=pickleball' });
  assert.deepEqual(await titles(), ['Indoor pickleball', 'Outdoor pickleball']);
  assert.deepEqual(await tabTexts(), ['All levels2', 'Beginner2', 'Intermediate2', 'Advanced2']);
  assert.equal(await page.locator('#courtsCard').isHidden(), true);
  assert.equal(await page.locator('#cal .g-venue', { hasText: 'Treehouse' }).count(), 0);
  assert.match(await page.locator('#subscribe a').first().getAttribute('href'), /pickleball\.ics$/);
  assert.match(await page.locator('#sourceStatus').textContent(), /hand-checked/);
  await page.locator('#list details.earlier > summary').click(); // 10am–noon: ended by 5pm, folded away
  // A row opens its sheet (#280): Directions, and the address and fine print folded under a tap.
  const outdoor = await detail('Outdoor pickleball');
  assert.equal(await outdoor.locator('.location').count(), 0, 'no guessed address');
  assert.equal(await outdoor.getByRole('link', { name: 'Directions' }).count(), 0);
  await closeDetail();
  const indoor = await detail('Indoor pickleball');
  assert.equal(await indoor.getByRole('link', { name: 'Google Maps' }).isVisible(), false);
  const dir = new URL(await indoor.getByRole('link', { name: 'Directions' }).getAttribute('href'));
  assert.equal(dir.searchParams.get('destination'), 'Example Rec Center, 123 Main St, Suite A & B, Austin, TX 78701');
  await indoor.locator('details.more summary').click();
  const google = new URL(await indoor.getByRole('link', { name: 'Google Maps' }).getAttribute('href'));
  assert.equal(google.searchParams.get('destination'), 'Example Rec Center, 123 Main St, Suite A & B, Austin, TX 78701');
  const apple = new URL(await indoor.getByRole('link', { name: 'Apple Maps' }).getAttribute('href'));
  assert.equal(apple.searchParams.get('destination'), google.searchParams.get('destination'));
  assert.ok(await indoor.locator('.es-go').isVisible(), 'the sign-up action stays outside the fold');
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { window.copiedAddress = text; } } }));
  await indoor.getByRole('button', { name: 'Copy address' }).click();
  await indoor.getByRole('status').filter({ hasText: 'Address copied' }).waitFor();
  assert.equal(await page.evaluate(() => window.copiedAddress), '123 Main St, Suite A & B, Austin, TX 78701');
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('denied'); }; });
  await indoor.getByRole('button', { name: 'Copy address' }).click();
  await indoor.getByRole('status').filter({ hasText: 'Could not copy' }).waitFor();
  await closeDetail();
  await pick('beginner');
  assert.deepEqual(await titles(), ['Indoor pickleball', 'Outdoor pickleball']); // no level listed: shown under every level
  await page.reload();
  await row('Outdoor pickleball').waitFor();
  assert.equal(await tab('beginner').getAttribute('aria-pressed'), 'true');
  await pickDay(1);
  assert.match(await page.locator('#list .empty').textContent(), /No confirmed beginner open-play sessions/);
  assert.doesNotMatch(await page.locator('#list .empty').textContent(), /Rinks|Courts open to rent/);
  await pickSport('volleyball');
  assert.ok(!(await titles()).some((t) => t.includes('pickleball')));
});

test('site: bounded pickleball recurrence disappears after the review date', async () => {
  await open({ schedule: PICKLE_SCHEDULE, url: '/?sport=pickleball', clock: new Date('2026-11-01T18:00:00Z') });
  assert.equal(await rows().count(), 0);
  assert.match(await page.locator('#list .empty').textContent(), /open-play sessions/);
});

// --- tests --------------------------------------------------------------------------------

test('site: external pickleball calendars are separate from sessions and source warnings remain visible', async () => {
  const schedule = { ...PICKLE_SCHEDULE,
    sources: [...SCHEDULE.sources, { id: 'city', name: 'City pickleball', sport: 'pickleball', ok: true, count: 2,
      checkedAt: CLOCK.toISOString(), warnings: ['Example venue: source block changed; withheld until reviewed'] }],
    sessions: PICKLE_SCHEDULE.sessions.map((s) => s.sport === 'pickleball' ? { ...s, sourceId: 'city', scheduleBasis: 'published_recurring_hours' } : s),
    venues: [...PICKLE_SCHEDULE.venues, { id: 'club', name: 'Example Club', city: 'Austin', address: '456 Main St, Austin, TX 78701',
      calendarLink: { sport: 'pickleball', url: `${SIGNUP}/club`, note: 'Check skill eligibility and registration.',
        reviewedOn: TODAY, reviewBy: '2026-10-31', details: [
          { label: 'Opening hours', text: 'Mon–Fri 7am–11pm. Facility hours, not continuous open play.', url: `${SIGNUP}/hours` },
          { label: 'Open-play price', text: '$12–$18/person; confirm when booking.', url: `${SIGNUP}/prices` },
        ] } }],
  };
  await open({ schedule, url: '/?sport=pickleball' });
  assert.deepEqual(await titles(), ['Indoor pickleball', 'Outdoor pickleball']);
  assert.equal(await sheetText('Indoor pickleball', '.es-foot .pill'), 'Hours checked today');
  assert.equal(await sheetText('Outdoor pickleball', '.es-foot .pill'), 'Scheduled now');
  assert.equal(await page.locator('#venueCalendarsCard').isVisible(), true);
  assert.equal(await page.locator('#venueCalendars a', { hasText: 'View venue calendar' }).getAttribute('href'), `${SIGNUP}/club`);
  assert.match(await page.locator('#venueCalendars').textContent(), /Opening hours: Mon–Fri 7am–11pm/);
  assert.match(await page.locator('#venueCalendars').textContent(), /\$12–\$18\/person/);
  assert.match(await page.locator('#venueCalendars').textContent(), /Details checked \w{3}, \w{3} \d+ · /);
  assert.match(await page.locator('#sourceList').textContent(), /withheld until reviewed/);
  await page.setViewportSize({ width: 375, height: 812 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'mobile page fits viewport');
  await pickSport('volleyball');
  assert.equal(await page.locator('#venueCalendarsCard').isHidden(), true);
  await open({ schedule, url: '/?sport=pickleball', clock: new Date('2026-11-01T18:00:00Z') });
  assert.match(await page.locator('#venueCalendars').textContent(), /need rechecking/);
  assert.doesNotMatch(await page.locator('#venueCalendars').textContent(), /\$12–\$18/);
});

test('site: directory session prices and unlisted court types do not imply venue verification', async () => {
  const schedule = { ...PICKLE_SCHEDULE, sessions: [{ ...PICKLE_SCHEDULE.sessions.at(-1),
    title: 'Ranch level 2 open play', surface: 'unspecified', start: '19:00', end: '21:00',
    scheduleBasis: 'directory_listing', price: '$12 / person (listed)',
    note: 'Listed by OpenPlay, an independent directory. Confirm final price at booking.',
  }] };
  await open({ schedule, url: '/?sport=pickleball' });
  const listing = await detail('Ranch level 2 open play');
  assert.equal(await listing.locator('.es-foot .pill').textContent(), 'Listed today');
  assert.match(await listing.textContent(), /\$12 \/ person \(listed\)/);
  assert.match(await listing.textContent(), /Court type unlisted/);
  assert.match(await listing.textContent(), /independent directory/);
  await closeDetail();
  await pick('beginner'); // "level 2" is intermediate
  assert.equal(await rows().count(), 0);
  await pick('intermediate');
  assert.equal(await rows().count(), 1);
});

test('site: pickleball level chips read words, DUPR numbers and "Level N", and sessions with no level show under every level', async () => {
  const one = PICKLE_SCHEDULE.sessions.at(-1);
  const at = (id, title, extra = {}) => ({ ...one, id, title, ...extra });
  const schedule = { ...PICKLE_SCHEDULE, sessions: [
    at('l1', 'Level 1 open play'), at('l3', 'Level 3 open play'), at('l4', 'Level 4 open play'),
    at('dupr', 'Open play', { level: '3.25+' }), at('word', 'Beginner clinic'), at('none', 'Open play for all'),
  ] };
  await open({ schedule, url: '/?sport=pickleball' });
  assert.deepEqual(await tabTexts(), ['All levels6', 'Beginner3', 'Intermediate3', 'Advanced3']);
  await pick('beginner');
  assert.deepEqual((await titles()).sort(), ['Beginner clinic', 'Level 1 open play', 'Open play for all']);
  await pick('intermediate');
  assert.deepEqual((await titles()).sort(), ['Level 3 open play', 'Open play', 'Open play for all']);
  await pick('advanced');
  assert.deepEqual((await titles()).sort(), ['Level 4 open play', 'Open play', 'Open play for all']);
  await page.locator('[data-view="booking"]').click();
  assert.equal(await levelOffered(), false, 'levels are for open play only');
});

test('site: today\'s schedule renders in Austin time with freshness labels and sign-up links', async () => {
  await open();
  assert.match(await page.title(), /^Skelly: /);
  assert.equal(await page.locator('#dayTitle').textContent(), 'Today · Sunday, Oct 25');
  // Older of the two refreshes (sessions 4:13pm, courts 4:55pm) against the 5pm clock.
  assert.equal(await page.locator('#asof').textContent(), 'Last updated 47 min ago');
  assert.match(await page.locator('#asof').getAttribute('title'), /^Sessions 4:13\s?PM · court calendars 4:55\s?PM$/);

  // Sorted by start (then id, so /v1 and the files agree); canceled and unconfirmed ones hidden by default.
  assert.deepEqual(await titles(), ['Morning Adult Training', 'Afternoon Sand Open Play', 'Evening Indoor Open Gym', 'Sunday Sand Social', 'Sunday Coed Net Volleyball']);
  assert.equal(await page.locator('#list > .empty').textContent(), '2 ended, canceled or unconfirmed sessions hidden.');

  const pill = (title) => sheetText(title, '.es-foot .pill');
  assert.equal(await pill('Morning Adult Training'), 'Verified today');
  assert.equal(await pill('Afternoon Sand Open Play'), 'Happening now');
  assert.equal(await pill('Sunday Coed Net Volleyball'), "Couldn't recheck"); // source failed: kept from last run
  // …and the card says so, with when it was last confirmed and the source one tap away (#46).
  const unsure = row('Sunday Coed Net Volleyball');
  assert.match(await unsure.getAttribute('class'), /\bunsure\b/);
  const unsureSheet = await detail('Sunday Coed Net Volleyball');
  assert.equal(await unsureSheet.locator('.recheck-note').textContent(), "Its source couldn't be read just now. Last confirmed earlier today. Check the source ↗");
  assert.equal(await unsureSheet.locator('.recheck-note a').getAttribute('href'), `${SIGNUP}/reclub`);
  await closeDetail();
  assert.doesNotMatch(await row('Evening Indoor Open Gym').getAttribute('class'), /\bunsure\b/);
  assert.equal(await (await detail('Evening Indoor Open Gym')).locator('.recheck-note').count(), 0);
  await closeDetail();
  assert.equal(await pill('Sunday Sand Social'), 'Source changed'); // hand-checked page changed
  assert.match(await row('Morning Adult Training').getAttribute('class'), /\bpast\b/);

  // Ended sessions fold into one line at the top; "Now" heads what's on and what's next.
  assert.equal(await page.locator('#list .now').textContent(), 'Now · 5pm');
  const order = await page.locator('#list .sx-row .sx-title, #list .now').allTextContents();
  assert.deepEqual(order.slice(0, 4), ['Morning Adult Training', 'Now · 5pm', 'Afternoon Sand Open Play', 'Evening Indoor Open Gym']);
  const earlier = page.locator('#list details.earlier');
  assert.equal(await earlier.locator(':scope > summary').textContent(), '1 ended earlier today');
  if (await earlier.getAttribute('open') !== null) await earlier.locator(':scope > summary').click(); // the sheet checks above opened it
  assert.equal(await row('Morning Adult Training').isVisible(), false, 'folded away');
  await earlier.locator(':scope > summary').click();
  assert.equal(await row('Morning Adult Training').isVisible(), true);

  const signup = (await detail('Evening Indoor Open Gym')).locator('a.signup');
  assert.equal(await signup.getAttribute('href'), `${SIGNUP}/evening`);
  assert.equal(await signup.getAttribute('target'), '_blank');
  assert.equal(await signup.textContent(), 'Book on Volleyworld ↗');
  await closeDetail();
  // A drop-in with a page links to it, labelled as a drop-in.
  const dropIn = await detail('Afternoon Sand Open Play');
  assert.equal(await dropIn.locator('a.signup').textContent(), 'Drop in ↗');
  assert.equal(await dropIn.locator('a.signup').getAttribute('href'), `${SIGNUP}/sand-now`);
  await closeDetail();

  assert.equal(await page.locator('#sourceStatus').textContent(), 'Last check couldn\'t read: Reclub. Their sessions show "Couldn\'t recheck".');
  assert.equal(await page.locator('#courtsTitle').textContent(), 'Free public courts · 2');
});

test('site: surface tabs filter the list, show counts and are remembered across reloads', async () => {
  await open();
  const counts = await page.locator('#tabs .tab .n').allTextContents();
  assert.deepEqual(counts, ['5', '3', '2', '']); // all, indoor, sand, grass (visible today)

  await pick('sand');
  assert.equal(await tab('sand').getAttribute('aria-pressed'), 'true');
  assert.equal(await tab('all').getAttribute('aria-pressed'), 'false');
  assert.deepEqual(await titles(), ['Afternoon Sand Open Play', 'Sunday Sand Social']);
  assert.equal(await page.locator('#courtsTitle').textContent(), 'Free public courts · 1');

  await page.reload();
  await rows().first().waitFor({ state: 'attached' });
  assert.equal(await tab('sand').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await titles(), ['Afternoon Sand Open Play', 'Sunday Sand Social']);

  await pick('indoor');
  assert.deepEqual(await titles(), ['Morning Adult Training', 'Evening Indoor Open Gym', 'Sunday Coed Net Volleyball']);
  assert.equal(await page.locator('#courtsCard').isHidden(), true); // no free indoor courts

  await pick('grass');
  assert.equal(await rows().count(), 0);
  assert.match(await page.locator('#list .empty').textContent(), /No confirmed grass sessions today\..*Grass has no scheduled play/);
});

test('site: the sport switcher shows each sport on its own, with its own filters, and is shareable', async () => {
  await open({ index: { ...ONE_CITY, regions: [{ ...ONE_CITY.regions[0], sports: ['volleyball', 'ice_skating'] }] }, regions: { austin: SCHEDULE } });
  const sport = (k) => page.locator(`#sportsOpts [data-sport="${k}"]`);
  assert.deepEqual(await page.locator('#sportsOpts [data-sport]').allTextContents(), ['Volleyball', 'Ice skating']);
  assert.equal(await sport('volleyball').getAttribute('aria-pressed'), 'true');
  assert.ok(!(await titles()).includes('Public Skating')); // other sports stay out of the volleyball list
  await pick('sand');

  await pickSport('ice_skating');
  assert.equal(new URL(page.url()).searchParams.get('sport'), 'ice_skating');
  // No filter tabs for skating (almost all indoors); an outdoor rink says so on its session.
  assert.equal(await levelOffered(), false);
  assert.deepEqual(await titles(), ['Public Skating', 'Evening Session', 'Holiday Rink', 'Adult Skate']);
  assert.equal(await row('Public Skating').locator('.hm-kick').textContent(), 'Public skate · $14 · skates $6');
  assert.equal(await sheetText('Public Skating', '.meta'), 'Silver Rink · $14 · skates $6');
  assert.equal(await row('Holiday Rink').locator('.hm-kick').textContent(), 'Public skate · Outdoor');
  // Volleyball-only parts are hidden: court calendars, their key and note, and the free courts.
  assert.equal(await page.locator('#glance .key').isHidden(), true);
  assert.equal(await page.locator('#calNote').isHidden(), true);
  assert.equal(await page.locator('#courtsCard').isHidden(), true);
  assert.equal(await page.locator('#cal .g-group').first().textContent(), 'Public skatetap a block to see its sessions');
  assert.equal(await page.locator('#cal .g-group').count(), 1);
  // One row per rink: both Silver Rink sessions sit on the same row.
  const labels = await page.locator('#cal .g-row:not(.g-axis) .g-lab').allTextContents();
  assert.deepEqual(labels, ['Example Ice RinkSilver Rink', 'Example Plaza RinkHoliday Rink', 'Example Ice RinkGold Rink']);
  const silver = page.locator('#cal .g-row', { has: page.locator('.g-lab', { hasText: 'Silver Rink' }) });
  assert.deepEqual(await silver.locator('.g-bar').evaluateAll((els) => els.map((e) => e.dataset.label)), ['2–4p', '4:30–5:30p']);
  assert.equal(await page.locator('#sourceStatus').textContent(), 'Last check read all 1 scraped ice skating source.');
  // The footer lists this sport's sources by name.
  assert.equal(await page.locator('#footer').textContent(), 'Sources: Example Ice Rink and hand-checked pages. Rinks close for hockey and events; tap “Source” before you drive out.');

  // Remembered on reload; a shared link opens that sport even for a viewer who last chose another.
  await page.reload();
  await rows().first().waitFor({ state: 'attached' });
  assert.equal(await sport('ice_skating').getAttribute('aria-pressed'), 'true');
  await pickSport('volleyball');
  assert.equal(new URL(page.url()).searchParams.get('sport'), null);
  assert.equal(await levelOffered(), true);
  assert.equal(await tab('all').getAttribute('aria-pressed'), 'true');
  await page.goto(`${origin}/?sport=ice_skating`);
  await rows().first().waitFor({ state: 'attached' });
  assert.deepEqual(await titles(), ['Public Skating', 'Evening Session', 'Holiday Rink', 'Adult Skate']);
});

test('site: freshness per source, calendar subscription, moved sessions and other listings', async () => {
  await open();
  assert.deepEqual(await page.locator('#sourceList li').allTextContents().then((t) => t.map((x) => x.replace(/\s+/g, ' ').trim())), [
    'Volleyworld ✓ checked 48 min ago · 4 sessions',
    'Reclub ⚠ checked 47 min ago · couldn\'t read, showing last good copy',
  ]);
  const sub = page.locator('#subscribe a').first();
  assert.equal(await sub.getAttribute('href'), `${origin.replace('http:', 'webcal:')}/data/regions/austin/volleyball.ics`);
  // "Copy calendar link" (plain words, not ".ics file") copies the feed for calendars that subscribe from a link.
  const copyCal = page.locator('#subscribe .copy-cal');
  assert.equal(await copyCal.textContent(), 'Copy calendar link');
  assert.equal(await page.locator('#subscribe').textContent().then((t) => t.includes('.ics')), false);
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  // Court data arriving redraws this line; wait for it so the click isn't redrawn away (flaked on main).
  await page.waitForFunction(() => document.querySelector('#asof').title.includes('court calendars'));
  await copyCal.click();
  await page.locator('#subscribe .copy-cal', { hasText: 'Copied ✓' }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `${origin}/data/regions/austin/volleyball.ics`);
  // Where copying isn't allowed, the link itself, selected, to copy by hand.
  await page.locator('#subscribe .copy-cal', { hasText: 'Copy calendar link' }).waitFor();
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }));
  await copyCal.click();
  await page.locator('#subscribe .copy-box').waitFor();
  assert.deepEqual(await page.evaluate(() => { const b = document.activeElement; return [b.className, b.value.slice(b.selectionStart, b.selectionEnd)]; }), ['copy-box', `${origin}/data/regions/austin/volleyball.ics`]);

  await pickDay(1);
  assert.equal(await row('ACES Monday Open Play').locator('.sx-flag').textContent(), 'Moved from 7:30pm');
  const moved = await detail('ACES Monday Open Play');
  assert.equal(await moved.locator('.moved').textContent(), 'Moved from 7:30pm');
  assert.equal(await moved.locator('a.also').textContent(), 'Also on Reclub ↗');
  assert.equal(await moved.locator('a.also').getAttribute('href'), `${SIGNUP}/reclub-dup`);
  await closeDetail();

  await pickSport('ice_skating');
  assert.deepEqual(await page.locator('#sourceList li b').allTextContents(), ['Example Ice Rink']);
  assert.match(await page.locator('#subscribe a').first().getAttribute('href'), /\/data\/regions\/austin\/ice_skating\.ics$/);
});

test('site: spots left and capacity come from the source and say so', async () => {
  await open();
  assert.equal(await row('Evening Indoor Open Gym').locator('.sx-flag').textContent(), '3 of 12 spots left');
  const cap = (await detail('Evening Indoor Open Gym')).locator('.cap');
  assert.equal(await cap.textContent(), ' · 3 of 12 spots left');
  assert.equal(await cap.getAttribute('title'), 'from Volleyworld at the last check');
  await closeDetail();
  assert.equal(await (await detail('Morning Adult Training')).locator('.cap').count(), 0); // no data: nothing guessed
  await closeDetail();
  await pickSport('ice_skating');
  assert.equal(await (await detail('Public Skating')).locator('.cap').count(), 0);
});

test('site: overlapping sessions at one place merge into one block with a count, and tapping it lists each with its sign-up', async () => {
  const sessions = [
    { ...base, id: 'a', sourceId: 'volleyworld', date: TODAY, start: '18:00', end: '20:00', title: 'Court A', venue: 'Volleyworld (Georgetown)', city: 'Georgetown', surface: 'indoor', type: 'Open play', signup: { url: `${SIGNUP}/a` }, source: `${SIGNUP}/a` },
    { ...base, id: 'b', sourceId: 'volleyworld', date: TODAY, start: '19:00', end: '21:00', title: 'Court B', venue: 'Volleyworld (Georgetown)', city: 'Georgetown', surface: 'indoor', type: 'Open play', signup: { url: `${SIGNUP}/b` }, source: `${SIGNUP}/b` },
    { ...base, id: 'c', sourceId: 'volleyworld', date: TODAY, start: '21:00', end: '22:00', title: 'Late', venue: 'Volleyworld (Georgetown)', city: 'Georgetown', surface: 'indoor', type: 'Open play', signup: { url: `${SIGNUP}/c` }, source: `${SIGNUP}/c` },
  ];
  await open({ schedule: { ...SCHEDULE, sessions } });
  const rowsInChart = page.locator('#cal .g-row:not(.g-axis)').filter({ has: page.locator('.g-bar') });
  assert.equal(await rowsInChart.count(), 1); // one row per venue
  const blocks = rowsInChart.locator('.g-bar');
  assert.deepEqual(await blocks.evaluateAll((els) => els.map((e) => e.dataset.label)), ['6–9p ×2', '9–10p']);
  assert.equal(await rowsInChart.locator('.g-lab').textContent(), 'Volleyworld (Georgetown)3 sessions');
  assert.equal(await page.locator('#cal .g-pop').count(), 0);
  await blocks.first().click();
  assert.equal(await blocks.first().getAttribute('aria-expanded'), 'true');
  assert.ok(await page.evaluate(() => document.activeElement?.dataset.block), 'focus stays on the block');
  const items = page.locator('#cal .g-pop .pop-item');
  assert.equal(await items.count(), 2);
  assert.match(await items.nth(0).textContent(), /Court A/);
  assert.equal(await items.nth(1).locator('a.signup').getAttribute('href'), `${SIGNUP}/b`);
  await blocks.first().click(); // tap again to close
  assert.equal(await page.locator('#cal .g-pop').count(), 0);
});

test('site: 📍 orders the calendar\'s venues nearest first, unsure ones a little later, and tapping again undoes it', async () => {
  const at = (id, venue, start, extra = {}) => ({ ...base, id, sourceId: 'manual', venueId: id, date: TODAY, start, end: `${+start.slice(0, 2) + 1}:00`, title: 'Open play', venue, city: 'Austin', surface: 'indoor', type: 'Open play', signup: { url: `${SIGNUP}/${id}` }, source: `${SIGNUP}/${id}`, ...extra });
  const sessions = [
    at('nocoords', 'No Coordinates Gym', '07:00'),
    at('far', 'Far Gym', '08:00'),
    at('near', 'Near Gym', '09:00'),
    at('mid', 'Mid Gym', '10:00'),
    at('unsure', 'Unsure Gym', '11:00', { checkFailed: true }), // closest, but its source couldn't be rechecked
  ];
  const venues = [
    { id: 'far', name: 'Far Gym', city: 'Georgetown', lat: 30.63, lng: -97.68 },
    { id: 'near', name: 'Near Gym', city: 'Austin', lat: 30.27, lng: -97.74 },
    { id: 'mid', name: 'Mid Gym', city: 'Austin', lat: 30.35, lng: -97.73 },
    { id: 'unsure', name: 'Unsure Gym', city: 'Austin', lat: 30.268, lng: -97.742 },
    { id: 'nocoords', name: 'No Coordinates Gym', city: 'Austin' },
  ];
  await open({ schedule: { ...SCHEDULE, sessions, venues }, geolocation: { latitude: 30.2672, longitude: -97.7431 } });
  const names = () => page.locator('#cal .g-row:not(.g-axis) .g-lab').evaluateAll((els) => els.map((e) => e.firstChild.textContent).filter(Boolean));
  // Before anyone shares a location: no prompt, the usual order (first session of the day).
  assert.deepEqual(await names(), ['No Coordinates Gym', 'Far Gym', 'Near Gym', 'Mid Gym', 'Unsure Gym']);
  const pin = page.locator('#nearest');
  await page.locator('#placeBtn').click();
  assert.equal(await pin.isVisible(), true); // one city: "Use my location" still shows, for distance
  assert.equal(await pin.getAttribute('aria-pressed'), 'false');
  await pin.click();
  await page.waitForFunction(() => document.querySelector('#nearest').getAttribute('aria-pressed') === 'true');
  assert.deepEqual(await names(), ['Near Gym', 'Unsure Gym', 'Mid Gym', 'Far Gym', 'No Coordinates Gym']);
  assert.match(await page.locator('#cal .g-lab', { hasText: 'Near Gym' }).locator('small').textContent(), /· <1 mi$/);
  assert.match(await page.locator('#cal .g-lab', { hasText: 'Far Gym' }).locator('small').textContent(), /· 2\d mi$/);
  // The session list keeps time order.
  assert.deepEqual((await titlesWithVenue()).slice(0, 2), ['No Coordinates Gym', 'Far Gym']);
  // Remembered on this device for the next visit…
  await page.reload();
  await page.locator('#cal .g-row').first().waitFor();
  assert.equal((await names())[0], 'Near Gym');
  // …and tapping it again goes back to the usual order.
  await locate();
  assert.deepEqual(await names(), ['No Coordinates Gym', 'Far Gym', 'Near Gym', 'Mid Gym', 'Unsure Gym']);
});

test('site: the chart zooms to the day\'s hours; on a phone long days scroll sideways with names pinned', async () => {
  const at = (id, start, end) => ({ ...base, id, sourceId: 'manual', date: TODAY, start, end, title: `Session ${id}`, venue: `Gym ${id}`, city: 'Austin', surface: 'indoor', type: 'Open play', signup: { url: `${SIGNUP}/${id}` }, source: `${SIGNUP}/${id}` });
  const axis = () => page.locator('#cal .g-axis').first().locator('.g-track span').allTextContents();
  // An evening-only day: 6pm–midnight (at least 6 hours), every hour labelled.
  await open({ schedule: { ...SCHEDULE, sessions: [at('a', '18:00', '20:00'), at('b', '19:30', '22:00')] }, clock: new Date('2026-10-25T15:00:00Z') });
  assert.deepEqual(await axis(), ['6p', '7p', '8p', '9p', '10p', '11p', '12a']);
  // A long day on a 390px phone: zoomed in (64px an hour, every hour labelled), so the chart scrolls; venue names stay put.
  await open({ schedule: { ...SCHEDULE, sessions: [at('a', '06:00', '08:00'), at('b', '20:00', '23:00')] }, clock: new Date('2026-10-25T15:00:00Z') });
  await page.setViewportSize({ width: 390, height: 800 });
  await page.reload(); await page.locator('#cal .g-bar').first().waitFor();
  assert.deepEqual(await axis(), ['6a', '7a', '8a', '9a', '10a', '11a', '12p', '1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p', '10p', '11p']);
  const g = await page.locator('#cal').evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth, hourPx: el.querySelector('.g-row:not(.g-axis) .g-track').offsetWidth / 17, sticky: getComputedStyle(el.querySelector('.g-lab')).position }));
  assert.ok(g.sw > g.cw, 'scrolls sideways');
  assert.ok(g.hourPx >= 64, `an hour is ${g.hourPx}px`);
  assert.equal(g.sticky, 'sticky');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'only the chart scrolls, not the page');
  // Desktop: the whole day fits, no scrolling.
  await page.setViewportSize({ width: 1280, height: 800 });
  assert.ok(await page.locator('#cal').evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  // The breakpoint change redraws the chart; wait for the wider labels.
  await page.waitForFunction(() => document.querySelector('#cal .g-axis').querySelectorAll('.g-track span').length < 10);
  assert.deepEqual(await axis(), ['6a', '9a', '12p', '3p', '6p', '9p', '11p'], 'wider screens label every 3 hours');
});

test('site: on a phone, court booking opens at the current time once court data arrives', async () => {
  await open({ url: '/?view=booking', clock: new Date('2026-10-25T20:10:00Z') }); // 3:10pm in Austin
  await page.setViewportSize({ width: 390, height: 800 });
  await page.reload();
  await page.locator('#cal .g-venue').first().waitFor();
  await page.waitForTimeout(200);
  const first = await page.locator('#cal').evaluate((el) => {
    const left = el.getBoundingClientRect().left + el.querySelector('.g-lab').offsetWidth;
    return [...el.querySelectorAll('.g-axis .g-track span')].find((s) => s.getBoundingClientRect().left >= left - 2)?.textContent;
  });
  assert.equal(first, '2p', 'starts half an hour before now, on the hour');
});

test('site: court lanes tint open time and show closed time in solid gray', async () => {
  // The chart spans the day's opening hours; a venue that opens later and closes earlier shows closed time.
  const short = { ...COURTS.venues[0], id: 'short', hours: Array(7).fill(['09:00', '17:00']),
    facilities: [{ ...COURTS.venues[0].facilities[0], id: 'short', name: 'Short Hours Gym' }] };
  await open({ url: '/?view=booking', courts: { ...COURTS, venues: [...COURTS.venues, short] } });
  await page.locator('#cal [data-fac]').first().click(); // per-court lanes are folded under "2 courts ▾"
  const lane = page.locator('#cal .g-track.lane').first();
  await lane.waitFor();
  const bg = await lane.evaluate((el) => getComputedStyle(el).backgroundColor);
  const closed = await page.locator('#cal .g-closed').first().evaluate((el) => getComputedStyle(el).backgroundColor);
  assert.notEqual(bg, closed);
  await page.locator('[data-view="openplay"]').click();
  // Session rows aren't tinted as "open to rent".
  assert.equal(await page.locator('#cal .g-bar').first().locator('xpath=..').getAttribute('class'), 'g-track');
});

test('site: regions: one city at a time, in its own time zone, with a picker, a shareable link and its own courts', async () => {
  const INDEX = { generatedAt: SCHEDULE.generatedAt, regions: [
    { id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago', center: [30.27, -97.74], sports: ['volleyball', 'ice_skating'] },
    { id: 'denver', name: 'Denver, CO', timezone: 'America/Denver', center: [39.74, -104.99], sports: ['ice_skating'] },
  ] };
  const denver = {
    schemaVersion: 2, generatedAt: SCHEDULE.generatedAt, region: { id: 'denver', name: 'Denver, CO', timezone: 'America/Denver' },
    sources: [{ id: 'den-rink', name: 'Denver Rink', sport: 'ice_skating', region: 'denver', ok: true, count: 1, checkedAt: '2026-10-25T21:12:00.000Z' }],
    sessions: [{ ...base, region: 'denver', timezone: 'America/Denver', sport: 'ice_skating', id: 'den-1', sourceId: 'den-rink', date: TODAY, start: '17:00', end: '18:00', title: 'Mile High Skate', venue: 'Denver Rink', city: 'Denver', surface: 'indoor', type: 'Public skate', signup: { url: `${SIGNUP}/den`, label: 'Info' }, source: `${SIGNUP}/den` }],
    publicCourts: null, venues: [],
  };
  const austin = { ...SCHEDULE, region: { id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago' } };
  await open({ index: INDEX, regions: { austin, denver } });
  // Austin first (the first region), with its courts and a city menu.
  assert.equal(await page.locator('#placeBtn').textContent(), 'Austin');
  assert.deepEqual(await page.locator('#cityOpts [data-city]').allTextContents(), ['Austin, TX', 'Denver, CO']);
  assert.equal(await page.locator('#list .now').textContent(), 'Now · 5pm'); // Austin time
  await page.locator('[data-view="booking"]').click();
  assert.ok((await page.locator('#cal .g-venue').allTextContents()).some((t) => t.startsWith('Roots · Treehouse Gym')));

  await pickCity('denver');
  await page.locator('#list .sx-row .sx-title', { hasText: 'Mile High Skate' }).waitFor();
  // Denver only has skating; its time zone is an hour behind; Austin's courts aren't shown.
  assert.deepEqual(await page.locator('#sportsOpts [data-sport]').allTextContents(), ['Ice skating']);
  assert.equal(await page.locator('#list .now').textContent(), 'Now · 4pm');
  assert.equal(new URL(page.url()).searchParams.get('region'), 'denver');
  assert.match(await page.locator('#subscribe a').first().getAttribute('href'), /\/data\/regions\/denver\/ice_skating\.ics$/);
  assert.equal(await page.locator('#cal .g-venue', { hasText: 'Treehouse' }).count(), 0);
  assert.equal(await page.locator('#footer').textContent(), 'Sources: Denver Rink. Rinks close for hockey and events; tap “Source” before you drive out.');

  // Remembered, and a shared link opens that city.
  await page.reload();
  await page.locator('#list .sx-row .sx-title', { hasText: 'Mile High Skate' }).waitFor();
  await context.close();
  await open({ index: INDEX, regions: { austin, denver }, url: '/?region=denver&sport=ice_skating' });
  assert.equal(await cityOn(), 'denver');
  assert.deepEqual(await titles(), ['Mile High Skate']);
});

test('site: switching cities quickly keeps the last one picked, even when the first one answers last (#191)', async () => {
  const city = (id, name) => ({ id, name, timezone: 'America/Chicago', center: [30.27, -97.74], sports: ['volleyball'] });
  const sched = (id, title) => ({ ...SCHEDULE, region: { id }, sessions: [{ ...base, region: id, id: `${id}-1`, date: TODAY, start: '19:00', end: '21:00', title }] });
  const regions = { austin: sched('austin', 'Austin gym'), dallas: sched('dallas', 'Dallas gym'), houston: sched('houston', 'Houston gym') };
  let answer, answered; // Dallas's file waits until the test lets it go
  const held = new Promise((r) => { answer = r; }), sent = new Promise((r) => { answered = r; });
  await open({ index: { generatedAt: SCHEDULE.generatedAt, regions: [city('austin', 'Austin, TX'), city('dallas', 'Dallas, TX'), city('houston', 'Houston, TX')] }, regions,
    setup: (p) => p.route('**/data/regions/dallas/schedule.json', async (route) => { await held; await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(regions.dallas) }); answered(); }) });
  await page.locator('#list .sx-row .sx-title', { hasText: 'Austin gym' }).waitFor();
  await pickCity('dallas');
  // While Dallas's schedule is on its way, nothing of Austin's shows under its name, whatever redraws.
  const waiting = async (after) => {
    assert.equal(await page.locator('#placeBtn').textContent(), 'Dallas', after);
    assert.equal(await page.locator('#list').textContent(), 'Loading Dallas…', after);
    assert.equal(await page.locator('#sessionsPanel').isVisible(), true, after);
    assert.equal(await page.locator('#glance').isVisible(), false, after);
    assert.doesNotMatch(await page.locator('main').innerText(), /Austin gym/, after);
    assert.equal(await page.locator('#footer').textContent(), '', `${after}: not Austin's sources`);
  };
  await waiting('just picked');
  await page.locator('#calendarModes [data-view="booking"]').click();
  await waiting('Court bookings tapped');
  await page.locator('#calendarModes [data-view="openplay"]').click();
  await waiting('back to Open play');
  await pickCity('houston');
  await page.locator('#list .sx-row .sx-title', { hasText: 'Houston gym' }).waitFor();
  const arrived = page.waitForResponse('**/data/regions/dallas/schedule.json').then((r) => r.finished());
  answer(); await sent; await arrived;
  await page.evaluate(() => new Promise((r) => setTimeout(r, 200))); // time to draw it, if it would
  assert.deepEqual(await titles(), ['Houston gym']);
  assert.equal(await page.locator('#placeBtn').textContent(), 'Houston');
});

test('site: a saved city\'s events, and a link to one of them, show before the list of cities arrives (#191)', async () => {
  const city = (id, name) => ({ id, name, timezone: 'America/Chicago', center: [30.27, -97.74], sports: ['volleyball'] });
  const ev = (region, title) => ({ ...EVENTS.events[0], id: `${region}-ev`, region, title, startDate: TODAY, endDate: TODAY });
  const feed = { ...EVENTS, events: [ev('austin', 'Austin night market'), ev('dallas', 'Dallas night market')] };
  let answer;
  const held = new Promise((r) => { answer = r; });
  const index = { generatedAt: SCHEDULE.generatedAt, regions: [city('austin', 'Austin, TX'), city('dallas', 'Dallas, TX')] };
  await open({ events: feed, split: true, index, regions: { austin: SCHEDULE, dallas: SCHEDULE }, url: '/?view=events&region=dallas&event=dallas-ev', waitFor: '#events .hm-row, #events .hm-tile, #events .ev-away, #events .empty',
    setup: (p) => p.route('**/data/index.json', async (route) => { await held; await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(index) }); }) });
  // app.js read Dallas's file as Austin's until then: "no events here yet", and the link opened nothing.
  assert.match(await page.locator('#events').innerText(), /Dallas night market/);
  await page.locator('#eventSheet .es-title', { hasText: 'Dallas night market' }).waitFor();
  answer();
  await page.locator('#placeBtn', { hasText: 'Dallas' }).waitFor();
  assert.equal(await page.locator('#eventSheet .es-title').textContent(), 'Dallas night market');
});

test('site: when the list of cities doesn\'t load, the schedule and one city\'s events still show (#191)', async () => {
  const feed = { ...EVENTS, events: [['dallas', 'Dallas night market'], ['houston', 'Houston night market']].map(([region, title]) => ({ ...EVENTS.events[0], id: region, region, title, startDate: TODAY, endDate: TODAY })) };
  await open({ index: null, events: feed, timezoneId: 'America/Chicago' });
  assert.ok((await titles()).includes('Evening Indoor Open Gym'));
  await goTab('events');
  await page.locator(EV_WAIT).first().waitFor();
  assert.match(await page.locator('#events').innerText(), /Dallas night market/);
  assert.doesNotMatch(await page.locator('#events').innerText(), /Houston night market/);
  assert.deepEqual(pageErrors, []);
});

test('site: Map view: one pin per place with the first session\'s time, tap for its day; booking pins show the price; shareable', async () => {
  const INDEX = { generatedAt: SCHEDULE.generatedAt, regions: [{ id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago', center: [30.27, -97.74], sports: ['volleyball'] }] };
  const MAPS = { source: '20261107.pmtiles', maps: [{ region: 'austin', bbox: [-98.05, 30.1, -97.47, 30.78], maxzoom: 14 }] };
  const sched = structuredClone(SCHEDULE);
  sched.region = { id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago' };
  sched.venues = [
    { id: 'gym', name: 'Austin North Gym', short: 'North Gym', city: 'Austin', lat: 30.4, lng: -97.7, bookingLink: { sport: 'volleyball', url: 'https://club.podplay.app/book/main', price: '$30/hr' } },
    { id: 'beach', name: 'ATX Beach', city: 'Austin', lat: 30.3, lng: -97.75 },
    { id: 'rec', name: 'Austin Alamo Recreation Center', city: 'Austin', lat: 30.28, lng: -97.71 },
    { id: 'nowhere', name: 'Unmapped Hall', city: 'Austin' },
    { id: 'park', name: 'Morning Park', city: 'Austin', lat: 30.25, lng: -97.8 },
  ];
  const at = (id, venueId, venue, start, end) => ({ ...base, id, sourceId: 'manual', date: TODAY, start, end, title: `Session ${id}`, venueId, venue, city: 'Austin', surface: 'indoor', type: 'Open play', signup: { url: `${SIGNUP}/${id}` }, source: `${SIGNUP}/${id}` });
  sched.sessions = [at('g0', 'gym', 'North Gym', '09:00', '11:00'), at('g1', 'gym', 'North Gym', '18:00', '20:00'), at('g2', 'gym', 'North Gym', '20:00', '22:00'), at('b1', 'beach', 'ATX Beach', '18:30', '20:00'), at('u1', 'nowhere', 'Unmapped Hall', '19:00', '21:00'), at('p1', 'park', 'Morning Park', '08:00', '09:00'), at('r1', 'rec', 'Alamo Recreation Center', '19:30', '21:00')];
  // Live courts at North Gym: it's 5pm; court 1 is booked 5–7pm, court 2 5–11pm, so the next free court is at 7pm.
  const courts = { ...COURTS, venues: [{ id: 'gymcourts', sport: 'volleyball', region: 'austin', calendar: 'https://club.podplay.app/book/main', calendarDay: null, hours: Array(7).fill(['07:00', '23:00']),
    facilities: [{ id: 'gymcourts', venueId: 'gym', name: 'North Gym', city: 'Austin', surface: 'indoor', courts: [{ name: 'Court 1', days: { [TODAY]: [['17:00', '19:00']] } }, { name: 'Court 2', days: { [TODAY]: [['17:00', '23:00']] } }] }] }] };
  await open({ index: INDEX, regions: { austin: sched }, maps: MAPS, courts });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#mapFab button').waitFor();
  assert.equal(await page.locator('[data-tab-go="map"]:visible').count(), 1);
  // Map is a view of a section, not a section: no bar ever lists it, the button floats over the list (#MAPFAB).
  const sections = (bar) => page.locator(`${bar} [data-tab-go]`).evaluateAll((els) => els.map((e) => e.dataset.tabGo));
  for (const bar of ['#tabBar', '#topNav']) assert.deepEqual(await sections(bar), ['events', 'sports', 'saved'], bar);
  assert.equal(await page.locator('#mapFab [data-tab-go="map"]').isVisible(), true);
  await page.setViewportSize({ width: 1280, height: 800 }); // a computer: the map is beside the list, no button
  assert.equal(await page.locator('#mapFab [data-tab-go="map"]').isVisible(), false);
  const before = await tabOn();
  await goTab('map');
  assert.equal(await page.locator('#mapFab button').count(), 0, 'no Map button on the map itself');
  assert.equal(await tabOn(), before, 'the section stays lit on its map');
  assert.equal(new URL(page.url()).searchParams.get('layout'), 'map');
  assert.equal(await page.locator('#mapCard').isVisible(), true);
  assert.equal(await page.locator('#glance').isHidden(), true);
  assert.equal(await page.locator('#sessionsPanel').isHidden(), true);
  const pins = page.locator('#map .pin');
  await pins.first().waitFor();
  // Each pin is just the place (what's on is in the list below and in its label).
  assert.deepEqual((await pins.evaluateAll((els) => els.map((e) => [e.dataset.pin, e.textContent, e.getAttribute('aria-label')]))).sort(), [
    ['beach', 'ATX Beach', 'ATX Beach: 1 session · next 6:30pm'],
    ['gym', 'North Gym', 'Austin North Gym: 2 sessions still to come · next 6pm'], // its own short name; its 9am session has ended (it's 5pm)
    ['park', 'Morning Park', "Morning Park: Today's sessions have ended"],
    ['rec', 'Alamo Rec Center', 'Austin Alamo Recreation Center: 1 session · next 7:30pm'], // shortened: no "Austin", "Rec Center"
  ]);
  assert.equal(await page.locator('#map .pin[data-pin="park"]').evaluate((e) => e.classList.contains('done')), true);
  // Under the map, every place as a row: name, town, and what's on.
  assert.match(await page.locator('#mapPanel .map-hint').textContent(), /^4 places with volleyball today\. Tap one for its day and sign-ups\. 1 more without a location are in the list\.$/);
  assert.deepEqual(await page.locator('#mapPanel .place-row').evaluateAll((els) => els.map((e) => [e.dataset.pin, e.querySelector('.pr-status').textContent, e.classList.contains('dim')])), [
    ['beach', '1 session · next 6:30pm', false], ['rec', '1 session · next 7:30pm', false], ['gym', '2 sessions still to come · next 6pm', false], ['park', "Today's sessions have ended", true],
  ]);
  // Tap a pin: the place sheet opens over the map with that place's day, each sign-up and
  // the venue's Book (opened on this day); the list under the map stays and marks the pick.
  await page.locator('#map .pin[data-pin="gym"]').click();
  const panel = page.locator('#mapPanel'), sheet = page.locator('#placeSheet');
  await sheet.waitFor();
  assert.match(await sheet.locator('.g-venue small').textContent(), /^Austin$/, 'open play: no court price on the place');
  assert.equal(await sheet.locator('a.v-book, a.signup', { hasText: 'Book' }).first().getAttribute('href'), `https://club.podplay.app/book/main/${TODAY}`);
  assert.deepEqual(await sheet.locator('.pop-item a.signup').evaluateAll((els) => els.map((e) => e.getAttribute('href'))), [`${SIGNUP}/g0`, `${SIGNUP}/g1`, `${SIGNUP}/g2`]);
  assert.deepEqual(await sheet.locator('.pop-item').evaluateAll((els) => els.map((e) => e.classList.contains('past'))), [true, false, false], 'the ended session is dimmed');
  assert.equal(await page.locator('#map .pin[data-pin="gym"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await panel.locator('.place-row[data-pin="gym"]').getAttribute('aria-pressed'), 'true');
  await sheet.locator('.ps-x').click(); // ✕ closes the sheet
  assert.equal(await sheet.isHidden(), true);
  assert.equal(await panel.locator('.place-row').count(), 4);
  await panel.locator('.place-row[data-pin="beach"]').click(); // a row picks its pin
  assert.equal(await page.locator('#map .pin[data-pin="beach"]').getAttribute('aria-pressed'), 'true');
  assert.match(await sheet.locator('.g-venue').textContent(), /ATX Beach/);
  await page.keyboard.press('Escape'); // Esc closes it too
  assert.equal(await sheet.isHidden(), true);
  await page.locator('#map .pin[data-pin="beach"]').click();
  await page.locator('#map .pin[data-pin="beach"]').click(); // tapping the pin again closes it
  assert.equal(await sheet.isHidden(), true);
  // Court booking: pins are the places to book, labelled with the price. The day and chips stay in the header.
  assert.equal(await page.locator('#filters').isVisible(), true);
  await page.locator('[data-view="booking"]').click();
  await page.locator('#map .pin.book').first().waitFor();
  assert.deepEqual(await page.locator('#map .pin').evaluateAll((els) => els.map((e) => [e.querySelector('b').textContent, e.getAttribute('aria-label')])), [['North Gym', 'Austin North Gym: Courts free 7pm–11pm · $30/hr']]);
  assert.equal(await panel.locator('.pr-status').textContent(), 'Courts free 7pm–11pm · $30/hr');
  await panel.locator('.place-row').click();
  assert.equal(await sheet.locator('.map-status').textContent(), 'Courts free 7pm–11pm · $30/hr');
  await sheet.locator('.ps-x').click();
  // The view is shareable and remembered; List brings the day's chart and lists back.
  await page.reload();
  await page.locator('#map .pin').first().waitFor();
  assert.equal(await page.locator('#mapCard').isVisible(), true);
  // On a computer the list comes back beside the map (#280), as on Events.
  await goTab('sports');
  assert.equal(await page.evaluate(() => document.body.classList.contains('split')), true);
  assert.equal(await page.locator('#bookingCalendarsCard').isVisible(), true);
  assert.equal(new URL(page.url()).searchParams.get('layout'), null);
});

test('site: Map view: free public courts with coordinates get their own pins in Court booking, with directions', async () => {
  const INDEX = { generatedAt: SCHEDULE.generatedAt, regions: [{ id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago', center: [30.27, -97.74], sports: ['volleyball'] }] };
  const sched = structuredClone(SCHEDULE);
  sched.region = { id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago' };
  sched.venues = [{ id: 'gym', name: 'Austin North Gym', short: 'North Gym', city: 'Austin', lat: 30.4, lng: -97.7, bookingLink: { sport: 'volleyball', url: 'https://club.podplay.app/book/main', price: '$30/hr' } }];
  sched.sessions = [];
  sched.publicCourts = { note: 'Free, first-come.', courts: [
    { park: 'Pease District Park', address: '1100 Kingsbury St', lat: 30.2845, lng: -97.7539, surface: 'sand', courts: 3, lights: true, region: 'austin' },
    { park: 'Krieg Athletic Complex', address: '425 S Pleasant Valley Rd', lat: 30.2468, lng: -97.7167, surface: 'sand', courts: 4, lights: true, closedUntil: '2099-01-01', region: 'austin' },
    { park: 'Yates Pocket Park', address: '6015 Felix Ave', surface: 'grass', courts: 1, lights: false, region: 'austin' },
  ] };
  await open({ index: INDEX, regions: { austin: sched }, maps: { maps: [{ region: 'austin', bbox: [-98.05, 30.1, -97.47, 30.78] }] }, url: '/?layout=map' });
  await page.locator('[data-view="booking"]').click();
  await page.locator('#map .pin.free').first().waitFor();
  assert.deepEqual((await page.locator('#map .pin').evaluateAll((els) => els.map((e) => [e.dataset.pin, e.querySelector('b').textContent, e.className.includes('free'), e.className.includes('done')]))).sort(), [
    ['court:krieg-athletic-complex', 'Krieg Athletic Complex', true, true], // closed: on the map, dimmed
    ['court:pease-district-park', 'Pease Park', true, false],
    ['gym', 'North Gym', false, false],
  ]);
  const panel = page.locator('#mapPanel');
  assert.match(await panel.locator('.map-hint').textContent(), /^1 place to book a court and 2 free public courts today\. Tap one for its day, Book or directions\. 1 public court without a location is in the list\.$/);
  await page.locator('#map .pin[data-pin="court:pease-district-park"]').click();
  const sheet = page.locator('#placeSheet');
  assert.equal(await sheet.locator('.map-status').textContent(), 'Free, first come · 3 sand courts, lit');
  assert.match(await sheet.locator('.g-venue').textContent(), /Pease District Park\s*Free public court/);
  assert.match(await sheet.locator('a', { hasText: 'Google Maps' }).getAttribute('href'), /destination=Pease%20District%20Park%2C%201100%20Kingsbury%20St/);
  assert.equal(await sheet.locator('a.signup').count(), 0, 'nothing to book at a free court');
  // Grass only: the sand courts leave the map.
  await page.locator('#map .pin[data-pin="court:pease-district-park"]').click();
});

test('site: Map view: pins at the same spot fold into one "+N more" that zooms in when tapped', async () => {
  const INDEX = { generatedAt: SCHEDULE.generatedAt, regions: [{ id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago', center: [30.27, -97.74], sports: ['volleyball'] }] };
  const sched = structuredClone(SCHEDULE);
  sched.region = { id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago' };
  sched.venues = [{ id: 'a', name: 'Twin A', city: 'Austin', lat: 30.3, lng: -97.75 }, { id: 'b', name: 'Twin B', city: 'Austin', lat: 30.3001, lng: -97.7501 }, { id: 'far', name: 'Far Park', city: 'Austin', lat: 30.6, lng: -97.4 }];
  const at = (id, venueId, venue) => ({ ...base, id, sourceId: 'manual', date: TODAY, start: '19:00', end: '21:00', title: id, venueId, venue, city: 'Austin', surface: 'indoor', type: 'Open play', signup: { url: `${SIGNUP}/${id}` }, source: `${SIGNUP}/${id}` });
  sched.sessions = [at('s1', 'a', 'Twin A'), at('s2', 'b', 'Twin B'), at('s3', 'far', 'Far Park')];
  await open({ index: INDEX, regions: { austin: sched }, maps: { maps: [{ region: 'austin', bbox: [-98.05, 30.1, -97.3, 30.78] }] }, url: '/?layout=map' });
  await page.locator('#map .pin').first().waitFor();
  await page.waitForTimeout(300);
  const shown = page.locator('#map .pin:not([hidden])');
  assert.equal(await shown.count(), 2);
  const group = page.locator('#map .pin[data-group]');
  assert.equal(await group.locator('.more').textContent(), '+1 more');
  assert.match(await group.getAttribute('aria-label'), /1 more here: Twin [AB]\. Tap to zoom in\./);
  const before = await page.evaluate(() => window.__schelaggMap.getZoom());
  await group.click();
  await page.waitForFunction((z) => window.__schelaggMap.getZoom() > z + 2 && !window.__schelaggMap.isMoving(), before, { timeout: 8000 });
});

test('site: the Filters sheet (#280) applies a court type on a tap and closes by Esc, ✕ or a tap outside', async () => {
  await open();
  const btn = page.locator('#spFiltersBtn'), sheet = page.locator('#spFiltersSheet');
  assert.equal(await btn.textContent(), 'Filters');
  assert.equal(await sheet.isHidden(), true);
  await btn.click();
  assert.equal(await sheet.isVisible(), true);
  assert.equal(await page.locator('#levelSheetTitle').textContent(), 'Court type');
  assert.equal(await page.locator('#timePart').isVisible(), true, 'open play: the time of day too');
  await page.keyboard.press('Escape');
  assert.equal(await sheet.isHidden(), true);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'spFiltersBtn', 'focus goes back to the chip');
  await btn.click();
  await sheet.locator('.sheet-x').click();
  assert.equal(await sheet.isHidden(), true);
  await btn.click();
  await page.mouse.click(10, 10); // the dimmed backdrop above the sheet
  assert.equal(await sheet.isHidden(), true);
  await pick('sand');
  assert.equal(await btn.textContent(), 'Filters1');
  assert.equal(await btn.evaluate((e) => e.classList.contains('on')), true);
  assert.deepEqual(await titles(), ['Afternoon Sand Open Play', 'Sunday Sand Social']);
  // Counts follow the day being viewed: tomorrow has no sand.
  await pickDay(1);
  assert.deepEqual(await page.locator('#tabs .tab .n').allTextContents(), ['2', '2', '', '']);
  // The sports are chips at the top of Sports; the current sport is the pressed one.
  assert.equal(await page.locator('#sportsOpts [data-sport="volleyball"]').getAttribute('aria-pressed'), 'true');
  await pickSport('ice_skating');
  assert.equal(await page.locator('#sportsOpts [data-sport="ice_skating"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await levelOffered(), false, 'skating has no level or court type');
});

test('site: late in the day, "Nothing else today" leads to tomorrow, and the ended fold stays open once opened', async () => {
  await open({ clock: new Date('2026-10-26T04:40:00Z') }); // Sun Oct 25, 11:40pm in Austin
  assert.equal(await page.locator('#list .now').count(), 0, 'no "Now" heading over nothing');
  const empty = page.locator('#list .empty', { hasText: 'Nothing else today.' });
  assert.equal(await empty.isVisible(), true);
  await page.locator('#list details.earlier > summary').click();
  await pickDay(1); // keyboard focus goes back to the 📅 chip
  assert.equal(await page.evaluate(() => document.activeElement.hasAttribute('data-daypick')), true);
  await pickDay(0);
  assert.equal(await page.locator('#list details.earlier').getAttribute('open'), '', 'still open after a redraw');
  await empty.locator('button').focus();
  await page.keyboard.press('Enter');
  assert.match(await page.locator('#dayTitle').textContent(), /^Tomorrow/);
  assert.equal(await page.evaluate(() => !!document.activeElement.closest('#spWhen [data-daypick]')), true, 'focus lands on the 📅 chip, which says Tomorrow');
});

test('site: a map whose code failed to download tries again, and says how it went (Dec 6 2026)', async () => {
  // A failed download was kept, so the map stayed broken until the page was reloaded.
  // Fails until the note shows: a link that opens on the map starts the download early (latency
  // audit, Dec 7 2026), so a single failure could be absorbed by that first try.
  let failing = true;
  const INDEX = { generatedAt: SCHEDULE.generatedAt, regions: [{ id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago', center: [30.27, -97.74], sports: ['volleyball'] }] };
  const sched = structuredClone(SCHEDULE); sched.region = { id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago' };
  await open({ index: INDEX, regions: { austin: sched }, maps: { maps: [{ region: 'austin', bbox: [-98.05, 30.1, -97.47, 30.78] }] }, url: '/?layout=map', usage: true,
    setup: (p) => p.route('**/vendor/map/maplibre-gl.js', (r) => (failing ? r.abort() : r.fallback())) });
  await page.locator('#mapPanel .note', { hasText: 'could not load' }).waitFor();
  for (const v of ['leagues', 'openplay', 'leagues', 'openplay']) await page.locator(`[data-view="${v}"]`).first().click(); // each draw tries again
  await page.waitForTimeout(500);
  assert.equal(await page.locator('#mapPanel .note', { hasText: 'could not load' }).count(), 1, 'said once, however many times it failed (each try added one until Dec 19)');
  failing = false;
  await page.locator('[data-view="booking"]').click(); // anything that draws the map again
  await page.waitForFunction(() => !!window.__schelaggMap, null, { timeout: 15000 });
  await page.locator('#mapPanel .note', { hasText: 'could not load' }).waitFor({ state: 'detached' }); // it did load: the note goes
  await page.waitForTimeout(3300); // usage waits up to 3 s for the city list
  await page.evaluate(() => window.__skellyFlush());
  await page.waitForTimeout(200);
  const maps = hits.flatMap((h) => h.e).filter((e) => e.n === 'map');
  assert.deepEqual(maps.find((e) => e.p.stage === 'libs')?.p, { stage: 'libs', error: '', app: 'web', region: 'austin' }, 'the failed download is reported');
  assert.deepEqual(pageErrors, []);
});

/** A map file with a header and an empty tile index: enough for the map to open it. */
function tinyMapFile() {
  const root = Buffer.from([1, 5, 1, 1, 1]); // one entry, for a tile no view asks for
  const h = Buffer.alloc(127);
  h.write('PMTiles', 0, 'latin1'); h[7] = 3;
  const u64 = [127, root.length, 127 + root.length, 0, 127 + root.length, 0, 127 + root.length, 1, 1, 1, 1];
  u64.forEach((v, i) => h.writeBigUInt64LE(BigInt(v), 8 + i * 8));
  h[96] = 1; h[97] = 1; h[98] = 1; h[99] = 1; h[100] = 0; h[101] = 0; // no compression, vector tiles, zoom 0
  [-98.05, 30.1, -97.47, 30.78].forEach((v, i) => h.writeInt32LE(Math.round(v * 1e7), 102 + i * 4));
  return Buffer.concat([h, root, Buffer.alloc(1)]);
}

test('site: the map comes back by itself after one of its downloads failed: its code, its library, the city\'s map file (Dec 21 2026)', async () => {
  // Nothing is tapped after the failure: until Dec 21 the note stayed until something redrew the map,
  // and a map file that failed once left blank ground under the pins until the page was reloaded.
  const index = { generatedAt: SCHEDULE.generatedAt, regions: [{ id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago', center: [30.27, -97.74], sports: ['volleyball'] }] };
  const sched = structuredClone(SCHEDULE); sched.region = { id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago' };
  const mapFile = (r) => r.fulfill({ status: 206, contentType: 'application/octet-stream', body: tinyMapFile() });
  for (const [what, address] of [['code', /\/assets\/view-[\w-]+\.js/], ['library', '**/vendor/map/maplibre-gl.js'], ['map file', null]]) {
    let failing = true, refused = 0;
    const flaky = (then) => (r) => { if (!failing) return then(r); refused++; return r.abort(); };
    await open({ index, regions: { austin: sched }, maps: { maps: [{ region: 'austin', bbox: [-98.05, 30.1, -97.47, 30.78] }] }, url: '/?layout=map',
      setup: async (p) => {
        await p.route('**/maps/austin.pmtiles', address ? mapFile : flaky(mapFile));
        if (address) await p.route(address, flaky((r) => r.fallback()));
      } });
    const note = page.locator('#mapPanel .note', { hasText: 'could not load. Trying again' });
    if (address) await note.waitFor();
    else while (!refused) await page.waitForTimeout(50);
    failing = false;
    await page.waitForFunction(() => window.__schelaggMap?.getSource?.('osm')?.tiles?.length, null, { timeout: 15000 }).catch(() => assert.fail(`${what}: the map did not come back by itself`));
    if (address) await note.waitFor({ state: 'detached' });
    assert.ok(refused > 0, `${what}: a download was refused`);
    assert.deepEqual(pageErrors, [], what);
    await context.close(); context = null;
  }
});

test('site: the test browser can\'t reach the internet, not even where no route stops it (Dec 21 2026)', async () => {
  // Opening an Instagram event connected to Instagram before page.route could refuse the frame.
  context = await browser.newContext();
  const p = await context.newPage();
  await assert.rejects(p.goto('https://www.instagram.com/'), /ERR_NAME_NOT_RESOLVED/);
});

test('site: the Map button comes by itself after the list of maps failed to download; a map link still opens the map (Dec 21 2026)', async () => {
  // Until then one failure hid Map until the page was reloaded, and took layout=map out of the address.
  for (const [url, there] of [['/?view=events', '#mapFab button'], ['/?view=openplay', '#mapFab button'], ['/?view=events&layout=map', '#map']]) {
    const list = flakyPart('**/maps/maps.json');
    await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, maps: MAPS_AUSTIN, events: EVENTS, url, waitFor: 'header', touch: true, setup: async (p) => { await p.setViewportSize({ width: 390, height: 760 }); await list.setup(p); } });
    while (!list.refused) await page.waitForTimeout(50);
    await page.waitForTimeout(500); // the page has drawn without it
    assert.equal(await page.locator(there).isVisible(), false, `${url}: no map yet`);
    if (url.includes('layout')) assert.equal(new URL(page.url()).searchParams.get('layout'), 'map', 'a reload or share still says map');
    list.failing = false; // nothing is tapped
    await page.locator(there).waitFor({ timeout: 15000 }).catch(() => assert.fail(`${url}: the map did not come back by itself`));
    assert.deepEqual(pageErrors, []);
    await context.close(); context = null;
  }
});

/** Fails the downloads of `address` until told otherwise: `x.failing = false`. */
const flakyPart = (address) => {
  const x = { failing: true, refused: 0 };
  x.setup = (p) => p.route(address, (r) => { if (!x.failing) return r.fallback(); x.refused++; return r.abort(); });
  return x;
};

test('site: Sports gets its lists by itself after their code failed to download (Dec 21 2026)', async () => {
  // Until then the failed download was kept: no schedule, courts or leagues until the page was reloaded.
  const part = flakyPart(/\/assets\/city-lists-[\w-]+\.js/);
  await open({ setup: part.setup, waitFor: '#list .error' });
  part.failing = false; // nothing is tapped
  await page.locator('#list .sx-row:visible').first().waitFor({ timeout: 15000 });
  assert.ok((await titles()).includes('Sunday Sand Social'));
  assert.ok(part.refused > 0);
  assert.deepEqual(pageErrors, []);
});

test('site: a sheet whose code failed to download opens on the next tap (Dec 21 2026)', async () => {
  const taps = [
    ['session', /\/assets\/SessionSheetView-[\w-]+\.js/, '/?view=openplay', '#list .sx-row .hm-open:visible', '#sessionSheet[open] .es-x'],
    ['day picker', /\/assets\/DayPicker-[\w-]+\.js/, '/?view=openplay', '#spWhen [data-daypick]', '#dayPickSheet[open] .dp-grid'],
    ['event', /\/assets\/EventSheet-[\w-]+\.js/, '/?view=events', '#events .hm-row .hm-open:visible', '#eventSheet[open] .es-x'],
    ['add a source', /\/assets\/add-source-form-[\w-]+\.js/, '/?view=openplay', '#addSourceBtn', 'dialog[open] form'],
  ];
  for (const [what, address, url, button, opened] of taps) {
    const part = flakyPart(address);
    await open({ setup: part.setup, url, events: EVENTS, ...(what === 'event' ? { waitFor: EV_WAIT } : {}) });
    const failed = page.waitForEvent('requestfailed', (r) => address.test(r.url()));
    await page.locator(button).first().click();
    await failed;
    await page.waitForTimeout(200);
    assert.equal(await page.locator('dialog[open]').count(), 0, `${what}: nothing half open`);
    part.failing = false;
    await page.locator(button).first().click();
    await page.locator(opened).first().waitFor({ timeout: 5000 }).catch(() => assert.fail(`${what}: did not open on the next tap`));
    if (what === 'day picker') assert.equal(await page.locator('.dp-grid').evaluate((e) => getComputedStyle(e).display), 'grid', 'with its styles');
    assert.ok(part.refused > 0, what);
    assert.deepEqual(pageErrors, [], what);
    await context.close(); context = null;
  }
});

test('site: no Map button without a map for the region', async () => {
  await open({ index: { generatedAt: SCHEDULE.generatedAt, regions: [{ id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago', center: [30.27, -97.74], sports: ['volleyball'] }] }, regions: { austin: SCHEDULE }, maps: { maps: [{ region: 'dallas', bbox: [-97.5, 32.5, -96.4, 33.3] }] }, url: '/?layout=map' });
  assert.equal(await page.locator('[data-tab-go="map"]').count(), 0);
  assert.equal(await page.locator('#mapCard').isHidden(), true);
  assert.equal(await page.locator('#glance').isVisible(), true);
  assert.equal(new URL(page.url()).searchParams.get('layout'), null);
});

test('site: with one region Where? lists no cities, only your location', async () => {
  const INDEX = { generatedAt: SCHEDULE.generatedAt, regions: [{ id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago', center: [30.27, -97.74], sports: ['volleyball', 'ice_skating'] }] };
  await open({ index: INDEX, regions: { austin: { ...SCHEDULE, region: { id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago' } } } });
  assert.equal(await page.locator('#placeBtn').textContent(), 'Austin');
  assert.equal(await page.locator('#cityOpts [data-city]').count(), 0);
  assert.equal(new URL(page.url()).searchParams.get('region'), null);
  assert.match(await page.locator('#subscribe a').first().getAttribute('href'), /\/data\/regions\/austin\/volleyball\.ics$/);
});

test('site: a viewer a day ahead (Tokyo) still gets Austin\'s today and its sessions', async () => {
  // 5pm Sunday in Austin is already 7am Monday in Tokyo.
  await open({ timezoneId: 'Asia/Tokyo' });
  assert.equal(await page.locator('#dayTitle').textContent(), 'Today · Sunday, Oct 25');
  assert.ok((await titles()).includes('Sunday Sand Social'));
  assert.ok(!(await titles()).includes('Monday Night Training'));
});

test('site: on the night clocks go back, 7:30pm CST is still Sunday Nov 1 in Austin', async () => {
  // 01:30Z on Nov 2 is 7:30pm CST (UTC−6) on Nov 1; with last week's −5 it would read 8:30pm.
  await open({ clock: new Date('2026-11-02T01:30:00Z'), timezoneId: 'UTC' });
  assert.equal(await page.locator('#dayTitle').textContent(), 'Today · Sunday, Nov 1');
  assert.ok((await titles()).includes('Sunday Sand Social')); // weekly, 7–10pm: still on
});

test('site: the 📅 calendar switches to other days of the week; days past it are greyed out', async () => {
  await open();
  await page.locator('#spWhen [data-daypick]').click();
  await page.locator('#dayPickSheet .dp-grid').waitFor();
  const days = page.locator('#dayPickSheet .dp-day:not(:disabled)');
  assert.equal(await days.count(), 7, 'Sports offers the week its schedules cover');
  assert.equal(await days.nth(1).getAttribute('aria-label'), 'Monday, October 26');
  assert.equal(await days.nth(2).getAttribute('aria-label'), 'Tuesday, October 27, nothing listed');
  await page.keyboard.press('Escape');

  await pickDay(1);
  assert.equal(await page.locator('#spWhen [data-daypick]').textContent(), 'Tomorrow');
  assert.equal(await page.locator('#spWhen [data-daypick]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#dayTitle').textContent(), 'Tomorrow · Monday, Oct 26');
  assert.deepEqual(await titles(), ['Monday Night Training', 'ACES Monday Open Play']);
  assert.equal(await page.locator('#list .now').count(), 0, 'no "Now" marker on other days');
  assert.match(await page.locator('#calTitle').textContent(), /Open-play calendar · Mon, Oct 26/);

  await pickDay(2);
  // The 📅 chip says which day; Today goes back.
  assert.equal(await page.locator('#spWhen .hm-chip[aria-pressed="true"]').textContent(), 'Tue, Oct 27');
  assert.equal(await rows().count(), 0);
  assert.match(await page.locator('#list .empty').textContent(), /^No confirmed sessions\./);
});

test('site: "Show ended & unconfirmed" reveals canceled and unconfirmed sessions without sign-up links', async () => {
  await open();
  await page.locator('#showAll').check();
  assert.deepEqual(await titles(), ['Morning Adult Training', 'Afternoon Sand Open Play', 'Canceled Adult Training', 'Evening Indoor Open Gym', 'Sunday Sand Social', 'Sunday Coed Net Volleyball', 'Sunday Indoor League']);
  const canceled = row('Canceled Adult Training');
  assert.equal(await canceled.locator('.sx-flag').textContent(), 'Canceled');
  assert.match(await canceled.getAttribute('class'), /\bdim\b/);
  assert.equal(await (await detail('Canceled Adult Training')).locator('a.signup').count(), 0);
  await closeDetail();
  const league = row('Sunday Indoor League');
  assert.equal(await league.locator('.sx-flag').textContent(), 'Unconfirmed');
  assert.match(await league.locator('.hm-m').textContent(), /^TBD · /);
  assert.equal(await page.locator('#list > .empty').count(), 0);

  await page.reload();
  await rows().first().waitFor({ state: 'attached' });
  assert.equal(await page.locator('#showAll').isChecked(), true, 'remembered');
  assert.equal(await rows().count(), 7);
});

test('site: the day-at-a-glance chart shows sessions, court bookings and courts open for a meet', async () => {
  await open();
  const bars = page.locator('#cal .g-bar');
  assert.deepEqual(await bars.evaluateAll((els) => els.map((e) => e.dataset.label)), ['9–11a', '4–6p', '7–10p', '6–8p', '7–10p']); // one row per place: ATX Beach's two sessions share a row
  // Venue names wrap instead of being cut off with an ellipsis.
  const clipped = await page.locator('#cal .g-lab').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
  assert.deepEqual(clipped, []);
  const words = await bars.allTextContents();
  assert.ok(words.some(Boolean), 'the bars say their times');
  await bars.nth(3).click();
  assert.equal(await page.locator('#cal .g-pop a.signup').getAttribute('href'), `${SIGNUP}/evening`);
  // A tap redraws the chart: every bar keeps its words, and the tapped one keeps the keyboard's focus (#191).
  assert.deepEqual(await bars.allTextContents(), words);
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.label), '6–8p');

  assert.equal(await page.locator('#cal .g-track.lane').count(), 0);
  await page.locator('[data-view="booking"]').click();
  assert.equal(await page.locator('#cal .g-bar:not(.g-meet)').count(), 0, 'booking shows courts, not every session');
  assert.equal(await page.locator('#sessionsPanel').isHidden(), true);
  const venue = page.locator('#cal .g-venue', { hasText: 'Roots · Treehouse Gym' });
  const text = await venue.locator('small').textContent();
  assert.match(text, /· free 6am–11pm$/); // Court #2 is free whenever Court #1 isn't; sessions stay out of the header
  // One row for the venue: shading by how many courts are free, between every booking edge.
  assert.deepEqual(await page.locator('#cal .g-track.avail .g-seg').evaluateAll((els) => els.map((e) => [e.className, e.textContent])),
    [['g-seg all', ''], ['g-seg some', ''], ['g-seg all', ''], ['g-seg some', ''], ['g-seg all', '']]); // shading only
  assert.equal(await page.locator('#cal .g-seg.some').first().getAttribute('title'), '8am–10am: 1 of 2 courts free');
  // The booking that lines up with the Reclub meet is one blue block; tapping it lists the session with its sign-up.
  const meet = page.locator('#cal .g-meet');
  assert.equal(await meet.count(), 1);
  assert.equal(await meet.getAttribute('aria-label'), 'Roots · Treehouse Gym: Sunday Coed Net Volleyball, 7pm to 10pm');
  await meet.click();
  assert.equal(await meet.getAttribute('aria-expanded'), 'true');
  assert.equal(await page.locator('#cal .g-pop a.signup').getAttribute('href'), `${SIGNUP}/reclub`);
  await meet.click();
  assert.equal(await page.locator('#cal .g-pop').count(), 0);
  // Per-court lanes are one tap away; the private booking is just booked.
  const toggle = page.locator('#cal [data-fac]');
  assert.equal(await toggle.textContent(), '2 courts ▾');
  assert.equal(await page.locator('#cal .g-track.lane').count(), 0);
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(await page.locator('#cal .g-track.lane').count(), 2);
  assert.equal(await page.locator('#cal div.g-book').getAttribute('title'), 'Booked 8am–10am');
  await toggle.click();
  assert.equal(await page.locator('#cal .g-track.lane').count(), 0);
  assert.equal(await page.locator('#cal .g-now').count() > 0, true);
  assert.match(await page.locator('#calNote').textContent(), /Checked 5 min ago/);
  assert.equal(await page.locator('#calErrors').textContent(), '');
});

test('site: long venue names show in full on a 320px phone and on desktop, and the page never scrolls sideways', async () => {
  const LONG = 'Northeast Metropolitan Community Recreation and Aquatics Center';
  const long = { ...base, id: 'long-venue', sourceId: 'manual', date: TODAY, start: '18:30', end: '21:00', title: `${LONG} · Open play`, venue: LONG, city: 'Austin', surface: 'indoor', type: 'Open play', signup: { url: `${SIGNUP}/long`, label: 'Venue details' }, source: `${SIGNUP}/long` };
  await open({ schedule: { ...SCHEDULE, sessions: [...SESSIONS, long] } });
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    const wide = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((el) => !el.closest('.gantt') && el.getBoundingClientRect().right > innerWidth + 0.5).map((el) => `${el.tagName}.${el.className}`).slice(0, 5));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px: page fits the screen (too wide: ${wide.join(', ')})`);
    // Every place the name appears shows all of it: no ellipsis, clamp or clipping, nothing past the screen edge.
    const cut = await page.evaluate((name) => [...document.querySelectorAll('.venue b, .g-lab, .title, .sx-title, .sx-row .hm-m')].filter((el) => el.textContent.includes(name.split(' ')[0])).flatMap((el) => {
      const cs = getComputedStyle(el), r = el.getBoundingClientRect();
      const bad = [];
      if (cs.textOverflow === 'ellipsis' || (cs.webkitLineClamp && cs.webkitLineClamp !== 'none')) bad.push('truncated');
      if (el.scrollWidth > el.clientWidth + 1 || r.right > innerWidth + 1) bad.push('clipped');
      for (const s of el.querySelectorAll('small')) if (getComputedStyle(s).webkitLineClamp !== 'none' && getComputedStyle(s).webkitLineClamp) bad.push('sub-line clamped');
      return bad.map((b) => `${el.className}: ${b}`);
    }), LONG);
    assert.deepEqual(cut, [], `${width}px`);
    assert.ok((await row(LONG).locator('.hm-m').textContent()).includes(` · ${LONG} · `));
  }
  // In the chart the line under the name doesn't repeat it.
  const lab = page.locator('#cal .g-lab', { hasText: LONG });
  assert.equal(await lab.textContent(), `${LONG}Open play`);
});

test('site: "Book a court" opens the venue calendar on the day being viewed', async () => {
  await open({ url: '/?view=booking' });
  const book = () => page.locator('#cal .g-venue', { hasText: 'Roots · Treehouse Gym' }).locator('a.v-book');
  assert.equal(await book().getAttribute('href'), `https://treehousegym.skedda.com/booking?viewdate=${TODAY}`);
  await pickDay(2);
  const later = new URL(page.url()).searchParams.get('day');
  const href = await book().getAttribute('href');
  assert.match(href, /^https:\/\/treehousegym\.skedda\.com\/booking\?viewdate=\d{4}-\d{2}-\d{2}$/);
  assert.notEqual(href, `https://treehousegym.skedda.com/booking?viewdate=${TODAY}`);
  if (later) assert.equal(href, `https://treehousegym.skedda.com/booking?viewdate=${later}`);
});

test('site: a venue without a per-day link falls back to its calendar', async () => {
  const venue = { ...COURTS.venues[0] };
  delete venue.calendarDay;
  await open({ url: '/?view=booking', courts: { ...COURTS, venues: [venue] } });
  const book = page.locator('#cal .g-venue', { hasText: 'Roots · Treehouse Gym' }).locator('a.v-book');
  assert.equal(await book.getAttribute('href'), 'https://treehousegym.skedda.com/booking');
});

test('site: overlapping sessions on a venue\'s courts are one "N sessions" block listing each with its sign-up', async () => {
  const sched = structuredClone(SCHEDULE);
  const meetAt = sched.sessions.find((x) => x.facility === 'treehouse');
  sched.sessions.push({ ...meetAt, id: 'second-meet', title: 'Sunday Advanced Court', start: '20:00', end: '22:00', signup: { url: `${SIGNUP}/second` }, source: `${SIGNUP}/second` });
  const courts = structuredClone(COURTS);
  const tree = courts.venues.find((v) => v.facilities.some((f) => f.id === 'treehouse')).facilities.find((f) => f.id === 'treehouse');
  tree.courts[1].days[TODAY] = [...(tree.courts[1].days[TODAY] ?? []).filter(([s]) => s !== '20:00'), ['20:00', '22:00']];
  await open({ schedule: sched, url: '/?view=booking', courts });
  const meet = page.locator('#cal .g-meet');
  await meet.first().waitFor(); // court data loads after the schedule
  assert.equal(await meet.count(), 1);
  assert.equal(await meet.getAttribute('data-label'), '2 sessions');
  await meet.click();
  assert.deepEqual(await page.locator('#cal .g-pop .pop-item a.signup').evaluateAll((els) => els.map((e) => e.getAttribute('href'))), [`${SIGNUP}/reclub`, `${SIGNUP}/second`]);
});

test('site: court data falls back to /api/courts, and failures say so', async () => {
  // No pre-built courts.json: the page asks the live API.
  await open({ url: '/?view=booking', courts: null, apiCourts: { status: 200, body: { ...COURTS, errors: [{ venue: 'velocity', calendar: 'https://austinvelocity.skedda.com/booking', message: 'HTTP 503' }] } } });
  await page.locator('#cal .g-meet').waitFor();
  assert.deepEqual(apiCalls, ['/api/courts?days=7']);
  assert.match(await page.locator('#calErrors').textContent(), /Couldn't load some court calendars right now · open velocity calendar ↗/);
  await context.close();

  // Neither: an error, and the schedule still shows.
  await open({ url: '/?view=booking', courts: null });
  await page.locator('#calErrors .error').waitFor();
  assert.match(await page.locator('#calErrors').textContent(), /Couldn't load some court calendars right now/);
  assert.equal(await rows().count(), 5);
});

test('site: a schedule that fails to load shows an error', async () => {
  await open({ schedule: null });
  assert.match(await page.locator('#list .error').textContent(), /^Couldn't load schedules: data\/regions\/austin\/schedule\.json: HTTP 500$/);
  assert.equal(await page.locator('#asof').textContent(), '');
});

test('site: no live-check UI yet, so the page never calls /api/check', async () => {
  // The page has no "check before sign-up" flow today; /api/check is only for consumers.
  // The mock in open() answers any check with status "changed", so this test is where that
  // flow's assertions go once the site uses it.
  await open();
  await pick('indoor');
  await pickDay(1);
  await page.locator('#showAll').check();
  await (await detail('Monday Night Training')).locator('a.signup').hover();
  assert.deepEqual(apiCalls.filter((c) => c.startsWith('/api/check')), []);
});

test('site: pickleball court booking shows live court lanes where a club publishes them (OpenCourt), with open play linked', async () => {
  const holy = {
    id: 'holy', sport: 'pickleball', region: 'austin', calendar: 'https://app.getopencourt.com/club/holy/book', calendarDay: null, hours: Array(7).fill(['07:00', '23:00']),
    facilities: [{ id: 'holy', venueId: 'rec', name: 'Holy Courts', city: 'Austin', surface: 'outdoor', courts: [
      { name: 'Court 1', days: { [TODAY]: [['10:00', '12:00']] } }, // the indoor pickleball open play at 'rec'
      { name: 'Court 2', days: { [TODAY]: [['13:00', '14:30']] } }, // a member's booking
    ] }],
  };
  const errors = [{ venue: 'velocity', sport: 'volleyball', calendar: 'https://austinvelocity.skedda.com/booking', message: 'HTTP 503' }];
  const schedule = structuredClone(PICKLE_SCHEDULE);
  schedule.venues[0].bookingLink = { sport: 'pickleball', url: 'https://example.test/book-rec' };
  schedule.venues.push({ id: 'other', name: 'Other Club', city: 'Austin', bookingLink: { sport: 'pickleball', url: 'https://example.test/book-other' } });
  await open({ schedule, url: '/?sport=pickleball&view=booking', courts: { ...COURTS, errors, venues: [...COURTS.venues, holy] } });
  await page.locator('#cal .g-venue', { hasText: 'Holy Courts' }).waitFor(); // court data loads after the schedule
  assert.equal(await page.locator('#glance').isVisible(), true);
  assert.equal(await page.locator('#spWhen').isVisible(), true);
  const group = page.locator('#cal .g-venue', { hasText: 'Holy Courts' });
  assert.equal(await group.locator('small').textContent(), 'Austin · Price not listed · free 7am–11pm');
  // The venue with live courts is booked from its row; the list below is the other venues.
  assert.deepEqual(await page.locator('#bookingCalendars .book-name b').allTextContents(), ['Other Club']);
  assert.equal(await page.locator('#cal .g-venue', { hasText: 'Treehouse' }).count(), 0, 'volleyball courts stay on volleyball');
  assert.equal(await page.locator('#cal .g-seg.some').count(), 2);
  await page.locator('#cal .g-meet').click();
  assert.equal(await page.locator('#cal .g-pop a.signup').getAttribute('href'), `${SIGNUP}/pickle`);
  await page.locator('#cal [data-fac="holy"]').click();
  assert.equal(await page.locator('#cal div.g-book').getAttribute('title'), 'Booked 1pm–2:30pm');
  assert.equal(await group.locator('a.v-book').getAttribute('href'), 'https://app.getopencourt.com/club/holy/book');
  assert.equal(await page.locator('#calErrors').textContent(), '', "volleyball's calendar errors aren't pickleball's");
  // A level chosen in open play doesn't hide courts.
  await page.locator('[data-view="openplay"]').click();
  await pick('advanced');
  await page.locator('[data-view="booking"]').click();
  assert.equal(await page.locator('#cal .g-venue', { hasText: 'Holy Courts' }).count(), 1);
  await pickSport('volleyball');
  assert.match(await page.locator('#calErrors').textContent(), /Couldn't load some court calendars/);
});

test('site: booking and sign-up links open on the chosen day where the site supports it, and court prices show', async () => {
  const schedule = structuredClone(PICKLE_SCHEDULE);
  schedule.venues = [
    { id: 'pod', name: 'Pod Club', city: 'Austin', bookingLink: { sport: 'pickleball', url: 'https://club.podplay.app/book/main', price: '$30–40/hr', reviewBy: '2099-01-01' } },
    { id: 'usta', name: 'Tennis Center', city: 'Austin', bookingLink: { sport: 'pickleball', url: 'https://playtennis.usta.com/austintenniscenter/Booking/BookByDate', price: '$5/person' } },
    { id: 'old', name: 'Old Prices', city: 'Austin', bookingLink: { sport: 'pickleball', url: 'https://example.test/book', price: '$1/hr', reviewBy: '2000-01-01' } },
  ];
  const one = schedule.sessions.at(-1);
  schedule.sessions = [{ ...one, id: 'dash', date: undefined, days: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], title: 'Drop-in',
    signup: { url: 'https://apps.daysmartrecreation.com/dash/x/#/online/rink/calendar?location=1' } }];
  await open({ schedule, url: '/?sport=pickleball' });
  await pickDay(2);
  const day = new URL(page.url()).searchParams.get('day');
  assert.equal(await (await detail('Drop-in')).locator('a.signup').getAttribute('href'), `https://apps.daysmartrecreation.com/dash/x/#/online/rink/calendar?location=1&start=${day}&end=${day}`);
  await closeDetail();
  await page.locator('[data-view="booking"]').click();
  const book = (name) => page.locator('#bookingCalendars .book-row', { hasText: name });
  assert.equal(await book('Pod Club').locator('a.signup').getAttribute('href'), `https://club.podplay.app/book/main/${day}`);
  assert.equal(await book('Tennis Center').locator('a.signup').getAttribute('href'), `https://playtennis.usta.com/austintenniscenter/Booking/BookByDate#?date=${day}&role=guest`);
  assert.equal(await book('Old Prices').locator('a.signup').getAttribute('href'), 'https://example.test/book', 'other sites open as they are');
  assert.equal(await book('Pod Club').locator('.price').textContent(), '$30–40/hr');
  assert.equal(await book('Tennis Center').locator('.price').textContent(), '$5/person');
  assert.equal(await book('Old Prices').locator('.price').count(), 0, 'a price past its review date is not shown');
  assert.equal(await book('Old Prices').locator('.noprice').textContent(), 'Price not listed', 'a missing price says so');
});

test('site: pickleball booking is separate, shareable, remembered, and does not imply live vacancies', async () => {
  const schedule = structuredClone(PICKLE_SCHEDULE);
  schedule.venues[0].bookingLink={sport:'pickleball',url:'https://example.test/book',note:'Reserve a private court.'};
  await open({schedule,url:'/?sport=pickleball'});
  assert.equal(await page.locator('#sessionsPanel').isVisible(),true);
  assert.equal(await page.locator('#bookingCalendarsCard').isHidden(),true);
  await page.locator('[data-view="booking"]').click();
  assert.equal(await page.locator('#sessionsPanel').isHidden(),true);
  // No live court data for pickleball: no empty chart, just the venues to book with (the day picker
  // stays, since booking links open on the chosen day where the venue's site allows it).
  assert.equal(await page.locator('#glance').isHidden(),true);
  assert.equal(await page.locator('#spWhen').isVisible(),true);
  assert.equal(await page.locator('#cal a.g-bar').count(),0);
  assert.equal(await page.locator('#bookingCalendars a.signup', {hasText:'Book'}).getAttribute('href'),'https://example.test/book');
  assert.equal(new URL(page.url()).searchParams.get('view'),'booking');
  await page.reload();
  await page.locator('#bookingCalendarsCard').waitFor();
  assert.equal(await page.locator('[data-view="booking"]').getAttribute('aria-pressed'),'true');
  await pickSport('ice_skating');
  assert.equal(await page.locator('#calendarModes').isHidden(),true);
  assert.equal(await page.locator('#sessionsPanel').isVisible(),true);
});

// --- Sign-ups: leagues and tournaments (data/programs.json) ---------------------------------

const prog = (id, extra) => ({ id, kind: 'league', sport: 'volleyball', surface: 'indoor', region: 'austin', state: 'TX', series: null, org: 'Example League Co', source_id: 'x', title: id,
  venue: 'Example Gym', city: 'Austin', address: null, lat: null, lng: null, format: null, level: null, divisions: [], starts_on: '2026-11-15', ends_on: '2027-01-10', weekdays: ['Sunday'],
  registration_opens: null, registration_deadline: '2026-11-13', waitlist_on: null, team_price: '$600', individual_price: '$90', price_note: null, price_changes_on: null, status: 'open',
  signup_url: `${SIGNUP}/${id}`, source_url: `${SIGNUP}/${id}`, feed_source: 'x', checked_at: '2026-10-25T13:00:00.000Z', ...extra });
const PROGRAMS = {
  feedVersion: 1, generatedAt: '2026-10-25T13:00:00.000Z',
  sources: [{ id: 'x', ok: true, checkedAt: '2026-10-25T13:00:00.000Z', count: 6 }, { id: 'y', ok: false, checkedAt: '2026-10-24T13:00:00.000Z', count: 0, error: 'HTTP 503' }],
  programs: [
    prog('Last Call Sand League', { surface: 'sand', registration_deadline: TODAY, weekdays: ['Monday'] }),
    prog('Holiday Spikes', { kind: 'tournament', starts_on: '2026-12-05', ends_on: '2026-12-05', weekdays: ['Saturday'], registration_deadline: '2026-12-04', team_price: '$315–415', individual_price: '$50', price_note: 'Early bird', price_changes_on: '2026-10-26' }),
    prog('Sunday Indoor League', {}),
    prog('Winter League', { registration_deadline: '2027-01-03', starts_on: '2027-01-10', ends_on: '2027-03-21', status: 'closed', registration_opens: '2026-12-01' }),
    prog('Austin Pride Cup', { kind: 'tournament', series: 'nagva', org: 'NAGVA', starts_on: '2026-11-28', ends_on: '2026-11-29', registration_deadline: '2026-11-20', individual_price: null, team_price: '$500', divisions: [{ name: 'BB', cap: 12, confirmed: 7 }] }),
    prog('Battle of the Example', { kind: 'tournament', series: 'nagva', org: 'NAGVA', region: null, city: 'San Antonio', starts_on: '2026-12-18', ends_on: '2026-12-19', registration_deadline: '2026-12-01', individual_price: null, team_price: '$650' }),
    prog('Pickle League', { sport: 'pickleball', surface: null }),
    prog('Dallas League', { region: 'dallas', city: 'Dallas' }),
  ],
};
const AUSTIN_INDEX = { regions: [{ id: 'austin', name: 'Austin, TX', stateName: 'Texas', timezone: 'America/Chicago', center: [30.27, -97.74], sports: ['volleyball', 'pickleball', 'ice_skating'] }] };
const progTitles = () => page.locator('#programs .prog .p-title').allTextContents();
const groups = () => page.locator('#programs .p-group').evaluateAll((hs) => hs.map((h) => h.firstChild.textContent));
const hostChips = () => page.locator('#hosts .pill-btn').evaluateAll((bs) => bs.map((b) => b.firstChild.textContent.trim() + b.querySelector('.n').textContent));
const card = (t) => page.locator('#programs .prog', { has: page.locator('.p-title', { hasText: t }) });

test('site: Leagues and Tournaments sit under Leagues (#249), by deadline, filtered by host', async () => {
  await open({ programs: PROGRAMS, index: AUSTIN_INDEX, regions: { austin: SCHEDULE } });
  // Open play today: a league closing today is called out above the list, and leads to Leagues.
  const heads = page.locator('#list .heads-up');
  assert.match(await heads.textContent(), /Sign-ups closing today:\s*Last Call Sand League/);
  await heads.click();
  assert.equal(await page.locator('#calendarModes [data-view="leagues"]').getAttribute('aria-pressed'), 'true');
  assert.match(page.url(), /view=leagues/);
  // Not about a day: the day strip, charts and session list step aside.
  for (const id of ['spWhen', 'sessionsPanel', 'glance']) assert.equal(await page.locator(`#${id}`).isHidden(), true, id);
  assert.deepEqual(await groups(), ['Closing this week', 'Open', 'Not open yet, full or closed']);
  // Leagues only, soonest deadline first; Dallas and pickleball aren't here.
  assert.deepEqual(await progTitles(), ['Last Call Sand League', 'Sunday Indoor League', 'Winter League']);
  assert.equal(await card('Last Call Sand League').locator('.p-badge').textContent(), 'Last day to sign up');
  assert.match(await card('Sunday Indoor League').locator('.p-price').textContent(), /\$600 team · \$90 free agent/);
  assert.match(await card('Sunday Indoor League').locator('.p-when').textContent(), /Sundays · Sun, Nov 15 – Sun, Jan 10/);
  assert.equal(await card('Sunday Indoor League').locator('.p-dl').textContent(), 'Sign up by Fri, Nov 13');
  assert.equal(await card('Winter League').locator('.p-dl').textContent(), 'Opens Tue, Dec 1');
  assert.equal(await card('Sunday Indoor League').getByRole('link', { name: /Sign up for Sunday Indoor League/ }).getAttribute('href'), `${SIGNUP}/Sunday Indoor League`);
  assert.match(await page.locator('#programsNote').textContent(), /couldn't read y/);
  assert.match(await page.locator('#asof').textContent(), /twice a day/);
  // One host among the leagues: no host chips.
  assert.equal(await page.locator('#hosts .pill-btn').count(), 0);

  // Tournaments: the region's, then the rest of Texas; hosts to filter by.
  await page.locator('#programKinds [data-view="tournaments"]').click();
  // By the month they happen (sign-up deadlines stay on the cards), then the rest of Texas.
  assert.deepEqual(await groups(), ['November 2026', 'December 2026', 'Elsewhere in Texas']);
  assert.deepEqual(await progTitles(), ['Austin Pride Cup', 'Holiday Spikes', 'Battle of the Example']);
  assert.equal(await card('Holiday Spikes').locator('.p-badge').textContent(), 'Price goes up after tomorrow');
  assert.match(await card('Holiday Spikes').locator('.p-when').textContent(), /Sat, Dec 5/);
  assert.match(await card('Battle of the Example').locator('.p-org').textContent(), /San Antonio/);
  assert.deepEqual(await hostChips(), ['All hosts3', 'NAGVA2', 'Example League Co1']);
  await page.locator('#hosts [data-host="NAGVA"]').click();
  assert.deepEqual(await progTitles(), ['Austin Pride Cup', 'Battle of the Example']);
  assert.equal(await page.locator('#hosts [data-host="NAGVA"]').getAttribute('aria-pressed'), 'true');
  assert.match(page.url(), /view=tournaments&host=NAGVA/);
  assert.match(await page.locator('#programsCount').textContent(), /2 tournaments from NAGVA listed/);
  const cup = card('Austin Pride Cup');
  await cup.locator('details.more summary').click();
  assert.match(await cup.locator('.divs').textContent(), /BB · 7 of 12 teams confirmed/);
  // Switching tabs starts with every host again.
  await page.locator('#calendarModes [data-view="leagues"]').click();
  assert.doesNotMatch(page.url(), /host=/);

  // A shared host link opens the same view, before and after the feed loads; the old Sign-ups links still work.
  await context.close();
  await open({ programs: PROGRAMS, index: AUSTIN_INDEX, regions: { austin: SCHEDULE }, url: '/?view=tournaments&host=NAGVA' });
  await page.locator('#programs .prog').first().waitFor();
  assert.deepEqual(await progTitles(), ['Austin Pride Cup', 'Battle of the Example']);
  await context.close();
  await open({ programs: PROGRAMS, index: AUSTIN_INDEX, regions: { austin: SCHEDULE }, url: '/?view=signups&kind=nagva' });
  await page.locator('#programs .prog').first().waitFor();
  assert.equal(await page.locator('#programKinds [data-view="tournaments"]').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await progTitles(), ['Austin Pride Cup', 'Battle of the Example']);
  // A host with nothing listed falls back to every host.
  await context.close();
  await open({ programs: PROGRAMS, index: AUSTIN_INDEX, regions: { austin: SCHEDULE }, url: '/?view=leagues&host=Nobody' });
  await page.locator('#programs .prog').first().waitFor();
  assert.equal((await progTitles()).length, 3);
  assert.doesNotMatch(page.url(), /host=/);
  // Pickleball has its own.
  await pickSport('pickleball');
  assert.deepEqual(await progTitles(), ['Pickle League']);
});

test('site: Leagues says so when the feed can\'t load, and open play is unaffected', async () => {
  await open({ programs: null, url: '/?view=leagues' });
  await page.locator('#programs .error').waitFor();
  assert.match(await page.locator('#programs .error').textContent(), /Couldn't load leagues/);
  await page.locator('#calendarModes [data-view="openplay"]').click();
  assert.ok((await titles()).length > 0);
  assert.equal(await page.locator('#list .heads-up').count(), 0);
});

test('site: Leagues work when the day\'s schedule can\'t load; a price step gets its own heads-up', async () => {
  await open({ programs: PROGRAMS, schedule: null, url: '/?view=leagues' });
  await page.locator('#programs .prog').first().waitFor();
  assert.ok((await progTitles()).includes('Sunday Indoor League'));
  assert.match(await page.locator('#programsCount').textContent(), /\d+ leagues listed/);
  await context.close();
  const priceDay = { ...PROGRAMS, programs: [prog('Early Bird Cup', { kind: 'tournament', registration_deadline: '2026-11-20', price_note: 'Early bird', price_changes_on: TODAY })] };
  await open({ programs: priceDay, index: AUSTIN_INDEX, regions: { austin: SCHEDULE } });
  await page.locator('#list .heads-up').waitFor();
  assert.match(await page.locator('#list .heads-up').textContent(), /Last day at today's price:\s*Early Bird Cup/);
  await page.locator('#list .heads-up').click();
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Leagues', 'the line goes away with the list, so focus moves to where it led');
  assert.equal(await page.locator('#programKinds [data-view="tournaments"]').getAttribute('aria-pressed'), 'true');
});

test('site: a session with no venue name (a Meetup event) renders on every day, in List and Map, with no script errors', async () => {
  const INDEX = { generatedAt: SCHEDULE.generatedAt, regions: [{ id: 'dallas', name: 'Dallas–Fort Worth, TX', timezone: 'America/Chicago', center: [32.8, -96.95], sports: ['volleyball'] }] };
  const MAPS = { maps: [{ region: 'dallas', bbox: [-97.6, 32.4, -96.3, 33.3], maxzoom: 14 }] };
  const sched = structuredClone(SCHEDULE);
  sched.region = { id: 'dallas', name: 'Dallas–Fort Worth, TX', timezone: 'America/Chicago' };
  sched.venues = [{ id: 'src-t4-court-rentals', name: 'Sports Garden', city: 'Coppell', lat: 32.96, lng: -96.99, region: 'dallas' }];
  const at = (id, date, venue, venueId) => ({ ...base, region: 'dallas', id, sourceId: 'dallas-meetup', date, start: '20:00', end: '22:00', title: `Adult Open Gym Volleyball ${id}`, venue, ...(venueId ? { venueId } : {}), city: 'Lewisville', surface: 'indoor', type: 'Open play', signup: { url: `${SIGNUP}/${id}` }, source: `${SIGNUP}/${id}` });
  const day = (n) => new Date(Date.parse(`${TODAY}T12:00:00Z`) + n * 86400e3).toISOString().slice(0, 10);
  sched.sessions = [0, 1, 2, 3, 4, 5, 6].flatMap((n) => [at(`nv${n}`, day(n), null), at(`sg${n}`, day(n), 'Sports Garden', 'src-t4-court-rentals')]);
  await open({ index: INDEX, regions: { dallas: sched }, maps: MAPS, url: '/?region=dallas' });
  for (const layout of ['list', 'map']) {
    if (layout === 'map') await goTab('map');
    for (let di = 0; di < 7; di++) {
      await pickDay(di);
      if (layout === 'list') assert.ok((await titles()).some((t) => /Adult Open Gym Volleyball nv/.test(t)), `day ${di}: the venue-less session is listed`);
      else {
        await page.locator('#map .pin').first().waitFor();
        assert.equal(await page.locator('#map .pin').count(), 1, `day ${di}: one pin (the placed venue); the venue-less session is in the list`);
      }
    }
  }
  assert.deepEqual(pageErrors, []);
});

test('sources page: opens from "N sources" on the schedule, lists each source with its link, what it gives and its status', async () => {
  const INDEX = { generatedAt: SCHEDULE.generatedAt, regions: [{ id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago', center: [30.27, -97.74], sports: ['volleyball'] }, { id: 'dallas', name: 'Dallas–Fort Worth, TX', timezone: 'America/Chicago', center: [32.8, -96.95], sports: ['volleyball'] }] };
  const dallas = structuredClone(SCHEDULE);
  dallas.region = { id: 'dallas', name: 'Dallas–Fort Worth, TX', timezone: 'America/Chicago' };
  dallas.sources = [
    { id: 'sportsgarden', name: 'The Sports Garden, Coppell', sport: 'volleyball', region: 'dallas', ok: true, checkedAt: SCHEDULE.generatedAt, count: 1, kind: "Venue's open-play hours page", site: 'https://sportsgardendfw.com/open-play/' },
    { id: 'dallas-reclub', name: 'Reclub · DFW clubs', sport: 'volleyball', region: 'dallas', ok: false, checkedAt: SCHEDULE.generatedAt, failingSince: '2026-10-20T12:00:00Z', error: 'No Reclub meets found', kept: 0, kind: 'Reclub club pages', links: [{ name: 'YNC Volleyball', url: 'https://reclub.co/clubs/@a' }, { name: 'Recreational DFW', url: 'https://reclub.co/clubs/@b' }] },
  ];
  dallas.sessions = [{ ...base, region: 'dallas', id: 'sg', sourceId: 'sportsgarden', days: ['Mon', 'Tue'], date: undefined, start: '15:00', end: '24:00', title: 'Sand open play', venue: 'The Sports Garden', surface: 'sand', type: 'Open play', signup: { url: `${SIGNUP}/sg` }, source: `${SIGNUP}/sg` }];
  const programs = { generatedAt: SCHEDULE.generatedAt, sources: [{ id: 'lonestar-ssc', name: 'Lone Star Sports & Social Club', ok: true, checkedAt: SCHEDULE.generatedAt, site: 'https://lonestarssc.leaguelab.com/', kind: 'League sign-up pages (LeagueLab)', regions: ['dallas'] }], programs: [{ id: 'p1', feed_source: 'lonestar-ssc', region: 'dallas', kind: 'league', sport: 'volleyball', title: 'Coed 6s', org: 'Lone Star', starts_on: '2026-12-01' }] };
  await open({ index: INDEX, regions: { austin: SCHEDULE, dallas }, programs, url: '/?region=dallas' });
  const link = page.locator('#sourcesLink');
  assert.equal(await link.textContent(), '2 sources');
  await link.click();
  await page.waitForURL(/sources\.html\?region=dallas/);
  await page.locator('.src').first().waitFor();
  const rows = page.locator('.src');
  assert.equal(await rows.count(), 3);
  // One line per source until "See details"; working ones first, the broken one last.
  assert.deepEqual(await rows.evaluateAll((els) => els.map((e) => e.dataset.source)), ['sportsgarden', 'dallas-reclub', 'lonestar-ssc']);
  assert.equal(await page.locator('.src[data-source="sportsgarden"] .more').isVisible(), false);
  assert.equal(await page.locator('.src[data-source="dallas-reclub"] .count').textContent(), 'Not working');
  await page.locator('#details').click();
  assert.equal(await page.locator('#details').textContent(), 'Hide details');
  const sg = page.locator('.src[data-source="sportsgarden"]');
  assert.equal(await sg.locator('a').first().getAttribute('href'), 'https://sportsgardendfw.com/open-play/');
  assert.equal(await sg.locator('.count').textContent(), '1 weekly time slot');
  assert.match(await sg.locator('.status').textContent(), /^Working · checked/);
  const rc = page.locator('.src[data-source="dallas-reclub"]');
  assert.ok(await rc.evaluate((el) => el.classList.contains('bad')));
  assert.match(await rc.locator('.status').textContent(), /Not working since Oct 20 · No Reclub meets found/);
  assert.equal(await rc.locator('.links a').count(), 2);
  assert.equal(await page.locator('.src[data-source="lonestar-ssc"] .count').textContent(), '1 league open for sign-up');
  // On a narrow phone a long count wraps; it never splits a name inside a word (it read "ACE / S").
  await page.setViewportSize({ width: 320, height: 700 });
  const words = await page.locator('.src[data-source="lonestar-ssc"]').evaluate((el) => {
    const name = el.querySelector('a'), was = [name.textContent, el.querySelector('.count').textContent];
    name.textContent = 'ORGANIZER';
    el.querySelector('.count').textContent = '12 leagues · 6 tournaments open for sign-up';
    const word = document.createRange(); word.selectNodeContents(name); // the word, not the ↗ after it
    const r = { lines: new Set([...word.getClientRects()].map((x) => x.top)).size, wide: document.documentElement.scrollWidth };
    [name.textContent, el.querySelector('.count').textContent] = was;
    return r;
  });
  assert.ok(words.lines === 1 && words.wide <= 320, `one word on one line, nothing past the edge: ${JSON.stringify(words)}`);
  await page.setViewportSize({ width: 1280, height: 720 });
  // The city picker switches cities; ← Schedule goes back to this city.
  assert.match(await page.locator('#back').getAttribute('href'), /\?region=dallas$/);
  await page.locator('#city').selectOption('austin');
  await page.waitForURL(/region=austin/);
  assert.deepEqual(pageErrors, []);

  // On skellyevents.com it reads /v1 (#330), and says what it said from the files; the app too, whose
  // relative addresses would ask the app itself (web/v1.ts).
  const said = () => page.locator('main').innerText();
  await page.goto(`${origin}/sources.html?region=dallas`);
  await page.locator('.src').first().waitFor();
  const fromFiles = await said();
  const parts = Object.fromEntries([...scheduleParts([{ ...dallas, venues: [] }], { regions: [] }), ...programParts(programs, { regions: [INDEX.regions[1]] })].map((r) => [r.part, r.data])), asked = [];
  await page.addInitScript(() => localStorage.setItem('skelly.v1', 'on'));
  await page.route('**/v1/**', (route) => {
    const u = new URL(route.request().url()), what = u.pathname.replace('/v1/', '');
    const json = (v) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) });
    if (what === 'token') return json({ token: 'v1.tok', expiresAt: '2026-10-25T22:15:00.000Z' });
    asked.push(what + u.search);
    const rows = { cities: INDEX.regions, sources: sourceRows(parts) }[what] ?? [];
    return json({ generatedAt: SCHEDULE.generatedAt, errors: [], total: rows.length, data: rows, next: null });
  });
  dataCalls.length = 0;
  await page.reload();
  await page.locator('.src').first().waitFor();
  assert.equal(await said(), fromFiles);
  assert.deepEqual([asked.sort(), dataCalls], [['cities', 'courts?city=dallas', 'places?city=dallas&kind=venue', 'sources?city=dallas'], []]);
  assert.deepEqual(pageErrors, []);
});

// --- Events view (the front page) -----------------------------------------------------------
// The clock is Sun Oct 25 2026, so the first three events below are happening now.
const EVENTS = { feedVersion: 1, generatedAt: '2026-10-25T21:00:00.000Z', events: [
  { id: 'evt-autumn', category: 'seasonal', title: 'Autumn Market', venue: 'Zilker Park', area: 'Zilker', city: 'Austin', startDate: '2026-10-20', endDate: '2026-10-30', startTime: '10:00', endTime: '18:00', price: '$10', sourceUrl: 'https://example.test/autumn', source: 'Example', description: 'Local makers and food trucks under the oaks.', lat: 30.2672, lng: -97.7729, located: 'manual' },
  { id: 'evt-matcha', category: 'asian-inspired', title: 'Matcha Cart', venue: 'South Congress Market', area: 'South Congress', city: 'Austin', startDate: '2026-10-25', endDate: '2026-11-01', startTime: '12:00', endTime: '20:00', price: '$8', sourceUrl: 'https://example.test/matcha', source: 'Example', description: 'Iced matcha and hojicha, poured to order.', lat: 30.25, lng: -97.76, located: 'manual' },
  { id: 'evt-sunday', category: 'popup', title: 'Sunday Pop-up', venue: 'Radio Coffee', area: 'South Austin', city: 'Austin', startDate: '2026-10-25', sourceUrl: 'https://example.test/sunday', source: 'Example', description: 'Coffee, records and vintage clothes.', lat: 30.24, lng: -97.73, located: 'manual' },
  { id: 'evt-night', category: 'popup', title: 'Night Market', venue: 'Republic Square', area: 'Downtown', city: 'Austin', startDate: '2026-10-28', startTime: '17:00', endTime: '22:00', price: 'Free', sourceUrl: 'https://example.test/night', source: 'Example', description: 'Sixty vendors after dark.', lat: 30.271, lng: -97.747, located: 'manual' },
  { id: 'evt-muertos', category: 'seasonal', title: 'Dia de los Muertos', venue: 'Zilker Park', area: 'Zilker', city: 'Austin', startDate: '2026-11-01', price: '$5', sourceUrl: 'https://example.test/muertos', source: 'Example', description: 'Altars, marigolds and pan dulce.', lat: 30.2672, lng: -97.7729, located: 'manual' },
  { id: 'evt-ramen', category: 'asian-inspired', title: 'Ramen Pop-up', venue: 'East Austin Eats', area: 'East Austin', city: 'Austin', startDate: '2026-11-05', endDate: '2026-11-08', sourceUrl: 'https://example.test/ramen', source: 'Example', description: 'Tonkotsu for four nights only.', lat: 30.26, lng: -97.72, located: 'manual' },
  { id: 'evt-flower', category: 'seasonal', title: 'Flower Shop', venue: 'East Cesar Chavez', area: 'East Austin', city: 'Austin', startDate: '2026-11-12', endDate: '2026-11-23', price: '$10/stem', sourceUrl: 'https://example.test/flower', source: 'Example', description: 'A plush flower shop, one stem at a time.', lat: 30.25979, lng: -97.7325, located: 'address' },
  { id: 'evt-vintage', category: 'popup', title: 'Vintage Market', venue: 'Vista Brewing', area: 'Driftwood', city: 'Driftwood', startDate: '2026-11-15', sourceUrl: 'https://example.test/vintage', source: 'Example', description: 'Artisan market out in Driftwood.', lat: 30.10485, lng: -98.02175, located: 'manual' },
  { id: 'evt-front', category: 'seasonal', title: 'Front Market', venue: 'Moody Amphitheater', area: 'Waterloo Park', city: 'Austin', startDate: '2026-11-21', endDate: '2026-11-22', price: 'Free', sourceUrl: 'https://example.test/front', source: 'Example', description: 'Makers and music at the park.', lat: 30.28, lng: -97.72, located: 'address' },
  { id: 'evt-tree', category: 'seasonal', title: 'Tree Lighting', venue: 'Zilker Park', area: 'Zilker', city: 'Austin', startDate: '2026-11-29', sourceUrl: 'https://example.test/tree', source: 'Example', description: 'The Zilker Holiday Tree lights up.', lat: 30.2672, lng: -97.7729, located: 'manual' },
  { id: 'evt-german', category: 'seasonal', title: 'German Market', venue: 'German Free School', area: 'Downtown', city: 'Austin', startDate: '2026-12-05', price: '$10', sourceUrl: 'https://example.test/german', source: 'Example', description: 'Glühwein and ornaments.', lat: 30.27, lng: -97.73, located: 'address' },
  { id: 'evt-finale', category: 'asian-inspired', title: 'Night Market Finale', venue: 'Distribution Hall', area: 'East Austin', city: 'Austin', startDate: '2026-12-12', endDate: '2026-12-13', price: 'Free', sourceUrl: 'https://example.test/finale', source: 'Example', description: 'The season closes with food stalls and DJs.', lat: 30.26, lng: -97.71, located: 'manual' },
] };
// The map test keeps its venues far apart (≥10km) so no two pins fold into each other.
const EVENTS_MAP = { feedVersion: 1, generatedAt: '2026-10-25T21:00:00.000Z', events: [
  { ...EVENTS.events[0] },
  { id: 'evt-matcha-north', category: 'asian-inspired', title: 'Matcha Cart', venue: 'Junbi, Cedar Park', area: 'Cedar Park', city: 'Cedar Park', startDate: '2026-10-25', endDate: '2026-11-01', startTime: '12:00', endTime: '20:00', price: '$8', sourceUrl: 'https://example.test/matcha', source: 'Example', description: 'Iced matcha up north.', lat: 30.505, lng: -97.82, located: 'manual' },
  { id: 'evt-night-north', category: 'popup', title: 'Night Market', venue: 'Pflugerville Plaza', area: 'Pflugerville', city: 'Pflugerville', startDate: '2026-10-28', startTime: '17:00', endTime: '22:00', price: 'Free', sourceUrl: 'https://example.test/night', source: 'Example', description: 'Sixty vendors after dark.', lat: 30.44, lng: -97.62, located: 'manual' },
  { ...EVENTS.events[4] },
  { ...EVENTS.events[7] },
  { id: 'evt-tree-east', category: 'seasonal', title: 'Tree Lighting', venue: 'Manor Market', area: 'Manor', city: 'Manor', startDate: '2026-11-29', sourceUrl: 'https://example.test/tree', source: 'Example', description: 'Lights out east.', lat: 30.34, lng: -97.55, located: 'manual' },
] };

const AUSTIN_ONLY = { generatedAt: SCHEDULE.generatedAt, regions: [{ id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago', center: [30.27, -97.74], sports: ['volleyball', 'ice_skating'] }] };
const MAPS_AUSTIN = { source: '20261107.pmtiles', maps: [{ region: 'austin', bbox: [-98.05, 30.1, -97.47, 30.78], maxzoom: 14 }] };
const austinSched = () => { const s = structuredClone(SCHEDULE); s.region = { id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago' }; return s; };

test('site: usage: the page sends anonymous events (open, view, search, filter, detail, out), and none in a test browser by default', async () => {
  await open({ index: null, events: EVENTS, url: '/', waitFor: EV_WAIT, usage: true });
  await page.waitForTimeout(3300); // no city list in this fixture: the first event waits up to 3 s for it
  await page.locator('#filtersBtn').click();
  await page.locator('#filtersSheet [data-what="food"]').click();
  await page.keyboard.press('Escape');
  await page.locator('#filtersBtn').click();
  await page.locator('#filtersSheet .fs-clear').click();
  await page.keyboard.press('Escape');
  await page.locator('#events .hm-tile', { hasText: 'Matcha Cart' }).click();
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.__skellyFlush());
  await page.waitForTimeout(200);
  const all = hits.flatMap((h) => h.e);
  assert.ok(hits.length >= 1 && /^[a-z0-9]{24}$/.test(hits[0].d) && /^[a-z0-9]{24}$/.test(hits[0].s), 'random device and session ids');
  // #258: how long the first screen took, once, with the tab (and its data file's download where the
  // browser times it: requests this test answers itself have no timing entry).
  const load = all.filter((e) => e.n === 'load');
  assert.equal(load.length, 1);
  assert.equal(load[0].p.tab, 'events');
  assert.ok(Number.isInteger(load[0].p.ms) && load[0].p.ms > 0 && (load[0].p.data_ms === undefined || Number.isInteger(load[0].p.data_ms)), JSON.stringify(load[0].p));
  const evs = all.filter((e) => e.n !== 'load');
  assert.deepEqual(evs.map((e) => e.n), ['open', 'filter', 'detail']);
  assert.deepEqual(evs[0].p, { tab: 'events', layout: 'list', how: 'today' }, 'no city list here, so no city: never a guess');
  assert.deepEqual(evs[1].p, { tab: 'events', what: 'what', value: 'food' });
  assert.deepEqual([evs[2].p.kind, evs[2].p.source], ['event', 'Example']);
  // A search is sent once typing pauses, with its result count.
  await page.locator('#searchBtn').click();
  await page.locator('#search').fill('matcha');
  await page.waitForTimeout(1700);
  await page.evaluate(() => window.__skellyFlush());
  await page.waitForTimeout(200);
  const search = hits.flatMap((h) => h.e).find((e) => e.n === 'search');
  assert.deepEqual([search.p.q, search.p.results], ['matcha', 1]);
  // Without the test switch an automated browser sends nothing.
  await open({ events: EVENTS, url: '/', waitFor: EV_WAIT });
  assert.equal(await page.evaluate(() => typeof window.__skellyFlush), 'undefined');
  assert.deepEqual(pageErrors, []);
});


test('site: Every week: Markets lists the weekly markets, then the ones without hours linked to where the hours are', async () => {
  const feed = { ...EVENTS, events: [...EVENTS.events, { id: 'mkt-mueller', category: 'popup', kind: 'weekly', tags: [], title: "Texas Farmers' Market at Mueller", venue: "Texas Farmers' Market at Mueller", city: 'Austin', startDate: '2026-10-25', startTime: '10:00', endTime: '18:00', sourceUrl: 'https://www.openstreetmap.org/node/1', source: 'Weekly markets', description: 'Every Sunday, 10am–6pm.', region: 'austin', lat: 30.3, lng: -97.71, located: 'source' }],
    markets: [{ id: 'node/2', name: 'Sunset Valley Farmers Market', city: 'Austin', region: 'austin', lat: 30.23, lng: -97.81, url: 'https://sunsetvalleyfarmersmarket.org/' }, { id: 'node/3', name: 'Lakeline Farmers Market', city: 'Cedar Park', region: 'austin', lat: 30.48, lng: -97.79 }, { id: 'node/4', name: 'Dallas Farmers Market', city: 'Dallas', region: 'dallas', lat: 32.77, lng: -96.79 }] };
  // An old ?type=weekly link reads as Markets. (Open till 6: it's 5 PM, and what has ended isn't listed, Dec 15 2026.)
  await open({ events: feed, url: '/?type=weekly&when=all', waitFor: EV_WAIT });
  assert.deepEqual(await rowTitles(), ["Texas Farmers' Market at Mueller", 'Sunday Pop-up', 'Vintage Market', 'Lakeline Farmers Market', 'Sunset Valley Farmers Market'], 'only markets (vintage counts): the dated ones, then those without hours');
  assert.equal(await page.locator('#events .hm-row .hm-kick').first().textContent(), 'FARMERS MARKET');
  const un = page.locator('#events .mk-unlisted');
  assert.equal(await un.locator('h2').textContent(), 'Hours not listed · 2 more weekly markets');
  const [lake, sunset] = await un.locator('.mk-go').all();
  assert.equal(await sunset.getAttribute('href'), 'https://sunsetvalleyfarmersmarket.org/');
  assert.equal(await lake.textContent(), 'Hours on Google Maps ↗');
  assert.equal(await lake.getAttribute('href'), 'https://www.google.com/maps/search/?api=1&query=Lakeline%20Farmers%20Market%2C%20Cedar%20Park');
  assert.deepEqual(new URL(page.url()).searchParams.getAll('what'), ['markets']);
  // Clearing the filter takes them away.
  await page.locator('#events .hm-narrow button').click();
  assert.equal(await page.locator('#events .mk-unlisted').count(), 0);
  assert.deepEqual(pageErrors, []);
});

test("site: the Events line counts what's left: an event that has ended leaves the count with the list", async () => {
  const events = { ...EVENTS, events: [...EVENTS.events, { ...EVENTS.events[0], id: 'til6', title: 'Until six', startDate: '2026-10-25', endDate: undefined, dates: undefined, startTime: '15:00', endTime: '18:00' }] };
  const count = async (clock) => { await open({ events, url: '/', clock, waitFor: EV_WAIT }); return Number((await page.locator('#asof').textContent()).match(/^(\d+) events? · checked Sun, Oct 25$/)[1]); };
  const at5 = await count(CLOCK), at11 = await count(new Date('2026-10-26T04:00:00Z'));
  assert.deepEqual([at5, at11], [13, events.events.filter((e) => stillOn(e, '2026-10-25', 23 * 60)).length]);
  assert.ok(at11 < at5, 'until Dec 19 2026 it kept counting the events that were over');
  assert.deepEqual(pageErrors, []);
});

test('site: Events is the front page (#249): On now in tiles, today\'s rows, then Tomorrow and everything coming up', async () => {
  // Sun Oct 25, 5pm: Autumn Market (10–6) and Matcha Cart (12–8) are on now; Sunday Pop-up lists no
  // hours, so it is "Maybe today" in today's rows, never On now (Dec 7 2026).
  await open({ events: EVENTS, url: '/', waitFor: EV_WAIT });
  assert.equal(await tabOn(), 'events');
  assert.equal(await page.locator('#hmNowH').textContent(), 'Happening now', 'no location: not "near you"');
  assert.deepEqual(await tileTitles(), ['Autumn Market', 'Matcha Cart']);
  assert.deepEqual(await page.locator('#events .hm-tile .hm-tile-m').allTextContents(), ['all week', 'through Sun, Nov 1']);
  assert.equal(await page.locator('#events [data-daypick]').textContent(), 'Pick a day', 'today until a day is picked');
  assert.deepEqual(await rowTitles(), ['Sunday Pop-up']);
  assert.match(await page.locator('#events .hm-row', { hasText: 'Sunday Pop-up' }).locator('.hm-m').textContent(), /^Maybe today · /);
  assert.equal(await page.locator('#asof').textContent(), '12 events · checked Sun, Oct 25');
  // Tomorrow: its rows, each with its hours, place and when a run ends.
  await pickWhen('#events', '2026-10-26');
  assert.equal(new URL(page.url()).searchParams.get('when'), 'tomorrow');
  assert.equal(await page.locator('#events [data-daypick]').textContent(), 'Tomorrow');
  assert.deepEqual(await dayHeads(), ['Tomorrow · Mon, Oct 26']);
  assert.deepEqual(await rowTitles(), ['Autumn Market', 'Matcha Cart']);
  assert.equal(await page.locator('#events .hm-row', { hasText: 'Autumn Market' }).locator('.hm-m').textContent(), '10 AM–6 PM · Zilker Park · through Fri, Oct 30');
  assert.equal(await page.locator('#events .hm-row', { hasText: 'Matcha Cart' }).locator('.hm-kick').textContent(), 'MATCHA');
  // Everything coming up: a section per day, all twelve.
  await page.locator('#events .hm-next-btn', { hasText: 'Everything coming up' }).click();
  assert.equal(new URL(page.url()).searchParams.get('when'), 'all');
  assert.equal(await page.locator('#events .hm-row').count(), 12);
  assert.deepEqual((await dayHeads()).slice(0, 3), ['Today · Sun, Oct 25', 'Wed, Oct 28', 'Sun, Nov 1']);
  // ✕ goes back to today.
  await page.locator('#events [data-dayclear]').click();
  assert.equal(new URL(page.url()).searchParams.has('when'), false);
  // See all (On now) lists what's on as rows.
  await pickWhen('#events', '2026-10-26');
  await page.locator('#events .hm-seeall').click();
  assert.deepEqual(await rowTitles(), ['Autumn Market', 'Matcha Cart']);
  assert.deepEqual(pageErrors, []);
});

test('site: an event opens in a sheet: hours, place, the main link, Directions, Calendar, Save, Share; ?event= opens it', async () => {
  await open({ events: EVENTS, url: '/?view=events&when=all', waitFor: EV_WAIT });
  await page.locator('#events .hm-row', { hasText: 'Night Market' }).first().locator('.hm-open').click();
  const sheet = page.locator('#eventSheet');
  await sheet.waitFor();
  assert.equal(await sheet.locator('.es-title').textContent(), 'Night Market');
  assert.equal(await sheet.locator('.es-f1').first().textContent(), 'Wed, Oct 28 · 5–10 PM');
  assert.equal(await sheet.locator('.es-go').textContent(), 'Event page ↗');
  assert.equal(await sheet.locator('.es-go').getAttribute('href'), 'https://example.test/night');
  assert.equal(await sheet.locator('a.es-act').getAttribute('href'), 'https://www.google.com/maps/dir/?api=1&destination=30.271%2C-97.747');
  assert.equal(await sheet.locator('.es-foot').textContent(), 'Found on Example · checked today');
  assert.equal(new URL(page.url()).searchParams.get('event'), 'evt-night');
  // Save: pressed here, and on its row.
  await sheet.locator('.es-act', { hasText: 'Save' }).click();
  await sheet.locator('.es-act[aria-pressed="true"]').waitFor(); // the sheet redraws a moment later (it loads on first open, #300)
  assert.equal(await page.locator('#events .hm-row', { hasText: 'Night Market' }).first().locator('.hm-heart').getAttribute('aria-pressed'), 'true');
  // Calendar opens the calendar sheet; Esc closes the event.
  await page.keyboard.press('Escape');
  assert.equal(await sheet.isVisible(), false);
  assert.equal(new URL(page.url()).searchParams.has('event'), false);
  // A link to one event opens its sheet.
  await open({ events: EVENTS, url: '/?view=events&event=evt-tree', waitFor: '#eventSheet .es-title' });
  assert.equal(await page.locator('#eventSheet .es-title').textContent(), 'Tree Lighting');
  await page.locator('#eventSheet [data-cal]').click();
  assert.equal(await page.locator('#calSheet').isVisible(), true);
  assert.deepEqual(pageErrors, []);
});

test('site: Filters (#249): what, when, free only; how far once the location is shared; links carry them; old links still work', async () => {
  await open({ events: EVENTS, url: '/?view=events&when=all', waitFor: EV_WAIT });
  await page.locator('#filtersBtn').click();
  const sheet = page.locator('#filtersSheet');
  assert.equal(await sheet.isVisible(), true);
  assert.equal(await sheet.locator('.fs-what').count(), 9);
  assert.equal(await sheet.locator('.fs-locate').textContent(), 'Use my location', 'how far needs the location');
  await sheet.locator('[data-what="popups"]').click();
  assert.equal(await sheet.locator('[data-what="popups"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await sheet.locator('.fs-go').textContent(), 'Show 4 events');
  await sheet.locator('.fs-free input').check();
  assert.equal(await sheet.locator('.fs-go').textContent(), 'Show 1 event');
  await sheet.locator('.fs-go').click();
  assert.equal(await sheet.isVisible(), false);
  assert.deepEqual(await rowTitles(), ['Night Market']);
  assert.equal(await page.locator('#filtersBtn .hm-n').textContent(), '2');
  assert.equal(await page.locator('#events .hm-narrow').textContent(), 'Pop-ups · free · Clear');
  const u = new URL(page.url());
  assert.deepEqual([u.searchParams.getAll('what'), u.searchParams.get('free')], [['popups'], '1']);
  // Clear all, back on Today.
  await page.locator('#filtersBtn').click();
  await sheet.locator('.fs-clear').click();
  await page.keyboard.press('Escape');
  if (await page.locator('#events [data-dayclear]').count()) await page.locator('#events [data-dayclear]').click();
  assert.equal(await page.locator('#events [data-daypick]').textContent(), 'Pick a day');
  // Old links: ?cat=asian-inspired (a theme), ?type=popup, ?weekend=1.
  await open({ events: EVENTS, url: '/?view=events&cat=asian-inspired&when=all', waitFor: EV_WAIT });
  assert.deepEqual(await rowTitles(), ['Matcha Cart', 'Ramen Pop-up', 'Night Market Finale']);
  await open({ events: EVENTS, url: '/?view=events&type=popup&when=all', waitFor: EV_WAIT });
  assert.deepEqual(await rowTitles(), ['Matcha Cart', 'Sunday Pop-up', 'Night Market', 'Vintage Market']);
  await open({ events: EVENTS, url: '/?view=events&weekend=1', waitFor: EV_WAIT });
  assert.equal(await page.locator('#events [data-daypick]').textContent(), 'This weekend');
  // With the location: how far, nearest first, and "near you".
  await open({ events: EVENTS, url: '/?view=events&when=all', waitFor: EV_WAIT, geolocation: { latitude: 30.2672, longitude: -97.7431 } });
  await locate();
  await page.locator('#citySheet').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#hmNowH').textContent(), 'Happening now near you');
  await page.locator('#filtersBtn').click();
  await page.locator('#filtersSheet [data-far="5"]').click();
  await page.locator('#filtersSheet .fs-go').click();
  assert.equal(new URL(page.url()).searchParams.get('far'), '5');
  assert.equal(await rowTitles().then((t) => t.includes('Vintage Market')), false, 'Driftwood is too far');
  assert.deepEqual(pageErrors, []);
});

test('site: Saved (#249): ♡ on an event or a session keeps it here by day, on this device; remove; add all to calendar', async () => {
  await open({ events: EVENTS, url: '/?view=events&when=all', waitFor: EV_WAIT });
  await page.locator('#events .hm-row', { hasText: 'Night Market' }).first().locator('.hm-heart').click();
  assert.equal(await page.locator('[data-tab-go="saved"]:visible').textContent(), 'Saved · 1');
  await goTab('saved');
  assert.equal(new URL(page.url()).searchParams.get('view'), 'saved');
  assert.deepEqual(await page.locator('#savedPanel .sv-row .hm-t').allTextContents(), ['Night Market']);
  assert.deepEqual(await page.locator('#savedPanel .hm-day').allTextContents(), ['Wed, Oct 28']);
  assert.equal(await page.locator('#savedPanel .sv-st').textContent(), 'Starts at 5 PM');
  // A session from Sports, saved with its day.
  await goTab('sports');
  await page.locator('#list .sx-row', { hasText: 'Afternoon Sand Open Play' }).locator('[data-ssave]').click();
  await goTab('saved');
  assert.deepEqual(await page.locator('#savedPanel .sv-row .hm-t').allTextContents(), ['Afternoon Sand Open Play', 'Night Market']);
  // Kept on this device.
  await page.reload();
  await page.locator('#savedPanel .sv-row').first().waitFor();
  assert.equal(await page.locator('#savedPanel .sv-row').count(), 2);
  const download = page.waitForEvent('download');
  await page.locator('#savedPanel .sv-all').click();
  assert.equal((await download).suggestedFilename(), 'skelly-saved.ics');
  await page.locator('#savedPanel .sv-row', { hasText: 'Night Market' }).locator('.hm-heart').click();
  await page.locator('#savedPanel .sv-row', { hasText: 'Afternoon' }).locator('.hm-heart').click();
  assert.match(await page.locator('#savedPanel .sv-empty').textContent(), /Nothing saved yet\./);
  assert.deepEqual(pageErrors, []);
});

test('site: "What are you into?" on a first visit: one tap and Picked for you is on top; Your taste undoes it; closing stays closed (Dec 28)', async () => {
  await open({ events: EVENTS, url: '/?view=events&when=all', waitFor: '.ts-kind', touch: true });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.locator('.ts-kind', { hasText: 'Vintage' }).click();
  await page.locator('.ts-picks [data-pick]').first().waitFor();
  assert.deepEqual((await page.locator('.ts-picks .hm-tile-t').allTextContents()).sort(), ['Sunday Pop-up', 'Vintage Market']);
  const y = (sel) => page.locator(sel).first().evaluate((e) => e.getBoundingClientRect().top);
  assert.ok(await y('.ts-picks') < await y('#events .hm-row'), 'in front of the other events');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'fits 320px');
  for (const b of await page.locator('.ts-kind, .ts-start .ts-x, .ts-open').all()) assert.ok((await b.boundingBox()).height >= 43.5, '44px');
  await page.locator('.ts-picks [data-pick]').first().click();
  await page.locator('dialog[open] .ts-note').waitFor();
  assert.match(await page.locator('dialog[open] .ts-note').textContent(), /Fits your picks: Vintage/);
  await page.locator('dialog[open] .es-x').click();
  await page.locator('.ts-open').click();
  await page.locator('#tasteSheet[open] [aria-label="Drop Vintage"]').click();
  await page.locator('#tasteSheet [data-close]').click();
  assert.equal(await page.locator('[data-pick]').count(), 0);
  await page.locator('.ts-start .ts-x').click();
  await page.reload();
  await page.locator(EV_WAIT).first().waitFor();
  await page.waitForTimeout(1200);
  assert.equal(await page.locator('.ts-start').count(), 0);
  assert.deepEqual(pageErrors, []);
});

test('site: Been to: the day after a saved event it asks, Yes keeps it with its next date, and it has its own address (Dec 28)', async () => {
  const past = { kind: 'event', key: 'ev:past', id: 'past', region: 'austin', title: 'Vintage Market', venue: 'Vista Brewing', city: 'Driftwood', date: '2026-10-24', endDate: '2026-10-24', start: null, end: null, url: 'https://example.test/v', avatar: null, lat: 30.10485, lng: -98.02175 };
  await open({ events: EVENTS, url: '/?view=events&when=all', waitFor: '.ts-ask', touch: true, setup: (p) => p.addInitScript((x) => { if (!localStorage.getItem('skelly.saved')) localStorage.setItem('skelly.saved', JSON.stringify([x])); }, past) });
  assert.match(await page.locator('.ts-ask').textContent(), /Did you go\?Vintage MarketSat, Oct 24/);
  await page.locator('.ts-yes').click();
  await page.locator('.ts-added button').click();
  await page.locator('[data-been="past"]').waitFor();
  assert.match(page.url(), /view=saved&show=been/);
  await page.reload();
  assert.match(await page.locator('[data-been="past"]').textContent(), /Sat, Oct 24 · Vista BrewingBack Sun, Nov 15/);
  await page.locator('[data-been="past"] .hm-heart').click();
  assert.match(await page.locator('.sv-seg').textContent(), /Coming up · 1/, 'its next date is saved');
  await page.locator('[data-been="past"] .hm-open').click();
  await page.locator('#beenSheet[open]', { hasText: 'You went Sat, Oct 24' }).locator('.ts-quiet').click();
  await page.locator('#beenSheet[open]').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('[data-been]').count(), 0);
  await page.locator('.sv-seg button').first().click();
  assert.doesNotMatch(page.url(), /show=/);
  assert.deepEqual(pageErrors, []);
});

test('site: Been to never stays on "Loading…": when its code can\'t download it says so, and Try again works (Dec 28)', async () => {
  let down = true;
  await open({ events: EVENTS, url: '/?view=saved&show=been', waitFor: '#savedPanel .error', setup: (p) => p.route(/\/assets\/taste-[^/]*\.js/, (r) => (down ? r.abort() : r.continue())) });
  assert.match(await page.locator('#savedPanel').textContent(), /Couldn't load what you've been to/);
  assert.equal(await page.locator('#savedPanel .loading').count(), 0);
  down = false;
  await page.locator('#savedPanel .error button').click();
  await page.locator('#savedPanel .ts-card').waitFor();
});

test('site: ♡ is on the map too: every place sheet item with Calendar has it, it fills on the tap, and it lands in Saved (Dec 23)', async () => {
  // Dec 23: the lists had ♡ but the map's place sheet didn't, on Events or Sports. Anything that can go
  // in a calendar can be saved, wherever it shows: a card with Calendar and no ♡ fails here.
  const sched = austinSched();
  sched.venues = [{ id: 'a', name: 'Court A', city: 'Austin', lat: 30.3, lng: -97.7 }, { id: 'b', name: 'Court B', city: 'Austin', lat: 30.35, lng: -97.75 }];
  sched.sessions = ['a', 'b'].map((v) => ({ ...SESSIONS[1], id: v, title: `Sand ${v}`, date: '2026-10-25', days: undefined, venueId: v, start: '18:00', end: '20:00' }));
  for (const [section, url, beside] of [['events', '/?view=events&layout=map&when=all', '.ev-row summary'], ['sports', '/?view=openplay&layout=map', '.pop-w']]) {
    await open({ index: AUSTIN_ONLY, regions: { austin: sched }, maps: MAPS_AUSTIN, events: EVENTS_MAP, url, waitFor: '#map .pin', touch: true });
    const sheet = page.locator('#placeSheet'), rows = page.locator('#mapPanel .place-row');
    await rows.first().waitFor();
    let tried = 0;
    for (let i = 0; i < await rows.count(); i++) {
      await rows.nth(i).click();
      await sheet.locator('.map-place').waitFor();
      const n = await sheet.locator('[data-cal]').count();
      assert.equal(await sheet.locator('.hm-heart').count(), n, `${section}: a ♡ for each Calendar`);
      if (n && !tried) {
        tried = 1;
        const heart = sheet.locator('.hm-heart').first(), name = (await heart.getAttribute('aria-label')).replace(/^Save: /, '');
        for (const width of [320, 390, 1280]) {
          await page.setViewportSize({ width, height: 844 });
          await heart.scrollIntoViewIfNeeded();
          const h = await heart.boundingBox(), s = await sheet.boundingBox();
          assert.ok(h.width >= 44 && h.height >= 44, `${section} ${width}px: 44px`);
          assert.ok(h.x >= s.x && h.x + h.width <= s.x + s.width + 1, `${section} ${width}px: inside the sheet`);
          const b = await sheet.locator(beside).first().boundingBox();
          assert.ok(b.y < h.y + h.height && h.y < b.y + b.height, `${section} ${width}px: not wrapped onto a line of its own`);
        }
        await page.setViewportSize({ width: 390, height: 844 });
        await heart.click();
        await sheet.locator('.hm-heart[aria-pressed="true"]').waitFor();
        assert.equal(await sheet.isVisible(), true, `${section}: the place stays open`);
        assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('skelly.saved')).map((x) => x.title)), [name]);
        if (process.env.HEART_SHOTS) await page.screenshot({ path: `${process.env.HEART_SHOTS}/${section}.png` });
        await sheet.locator('.hm-heart[aria-pressed="true"]').click();
        await page.waitForFunction(() => !document.querySelector('#placeSheet .hm-heart[aria-pressed="true"]'));
        await sheet.locator('.hm-heart').first().click();
      }
      await sheet.locator('.ps-x').click();
    }
    assert.equal(tried, 1, `${section}: a place with something to save`);
    await goTab('saved');
    assert.equal(await page.locator('#savedPanel .sv-row').count(), 1, `${section}: on Saved`);
  }
  assert.deepEqual(pageErrors, []);
});

test('site: a city\'s page shows its next events before the app does, keeps them until its own list is ready, and Sports still opens (Dec 23)', async () => {
  const built = readFileSync(new URL('../dist/austin.html', import.meta.url), 'utf8');
  const html = withEvents(built, nextEvents(EVENTS.events, { now: new Date('2026-10-25T17:00:00Z'), timeZone: 'America/Chicago' }), 'austin');
  let release; const held = new Promise((r) => { release = r; });
  await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, events: EVENTS, url: '/austin', waitFor: '#events [data-served]', touch: true, setup: async (p) => {
    await p.setViewportSize({ width: 390, height: 844 });
    await p.route('**/austin', (r) => r.fulfill({ contentType: 'text/html', body: html }));
    await p.route('**/data/events.json', async (r) => { await held; await r.fallback(); });
  } });
  await page.locator('#tabBar .tb').first().waitFor(); // the app runs; its events are still on their way
  await page.waitForTimeout(500);
  assert.ok(await page.locator('#events [data-served] .hm-row', { hasText: 'Night Market' }).first().isVisible(), 'the served list stays');
  assert.equal(await page.locator('#sessionsPanel').isVisible(), false);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing sideways');
  if (process.env.HEART_SHOTS) await page.screenshot({ path: `${process.env.HEART_SHOTS}/served.png` });
  release();
  await page.locator('#events .hm-heart').first().waitFor();
  assert.equal(await page.locator('[data-served]').count(), 0, 'one list');
  await goTab('sports');
  await page.locator('#list .sx-row:visible').first().waitFor();
  assert.deepEqual(pageErrors, []);
});

test('site: Sports (#249): the sports are chips with icons; picking one loads it; Events is one tap back', async () => {
  const INDEX = { generatedAt: SCHEDULE.generatedAt, regions: [{ id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago', center: [30.27, -97.74], sports: ['volleyball', 'pickleball', 'ice_skating'] }] };
  await open({ index: INDEX, regions: { austin: austinSched() }, events: EVENTS, url: '/', waitFor: EV_WAIT });
  assert.equal(await page.locator('#sportHead').isHidden(), true, 'Events has no sport row');
  await goTab('sports');
  assert.equal(await tabOn(), 'sports');
  assert.deepEqual(await page.locator('#sportsOpts [data-sport]').allTextContents(), ['Volleyball', 'Pickleball', 'Ice skating']);
  assert.equal(await page.locator('#sportsOpts [data-sport] svg').count(), 3);
  assert.deepEqual(await page.locator('#calendarModes .seg-btn').allTextContents(), ['Open play', 'Court bookings', 'Leagues']);
  await pickSport('ice_skating');
  await page.locator('#list .sx-row').first().waitFor({ state: 'attached' });
  assert.deepEqual(await page.locator('#list .sx-row .sx-title').allTextContents(), ['Public Skating', 'Evening Session', 'Holiday Rink', 'Adult Skate']);
  await goTab('events');
  await page.locator('#events .hm-tile').first().waitFor();
  assert.equal(await tabOn(), 'events');
  assert.deepEqual(pageErrors, []);
});

test('site: Events in a city without an events feed: says so, no Austin events, a way to its open play', async () => {
  const INDEX = { generatedAt: SCHEDULE.generatedAt, regions: [
    { id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago', center: [30.27, -97.74], sports: ['volleyball'] },
    { id: 'dallas', name: 'Dallas–Fort Worth, TX', timezone: 'America/Chicago', center: [32.78, -96.8], sports: ['volleyball'] },
  ] };
  const dallas = structuredClone(SCHEDULE); dallas.region = { id: 'dallas', name: 'Dallas–Fort Worth, TX', timezone: 'America/Chicago' };
  await open({ index: INDEX, regions: { austin: austinSched(), dallas }, events: EVENTS, url: '/?region=dallas&view=events', waitFor: '#events .ev-away' });
  assert.equal(await page.locator('#events .ev-away h2').textContent(), 'No events here yet');
  assert.equal(await page.locator('#events .hm-row, #events .hm-tile').count(), 0);
  await page.locator('[data-go-sports]').click();
  await page.locator('#list .sx-row').first().waitFor({ state: 'attached' });
  assert.equal(await tabOn(), 'sports');
  assert.deepEqual(pageErrors, []);
});

test('site: Events map: one pin per venue; a pin opens the place sheet (readable, closes by ✕, Esc or the map)', async () => {
  await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, maps: MAPS_AUSTIN, events: EVENTS_MAP, url: '/?view=events&when=all', waitFor: EV_WAIT });
  await goTab('map');
  assert.equal(await page.locator('#mapTitle').textContent(), 'Events · Coming up');
  const pins = page.locator('#map .pin');
  await pins.first().waitFor();
  // Six events, five venues: Zilker Park hosts two, so one pin per venue, named for its event
  // (not its address), with "+1 more" where there are several.
  assert.deepEqual((await pins.evaluateAll((els) => els.map((e) => [e.dataset.pin, e.textContent, e.getAttribute('aria-label')]))).sort(), [
    ['event:30.10485,-98.02175', 'Vintage Market', 'Vintage Market at Vista Brewing: 1 event · Sun, Nov 15'],
    ['event:30.26720,-97.77290', 'Autumn Market+1 more here', 'Autumn Market and 1 more at Zilker Park: Happening now · Tue, Oct 20 – Fri, Oct 30'],
    ['event:30.34000,-97.55000', 'Tree Lighting', 'Tree Lighting at Manor Market: 1 event · Sun, Nov 29'],
    ['event:30.44000,-97.62000', 'Night Market', 'Night Market at Pflugerville Plaza: 1 event · Wed, Oct 28'],
    ['event:30.50500,-97.82000', 'Matcha Cart', 'Matcha Cart at Junbi: Happening now · Sun, Oct 25 – Sun, Nov 1'],
  ]);
  assert.equal(await page.locator('#mapPanel .place-row').count(), 5);
  // The rows under the map read the same way: the event, then the place.
  const zilker = page.locator('#mapPanel .place-row[data-pin="event:30.26720,-97.77290"]');
  assert.equal(await zilker.locator('.pr-title').textContent(), 'Autumn Market');
  assert.equal(await zilker.locator('.ev-kick').textContent(), 'Seasonal', 'the row says what kind of thing it is, as the list does');
  assert.equal(await zilker.locator('.pr-more').textContent(), '+1 more');
  assert.equal(await zilker.locator('.pr-at').textContent(), 'Zilker Park · Austin');
  const sheet = page.locator('#placeSheet');
  assert.equal(await sheet.isHidden(), true);
  await page.locator('#map .pin[data-pin="event:30.26720,-97.77290"]').click();
  await sheet.waitFor();
  assert.equal(await sheet.locator('.v-name').evaluate((e) => e.firstChild.textContent), 'Zilker Park');
  assert.equal(await sheet.locator('.v-name small').textContent(), 'Austin · 2 events', 'no repeat of the name ("Zilker" is in it)');
  // Each event is the same card as in the list (components/EventCard.tsx).
  assert.deepEqual(await sheet.locator('.ev-row .title').allTextContents(), ['Autumn Market', 'Dia de los Muertos']);
  assert.deepEqual(await sheet.locator('.ev-row .ev-kick').allTextContents(), ['Seasonal', 'Culture'], 'each event leads with its topic');
  assert.equal(await sheet.locator('.ev-row .ev-what').first().textContent(), 'Local makers and food trucks under the oaks.');
  assert.deepEqual(await sheet.locator('.ev-row .time').allTextContents(), ['Thru FriOct 3010am–6pm', 'SunNov 1Hours on the event page']);
  assert.equal(await sheet.locator('.ev-row a.ev-go').first().getAttribute('href'), 'https://example.test/autumn');
  assert.match(await sheet.locator('.location .actions').textContent(), /Google Maps/);
  assert.equal(await page.locator('.maplibregl-popup').count(), 0, 'no MapLibre popup any more');
  // Theme colours: the sheet's text and background come from the page's own tokens.
  const colors = await sheet.evaluate((el) => { const s = getComputedStyle(el), b = getComputedStyle(document.body); return [s.color, b.color, s.backgroundColor]; });
  assert.equal(colors[0], colors[1], 'sheet text is the page ink');
  assert.notEqual(colors[2], 'rgba(0, 0, 0, 0)');
  await sheet.locator('.ps-x').click();
  assert.equal(await sheet.isHidden(), true);
  await page.locator('#mapPanel .place-row[data-pin="event:30.26720,-97.77290"]').click();
  await sheet.waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await sheet.isHidden(), true);
  // The view is shareable and remembered; Events brings the list back, beside the map on a computer.
  await page.reload();
  await page.locator('#map .pin').first().waitFor();
  await goTab('events');
  assert.equal(await page.locator('#eventsPanel').isVisible(), true);
  assert.equal(await page.evaluate(() => document.body.classList.contains('split')), true);
  // Opening Skelly again (a bare address) after using the Map opens the list, not the map.
  await goTab('map');
  await page.goto(`${origin}/`);
  await page.locator(EV_WAIT).first().waitFor();
  assert.equal(await tabOn(), 'events');
  assert.equal(new URL(page.url()).searchParams.has('layout'), false);
  assert.deepEqual(pageErrors, []);
});

test('site: on the map, a tap on an event\'s topic shows only the events with that topic (it did nothing until Dec 19)', async () => {
  await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, maps: MAPS_AUSTIN, events: EVENTS_MAP, url: '/?view=events&when=all&layout=map', waitFor: '#map .pin' });
  // Matcha Cart, from its row: its pin is the northernmost and can land under the map's switch.
  await page.locator('#mapPanel .place-row[data-pin="event:30.50500,-97.82000"]').click();
  const topic = page.locator('#placeSheet .ev-kick button').first();
  assert.equal(await topic.getAttribute('aria-label'), 'Show events tagged Matcha');
  await topic.click();
  await page.locator('#placeSheet').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.querySelectorAll('#map .pin[data-pin]').length === 1);
  assert.equal(await page.locator('#search').inputValue(), 'Matcha');
  assert.equal(new URL(page.url()).searchParams.get('topic'), 'matcha');
  await page.locator('#searchClear').click();
  await page.waitForFunction(() => document.querySelectorAll('#map .pin[data-pin]').length === 5);
  assert.deepEqual(pageErrors, []);
});

test('site: an Instagram event shows its post live from Instagram in the sheet; the map card opens the same sheet (#300)', async () => {
  const feed = structuredClone(EVENTS_MAP);
  Object.assign(feed.events.find((e) => e.id === 'evt-autumn'), { sourceUrl: 'https://www.instagram.com/p/AbC123xyz/', source: 'Instagram @exampletree', account: 'exampletree', sourceId: 'instagram' });
  await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, maps: MAPS_AUSTIN, events: feed, url: '/?view=events&when=all&event=evt-autumn', waitFor: '#eventSheet .es-title' });
  const frame = page.locator('#eventSheet iframe.es-ig-f');
  assert.equal(await frame.getAttribute('src'), 'https://www.instagram.com/p/AbC123xyz/embed/captioned/', 'the post, from Instagram');
  assert.match(await page.locator('#eventSheet .es-ig-l').textContent(), /Live from Instagram/);
  assert.equal(await page.locator('#eventSheet .es-go.alt').getAttribute('href'), 'https://www.instagram.com/p/AbC123xyz/');
  assert.match(await page.locator('#eventSheet .es-foot').textContent(), /@exampletree's post · the post above is the latest word/);
  const box = await page.locator('#eventSheet').boundingBox(), fb = await frame.boundingBox();
  assert.ok(box && fb && fb.width <= box.width, 'fits the sheet');
  await page.keyboard.press('Escape');
  await page.locator('#eventSheet').waitFor({ state: 'hidden' });
  // The map: the place card's "See the post" opens the same sheet, not the Instagram app.
  await goTab('map');
  await page.locator('#map .pin[data-pin="event:30.26720,-97.77290"]').click();
  const card = page.locator('#placeSheet .ev-row', { hasText: 'Autumn Market' });
  await card.locator('a.ev-go').click();
  await frame.waitFor({ state: 'attached' });
  assert.equal(await page.locator('#eventSheet .es-title').textContent(), 'Autumn Market');
  // Any other event keeps its Event page button and no post.
  assert.equal(await page.locator('#placeSheet .ev-row', { hasText: 'Dia de los Muertos' }).locator('a.ev-go').getAttribute('target'), '_blank');
  assert.deepEqual(pageErrors, []);
});

test('site: an event with a saved organizer picture shows it on its card, its map row and its pin; others are unchanged', async () => {
  const feed = structuredClone(EVENTS_MAP);
  Object.assign(feed.events[0], { account: 'examplemarket', avatar: 'avatars/examplemarket.jpg', sourceId: 'instagram' });
  Object.assign(feed.events[1], { account: 'evil', avatar: 'https://evil.test/x.jpg' }); // not a saved picture: ignored
  await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, maps: MAPS_AUSTIN, events: feed, url: '/?view=events&when=all', waitFor: EV_WAIT });
  const card = page.locator('#events .hm-row', { hasText: feed.events[0].title });
  assert.equal(await card.locator('img.av').getAttribute('src'), 'data/avatars/examplemarket.jpg', 'the organizer\'s picture leads the row');
  assert.equal(await card.locator('img.av').getAttribute('alt'), '', 'decorative: the title is beside it');
  assert.equal(await page.locator('#events .hm-row img.av').count(), 1, 'only the event with a saved picture');
  // Every other row leads with an icon for its topic or kind, so each event has exactly one picture.
  const cards = await page.locator('#events .hm-row').count();
  assert.equal(await page.locator('#events .hm-row .ev-ic').count(), cards - 1);
  assert.equal(await page.locator('#events .hm-row .ev-ic svg[aria-hidden="true"]').count(), cards - 1);
  await card.locator('.hm-open').click();
  assert.equal(await page.locator('#eventSheet .es-by').textContent(), 'by @examplemarket');
  await page.keyboard.press('Escape');
  await goTab('map');
  await page.locator('#map .pin').first().waitFor();
  assert.equal(await page.locator('#map .pin img.av').count(), 1);
  assert.equal(await page.locator('#map .pin.has-av img.av').getAttribute('src'), 'data/avatars/examplemarket.jpg');
  assert.equal(await page.locator('#mapPanel .place-row img.av').count(), 1);
  assert.deepEqual(pageErrors, []);
});

test('site: one map for every city: the other cities are bubbles, tapping or moving onto one switches to it, far out the pins fold into bubbles', async () => {
  const INDEX = { generatedAt: SCHEDULE.generatedAt, regions: [
    { id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago', center: [30.27, -97.74], sports: ['volleyball'] },
    { id: 'dallas', name: 'Dallas–Fort Worth, TX', timezone: 'America/Chicago', center: [32.8, -96.95], sports: ['volleyball'] },
  ] };
  const MAPS = { source: 'x', overview: { file: 'overview.pmtiles', bbox: [-98.7, 29.5, -96.1, 33.6], maxzoom: 8 }, maps: [...MAPS_AUSTIN.maps, { region: 'dallas', bbox: [-97.4, 32.6, -96.7, 33.05], maxzoom: 14 }] };
  const venue = (id, name, lat, lng) => ({ id, name, city: name, lat, lng });
  const sess = (id, venueId, venueName) => ({ ...SCHEDULE.sessions[0], id, date: TODAY, start: '18:00', end: '20:00', title: `Open gym ${id}`, venueId, venue: venueName, levelTag: 'all', sport: 'volleyball' });
  const austin = austinSched(); austin.venues = [venue('a1', 'North Gym', 30.3, -97.75)]; austin.sessions = [sess('a', 'a1', 'North Gym')];
  const dallas = structuredClone(SCHEDULE); dallas.region = { id: 'dallas', name: 'Dallas–Fort Worth, TX', timezone: 'America/Chicago' };
  dallas.venues = [venue('d1', 'Dallas Gym', 32.8, -96.9)]; dallas.sessions = [sess('d', 'd1', 'Dallas Gym')];
  const occ = (n) => ({ occurrences: Array.from({ length: n }, (_, i) => ({ id: `o${i}`, sport: 'volleyball', canceled: false, starts_at: `${TODAY}T18:00:00-06:00` })) });
  await open({ index: INDEX, regions: { austin, dallas }, occurrences: { dallas: occ(4), austin: occ(1) }, maps: MAPS, url: '/?view=openplay&layout=map', waitFor: '#map .pin' });
  // The map: a light file of the whole area, and the current city's detailed file from zoom 9.
  // The style arrives a moment after the map object does: wait for it rather than race it.
  const style = async () => { await page.waitForFunction(() => window.__schelaggMap?.getStyle?.()?.sources?.osm); return styleNow(); };
  const styleNow = () => page.evaluate(() => { const s = window.__schelaggMap.getStyle(); return { sources: Object.fromEntries(Object.entries(s.sources).map(([k, v]) => [k, v.url.split('/').pop()])), detailMin: Math.min(...s.layers.filter((l) => l.source === 'osm').map((l) => l.minzoom)), backgrounds: s.layers.filter((l) => l.type === 'background').length }; });
  assert.deepEqual(await style(), { sources: { overview: 'overview.pmtiles', osm: 'austin.pmtiles' }, detailMin: 9, backgrounds: 1 });
  // Opens on its own city with that city's pins; the other city is a bubble that says how much is on.
  assert.equal(await cityOn(), 'austin');
  assert.deepEqual(await page.locator('#map .pin:not(.city)').allTextContents(), ['North Gym']);
  const bubble = page.locator('#map .pin.city');
  await page.locator('#map .pin.city span').waitFor({ state: 'attached' });
  assert.deepEqual(await bubble.evaluateAll((els) => els.map((e) => [e.dataset.city, e.querySelector('b').textContent, e.querySelector('span')?.textContent])), [['dallas', 'Dallas–Fort Worth', '4 open plays today']]);
  // Far out, the current city's pins fold into its own bubble.
  await page.evaluate(() => window.__schelaggMap.jumpTo({ zoom: 6 }));
  await page.locator('#map .pin.city[data-city="austin"]').waitFor({ state: 'attached' });
  assert.equal(await page.locator('#map').evaluate((e) => e.classList.contains('far')), true);
  assert.equal(await page.locator('#map .pin:not(.city)').first().isVisible(), false);
  assert.equal(await page.locator('#map .pin.city[data-city="austin"] span').textContent(), '1 open play today');
  // Tap the other city's bubble: it becomes the city, with its pins and its detailed map.
  await page.locator('#map .pin.city[data-city="dallas"]').dispatchEvent('click');
  await page.locator('#map .pin:not(.city)', { hasText: 'Dallas Gym' }).waitFor();
  assert.equal(await cityOn(), 'dallas');
  assert.equal((await style()).sources.osm, 'dallas.pmtiles');
  assert.equal(await page.locator('#map .pin.city[data-city="austin"]').count(), 1, 'Austin is the bubble now');
  // Moving the map onto another city (zoomed in) switches to it and leaves the map where it was put.
  await page.evaluate(() => { const m = window.__schelaggMap; m.jumpTo({ center: [-97.74, 30.27], zoom: 10 }); m.fire('moveend', { originalEvent: {} }); });
  await page.locator('#map .pin:not(.city)', { hasText: 'North Gym' }).waitFor({ state: 'attached' });
  assert.equal(await cityOn(), 'austin');
  assert.deepEqual(await page.evaluate(() => { const m = window.__schelaggMap; return [m.getZoom(), +m.getCenter().lat.toFixed(2)]; }), [10, 30.27], 'the map stayed put');
  assert.deepEqual(pageErrors, []);
});

test('site: near you (#239): the map opens around the viewer with "Near you · Plano"; All of the city; zoomed out, one bubble per town', async () => {
  const TOWNS = [{ name: 'Plano', center: [33.02, -96.7] }, { name: 'Frisco', center: [33.15, -96.82] }, { name: 'Fort Worth', center: [32.76, -97.33] }];
  const INDEX = { generatedAt: SCHEDULE.generatedAt, regions: [
    { id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago', center: [30.27, -97.74], sports: ['volleyball'] },
    { id: 'dallas', name: 'Dallas–Fort Worth, TX', timezone: 'America/Chicago', center: [32.8, -96.95], sports: ['volleyball'], towns: TOWNS },
  ] };
  const MAPS = { source: 'x', overview: { file: 'overview.pmtiles', bbox: [-98.7, 29.5, -96.1, 33.6], maxzoom: 8 }, maps: [...MAPS_AUSTIN.maps, { region: 'dallas', bbox: [-97.5, 32.5, -96.5, 33.3], maxzoom: 14 }] };
  const venue = (id, name, lat, lng) => ({ id, name, city: name, lat, lng });
  const sess = (id, venueId, venueName) => ({ ...SCHEDULE.sessions[0], id, date: TODAY, start: '18:00', end: '20:00', title: `Open gym ${id}`, venueId, venue: venueName, levelTag: 'all', sport: 'volleyball', region: 'dallas' });
  const dallas = structuredClone(SCHEDULE); dallas.region = { id: 'dallas', name: 'Dallas–Fort Worth, TX', timezone: 'America/Chicago' };
  dallas.venues = [venue('plano', 'Plano Gym', 33.03, -96.71), venue('plano2', 'East Plano Gym', 33.01, -96.66), venue('frisco', 'Frisco Gym', 33.15, -96.82), venue('fw', 'Fort Worth Gym', 32.75, -97.33)];
  dallas.sessions = [sess('p', 'plano', 'Plano Gym'), sess('p2', 'plano2', 'East Plano Gym'), sess('f', 'frisco', 'Frisco Gym'), sess('w', 'fw', 'Fort Worth Gym')];
  await open({ index: INDEX, regions: { austin: austinSched(), dallas }, maps: MAPS, url: '/?region=dallas&view=openplay', geolocation: { latitude: 33.02, longitude: -96.7 } });
  await locate(); // 📍: the viewer is in Plano
  await page.waitForFunction(() => document.querySelector('#nearest').getAttribute('aria-pressed') === 'true');
  await goTab('map');
  await page.locator('#map .pin:not(.city)').first().waitFor({ state: 'attached' });
  const near = page.locator('#mapNear');
  await near.locator('.mn-you').waitFor();
  assert.deepEqual(await near.locator('button').allTextContents(), ['Near you · Plano', 'All of Dallas–Fort Worth']);
  const inView = () => page.evaluate(() => { const b = window.__schelaggMap.getBounds(); return { plano: b.contains([-96.7, 33.02]), fortWorth: b.contains([-97.33, 32.75]) }; });
  assert.deepEqual(await inView(), { plano: true, fortWorth: false }, 'opens around the viewer, not on all of DFW');
  await near.locator('.mn-all').click();
  await page.waitForFunction(() => window.__schelaggMap.getBounds().contains([-97.33, 32.75]));
  // Zoomed out past the city's detail: one bubble per town, the viewer's in its own colour; the pins step aside.
  await page.evaluate(() => { const m = window.__schelaggMap; m.jumpTo({ center: [-96.95, 32.9], zoom: 8.6 }); m.fire('zoomend'); });
  await page.locator('#map .pin.town').first().waitFor({ state: 'attached' });
  const towns = await page.locator('#map .pin.town').evaluateAll((els) => els.map((e) => [e.dataset.town, e.querySelector('span').textContent, e.classList.contains('you-town')]));
  assert.deepEqual(towns, [['Plano', '2 places', true], ['Fort Worth', '1 place', false], ['Frisco', '1 place', false]]);
  // Dark mode: the town bubbles stand out from a dark map (light text on a lighter fill, a light edge); yours stays blue.
  await page.emulateMedia({ colorScheme: 'dark' });
  const lum = (c) => { const [r, g, b] = c.match(/\d+/g).map(Number); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const [bg, fg, edge] = await page.locator('#map .pin.town[data-town="Frisco"]').evaluate((e) => { const c = getComputedStyle(e); return [c.backgroundColor, c.color, c.borderTopColor]; });
  assert.ok(lum(bg) > 50 && lum(fg) - lum(bg) > 120 && lum(edge) > 150, `a dark-mode town bubble reads (${fg} on ${bg}, edge ${edge})`);
  assert.notEqual(await page.locator('#map .pin.town.you-town').evaluate((e) => getComputedStyle(e).backgroundColor), bg, 'your town stays its own colour');
  await page.emulateMedia({ colorScheme: 'light' });
  assert.equal(await page.locator('#map .pin:not(.city)').first().isVisible(), false);
  // Tapping a town zooms to it, and the pins come back.
  await page.locator('#map .pin.town[data-town="Frisco"]').dispatchEvent('click');
  await page.waitForFunction(() => window.__schelaggMap.getZoom() > 11);
  await page.evaluate(() => window.__schelaggMap.fire('zoomend'));
  assert.equal(await page.locator('#map .pin.town').count(), 0);
  assert.deepEqual(pageErrors, []);
});

test('site: without the overview file the map is one city at a time, as before (no bubbles)', async () => {
  await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, maps: MAPS_AUSTIN, events: EVENTS_MAP, url: '/?view=events&layout=map', waitFor: '#map .pin' });
  await page.waitForFunction(() => window.__schelaggMap?.getStyle?.()?.sources?.osm); // the style arrives a moment after the map
  assert.deepEqual(await page.evaluate(() => Object.keys(window.__schelaggMap.getStyle().sources)), ['osm']);
  assert.equal(await page.locator('#map .pin.city').count(), 0);
  assert.deepEqual(pageErrors, []);
});

test('site: the place sheet in dark mode reads light-on-dark (the old popup was white with light text)', async () => {
  await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, maps: MAPS_AUSTIN, events: EVENTS_MAP, url: '/?view=events&layout=map', waitFor: '#map .pin' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.locator('#map .pin[data-pin="event:30.26720,-97.77290"]').click();
  const sheet = page.locator('#placeSheet');
  await sheet.waitFor();
  const lum = (c) => { const [r, g, b] = c.match(/\d+/g).map(Number); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const [fg, bg] = await sheet.locator('.v-name').evaluate((el) => [getComputedStyle(el).color, getComputedStyle(el.closest('.place-sheet')).backgroundColor]);
  assert.ok(lum(fg) - lum(bg) > 120, `light text on a dark sheet (${fg} on ${bg})`);
  assert.deepEqual(pageErrors, []);
});

test('site: on a phone the place sheet sits at the bottom of the screen and the picked pin stays above it; on a computer it docks left', async () => {
  await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, maps: MAPS_AUSTIN, events: EVENTS_MAP, url: '/?view=events&layout=map', waitFor: '#map .pin', touch: true });
  const zoom0 = await page.evaluate(() => window.__schelaggMap.getZoom());
  // A pick keeps the pins and rows that are there (no rebuild): the same elements before and after.
  await page.evaluate(() => { window.__pin0 = document.querySelector('#map .pin'); window.__row0 = document.querySelector('#mapPanel .place-row'); });
  for (const w of [390, 320]) {
    await page.setViewportSize({ width: w, height: 760 });
    await page.locator('#map .pin[data-pin="event:30.26720,-97.77290"]').click();
    const sheet = page.locator('#placeSheet');
    await sheet.waitFor();
    await page.waitForTimeout(900); // the map eases the pin up (a pan, then a zoom if the pan couldn't clear the sheet)
    const [m, s, p] = await page.evaluate(() => ['#map', '#placeSheet', '.pin.sel'].map((q) => { const r = document.querySelector(q).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; }));
    // The sheet rises from just above the sections bar and leaves map above it.
    const bar = await page.evaluate(() => document.querySelector('#tabBar').getBoundingClientRect().top);
    assert.ok(Math.abs(s.bottom - bar) < 2 && s.top - m.top >= 100, `${w}px: the sheet sits on the sections bar with map left above it (${s.top} vs ${m.top})`);
    // (Checked at 390: this fixture has no Texas-wide overview map, so at 320 the half-height map is already at the
    // edge of where it may pan. The live site has the overview and room to pan at every width.)
    if (w === 390) assert.ok(p.bottom <= s.top, `${w}px: the picked pin is above the sheet (${p.bottom} ≤ ${s.top})`);
    if (w === 390) assert.equal(await page.evaluate(() => window.__schelaggMap.getZoom()), zoom0, 'the map pans to clear the sheet; it does not zoom (a zoom loads new tiles)');
    assert.ok((await sheet.locator('.ps-x').evaluate((e) => e.getBoundingClientRect().height)) >= 44, `${w}px: ✕ is 44px`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${w}px: the page fits`);
    await sheet.locator('.ps-x').click();
  }
  assert.equal(await page.evaluate(() => window.__pin0.isConnected && window.__row0.isConnected), true, 'picking and closing left the pins and rows in place');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.locator('#map .pin[data-pin="event:30.26720,-97.77290"]').click();
  const [m, s] = await page.evaluate(() => ['#map', '#placeSheet'].map((q) => { const r = document.querySelector(q).getBoundingClientRect(); return { top: r.top, left: r.left, width: r.width, height: r.height }; }));
  assert.ok(s.width <= 350 && s.left - m.left < 20 && s.height > m.height * 0.8, 'computer: a panel docked at the map\'s left');
  assert.deepEqual(pageErrors, []);
});

// Every control a person uses, screen by screen (Dec 8: Expand map had been gone from the phone's map for ten
// days and no test noticed; "These are things that need to be caught in testing"). Each one must be on
// screen, not covered by anything else, and big enough to tap. Taking a control away means taking it out of
// this list in the same PR: a decision someone made, never a side effect.
const CONTROLS = {
  phone: {
    'Events list': ['/?view=events&when=all', { Sections: '#tabBar', City: '#placeBtn', Search: '#searchBtn', 'Pick a day': '#eventsPanel [aria-label="When"] .hm-daypick', Filters: '#eventsPanel [aria-label="When"] .hm-filt', Map: '#mapFab button' }],
    'Events map': ['/?view=events&when=all&layout=map', { Sections: '#tabBar', City: '#placeBtn', Search: '#searchBtn', 'Pick a day': '#mapWhen .hm-daypick', Filters: '#mapWhen .hm-filt', 'Events / sport switch': '.map-switch', Zoom: '.maplibregl-ctrl-zoom-in', 'My location': '.map-locate', 'Expand map': '#mapSize', List: '.map-list' }],
    'Open play list': ['/?view=openplay', { Sections: '#tabBar', City: '#placeBtn', Search: '#searchBtn', Sport: '#sportsOpts button', 'Open play / Court bookings / Leagues': '#calendarModes', 'Pick a day': '#spWhen .hm-daypick', Filters: '#spWhen .hm-filt', Map: '#mapFab button' }],
    'Open play map': ['/?view=openplay&layout=map', { Sections: '#tabBar', City: '#placeBtn', Search: '#searchBtn', 'Open play / Court bookings / Leagues': '#calendarModes', 'Pick a day': '#spWhen .hm-daypick', Filters: '#spWhen .hm-filt', 'Events / sport switch': '.map-switch', Zoom: '.maplibregl-ctrl-zoom-in', 'My location': '.map-locate', 'Expand map': '#mapSize', List: '.map-list' }],
    'Court bookings map': ['/?view=booking&layout=map', { Sections: '#tabBar', 'Open play / Court bookings / Leagues': '#calendarModes', 'Pick a day': '#spWhen .hm-daypick', 'Events / sport switch': '.map-switch', 'My location': '.map-locate', 'Expand map': '#mapSize', List: '.map-list' }],
    Saved: ['/?view=saved', { Sections: '#tabBar', City: '#placeBtn', Search: '#searchBtn', 'Coming up / Been to': '#savedPanel .sv-seg' }],
    'Been to': ['/?view=saved&show=been', { Sections: '#tabBar', 'Coming up / Been to': '#savedPanel .sv-seg', 'Your taste': '#savedPanel .ts-open' }],
    'Events, first visit': ['/?view=events&when=all', { 'What are you into?': '#eventsPanel .ts-kind', 'Close it': '#eventsPanel .ts-start .ts-x' }],
  },
  computer: {
    'Been to': ['/?view=saved&show=been', { Sections: '#topNav', 'Coming up / Been to': '#savedPanel .sv-seg', 'Your taste': '#savedPanel .ts-open' }],
    'Events list': ['/?view=events&when=all', { Sections: '#topNav', City: '#placeBtn', Search: '#searchBtn', 'Pick a day': '#eventsPanel [aria-label="When"] .hm-daypick', Filters: '#eventsPanel [aria-label="When"] .hm-filt', 'Map beside the list': '#map', 'My location': '.map-locate' }],
    'Open play list': ['/?view=openplay', { Sections: '#topNav', City: '#placeBtn', Search: '#searchBtn', Sport: '#sportsOpts button', 'Open play / Court bookings / Leagues': '#calendarModes', 'Pick a day': '#spWhen .hm-daypick', Filters: '#spWhen .hm-filt', 'Map beside the list': '#map', 'My location': '.map-locate' }],
  },
};

test('site: every control on every screen is there, uncovered and tappable, on a phone and a computer (Dec 8)', async () => {
  await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, maps: MAPS_AUSTIN, events: EVENTS, url: '/?view=events&when=all', waitFor: EV_WAIT, touch: true });
  const sizes = { phone: { width: 390, height: 844 }, computer: { width: 1280, height: 800 } };
  const missing = [];
  for (const [device, screens] of Object.entries(CONTROLS)) {
    await page.setViewportSize(sizes[device]);
    for (const [screen, [url, controls]] of Object.entries(screens)) {
      await page.goto(new URL(url, page.url()).href);
      await page.locator('header').waitFor();
      for (const sel of Object.values(controls)) await page.locator(sel).first().waitFor({ state: 'visible', timeout: 4000 }).catch(() => {});
      await page.waitForTimeout(300);
      const found = await page.evaluate((controls) => Object.entries(controls).map(([name, sel]) => {
        const e = document.querySelector(sel);
        if (!e) return `${name}: not on the page`;
        const r = e.getBoundingClientRect();
        if (!r.width || !r.height || getComputedStyle(e).visibility === 'hidden') return `${name}: hidden`;
        if (r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) return `${name}: off screen`;
        const x = Math.min(Math.max(r.left + r.width / 2, 1), innerWidth - 1), y = Math.min(Math.max(r.top + Math.min(r.height / 2, 20), 1), innerHeight - 1);
        const at = document.elementFromPoint(x, y);
        if (at && !e.contains(at) && !at.contains(e)) return `${name}: covered by ${at.id ? '#' + at.id : at.className || at.tagName}`;
        return null;
      }).filter(Boolean), controls);
      for (const f of found) missing.push(`${device} · ${screen} · ${f}`);
    }
  }
  assert.deepEqual(missing, [], 'a control went missing; if that was meant, take it out of CONTROLS in the same PR');
  assert.deepEqual(pageErrors, []);
});

test('site: on a phone the map can go full screen and back, and no map control covers another (Dec 8)', async () => {
  // Dec 8: Expand map had been hidden on the Map tab since Nov 28 (#250), so the map couldn't fill the
  // screen. On every section's map, normal and full screen: Expand/Collapse is there and 44px, and none
  // of the map's buttons (switch, zoom, 📍, size, List) overlaps another.
  await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, maps: MAPS_AUSTIN, events: EVENTS, url: '/?view=events&when=all', waitFor: EV_WAIT, touch: true });
  await page.setViewportSize({ width: 320, height: 640 });
  const overlaps = () => page.evaluate(() => {
    const box = (e) => e.getBoundingClientRect();
    const els = [...document.querySelectorAll('.map-box .map-switch, .map-box .maplibregl-ctrl-group, .map-box .map-locate, #mapSize, .map-box .map-list')].filter((e) => e.offsetParent || getComputedStyle(e).position === 'fixed').map((e) => [e.id || e.className.split(' ')[0], box(e)]);
    const hits = [];
    for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) {
      const [a, A] = els[i], [b, B] = els[j];
      if (A.width && B.width && A.left < B.right - 1 && B.left < A.right - 1 && A.top < B.bottom - 1 && B.top < A.bottom - 1) hits.push(`${a} × ${b}`);
    }
    return hits;
  });
  for (const url of ['/?view=events&layout=map', '/?view=openplay&layout=map']) {
    await page.goto(new URL(url, page.url()).href);
    const size = page.locator('#mapSize');
    await size.waitFor();
    assert.equal(await size.getAttribute('aria-label'), 'Expand map', url);
    assert.ok((await size.boundingBox()).height >= 44, `${url}: 44px`);
    assert.deepEqual(await overlaps(), [], `${url}: nothing overlaps`);
    await size.click();
    assert.equal(await page.evaluate(() => document.body.classList.contains('map-big')), true, `${url}: full screen`);
    const m = await page.locator('#map').boundingBox();
    assert.ok(m.height >= 630 && m.width >= 318, `${url}: the map fills the screen (${Math.round(m.width)}×${Math.round(m.height)})`);
    assert.equal(await size.getAttribute('aria-label'), 'Collapse map');
    assert.deepEqual(await overlaps(), [], `${url} full screen: nothing overlaps`);
    await size.click();
    assert.equal(await page.evaluate(() => document.body.classList.contains('map-big')), false, `${url}: back`);
  }
  assert.deepEqual(pageErrors, []);
});

test('site: a map link keeps ?layout=map in the address while the map list loads, so a reload or share opens the map (Dec 7)', async () => {
  // Dec 7: the page rewrote its address before maps.json arrived and dropped layout=map, so reloading,
  // sharing or the phone reopening the tab showed the list. Every way into the map: Events and Sports links.
  for (const url of ['/?view=events&layout=map', '/?view=openplay&layout=map']) {
    let release; const held = new Promise((r) => { release = r; });
    await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, maps: MAPS_AUSTIN, events: EVENTS, url, waitFor: 'header', touch: true,
      setup: (p) => p.route('**/maps/maps.json', async (r) => { await held; await r.fallback(); }) });
    await page.waitForTimeout(800); // the page draws and writes its address with maps.json still on its way
    assert.equal(new URL(page.url()).searchParams.get('layout'), 'map', `${url}: the address still says map while maps.json loads`);
    release();
    await page.locator('#map').waitFor();
    await page.reload();
    await page.locator('#map').waitFor();
    assert.equal(await page.evaluate(() => document.body.classList.contains('layout-map')), true, `${url}: a reload opens the map`);
  }
  assert.deepEqual(pageErrors, []);
});

test('site: on a phone the map keeps Pick a day and Filters at the top, as the list does (Dec 7)', async () => {
  // Dec 7: opening the map folded Sports' day and filters into a "Change" line and the Events map had
  // none at all. Every section's map: the day and filters show above the map, and they work there.
  await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, maps: MAPS_AUSTIN, events: EVENTS, url: '/?view=events&when=all', waitFor: EV_WAIT, touch: true });
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [section, url] of [['events', '/?view=events&layout=map'], ['openplay', '/?view=openplay&layout=map'], ['booking', '/?view=booking&layout=map']]) {
    await page.goto(new URL(url, page.url()).href);
    await page.locator('#map').waitFor();
    const day = page.getByRole('button', { name: 'Pick a day' }).filter({ visible: true });
    const filt = page.locator('.hm-filt:visible, #spWhen button:visible').filter({ hasText: /Filters|^$/ }).last();
    await day.waitFor();
    assert.equal(await day.count(), 1, `${section}: one Pick a day`);
    const [d, m] = await Promise.all([day.boundingBox(), page.locator('#map').boundingBox()]);
    assert.ok(d.y + d.height <= m.y + 1, `${section}: Pick a day sits above the map (${Math.round(d.y)} vs ${Math.round(m.y)})`);
    assert.ok(d.height >= 44 && (await filt.boundingBox()).height >= 44, `${section}: 44px targets`);
    assert.equal(await page.locator('.filters-summary:visible').count(), 0, `${section}: not folded into a Change line`);
    await day.click();
    await page.locator('dialog[open]').first().waitFor({ timeout: 3000 });
    await page.keyboard.press('Escape');
  }
  assert.deepEqual(pageErrors, []);
});

test('site: on a computer the Sports header fills its row, never half-empty or clipped (Dec 7)', async () => {
  // Dec 7: the sport chips, tabs and day/filters sat in the list's 480px column, so beside the map the
  // header was empty on its right half. Every Sports tab with the map, at every computer width: the controls reach the
  // header's right edge (or wrap as a whole row), and no control is cut off or pushed past the page.
  await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, maps: MAPS_AUSTIN, url: '/?view=openplay' });
  for (const width of [1000, 1280, 1600]) {
    await page.setViewportSize({ width, height: 800 });
    for (const view of ['openplay', 'booking']) { // the tabs with the map beside the list (Leagues is one centered column)
      await page.locator(`#calendarModes [data-view="${view}"]`).click();
      await page.locator('#mapCard').waitFor();
      const g = await page.evaluate(() => {
        const r = (q) => document.querySelector(q).getBoundingClientRect();
        const head = r('#sportHead'), map = r('#mapCard');
        const parts = [...document.querySelectorAll('#sportsOpts > *, #calendarModes > *, #spWhen > *')].filter((e) => e.offsetParent).map((e) => e.getBoundingClientRect());
        return { mapRight: map.right, right: Math.max(...parts.map((p) => p.right)), clipped: parts.filter((p) => p.right > head.right + 1 || p.left < head.left - 1).length, fits: document.documentElement.scrollWidth <= innerWidth };
      });
      assert.ok(g.right >= g.mapRight - 24, `${width}px ${view}: the controls reach the map's right edge (${Math.round(g.right)} vs ${Math.round(g.mapRight)})`);
      assert.equal(g.clipped, 0, `${width}px ${view}: no control is cut off`);
      assert.equal(g.fits, true, `${width}px ${view}: the page fits`);
    }
  }
  assert.deepEqual(pageErrors, []);
});

test('site: Events on a phone (#249): one-line header, the sections bar at the bottom, 44px targets, nothing sideways', async () => {
  await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, maps: MAPS_AUSTIN, events: EVENTS, url: '/?view=events&when=all', waitFor: EV_WAIT, touch: true });
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const box = (sel) => page.locator(sel).first().evaluate((el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; });
  for (const w of [390, 320]) {
    await page.setViewportSize({ width: w, height: 760 });
    assert.equal(await fits(), true, `${w}px: the page fits`);
    const hdr = await box('header .hdr');
    assert.ok(hdr.height <= 70, `${w}px: the header is one line (${hdr.height}px)`);
    for (const sel of ['#placeBtn', '#searchBtn', '#tabBar .tb', '#events .hm-heart', '#events .hm-chip', '#events .hm-open']) assert.ok((await box(sel)).height >= 44, `${w}px: ${sel} is 44px`);
    const bar = await box('#tabBar');
    assert.ok(Math.abs(bar.bottom - 760) < 2 && bar.width === w, `${w}px: the sections bar is at the bottom`);
    assert.equal(await page.locator('#topNav').isVisible(), false);
    await page.locator('#mapFab button').waitFor(); // Map floats over the list once maps.json is in (it raced the check)
    assert.deepEqual(await page.locator('#tabBar .tb').allTextContents(), ['Events', 'Sports', 'Saved']);
    assert.ok((await box('#mapFab button')).height >= 44, `${w}px: Map is 44px`);
    const heart = await box('#events .hm-row .hm-heart');
    assert.ok(heart.right <= w, `${w}px: ♡ is on screen`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  // Map: the map under the header, its places rising over its bottom edge; the bar stays.
  await goTab('map');
  await page.locator('#map .pin').first().waitFor();
  assert.equal(await tabOn(), 'events', 'Events stays lit on its map');
  assert.deepEqual(await page.locator('#mapSwitch .map-switch button').allTextContents(), ['Events', 'Volleyball', 'Ice skating'], 'Events and every sport here');
  const map = await box('#map'), panel = await box('#mapPanel');
  assert.ok(map.height > 400, 'the map gets most of the screen');
  assert.ok(panel.top < map.bottom, 'the list rises over the map');
  await page.locator('#mapSwitch button', { hasText: 'Volleyball' }).click();
  assert.equal(new URL(page.url()).searchParams.get('view'), 'openplay');
  assert.equal(await tabOn(), 'sports', 'picking a sport on the map lights Sports');
  assert.deepEqual(pageErrors, []);
});

test('site: an old Events link with a day and a time of day still narrows the list, and Clear puts it back', async () => {
  await open({ events: EVENTS, url: '/?view=events&on=2026-10-28&from=17:00&to=24:00', waitFor: EV_WAIT });
  const chip = page.locator('#events [data-daypick]');
  assert.equal(await chip.getAttribute('aria-pressed'), 'true');
  assert.equal(await chip.textContent(), 'Wed, Oct 28');
  const evening = await rowTitles();
  assert.ok(evening.includes('Night Market'), 'the 5pm market is on that evening');
  assert.match(await page.locator('#events .hm-narrow').textContent(), /Evening · Clear$/);
  await open({ events: EVENTS, url: '/?view=events&on=2026-10-28&from=00:00&to=12:00', waitFor: EV_WAIT });
  assert.ok(!(await rowTitles()).includes('Night Market'));
  await page.locator('#events .hm-narrow button').click();
  assert.equal(new URL(page.url()).searchParams.has('from'), false);
  assert.ok((await rowTitles()).includes('Night Market'));
  assert.deepEqual(pageErrors, []);
});

test('site: What time on Sports: open play narrows to the window; leagues ignore it', async () => {
  const at = (id, start, end) => ({ ...SESSIONS[0], id, title: `Open gym ${id}`, date: TODAY, days: undefined, start, end });
  await open({ schedule: { ...SCHEDULE, sessions: [at('am', '09:00', '11:00'), at('pm', '17:00', '19:00'), at('late', '20:00', '22:00')] }, url: '/?view=openplay', clock: new Date('2026-10-25T12:00:00Z') });
  const btn = page.locator('#spFiltersBtn'), sheet = page.locator('#spFiltersSheet');
  assert.equal(await btn.textContent(), 'Filters');
  assert.equal(await rows().count(), 3);
  await btn.click();
  assert.equal(await page.locator('#timePart h3').textContent(), 'What time?');
  await page.locator('#whenFrom').fill('14:00');
  await page.locator('#whenTo').fill('18:00');
  await page.locator('#whenTo').blur();
  assert.equal(await page.locator('#spFiltersSheet .go-btn').textContent(), 'Show 1 session');
  await page.locator('#spFiltersSheet .go-btn').click();
  assert.equal(await btn.textContent(), 'Filters1');
  assert.equal((await page.locator('#filtersSummary .fs-t').textContent()).includes('2pm–6pm'), true);
  assert.deepEqual(await titles(), ['Open gym pm']);
  assert.equal(await rows().locator('.sx-flag').textContent(), 'Runs past 6pm');
  assert.equal(new URL(page.url()).searchParams.get('from'), '14:00');
  await btn.click();
  await page.locator('#spFiltersSheet [data-time="any"]').click();
  await page.keyboard.press('Escape');
  assert.equal(await rows().count(), 3);
  assert.deepEqual(pageErrors, []);
});

test('site: a link\'s Events filters show for that visit only; the visitor\'s own stay saved (Dec 6 2026)', async () => {
  // Bryan's Pop-ups kept vanishing: an ?event= link cleared the What filters (so they can't hide
  // the event) and the next save stored that; a ?what= link replaced them with the sender's.
  await open({ events: EVENTS, url: '/?view=events&when=all', waitFor: EV_WAIT });
  await page.locator('#filtersBtn').click();
  await page.locator('#filtersSheet [data-what="popups"]').click();
  await page.keyboard.press('Escape');
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('vatx') || '{}'));
  assert.deepEqual((await saved()).evWhat, ['popups']);
  for (const link of ['/?view=events&event=evt-night', '/?view=events&what=food&free=1&far=5', '/?view=events&what=holiday']) {
    await page.goto(`${origin}${link}`);
    await page.locator(EV_WAIT).first().waitFor({ state: 'attached' });
    await page.locator('#tabs [data-section="sports"], nav a[href*="sports"]').first().click().catch(() => {}); // a redraw and a save
    const s = await saved();
    assert.deepEqual([s.evWhat, s.evFree ?? false, s.evFar ?? null], [['popups'], false, null], `${link} kept the visitor's own filters`);
  }
  await page.goto(`${origin}/?view=events&when=all`);
  await page.locator(EV_WAIT).first().waitFor({ state: 'attached' });
  await page.locator('#filtersBtn').click();
  assert.deepEqual(await page.locator('#filtersSheet [data-what][aria-pressed="true"]').evaluateAll((els) => els.map((e) => e.dataset.what)), ['popups']);
  // Changing a filter on a linked page makes it the visitor's own.
  await page.goto(`${origin}/?view=events&what=food`);
  await page.locator(EV_WAIT).first().waitFor({ state: 'attached' });
  await page.locator('#filtersBtn').click();
  await page.locator('#filtersSheet [data-what="night"]').click();
  assert.deepEqual((await saved()).evWhat, ['food', 'night']);
  assert.deepEqual(pageErrors, []);
});

test('site: Events 📅 picks a range like Google Flights (#350): start, end, Show; one day is its tap and Show; no quick picks', async () => {
  await open({ events: EVENTS, url: '/?view=events', waitFor: EV_WAIT });
  await page.locator('#events [data-daypick]').click();
  const s = page.locator('#dayPickSheet');
  await s.locator('.dp-grid').waitFor();
  assert.equal(await s.locator('[data-dpq], .dp-quick').count(), 0, 'no Today / This weekend / Any day');
  assert.equal(await s.locator('.dp-go').isDisabled(), true, 'nothing picked yet');
  await s.locator('[data-dp="2026-10-28"]').click();
  assert.equal(await s.isVisible(), true, 'a first tap keeps the sheet open');
  assert.match(await s.locator('.dp-go').textContent(), /^Show \d+ events? · Wed, Oct 28$/);
  await s.locator('[data-dp="2026-10-26"]').click(); // an earlier end swaps
  assert.match(await s.locator('.dp-go').textContent(), /· Mon, Oct 26 – Wed, Oct 28$/);
  assert.equal(await s.locator('.dp-cell.band').count(), 3, 'the days between fill in');
  await s.locator('.dp-go').click();
  await s.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#events [data-daypick]').textContent(), 'Mon, Oct 26 – Wed, Oct 28');
  assert.equal(new URL(page.url()).searchParams.get('on'), '2026-10-26..2026-10-28');
  const link = new URL(page.url());
  await open({ events: EVENTS, url: link.pathname + link.search, waitFor: EV_WAIT });
  assert.equal(await page.locator('#events [data-daypick]').textContent(), 'Mon, Oct 26 – Wed, Oct 28', 'a shared link keeps the range');
  await pickWhen('#events', '2026-10-27');
  assert.equal(new URL(page.url()).searchParams.get('on'), '2026-10-27');
  assert.deepEqual(pageErrors, []);
});

test('site: Events links never name a sport', async () => {
  await open({ events: EVENTS, url: '/?view=events&sport=pickleball', waitFor: EV_WAIT });
  assert.equal(new URL(page.url()).searchParams.has('sport'), false);
  assert.deepEqual(pageErrors, []);
});

test('site: coming to Sports from Events brings back the day strip and the Open play / Courts switch', async () => {
  await open({ events: EVENTS, schedule: SCHEDULE, url: '/', waitFor: EV_WAIT });
  assert.equal(await page.locator('#filters').isHidden(), true, 'Events has its own filters');
  await pickSport('volleyball');
  assert.equal(await page.locator('#spWhen').isVisible(), true);
  await page.locator('#calendarModes [data-view="booking"]').click();
  assert.equal(new URL(page.url()).searchParams.get('view'), 'booking');
  assert.deepEqual(pageErrors, []);
});

test('site: search on Events: 🔍 opens the box, typing narrows the list, tags show while it is open, links carry it', async () => {
  await open({ events: EVENTS, url: '/?view=events&when=all', waitFor: EV_WAIT });
  const box = page.locator('#search'), tags = page.locator('#searchTags');
  assert.equal(await page.locator('#searchWrap').isHidden(), true, 'a clean page: search waits for 🔍');
  await page.locator('#searchBtn').click();
  assert.equal(await page.locator('#searchBtn').getAttribute('aria-expanded'), 'true');
  assert.equal(await box.getAttribute('placeholder'), 'Search events');
  assert.equal(await box.evaluate((el) => document.activeElement === el), true);
  assert.equal(await tags.isVisible(), true);
  assert.ok((await tags.locator('button').allTextContents()).some((t) => /^Night market \d+$/.test(t)));
  await box.pressSequentially('night mar');
  const found = await rowTitles();
  assert.ok(found.length > 0 && found.every((t) => /night market/i.test(t)), found.join(' | '));
  assert.equal(await page.locator('#events .hm-narrow').textContent(), 'Results for “night mar” · Clear');
  assert.equal(new URL(page.url()).searchParams.get('q'), 'night mar');
  assert.equal(await box.evaluate((el) => document.activeElement === el), true, 'the box keeps focus while typing');
  await page.locator('#searchClear').click();
  assert.equal(await page.locator('#events .hm-narrow').count(), 0);
  // A tag is exactly its events (the count on the tag).
  await box.focus();
  const n = +(await tags.locator('button', { hasText: 'Food' }).locator('.n').textContent());
  await tags.locator('button', { hasText: 'Food' }).click();
  assert.equal(await box.inputValue(), 'Food');
  assert.equal(new URL(page.url()).searchParams.get('topic'), 'food');
  assert.equal(await page.locator('#events .hm-row').count(), n);
  const food = await rowTitles();
  assert.ok(food.includes('Ramen Pop-up') && !food.includes('Autumn Market'), 'a market that merely has food trucks is not tagged Food');
  // A link opens with its search, the box showing it.
  await open({ events: EVENTS, url: '/?view=events&q=night%20market&when=all', waitFor: EV_WAIT });
  assert.equal(await page.locator('#search').inputValue(), 'night market');
  assert.equal(await page.locator('#searchWrap').isVisible(), true);
  assert.deepEqual(await rowTitles(), ['Night Market', 'Night Market Finale']);
  assert.deepEqual(pageErrors, []);
});

test('site: search on open play: venue and session names narrow the day; Events and Sports keep their own search', async () => {
  const at = (id, title, venue) => ({ ...SESSIONS[0], id, title, venue, date: TODAY, days: undefined, start: '18:00', end: '20:00' });
  await open({ events: EVENTS, schedule: { ...SCHEDULE, sessions: [at('a', 'Sunday 6v6', 'North Gym'), at('b', 'Coed 4s', 'Montopolis Rec'), at('c', 'Open gym', 'South Gym')] }, url: '/?view=openplay&q=monto', clock: new Date('2026-10-25T12:00:00Z') });
  const box = page.locator('#search');
  assert.equal(await box.getAttribute('placeholder'), 'Search volleyball open play');
  assert.equal(await box.inputValue(), 'monto');
  assert.deepEqual(await titles(), ['Coed 4s']);
  await box.fill('gym');
  assert.deepEqual((await titles()).sort(), ['Open gym', 'Sunday 6v6']);
  assert.equal(await page.locator('#searchTags').isHidden(), true, 'tags are for Events');
  // Leagues have no search box; Events starts with its own, empty search.
  await page.locator('#calendarModes [data-view="leagues"]').click();
  assert.equal(await page.locator('#searchWrap').isHidden(), true);
  await goTab('events');
  await page.locator(EV_WAIT).first().waitFor();
  assert.equal(await box.inputValue(), '');
  assert.equal(new URL(page.url()).searchParams.has('q'), false);
  assert.deepEqual(pageErrors, []);
});

test('site: on a phone the Map tab is the map down to the sections bar, its places under it under the same headings', async () => {
  await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, maps: MAPS_AUSTIN, events: EVENTS_MAP, url: '/?view=events&layout=map', waitFor: '#map .pin', touch: true });
  await page.setViewportSize({ width: 390, height: 760 });
  const m = await page.evaluate(() => { const r = document.getElementById('map').getBoundingClientRect(); return { top: r.top, h: r.height }; });
  assert.ok(m.h >= 360, `the map gets most of the screen (${m.h}px)`);
  assert.ok(m.top < 160, `right under the header and its Pick a day row (${Math.round(m.top)}px)`);
  assert.equal(await page.locator('#mapSize').isVisible(), true, 'Expand map is there: the header and day/filters take room (Dec 8)');
  assert.ok((await page.locator('#mapPanel .place-group .hm-day, #mapPanel .place-group .ev-day').count()) >= 1);
  assert.equal(await page.locator('#mapPanel .place-group .place-row').count(), await page.locator('#mapPanel .place-row').count(), 'every place is under a heading');
  assert.deepEqual(pageErrors, []);
});

test('site: links carry what is on screen: the view, the day, the open place and the open event', async () => {
  // Sports: a day and a court type.
  await open({ schedule: SCHEDULE, url: '/?view=openplay', clock: new Date('2026-10-25T12:00:00Z') });
  await pickDay(2);
  assert.equal(new URL(page.url()).searchParams.get('day'), '2026-10-27');
  assert.equal(new URL(page.url()).searchParams.get('view'), 'openplay', 'open play is named: a bare link opens Events');
  const link = page.url();
  await open({ schedule: SCHEDULE, url: new URL(link).pathname + new URL(link).search, clock: new Date('2026-10-25T12:00:00Z') });
  assert.equal(await page.locator('#spWhen [data-daypick]').textContent(), 'Tue, Oct 27');
  // A range of days is a link too (#350); old ?day=weekend links still open.
  await pickWhen('#spWhen', '2026-10-27..2026-10-29');
  assert.equal(new URL(page.url()).searchParams.get('day'), '2026-10-27..2026-10-29');
  await open({ schedule: SCHEDULE, url: '/?view=openplay&day=2026-10-27..2026-10-29', clock: new Date('2026-10-25T12:00:00Z') });
  assert.equal(await page.locator('#spWhen [data-daypick]').textContent(), 'Tue, Oct 27 – Thu, Oct 29');
  await open({ schedule: SCHEDULE, url: '/?view=openplay&day=weekend', clock: new Date('2026-10-28T12:00:00Z') });
  assert.equal(await page.locator('#spWhen [data-daypick]').textContent(), 'Sat, Oct 31 – Sun, Nov 1');
  // The same with the cities' index, as the live site has it: choosing the city on open keeps the link's day.
  for (const [day, says] of [['2026-10-27', 'Tue, Oct 27'], ['2026-10-27..2026-10-29', 'Tue, Oct 27 – Thu, Oct 29']]) {
    await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, url: `/?view=openplay&day=${day}`, clock: new Date('2026-10-25T12:00:00Z'), waitFor: '#dayTitle:has-text("Oct 27")' });
    assert.equal(await page.locator('#spWhen [data-daypick]').textContent(), says);
    assert.equal(new URL(page.url()).searchParams.get('day'), day);
  }
  // Events: an open event names it in the address; the link opens on it.
  await open({ events: EVENTS, url: '/', waitFor: EV_WAIT });
  const tile = page.locator('#events .hm-tile', { hasText: 'Autumn Market' });
  const id = await tile.getAttribute('data-ev');
  await tile.click();
  await page.waitForFunction((id) => new URL(location.href).searchParams.get('event') === id, id);
  await open({ events: EVENTS, url: `/?view=events&event=${encodeURIComponent(id)}`, waitFor: '#eventSheet .es-title' });
  assert.equal(await page.locator('#eventSheet .es-title').textContent(), 'Autumn Market');
  await page.locator('#eventSheet .es-x').click();
  await page.waitForFunction(() => !new URL(location.href).searchParams.has('event')); // closing it takes it out of the address
  // Map: the open place is in the address, and the link opens its sheet.
  await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, maps: MAPS_AUSTIN, events: EVENTS_MAP, url: '/?view=events&layout=map', waitFor: '#map .pin' });
  await page.locator('#map .pin[data-pin="event:30.26720,-97.77290"]').click();
  await page.locator('#placeSheet').waitFor();
  assert.equal(new URL(page.url()).searchParams.get('place'), 'event:30.26720,-97.77290');
  const mapLink = new URL(page.url());
  await page.locator('#placeSheet .ps-x').click();
  assert.equal(new URL(page.url()).searchParams.has('place'), false);
  await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, maps: MAPS_AUSTIN, events: EVENTS_MAP, url: mapLink.pathname + mapLink.search, waitFor: '#placeSheet:not([hidden])' });
  assert.equal(await page.locator('#map .pin.sel').getAttribute('data-pin'), 'event:30.26720,-97.77290');
  assert.deepEqual(pageErrors, []);
});

test('site: on a phone the Sports map keeps its tabs, day and filters open at the top; picking a day there works', async () => {
  const INDEX = { generatedAt: SCHEDULE.generatedAt, regions: [{ id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago', center: [30.27, -97.74], sports: ['volleyball'] }] };
  const sched = structuredClone(SCHEDULE);
  sched.region = { id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago' };
  sched.venues = [{ id: 'gym', name: 'Austin North Gym', short: 'North Gym', city: 'Austin', lat: 30.4, lng: -97.7, bookingLink: { sport: 'volleyball', url: 'https://club.podplay.app/book/main', price: '$30/hr' } }];
  sched.sessions = [];
  await open({ index: INDEX, regions: { austin: sched }, maps: { maps: [{ region: 'austin', bbox: [-98.05, 30.1, -97.47, 30.78] }] }, url: '/?view=booking&layout=map', waitFor: '#map .pin', touch: true });
  await page.setViewportSize({ width: 390, height: 700 });
  await page.waitForTimeout(350);
  assert.equal(await page.locator('#filtersSummary').isVisible(), false, 'no folded Change line');
  assert.equal(await page.locator('#spWhen').isVisible(), true, 'Pick a day and Filters are in view');
  assert.equal(await page.locator('#calendarModes').isVisible(), true, 'Open play · Court bookings · Leagues are in view');
  assert.equal(await page.locator('#sportsOpts').isVisible(), false, 'the switch over the map names the sport');
  const hdr = await page.evaluate(() => document.querySelector('header').offsetHeight);
  assert.ok(hdr <= 240, `the header stays short (${hdr}px)`);
  assert.ok((await page.evaluate(() => document.getElementById('map').getBoundingClientRect().top)) < 300, 'the map starts high on the screen');
  await pickDay(1);
  assert.equal(new URL(page.url()).searchParams.get('layout'), 'map', 'picking a day stays on the map');
  assert.equal(await page.locator('#spWhen').isVisible(), true);
  assert.deepEqual(pageErrors, []);
});

test('site: Add to calendar on an event and on a session: Google Calendar filled in, or a calendar file', async () => {
  await open({ events: EVENTS, url: '/?view=events&when=all', waitFor: EV_WAIT });
  await page.locator('#events .hm-row', { hasText: 'Night Market' }).first().locator('.hm-open').click();
  await page.locator('#eventSheet [data-cal]').click();
  assert.equal(await page.locator('#calSheetTitle').textContent(), 'Add to calendar');
  assert.equal(await page.locator('#calSheetWhat').textContent(), 'Night Market');
  const g = new URL(await page.locator('#calOpts a').first().getAttribute('href'));
  assert.equal(g.hostname, 'calendar.google.com');
  assert.equal(g.searchParams.get('dates'), '20261028T170000/20261028T220000');
  assert.equal(g.searchParams.get('ctz'), 'America/Chicago');
  const file = page.locator('#calOpts a[data-ics]');
  const ics = decodeURIComponent((await file.getAttribute('href')).replace(/^data:text\/calendar;charset=utf-8,/, ''));
  assert.match(ics, /DTSTART;TZID=America\/Chicago:20261028T170000\r\n/);
  assert.match(ics, /SUMMARY:Night Market/);
  assert.match(await file.getAttribute('download'), /^night-market.*\.ics$/);
  await page.keyboard.press('Escape');
  // A session: the day it is listed under.
  await open({ schedule: SCHEDULE, url: '/?view=openplay', clock: new Date('2026-10-25T12:00:00Z') });
  await rows().first().locator('.hm-open').click();
  await page.locator('#sessionSheet [data-cal]').click();
  const s = new URL(await page.locator('#calOpts a').first().getAttribute('href'));
  assert.match(s.searchParams.get('dates'), /^20261025T\d{6}\/2026102[56]T\d{6}$/);
  assert.ok(s.searchParams.get('text').length > 0);
  await page.keyboard.press('Escape');
  // The map's place sheet has the same button on each of its rows.
  await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, maps: MAPS_AUSTIN, events: EVENTS_MAP, url: '/?view=events&layout=map', waitFor: '#map .pin' });
  await page.locator('#map .pin[data-pin="event:30.26720,-97.77290"]').click();
  await page.locator('#placeSheet').waitFor();
  assert.equal(await page.locator('#placeSheet .ev-row .cal-add').count(), await page.locator('#placeSheet .ev-row').count(), 'one per event in the sheet');
  await page.locator('#placeSheet .ev-row .cal-add').first().click();
  assert.equal(new URL(await page.locator('#calOpts a').first().getAttribute('href')).hostname, 'calendar.google.com');
  assert.deepEqual(pageErrors, []);
});

test('site: Add to calendar on something that runs for days asks which day and time, and adds only that visit', async () => {
  await open({ events: EVENTS, url: '/', waitFor: EV_WAIT });
  await page.locator('#events .hm-tile', { hasText: 'Autumn Market' }).click();
  await page.locator('#eventSheet [data-cal]').click();
  assert.equal(await page.locator('#calDay').inputValue(), '2026-10-25', 'starts on today, not the first day of the run');
  assert.equal(await page.locator('#calDay').getAttribute('max'), '2026-10-30');
  assert.equal(await page.locator('#calTime').inputValue(), '10:00', 'starts on its opening time');
  const dates = async () => new URL(await page.locator('#calGoogle').getAttribute('href')).searchParams.get('dates');
  assert.equal(await dates(), '20261025T100000/20261025T120000');
  await page.locator('#calDay').fill('2026-10-28');
  await page.locator('#calTime').fill('17:00');
  assert.equal(await dates(), '20261028T170000/20261028T180000', 'two hours, or until it closes');
  assert.match(await page.locator('#calPickNote').textContent(), /^Adds Wed, Oct 28, 5(:00)? ?pm–6(:00)? ?pm\. It runs /i);
  const ics = decodeURIComponent((await page.locator('#calApple').getAttribute('href')).replace(/^data:text\/calendar;charset=utf-8,/, ''));
  assert.match(ics, /DTSTART;TZID=America\/Chicago:20261028T170000\r\n/);
  await page.locator('#calTime').fill('');
  assert.equal(await dates(), '20261028/20261029', 'no time: that one day');
  await page.keyboard.press('Escape');
  // A single-day event has nothing to ask.
  await page.locator('#eventSheet .es-x').click();
  await pickWhen('#events', '2026-10-25..2026-10-26');
  await page.locator('#events .hm-next-btn', { hasText: 'Everything coming up' }).click();
  await page.locator('#events .hm-row', { hasText: 'Night Market' }).first().locator('.hm-open').click();
  await page.locator('#eventSheet [data-cal]').click();
  assert.equal(await page.locator('#calPick').isHidden(), true);
  await page.keyboard.press('Escape');
});

test('site: the Events map shows what the list shows: the day and filters picked there decide the pins', async () => {
  await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, maps: MAPS_AUSTIN, events: EVENTS_MAP, url: '/?view=events&layout=map&when=all', waitFor: '#map .pin' });
  const all = await page.locator('#map .pin').count();
  assert.equal(await page.locator('#mapTitle').textContent(), 'Events · Coming up');
  await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, maps: MAPS_AUSTIN, events: EVENTS_MAP, url: '/?view=events&layout=map&on=2026-10-28', waitFor: '#map .pin' });
  assert.equal(await page.locator('#mapTitle').textContent(), 'Events · Wed, Oct 28');
  assert.ok((await page.locator('#map .pin').count()) < all, 'fewer pins on one day');
  assert.deepEqual(pageErrors, []);
});

test('site: the map\'s place sheet and rows show an event\'s hours, or say where they are', async () => {
  const timed = { ...EVENTS_MAP, events: EVENTS_MAP.events.map((e, i) => (i === 0 ? { ...e, startTime: '11:00', endTime: '15:00' } : { ...e, startTime: undefined, endTime: undefined })) };
  await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, maps: MAPS_AUSTIN, events: timed, url: '/?view=events&layout=map', waitFor: '#map .pin' });
  await page.locator('#mapPanel .place-row').first().waitFor();
  for (const row of await page.locator('#mapPanel .place-row').all()) {
    await row.click();
    await page.locator('#placeSheet .ev-row').first().waitFor();
    for (const item of await page.locator('#placeSheet .ev-row').all()) {
      const text = await item.textContent();
      assert.match(text, /\d(:\d\d)?\s?(am|pm)|Hours on the (post|event page)|Hours not listed/i, `every event says when or where to find out: ${text}`);
    }
    await page.locator('#placeSheet .ps-x').click();
  }
  assert.deepEqual(pageErrors, []);
});

test('site: loading is shown: a spinner on the map while tiles download (gone once drawn), and on 📍 while the phone is found', async () => {
  await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, maps: MAPS_AUSTIN, events: EVENTS_MAP, url: '/?view=events&layout=map', waitFor: '#map .pin' });
  await page.waitForFunction(() => window.__schelaggMap.loaded() && document.getElementById('mapLoading').hidden);
  // Tiles being asked for: the chip appears after a moment, and goes when the map is idle again.
  await page.evaluate(() => { window.__schelaggMap.areTilesLoaded = () => false; window.__schelaggMap.fire('dataloading'); });
  await page.locator('#mapLoading').waitFor({ state: 'visible' });
  assert.equal((await page.locator('#mapLoading').textContent()).trim(), 'Loading map…');
  assert.equal(await page.locator('#mapLoading .spin').evaluate((e) => getComputedStyle(e).animationName), 'spin');
  // In one go: this map's file isn't there, so it is asked for again now and then, which shows the chip again.
  assert.equal(await page.evaluate(() => { window.__schelaggMap.fire('idle'); return document.getElementById('mapLoading').hidden; }), true);
  // Location: a lookup that hasn't answered yet spins on 📍 and stops when it does.
  await page.evaluate(() => { navigator.geolocation.watchPosition = (ok, fail) => { window.__geoFail = fail; return 1; }; navigator.geolocation.clearWatch = () => {}; });
  await locate();
  assert.equal(await page.evaluate(() => document.body.classList.contains('locating')), true);
  assert.equal(await page.locator('#nearest').getAttribute('aria-busy'), 'true');
  await page.evaluate(() => window.__geoFail({ code: 3, PERMISSION_DENIED: 1 })); // timed out
  assert.equal(await page.evaluate(() => document.body.classList.contains('locating')), false);
  assert.deepEqual(pageErrors, []);
});

test('site: Send feedback in the footer: sends a few words, says so, and offers GitHub when it cannot send from here', async () => {
  await open({ events: EVENTS, url: '/', waitFor: EV_WAIT });
  const posts = [];
  let answer = { status: 200, body: { ok: true } };
  await page.route('**/api/feedback', async (route) => { posts.push(JSON.parse(route.request().postData())); await route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) }); });
  await page.locator('#feedbackBtn').click();
  assert.equal(await page.locator('#feedbackSheet').isVisible(), true);
  await page.locator('#feedbackSend').click();
  assert.equal(await page.locator('#feedbackNote').textContent(), 'Write something first.');
  assert.equal(posts.length, 0);
  await page.locator('#feedbackText').fill('Add the Sunday market on South Congress.');
  await page.locator('#feedbackSend').click();
  await page.locator('#feedbackNote', { hasText: 'Sent. Thank you!' }).waitFor();
  assert.equal(posts[0].message, 'Add the Sunday market on South Congress.');
  assert.match(posts[0].page, /^http/);
  await page.locator('#feedbackActs [data-close]').click();
  assert.equal(await page.locator('#feedbackSheet').isHidden(), true);
  // Not set up on this copy of the site: the words are kept and offered as a GitHub post, said to be public.
  answer = { status: 501, body: { error: 'not-configured' } };
  await page.locator('#feedbackBtn').click();
  assert.equal(await page.locator('#feedbackText').isDisabled(), false);
  await page.locator('#feedbackText').fill('Map is slow & laggy');
  await page.locator('#feedbackSend').click();
  const link = page.locator('#feedbackActs a.go-btn');
  await link.waitFor();
  assert.match(await page.locator('#feedbackNote').textContent(), /needs a GitHub account, and what you write is public/);
  const u = new URL(await link.getAttribute('href'));
  assert.equal(u.origin + u.pathname, 'https://github.com/bryanw121/skelly/issues/new');
  assert.equal(u.searchParams.get('body'), 'Map is slow & laggy');
  // A refusal with a reason (too many at once) is shown as it is.
  answer = { status: 429, body: { error: 'Too many at once. Try again in a minute.' } };
  await page.locator('#feedbackSend').click();
  await page.locator('#feedbackNote', { hasText: 'Too many at once' }).waitFor();
  assert.deepEqual(pageErrors, []);
});

test('site: Add a source in the footer: checks a name or link while you wait and says added, already there, or why not', async () => {
  await open({ events: EVENTS, url: '/', waitFor: EV_WAIT });
  const asks = [];
  let answer = null;
  await page.route('**/api/add-source', async (route) => { asks.push(JSON.parse(route.request().postData())); await new Promise((r) => setTimeout(r, 150)); await route.fulfill({ status: answer.http ?? 200, contentType: 'application/json', body: JSON.stringify(answer.body) }); });
  await page.locator('#addSourceBtn').click();
  await page.locator('#addSheet').waitFor(); // its code loads on this first tap
  assert.equal(await page.locator('#addFor [aria-pressed="true"]').textContent(), 'Events', 'filled in from the tab you were on');
  assert.equal(await page.locator('#addRegion').inputValue(), 'austin');
  await page.locator('#addSend').click();
  assert.match(await page.locator('#addRes').textContent(), /Type a name or paste a link first/);
  assert.equal(asks.length, 0);
  // Added.
  answer = { body: { status: 'ok', saved: true, title: 'Added. Found 6 events coming up.', detail: "They'll be on Skelly within the hour.", found: 6 } };
  await page.locator('#addInput').fill('https://market.example/events');
  await page.locator('#addSend').click();
  await page.locator('#addRes.busy').waitFor();
  assert.match(await page.locator('#addRes').textContent(), /Checking https:\/\/market\.example\/events…/);
  await page.locator('#addRes.ok').waitFor();
  assert.match(await page.locator('#addRes').textContent(), /Added\. Found 6 events coming up\./);
  assert.deepEqual(asks[0], { input: 'https://market.example/events', target: 'events', region: 'austin', website: '' });
  // Another one, for a sport: already there, then a no that asks for a link.
  await page.locator('#addAnother').click();
  await page.locator('#addFor [data-addfor="volleyball"]').click();
  answer = { body: { status: 'have', title: 'We already have that one.', detail: "It's read through Reclub.", found: 0 } };
  await page.locator('#addInput').fill('Vex Volleyball');
  await page.locator('#addSend').click();
  await page.locator('#addRes.have').waitFor();
  assert.equal(asks[1].target, 'volleyball');
  answer = { body: { status: 'no', title: "Couldn't add it.", detail: "Couldn't find a page for that name on Reclub, Sweatpals or Meetup. Paste a link to its schedule and it will be checked right away.", needsLink: true, found: 0 } };
  await page.locator('#addInput').fill('Some Gym');
  await page.locator('#addSend').click();
  await page.locator('#addRes.no').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'addInput', 'ready for the link');
  // Checked out but not saved (or no API on this copy): hand it to feedback, already written.
  answer = { body: { status: 'ok', saved: false, title: 'It checks out: 3 found.', detail: "But it couldn't be saved from here just now. Send it as feedback and it will be added.", found: 3 } };
  await page.locator('#addSend').click();
  await page.locator('#addToFeedback').click();
  assert.equal(await page.locator('#feedbackSheet').isVisible(), true);
  assert.equal(await page.locator('#feedbackText').inputValue(), 'Please add this source: Some Gym (for Volleyball, Austin, TX)');
  assert.deepEqual(pageErrors, []);
});

test('site: Add a source by name waits for the lookup and shows the next dates it found (Dec 10: "mori matcha")', async () => {
  await open({ events: EVENTS, url: '/', waitFor: EV_WAIT });
  const polls = [];
  let done = false;
  await page.route('**/api/add-source**', async (route) => {
    const req = route.request();
    if (req.method() === 'POST') return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ status: 'later', title: 'Looking it up…', detail: 'Checking Instagram and its website. Usually a minute or two.', found: 0, ticket: 77 }) });
    polls.push(new URL(req.url()).searchParams.get('ticket'));
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(done ? { status: 'ok', title: 'Added mori matcha bar. 3 coming up.', detail: 'From its own calendar on morimatchabar.com, plus @morimatcha_ on Instagram. On Skelly within the hour.', found: 3, upcoming: [{ date: '2026-12-10', venue: 'Solidcore Domain', startTime: '09:00', endTime: '14:00' }, { date: '2026-12-14', venue: '1 Hotel, 96 Red River St', startTime: '08:30', endTime: '13:30' }] } : { status: 'later' }) });
  });
  await page.locator('#addSourceBtn').click();
  await page.locator('#addInput').fill('mori matcha');
  await page.locator('#addSend').click();
  await page.locator('#addRes.busy', { hasText: 'Looking for mori matcha…' }).waitFor();
  await page.waitForTimeout(3300);
  assert.deepEqual(polls, ['77'], 'asks by ticket while it looks');
  assert.match(await page.locator('#addRes').textContent(), /Looking for mori matcha/);
  done = true;
  await page.locator('#addRes.ok').waitFor({ timeout: 8000 });
  const text = await page.locator('#addRes').textContent();
  assert.match(text, /Added mori matcha bar\. 3 coming up\./);
  assert.match(text, /THU, DEC 10Solidcore Domain · 9 AM–2 PM/, 'every date with its day of the week');
  assert.match(text, /MON, DEC 14/);
  assert.equal(await page.locator('#addAnother').isVisible(), true);
  assert.deepEqual(pageErrors, []);
});

test('site: a first visit opens on the city nearest the visitor (asked of the site\'s own server); a saved or linked city wins', async () => {
  const two = { ...AUSTIN_ONLY, regions: [...AUSTIN_ONLY.regions, { ...AUSTIN_ONLY.regions[0], id: 'dallas', name: 'Dallas, TX', center: [32.78, -96.8] }] };
  const regions = { austin: austinSched(), dallas: austinSched() };
  await open({ index: two, regions, events: EVENTS, url: '/', waitFor: '#cityOpts [data-city="dallas"]', where: 'dallas' });
  await page.waitForFunction(() => document.querySelector('#cityOpts [aria-current]')?.dataset.city === 'dallas');
  assert.equal(apiCalls.filter((c) => c.startsWith('/api/where')).length, 1);
  assert.match(page.url(), /region=dallas/);
  // A link that names a city is left alone, and nothing is asked.
  await open({ index: two, regions, events: EVENTS, url: '/?region=austin', waitFor: '#cityOpts [data-city="dallas"]', where: 'dallas' });
  await page.waitForTimeout(400);
  assert.equal(await cityOn(), 'austin');
  assert.equal(apiCalls.filter((c) => c.startsWith('/api/where')).length, 0);
  // Nowhere near a covered city: the default stays.
  await open({ index: two, regions, events: EVENTS, url: '/', waitFor: '#cityOpts [data-city="dallas"]', where: null });
  await page.waitForTimeout(400);
  assert.equal(await cityOn(), 'austin');
  assert.deepEqual(pageErrors, []);
});

test('site: opening Skelly checks where the phone is and shows that city (Dec 5 2026); a city picked by hand or 📍 turned off stays', async () => {
  const two = { ...AUSTIN_ONLY, regions: [...AUSTIN_ONLY.regions, { ...AUSTIN_ONLY.regions[0], id: 'dallas', name: 'Dallas, TX', center: [32.78, -96.8] }] };
  const regions = { austin: austinSched(), dallas: austinSched() };
  const PLANO = { latitude: 33.02, longitude: -96.7 };
  // The network says Austin, the phone is in Plano: the phone wins, without a tap, and 📍 is on.
  await open({ index: two, regions, events: EVENTS, url: '/', waitFor: '#cityOpts [data-city="dallas"]', where: 'austin', geolocation: PLANO, locateOnOpen: true });
  await page.waitForFunction(() => document.querySelector('#cityOpts [aria-current]')?.dataset.city === 'dallas');
  await page.waitForFunction(() => document.querySelector('#nearest').getAttribute('aria-pressed') === 'true');
  // A city picked by hand stays on the next open.
  await pickCity('austin');
  await page.waitForURL(/region=austin|^(?!.*region=)/);
  await page.goto(`${origin}/`); // a plain open (the city comes from this device, not the link)
  await page.locator('#cityOpts [data-city="dallas"]').waitFor({ state: 'attached' });
  await page.waitForTimeout(400);
  assert.equal(await cityOn(), 'austin');
  // 📍 was left on (it resumes without moving the city picked by hand); off by hand stays off.
  await page.waitForFunction(() => document.querySelector('#nearest').getAttribute('aria-pressed') === 'true');
  assert.equal(await cityOn(), 'austin');
  await locate();
  await page.waitForFunction(() => document.querySelector('#nearest').getAttribute('aria-pressed') === 'false');
  await page.reload();
  await page.locator('#cityOpts [data-city="dallas"]').waitFor({ state: 'attached' });
  await page.waitForTimeout(400);
  assert.equal(await page.locator('#nearest').getAttribute('aria-pressed'), 'false');
  assert.deepEqual(pageErrors, []);
});

test('site: a new city shows when Skelly is opened, reloaded or brought back after the phone moved (Dec 21 2026)', async () => {
  const two = { ...AUSTIN_ONLY, regions: [...AUSTIN_ONLY.regions, { ...AUSTIN_ONLY.regions[0], id: 'dallas', name: 'Dallas, TX', center: [32.78, -96.8] }] };
  const regions = { austin: austinSched(), dallas: austinSched() };
  const AUSTIN = { latitude: 30.27, longitude: -97.74 }, PLANO = { latitude: 33.02, longitude: -96.7 };
  const shows = (id) => page.waitForFunction((c) => document.querySelector('#cityOpts [aria-current]')?.dataset.city === c, id, { timeout: 8000 });
  // The phone moves while Skelly is out of sight; then it is opened, reloaded or brought back.
  const show = (v) => page.evaluate((to) => { Object.defineProperty(document, 'visibilityState', { configurable: true, value: to }); document.dispatchEvent(new Event('visibilitychange')); }, v);
  const ways = {
    open: () => page.goto(`${origin}/`),
    reload: () => page.reload(),
    'come back': () => show('visible'), // the page was alive all along
  };
  for (const [name, go] of Object.entries(ways)) for (const how of ['followed', 'picked', '📍 off']) {
    await open({ index: two, regions, events: EVENTS, url: '/', waitFor: '#cityOpts [data-city="dallas"]', geolocation: how === 'picked' ? PLANO : AUSTIN, locateOnOpen: true });
    await page.waitForFunction(() => document.querySelector('#nearest').getAttribute('aria-pressed') === 'true');
    if (how === 'picked') { await shows('dallas'); await pickCity('austin'); await shows('austin'); await context.setGeolocation(AUSTIN); await page.goto(`${origin}/`); await shows('austin'); }
    if (how === '📍 off') { await locate(); await page.reload(); await page.locator('#cityOpts [data-city="dallas"]').waitFor({ state: 'attached' }); await page.waitForTimeout(300); }
    await shows('austin');
    await show('hidden');
    await context.setGeolocation(PLANO);
    await go();
    await shows('dallas').catch(() => assert.fail(`${name}, ${how}: still the old city`));
    await context.close();
  }
  // Entering anew after 31 minutes (Dec 29 2026): the phone's city, even over one picked by hand while already there.
  for (const [name, go] of Object.entries(ways)) {
    await open({ index: two, regions, events: EVENTS, url: '/', waitFor: '#cityOpts [data-city="dallas"]', geolocation: PLANO, locateOnOpen: true });
    await shows('dallas'); await pickCity('austin'); await shows('austin');
    await show('hidden');
    await page.addInitScript(() => localStorage.setItem('skelly.leftAt', String(Date.now() - 31 * 60e3)));
    await page.evaluate(() => { addEventListener('pagehide', (e) => e.stopImmediatePropagation(), true); localStorage.setItem('skelly.leftAt', String(Date.now() - 31 * 60e3)); });
    await go();
    await shows('dallas').catch(() => assert.fail(`${name}, 31 minutes later: still the city picked before`));
    await context.close();
  }
  // Safari forgets a yes: back in another city, the question comes back and its answer counts; never for someone who hasn't moved.
  for (const [where, city] of [['dallas', 'dallas'], ['austin', 'austin']]) {
    await open({ index: two, regions, events: EVENTS, url: '/', waitFor: '#cityOpts [data-city="dallas"]', where, geolocation: PLANO, locateOnOpen: true, setup: (p) => p.addInitScript(() => {
      for (const [k, v] of Object.entries({ 'skelly.locationAsked': '1', 'skelly.phoneCity': 'austin', vatx: '{"region":"austin"}' })) localStorage.setItem(k, v);
      const q = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = (d) => (d.name === 'geolocation' ? Promise.resolve({ state: 'prompt' }) : q(d));
    }) });
    await page.waitForTimeout(500);
    await shows(city);
    assert.equal(await page.locator('#nearest').getAttribute('aria-pressed'), String(where === 'dallas'));
    await context.close();
  }
  // A position that arrives before the list of cities still counts.
  await open({ index: two, regions, events: EVENTS, url: '/', waitFor: '#cityOpts [data-city="dallas"]', geolocation: AUSTIN, locateOnOpen: true });
  await shows('austin');
  await page.waitForFunction(() => localStorage.getItem('skelly.locationOn') === '1');
  await context.setGeolocation(PLANO);
  await page.route('**/data/index.json', async (r) => { await new Promise((ok) => setTimeout(ok, 1200)); await r.fulfill({ contentType: 'application/json', body: JSON.stringify(two) }); });
  await page.goto(`${origin}/`);
  await shows('dallas');
  // A shared link still opens its own city.
  await page.goto(`${origin}/?region=austin`);
  await page.locator('#cityOpts [data-city="dallas"]').waitFor({ state: 'attached' });
  await page.waitForTimeout(800);
  assert.equal(await cityOn(), 'austin');
  assert.deepEqual(pageErrors, []);
});

test('site: usage page: locked until the owner key, then the totals; the Usage tab shows on that device only', async () => {
  await open({ url: '/', events: EVENTS, waitFor: EV_WAIT });
  assert.equal(await page.locator('#topNav .tb-usage').count(), 0, 'no Usage tab for visitors');
  await page.goto(`${origin}/usage.html`);
  await page.locator('#lock').waitFor();
  await page.fill('#key', 'not-the-key-123');
  await page.click('#lock button[type=submit]');
  await page.locator('#lockMsg', { hasText: "didn't work" }).waitFor();
  assert.equal(await page.locator('#stats').isVisible(), false);
  await page.fill('#key', OWNER_KEY);
  await page.click('#lock button[type=submit]');
  await page.locator('#stats').waitFor();
  assert.equal(await page.locator('#k-visitors').textContent(), '41');
  assert.equal(await page.locator('#k-returning').textContent(), '29%');
  assert.equal(await page.locator('#daily .us-col').count(), 7);
  assert.equal(await page.locator('#searches tr.us-zero').count(), 1, 'a search that found nothing is highlighted');
  assert.equal(await page.locator('#cities .us-bar').count(), 2);
  await page.goto(`${origin}/`);
  await page.locator('#topNav .tb-usage').waitFor({ state: 'visible' });
  await page.goto(`${origin}/usage.html`);
  await page.locator('#stats').waitFor();
  await page.click('#forget');
  await page.locator('#lock').waitFor();
  assert.deepEqual(pageErrors, []);
});

test('site: Events (Preact): an open event sheet stays open, and Show more stays open, when the list redraws', async () => {
  const many = { ...EVENTS, events: Array.from({ length: 40 }, (_, k) => ({ ...EVENTS.events[3], id: `evt-n${k}`, title: `Night stall ${String(k).padStart(2, '0')}` })) };
  await open({ events: many, url: '/?view=events&on=2026-10-28', waitFor: EV_WAIT });
  assert.equal(await page.locator('#events .hm-row').count(), 30);
  await page.locator('#events .hm-more').click();
  assert.equal(await page.locator('#events .hm-row').count(), 40);
  await page.locator('#events .hm-row').first().locator('.hm-open').click();
  await page.locator('#eventSheet .es-act', { hasText: 'Save' }).click(); // a save redraws the list
  assert.equal(await page.locator('#eventSheet').isVisible(), true, 'the sheet stays open');
  assert.equal(await page.locator('#events .hm-row').count(), 40, 'Show more stays open');
  assert.deepEqual(pageErrors, []);
});

test('site: Sports list (Preact): an open session sheet follows the list when it redraws (#280)', async () => {
  await open();
  const first = page.locator('#list > .hm-rows > .sx-row').first(); // not one folded under "ended earlier today"
  const title = await first.locator('.sx-title').textContent();
  await first.locator('.hm-open').click();
  const sheet = page.locator('#sessionSheet');
  await sheet.locator('.es-title', { hasText: title }).waitFor();
  // ♡ in the sheet saves it; the list redraws and the sheet shows it saved, still open.
  await sheet.locator('[data-ssave]').click();
  await sheet.locator('[data-ssave][aria-pressed="true"]').waitFor();
  assert.equal(await sheet.isVisible(), true);
  assert.equal(await first.locator('.hm-heart').getAttribute('aria-pressed'), 'true');
  // A computer docks it over the map, beside the list; Esc closes it.
  assert.equal(await sheet.evaluate((d) => d.classList.contains('docked')), true);
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'hidden' });
  assert.deepEqual(pageErrors, []);
});

// #252: the static "Loading …" placeholders in index.html stayed under the drawn lists for good
// (Preact keeps what was in an element before its first draw). Every tab and mode, once its data
// is in, shows no loading line anywhere on the page.
test('site: once a tab has drawn, no "Loading …" line is left anywhere (#252)', async () => {
  const stuck = () => page.evaluate(() => [...document.querySelectorAll('.loading, .spin')]
    .filter((e) => e.offsetParent && !e.closest('[hidden]')).map((e) => `${e.parentElement?.id || e.parentElement?.className}: ${e.textContent.trim()}`));
  await open({ events: EVENTS, programs: PROGRAMS, index: AUSTIN_INDEX, regions: { austin: SCHEDULE }, url: '/', waitFor: EV_WAIT });
  assert.deepEqual(await stuck(), [], 'Events');
  await goTab('sports');
  await page.locator('#list .sx-row, #list .empty').first().waitFor({ state: 'attached' });
  assert.deepEqual(await stuck(), [], 'Sports: Open play');
  await page.locator('#calendarModes [data-view="leagues"]').click();
  await page.locator('#programs .prog').first().waitFor();
  assert.deepEqual(await stuck(), [], 'Sports: Leagues');
  await goTab('saved');
  await page.locator('#savedPanel').waitFor();
  assert.deepEqual(await stuck(), [], 'Saved');
  assert.deepEqual(pageErrors, []);
});

// ---------- Nov 29 feedback guards (#253–#256) ----------
const MAP_INDEX = { generatedAt: SCHEDULE.generatedAt, regions: [{ id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago', center: [30.27, -97.74], sports: ['volleyball'] }] };
const MAP_SCHED = (() => { const s = structuredClone(SCHEDULE); s.region = { id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago' }; s.venues = [{ id: 'beach', name: 'ATX Beach', city: 'Austin', lat: 30.3, lng: -97.75 }, ...(s.venues ?? [])]; for (const x of s.sessions) if (!x.venueId) x.venueId = 'beach'; return s; })();
const MAP_MAPS = { maps: [{ region: 'austin', bbox: [-98.05, 30.1, -97.47, 30.78], maxzoom: 14 }] };
/** Visible stacked control rows, top to bottom, and the space between each pair. */
const rowGaps = (sels) => page.evaluate((sels) => {
  const rs = sels.flatMap((s) => [...document.querySelectorAll(s)]).filter((e) => e.offsetParent && e.getBoundingClientRect().height)
    .map((e) => ({ id: e.id || e.className, r: e.getBoundingClientRect() })).sort((a, b) => a.r.top - b.r.top);
  return rs.slice(1).map((x, i) => [`${rs[i].id} → ${x.id}`, Math.round(x.r.top - rs[i].r.bottom)]);
}, sels);
const CONTROL_ROWS = ['#sportsOpts', '#calendarModes', '#spWhen', '#filtersSummary', '#events .hm-chips', '#events .hm-rail'];

test('site: stacked control rows never touch: 8px or more between each (#256)', async () => {
  for (const width of [320, 390, 1280]) {
    await open({ events: EVENTS, programs: PROGRAMS, index: AUSTIN_INDEX, regions: { austin: SCHEDULE } });
    await page.setViewportSize({ width, height: 812 });
    for (const view of ['openplay', 'booking']) { // the tabs with the map beside the list (Leagues is one centered column)
      await page.locator(`#calendarModes [data-view="${view}"]`).click();
      for (const [pair, gap] of await rowGaps(CONTROL_ROWS)) assert.ok(gap >= 8, `${width}px ${view}: ${pair} is ${gap}px apart`);
    }
    await goTab('events');
    await page.locator(EV_WAIT).first().waitFor({ state: 'attached' });
    for (const [pair, gap] of await rowGaps(CONTROL_ROWS)) assert.ok(gap >= 8, `${width}px Events: ${pair} is ${gap}px apart`);
    await context.close();
  }
});

test('site: on a phone, a flick back to the top while the head folds still opens it (Dec 6 2026)', async () => {
  // Scrolls during the fold's slide were ignored; reaching the top inside it left the head folded there.
  await open({ events: EVENTS, programs: PROGRAMS, index: AUSTIN_INDEX, regions: { austin: SCHEDULE }, touch: true });
  await page.setViewportSize({ width: 375, height: 812 });
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => { document.body.style.minHeight = '6000px'; scrollTo(0, 200); });
    await page.waitForTimeout(200);
    await page.evaluate(() => scrollTo(0, 900)); // folds
    await page.waitForTimeout(60);
    await page.evaluate(() => scrollTo(0, 0)); // back at the top before the fold has settled
    await page.locator('#calendarModes [data-view="leagues"]').waitFor({ state: 'visible', timeout: 2000 });
  }
  assert.deepEqual(pageErrors, []);
});

test('site: on a phone, scrolled, the controls take at most a quarter of the screen; tap or scroll up opens them (#255)', async () => {
  await open({ events: EVENTS, programs: PROGRAMS, index: AUSTIN_INDEX, regions: { austin: SCHEDULE }, touch: true });
  await page.setViewportSize({ width: 375, height: 812 });
  const chrome = () => page.evaluate(() => document.querySelector('header').getBoundingClientRect().height + document.getElementById('tabBar').getBoundingClientRect().height);
  const scrollDown = async () => { await page.evaluate(() => { document.body.style.minHeight = '6000px'; scrollTo(0, 200); }); await page.waitForTimeout(300); await page.evaluate(() => scrollTo(0, 1200)); await page.waitForTimeout(400); };
  for (const view of ['booking', 'leagues', 'openplay']) {
    await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(300);
    await page.locator(`#calendarModes [data-view="${view}"]`).click();
    await scrollDown();
    const h = await chrome();
    assert.ok(h <= 812 * 0.25, `${view}: controls ${Math.round(h)}px of 812`);
    await page.locator('#filtersSummary').waitFor({ timeout: 3000 }); // the fold animates (.26 s, settles after 320 ms): wait, don't sample
  }
  // Tap the line: the whole head opens where you are.
  await page.locator('#filtersSummary').click();
  await page.locator('#spWhen').waitFor(); // it slides open
  assert.equal(await page.locator('#spWhen').isVisible(), true);
  // Scrolling down folds it again; scrolling up a little opens it.
  await page.waitForTimeout(400);
  await page.evaluate(() => scrollTo(0, 1300)); await page.waitForTimeout(400);
  await page.evaluate(() => scrollTo(0, 1500));
  await page.locator('#spWhen').waitFor({ state: 'hidden', timeout: 3000 });
  await page.evaluate(() => scrollTo(0, 1420));
  await page.locator('#spWhen').waitFor({ state: 'visible', timeout: 3000 });
  // Events, Saved: never more than a quarter either.
  for (const t of ['events', 'saved']) {
    await goTab(t); await scrollDown();
    const h = await chrome();
    assert.ok(h <= 812 * 0.25, `${t}: controls ${Math.round(h)}px of 812`);
  }
  assert.deepEqual(pageErrors, []);
});

test('site: the sections bar is on screen and uncovered on every tab, the Map with a place open too (#254)', async () => {
  await open({ events: EVENTS, index: MAP_INDEX, regions: { austin: MAP_SCHED }, maps: MAP_MAPS, url: '/', waitFor: EV_WAIT });
  await page.setViewportSize({ width: 375, height: 812 });
  // First visit: one line says where the sections are; it goes once the bar is used.
  assert.match(await page.locator('.tb-tip').textContent(), /Events, Sports and Saved are down here/);
  const covered = () => page.evaluate(() => [...document.querySelectorAll('#tabBar .tb')].filter((a) => {
    const r = a.getBoundingClientRect();
    if (r.bottom > innerHeight + 1 || r.top < 0) return true;
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !a.contains(at);
  }).map((a) => a.dataset.tabGo));
  for (const t of ['events', 'sports', 'saved']) {
    await goTab(t);
    assert.deepEqual(await covered(), [], t);
    assert.equal(await tabOn(), t);
  }
  await goTab('sports'); await goTab('map');
  assert.deepEqual(await covered(), [], 'map');
  assert.equal(await tabOn(), 'sports');
  assert.equal(await page.locator('.tb-tip').count(), 0);
  await page.locator('#map .pin').first().click();
  await page.locator('#placeSheet').waitFor();
  assert.deepEqual(await covered(), [], 'map, place open');
  // A new visit: no tip.
  await page.reload(); await page.locator('#tabBar .tb').first().waitFor();
  assert.equal(await page.locator('.tb-tip').count(), 0);
});

test('site: Map has a way back: ☰ List and Back return to the same list, day and filters (#253)', async () => {
  // A phone, and a computer narrow enough that Map takes the page (1000px+ shows it beside the list).
  for (const width of [390, 800]) {
    await open({ events: EVENTS, index: MAP_INDEX, regions: { austin: MAP_SCHED }, maps: MAP_MAPS });
    await page.setViewportSize({ width, height: 812 });
    await pickDay(2);
    const listUrl = page.url();
    await goTab('map');
    assert.match(page.url(), /layout=map/);
    await page.locator('#mapList').click();
    assert.equal(page.url(), listUrl, '☰ List: same list, same day');
    assert.equal(await tabOn(), 'sports');
    assert.equal(await page.locator('#spWhen [data-daypick]').getAttribute('aria-pressed'), 'true');
    await goTab('map');
    await page.goBack();
    assert.equal(page.url(), listUrl, 'Back: same list');
    assert.equal(await page.locator('#mapCard').isVisible(), false);
    // From Events too.
    await goTab('events'); await page.locator(EV_WAIT).first().waitFor({ state: 'attached' });
    const evUrl = page.url();
    await goTab('map'); await page.locator('#mapList').click();
    assert.equal(page.url(), evUrl);
    assert.equal(await tabOn(), 'events');
    await context.close();
  }
});

// #258: a phone opening Events downloads only what Events needs to draw (no map library), within
// the first-load budget, and its first rows appear within the time budget on a 4x slower CPU.
test('site: a city page (/austin) opens that city\'s Events at the usual address, whatever was open last (lib/seo.js)', async () => {
  context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 }, timezoneId: 'America/Chicago', locale: 'en-US' });
  page = await context.newPage();
  await page.clock.setFixedTime(CLOCK);
  await page.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.origin !== origin) return route.abort();
    const json = (v) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) });
    if (u.pathname === '/data/index.json') return json(MAP_INDEX);
    if (u.pathname === '/data/events.json') return json(EVENTS);
    if (u.pathname.startsWith('/api/')) return route.fulfill({ status: 404, body: '' });
    return route.continue();
  });
  await page.addInitScript(() => localStorage.setItem('vatx', JSON.stringify({ region: 'dallas', section: 'sports' })));
  await page.goto(`${origin}/austin`);
  await page.locator(EV_WAIT).first().waitFor({ state: 'attached' });
  const u = new URL(page.url());
  assert.equal(u.pathname, '/');
  assert.equal(u.searchParams.get('view'), 'events');
  assert.match(await page.title(), /^Austin events/);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('vatx')).region), 'austin');
});

test('site: first-load budget: a phone opening Events stays within web/perf-budget.json, without the map library (#258)', async () => {
  const budget = JSON.parse(readFileSync(new URL('../web/perf-budget.json', import.meta.url), 'utf8'));
  context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 }, timezoneId: 'America/Chicago', locale: 'en-US' });
  page = await context.newPage();
  await page.clock.setFixedTime(CLOCK);
  const own = [];
  const sportsAsked = []; // Events needs none of it (#330; until Dec 20 2026 the schedule came once Events had drawn, #258)
  await page.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.origin !== origin) return route.abort();
    const json = (v) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) });
    if (u.pathname === '/data/index.json') return json(MAP_INDEX);
    if (u.pathname === '/data/regions/austin/schedule.json') { sportsAsked.push(u.pathname); return json(MAP_SCHED); }
    // Events' file is the slow one here, as on a phone.
    if (u.pathname === '/data/events.json') return new Promise((r) => setTimeout(r, 600)).then(() => json(EVENTS));
    if (u.pathname === '/data/programs.json') return json(PROGRAMS);
    if (u.pathname === '/data/courts.json') return json(COURTS);
    if (u.pathname === '/maps/maps.json') return json(MAP_MAPS);
    if (u.pathname.startsWith('/api/')) return route.fulfill({ status: 404, body: '' });
    return route.continue();
  });
  page.on('response', async (r) => { const u = new URL(r.url()); if (u.origin === origin && /\.(html|js|css)$|\/$/.test(u.pathname)) own.push([u.pathname, (await r.body().catch(() => Buffer.alloc(0))).length]); });
  await page.addInitScript(() => { window.__lt = []; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push(Math.round(e.duration)); }).observe({ type: 'longtask', buffered: true }); } catch {} });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const t0 = Date.now();
  await page.goto(`${origin}/?view=events`);
  await page.locator(EV_WAIT).first().waitFor({ state: 'attached' });
  const firstRows = await page.evaluate(() => Math.round(performance.now()));
  await page.waitForTimeout(2500); // idle: anything warmed after first paint shows up here
  const kb = Math.round(own.reduce((a, [, n]) => a + n, 0) / 1024);
  assert.ok(kb <= budget.firstLoadKB, `first load is ${kb} KB, budget ${budget.firstLoadKB} KB: ${own.map(([p, n]) => `${p} ${Math.round(n / 1024)}KB`).join(', ')}`);
  assert.ok(firstRows <= budget.eventsFirstRowsMs, `first rows after ${firstRows} ms (4x CPU), budget ${budget.eventsFirstRowsMs} ms`);
  assert.deepEqual(own.map(([p]) => p).filter((p) => /maplibre|pmtiles|basemaps/.test(p)), [], 'no map library on a phone list');
  const longest = Math.max(0, ...(await page.evaluate(() => window.__lt)));
  assert.ok(longest <= budget.longTaskMs, `the page froze for ${longest} ms in one go (budget ${budget.longTaskMs} ms)`);
  assert.deepEqual([sportsAsked, own.map(([p]) => p).filter((p) => /city-lists/.test(p))], [[], []], 'Events asks for nothing of Sports');
  console.log(`# first load ${kb} KB, first rows ${firstRows} ms (4x CPU), wall ${Date.now() - t0} ms`);
});

// #330: the map's bubbles over the other cities count their events from /v1, asked for once, and only
// when the map shows; the published summary stands in when /v1 turns the page away.
test('site: Events map: the other cities\' counts come from /v1, or the published summary when it refuses; a list asks for neither (#330)', async () => {
  const feed = { ...EVENTS_MAP, events: [...EVENTS_MAP.events, { ...EVENTS_MAP.events[0], id: 'dal-1', region: 'dallas', title: 'Dallas Thing' }] };
  const index = { generatedAt: SCHEDULE.generatedAt, regions: [{ id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago', center: [30.27, -97.74], sports: ['volleyball'] }, { id: 'dallas', name: 'Dallas, TX', timezone: 'America/Chicago', center: [32.78, -96.8], sports: ['volleyball'] }] };
  const maps = { source: 'x', overview: { file: 'overview.pmtiles', bbox: [-98.7, 29.5, -96.1, 33.6], maxzoom: 8 }, maps: [...MAPS_AUSTIN.maps, { region: 'dallas', bbox: [-97.4, 32.6, -96.7, 33.05], maxzoom: 14 }] };
  const bubble = () => page.locator('#map .pin.city[data-city="dallas"] span');
  for (const up of [true, false]) {
    const asked = [];
    const setup = async (p) => {
      await p.setViewportSize({ width: 390, height: 844 });
      await p.addInitScript(() => localStorage.setItem('skelly.v1', 'on')); // as on skellyevents.com
      await p.route('**/v1/**', (route) => {
        const path = new URL(route.request().url()).pathname;
        const json = (status, v) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(v) });
        if (path === '/v1/event-index') return json(503, { error: 'down' }); // the list itself: its own tests, below
        asked.push([path, route.request().headers()['x-skelly-visitor'] ?? null]);
        if (path === '/v1/token') return json(200, { token: 'v1.tok', expiresAt: '2026-10-25T22:15:00.000Z' });
        return up ? json(200, { generatedAt: CLOCK.toISOString(), total: 2, data: index.regions.map((r, i) => ({ ...r, events: [9, 7][i] })), next: null }) : json(429, { error: 'busy', retryAfter: 60 });
      });
    };
    await open({ events: feed, split: true, index, regions: { austin: austinSched(), dallas: SCHEDULE }, maps, url: '/?view=events&region=austin&when=all', waitFor: EV_WAIT, setup });
    await page.waitForTimeout(500);
    assert.deepEqual([asked, dataCalls.filter((c) => /summary|index/.test(c))], [[['/v1/token', null], ['/v1/cities', 'v1.tok']], up ? [] : ['/data/index.json']], 'the list asks for the cities, not for counts');
    await page.locator('#mapFab button').click();
    await bubble().waitFor({ state: 'attached' });
    assert.equal(await bubble().textContent(), up ? '7 events' : '1 event');
    await page.waitForTimeout(300);
    assert.deepEqual(asked.slice(2), [['/v1/cities', 'v1.tok']], 'once, with the token');
    assert.deepEqual(dataCalls.filter((c) => /summary/.test(c)), up ? [] : ['/data/events-summary.json']);
    assert.deepEqual(pageErrors, []);
    if (up) await context.close();
  }
});

// #330: on skellyevents.com the Sports map's bubbles take one call for every city, not each city's file of sessions.
test('site: Sports map: what is on in the other cities comes from one /v1 call, or their files when it refuses (#330)', async () => {
  const city = (id, name, center) => ({ id, name, timezone: 'America/Chicago', center, sports: ['volleyball'] });
  const index = { generatedAt: SCHEDULE.generatedAt, regions: [city('austin', 'Austin, TX', [30.27, -97.74]), city('dallas', 'Dallas, TX', [32.78, -96.8])] };
  const maps = { source: 'x', overview: { file: 'overview.pmtiles', bbox: [-98.7, 29.5, -96.1, 33.6], maxzoom: 8 }, maps: [...MAPS_AUSTIN.maps, { region: 'dallas', bbox: [-97.4, 32.6, -96.7, 33.05], maxzoom: 14 }] };
  const occurrences = Object.fromEntries(['austin', 'dallas'].map((id) => [id, { occurrences: [{ id: 'o', sport: 'volleyball', canceled: false, starts_at: `${TODAY}T18:00:00-05:00` }] }]));
  for (const up of [true, false]) {
    const asked = [];
    const setup = async (p) => {
      await p.addInitScript(() => localStorage.setItem('skelly.v1', 'on')); // as on skellyevents.com
      await p.route('**/v1/**', (route) => {
        const u = new URL(route.request().url()), json = (status, v) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(v) });
        if (u.pathname === '/v1/token') return json(200, { token: 'v1.tok', expiresAt: '2026-10-25T22:15:00.000Z' });
        if (u.pathname !== '/v1/cities' || !u.search) return json(503, { error: 'down' }); // the open city's own lists: their own tests
        asked.push(u.search);
        return up ? json(200, { generatedAt: CLOCK.toISOString(), total: 2, data: [{ id: 'austin', days: { [TODAY]: 2 } }, { id: 'dallas', days: { [TODAY]: 7 } }], next: null }) : json(429, { error: 'busy', retryAfter: 60 });
      });
    };
    await open({ index, regions: { austin: austinSched(), dallas: SCHEDULE }, occurrences, maps, url: '/?view=openplay&region=austin&layout=map', waitFor: '#map .pin.city', setup });
    const said = page.locator('#map .pin.city[data-city="dallas"] span');
    await said.waitFor({ state: 'attached' });
    assert.equal(await said.textContent(), up ? '7 open plays today' : '1 open play today');
    await page.waitForTimeout(300);
    assert.deepEqual(asked, ['?sport=volleyball'], 'once');
    assert.equal(dataCalls.filter((c) => /occurrences/.test(c)).length > 0, !up, 'a city\'s file only when /v1 refuses');
    assert.deepEqual(pageErrors, []);
    if (up) await context.close();
  }
});

// #330: on skellyevents.com a phone's Events list reads /v1: an index of the city, and the words of the
// events on screen. It says what it said from the published file, whatever is picked or searched for;
// and a return visit draws with no connection.
const MANY = { ...EVENTS, markets: [{ id: 'node/9', name: 'Lakeline Farmers Market', city: 'Austin', region: 'austin', lat: 30.47, lng: -97.79 }], events: Array.from({ length: 140 }, (_, i) => ({ ...EVENTS.events[0], id: `many-${i}`, region: 'austin', title: `Pop-up number ${String(i).padStart(3, '0')}`, sourceUrl: `https://x.test/${i}`, venue: `Hall ${i}, ${i + 1} Main St`, lat: 30.2 + i / 1000, lng: -97.7 - i / 1000, endDate: undefined, dates: undefined,
  startDate: `2026-10-${25 + (i % 3)}`, startTime: ['16:00', '19:30', undefined][i % 3], endTime: ['23:00', '22:00', undefined][i % 3], description: i % 4 ? 'matcha and vintage' : 'live music' })) };
/** A phone on the site: /v1 answers from `feed` (or refuses, `up: false`); `asked` gets each call. */
const phoneOnV1 = (feed, asked, net = { up: true }, cities = AUSTIN_INDEX.regions) => async (p) => {
  await p.setViewportSize({ width: 390, height: 844 });
  await p.addInitScript(() => localStorage.setItem('skelly.v1', 'on'));
  await p.route('**/v1/**', (route) => {
    const u = new URL(route.request().url()), json = (status, v) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(v) });
    asked.push(u.pathname.slice(4) + u.search);
    if (!net.up) return json(503, { error: 'temporarily unavailable' });
    if (u.pathname === '/v1/token') return json(200, { token: 'v1.tok', expiresAt: '2026-10-25T22:15:00.000Z' });
    if (u.pathname === '/v1/cities') return json(200, { generatedAt: feed.generatedAt, total: cities.length, data: cities, next: null });
    const mine = splitEvents(feed).files[u.searchParams.get('city')].events;
    if (u.pathname === '/v1/event-index') return json(200, { generatedAt: feed.generatedAt, data: eventIndex(mine).filter((r) => !u.searchParams.has('q') || searchIds(mine, u.searchParams.get('q')).has(r.id)), next: null });
    if (u.pathname === '/v1/places') return json(200, { generatedAt: feed.generatedAt, data: (splitEvents(feed).files.austin.markets ?? []).map((m) => ({ ...m, kind: 'market' })), next: null });
    const want = u.searchParams.get('ids').split(',');
    return want.length > 50 ? json(400, { error: 'ids' }) : json(200, { generatedAt: feed.generatedAt, data: mine.filter((e) => want.includes(e.id)), next: null });
  });
};
const eventFiles = () => dataCalls.filter((c) => /\/events\.json$/.test(c));
/** The list once no row on it waits for its words. */
const settledList = async () => {
  for (let i = 0; i < 12 && await page.locator('#events .hm-wait').count(); i++) { await page.locator('#events .hm-wait').last().scrollIntoViewIfNeeded().catch(() => {}); await page.waitForTimeout(150); }
  assert.equal(await page.locator('#events .hm-wait').count(), 0, 'every row has its words');
  // The tiles' › comes a moment after the tiles do: read once the list says the same thing twice.
  let said = null;
  for (let i = 0; i < 20; i++) { const now = await page.locator('#events').innerText(); if (now === said) return now; said = now; await page.waitForTimeout(150); }
  assert.fail('the list keeps changing');
};
test("site: a phone's Events list from /v1 says what it says from the published file, and reads only what is on screen (#330)", async () => {
  const VIEWS = ['', '&when=all', '&when=tomorrow&what=night,art', '&topic=music&when=all', '&free=1', '&event=many-139', '&when=all&what=markets', '&when=all&q=number%2000', '&when=all&q=nothing%20like%20it'];
  const said = { file: [], v1: [] }, asked = [];
  for (const from of ['file', 'v1']) for (const v of VIEWS) {
    const calls = [];
    await open({ events: MANY, split: true, url: `/?view=events&region=austin${v}`, waitFor: EV_WAIT, setup: from === 'v1' ? phoneOnV1(MANY, calls) : (p) => p.setViewportSize({ width: 390, height: 844 }) });
    if (v.includes('event=')) { await page.locator('#eventSheet .es-title').waitFor(); assert.equal(await page.locator('#eventSheet .es-title').textContent(), 'Pop-up number 139'); await page.locator('#eventSheet .es-x').click(); }
    if (from === 'v1') {
      if (!v) { await page.locator('#events .hm-row:not(.hm-wait)').first().waitFor(); assert.deepEqual([calls.length, calls[0], calls.slice(1, 3).sort()], [4, 'token', ['cities', 'event-index?city=austin']], calls.join(' ')); }
      assert.deepEqual(eventFiles(), [], `${v}: not the file`);
    }
    if (v.includes('markets')) await page.locator('#events').getByText('Lakeline Farmers Market').waitFor();
    said[from].push([v, await page.locator('#asof').textContent(), await settledList()]);
    asked.push(...calls);
    assert.deepEqual(pageErrors, []);
    await context.close();
  }
  assert.deepEqual(said.v1, said.file);
  assert.ok(said.v1[1][2].split('\n').length > 100, 'there was a list to compare');
});
test('site: a word search asks /v1 once typing pauses and reads no file; the list comes from the file when /v1 refuses (#330)', async () => {
  const asked = [];
  await open({ events: MANY, split: true, regions: { austin: austinSched() }, index: MAP_INDEX, maps: MAPS_AUSTIN, url: '/?view=events&region=austin&when=all', waitFor: '#events .hm-row:not(.hm-wait)', setup: phoneOnV1(MANY, asked) });
  assert.deepEqual(eventFiles(), []);
  await page.locator('#searchBtn').click();
  await page.locator('#search').fill('number 001');
  await page.waitForFunction(() => document.querySelectorAll('#events .hm-row').length === 1 && /001/.test(document.querySelector('#events .hm-row').textContent));
  assert.equal(await page.locator('#search').inputValue(), 'number 001');
  assert.match(await page.locator('.hm-narrow').textContent(), /^Results for “number 001”/);
  const searches = () => asked.filter((c) => c.includes('&q='));
  assert.deepEqual(searches(), ['event-index?city=austin&q=number%20001']);
  // While the next answer is on its way the last list stays, and the line says it's being looked for.
  let go; const held = new Promise((r) => { go = r; });
  await page.route('**/v1/event-index?*q=matcha*', async (route) => { await held; await route.fallback(); });
  await page.locator('#search').pressSequentially(' ', { delay: 10 });
  await page.locator('#search').fill('');
  await page.locator('#search').pressSequentially('matcha', { delay: 30 });
  await page.waitForFunction(() => /^Searching for “matcha”…/.test(document.querySelector('.hm-narrow')?.textContent ?? ''));
  assert.ok(await page.locator('#events .hm-row').count() > 1);
  go();
  await page.waitForFunction(() => /^Results for “matcha”/.test(document.querySelector('.hm-narrow')?.textContent ?? ''));
  assert.equal(searches().length, 2, searches().join(' '));
  assert.deepEqual([eventFiles(), pageErrors], [[], []]);
  await context.close();
  await open({ events: MANY, split: true, url: '/?view=events&region=austin', waitFor: '#events .hm-row:not(.hm-wait)', setup: phoneOnV1(MANY, asked, { up: false }) });
  assert.equal(eventFiles().length, 1);
  assert.equal(await page.locator('#events .hm-wait').count(), 0);
  assert.deepEqual(pageErrors, []);
});
/** The map once no pin in sight waits for its name: each pin that shows, as it reads. */
const settledPins = async () => {
  await page.locator('#map .pin[data-pin]:not([hidden])').first().waitFor();
  await page.waitForTimeout(600); // folding, then the names asked for
  await page.waitForFunction(() => ![...document.querySelectorAll('#map .pin[data-pin]:not([hidden])')].some((x) => x.querySelector('.pin-bar')));
  return (await page.locator('#map .pin[data-pin]:not([hidden])').evaluateAll((xs) => xs.map((x) => [x.dataset.pin, x.querySelector('b').textContent, x.querySelector('.more')?.textContent ?? '']))).sort((a, b) => (a[0] < b[0] ? -1 : 1));
};
// #330, next piece: the map too. Its pins are placed, counted and folded from the index, and named as they come into sight.
test("site: the Events map from /v1 says what it says from the published file, and asks only for the names in sight (#330)", async () => {
  // Ten places around town, many events at each, and one address listed twice a few steps apart.
  const feed = { ...MANY, events: MANY.events.map((e, i) => ({ ...e, venue: i === 139 ? "12 Main St" : `Hall ${i % 10}, ${i % 10 + 10} Main St`, lat: 30.2 + (i % 10) / 20 + (i === 139 ? -0.3496 : 0), lng: -97.9 + (i % 10) / 25 + (i === 139 ? -0.28 : 0) })) };
  for (const width of [390, 1280]) {
    const said = {};
    for (const from of ['file', 'v1']) {
      const calls = [];
      const size = (p) => p.setViewportSize({ width, height: 844 });
      const v1 = phoneOnV1(feed, calls, undefined, MAP_INDEX.regions);
      await open({ events: feed, split: true, regions: { austin: austinSched() }, index: MAP_INDEX, maps: MAPS_AUSTIN, url: `/?view=events&region=austin&when=all${width < 1000 ? '&layout=map' : ''}`, waitFor: '#map .pin[data-pin]', setup: async (p) => { if (from === 'v1') await v1(p); await size(p); } });
      const pins = await settledPins();
      const names = () => new Set(calls.filter((c) => c.startsWith('events?')).flatMap((c) => new URLSearchParams(c.split('?')[1]).get('ids').split(','))).size;
      if (from === 'v1') {
        assert.deepEqual(eventFiles(), [], `${width}: not the file`);
        assert.ok(names() > 0 && names() < 80, `${width}: ${names()} of 140 events' words asked for`);
      }
      // A pin keeps its place under the finger while names arrive, and its sheet lists all that's there.
      const pin = page.locator(`#map .pin[data-pin="${pins[0][0]}"]`);
      await pin.focus();
      await page.evaluate((id) => document.querySelector(`#map .pin[data-pin="${id}"]`).click(), pins[0][0]);
      if (await page.locator('#placeSheet').isHidden()) await page.evaluate((id) => document.querySelector(`#map .pin[data-pin="${id}"]`).click(), pins[0][0]); // a folded pin zooms in first
      await page.locator('#placeSheet .map-cards').waitFor();
      const sheet = await page.locator('#placeSheet').innerText();
      assert.ok(sheet.split('Pop-up number').length > 10, sheet);
      // The rows under the map (phone).
      let list = '';
      if (width < 1000) {
        for (let i = 0; i < 12 && await page.locator('#mapPanel .pr-bar').count(); i++) { await page.locator('#mapPanel .pr-bar').last().scrollIntoViewIfNeeded().catch(() => {}); await page.waitForTimeout(150); }
        list = await page.locator('#mapPanel').innerText();
      }
      said[from] = [pins, sheet, list, await page.locator('#asof').textContent()];
      assert.ok(!/undefined/.test(JSON.stringify(said[from])));
      assert.deepEqual(eventFiles().length, from === 'v1' ? 0 : 1);
      assert.deepEqual(pageErrors, []);
      await context.close();
    }
    assert.deepEqual(said.v1, said.file, `${width} wide`);
  }
  // Names that don't come from /v1 come from the file, without losing the pins.
  const net = { up: true }, calls = [];
  await open({ events: feed, split: true, regions: { austin: austinSched() }, index: MAP_INDEX, maps: MAPS_AUSTIN, url: '/?view=events&region=austin&when=all', waitFor: '#events .hm-row:not(.hm-wait)', setup: phoneOnV1(feed, calls, net, MAP_INDEX.regions) });
  net.up = false;
  await page.locator('#mapFab button').click();
  await settledPins();
  assert.deepEqual(pageErrors, []);
});
test('site: a return visit draws the list from the device while /v1 and the files are out of reach (#330)', async () => {
  const asked = [], net = { up: true };
  await open({ events: MANY, split: true, url: '/?view=events&region=austin', waitFor: '#events .hm-row:not(.hm-wait)', setup: phoneOnV1(MANY, asked, net) });
  const before = await rowTitles();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('skelly.events') ?? '{"events":[]}').events.length > 0);
  net.up = false;
  await page.route('**/events.json', (route) => route.abort());
  await page.reload();
  await page.locator('#events .hm-row:not(.hm-wait)').first().waitFor();
  await page.waitForTimeout(500);
  assert.deepEqual(await rowTitles(), before);
  assert.deepEqual(pageErrors, []);
});

// #330: on skellyevents.com everything Sports shows comes from /v1, asked for when Sports opens: the
// open sport's week, the city's places and sources, its court calendars and its leagues and
// tournaments. It says what the published files say.
test('site: Sports reads everything it shows from /v1 once it opens, and says what it says from the files (#330)', async () => {
  const INDEX = { regions: [AUSTIN_INDEX.regions[0], { id: 'dallas', name: 'Dallas, TX', stateName: 'Texas', timezone: 'America/Chicago', center: [32.78, -96.8], sports: ['volleyball'] }] };
  const asked = [], net = { up: true };
  const parts = Object.fromEntries(scheduleParts([{ ...SCHEDULE, region: { id: 'austin' }, venues: [] }], { regions: [] }).map((r) => [r.part, r.data])), ONE_TIME = ['places?city=austin', 'sources?city=austin'];
  const week = (city, sport) => `sessions?city=${city}&sport=${sport}&from=2026-10-25&to=2026-10-31`;
  const onV1 = async (p) => {
    await p.addInitScript(() => localStorage.setItem('skelly.v1', 'on'));
    await p.route('**/v1/**', (route) => {
      const u = new URL(route.request().url()), what = u.pathname.replace('/v1/', ''), city = u.searchParams.get('city');
      const json = (status, v) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(v) });
      if (what === 'token') return json(200, { token: 'v1.tok', expiresAt: '2026-10-25T22:15:00.000Z' });
      if (/event/.test(what)) return json(503, { error: 'down' }); // Events: its own tests
      if (what === 'cities' && net.up && !u.search) return json(200, { generatedAt: SCHEDULE.generatedAt, total: 2, data: INDEX.regions, next: null });
      asked.push(what + u.search);
      if (!net.up) return json(503, { error: 'down' });
      const list = (rows, more = {}) => { const at = Number((u.searchParams.get('cursor') ?? 'o0').slice(1)), next = at + 5 < rows.length ? `o${at + 5}` : null; return json(200, { generatedAt: SCHEDULE.generatedAt, ...more, total: rows.length, data: rows.slice(at, at + 5), next }); }; // pages of 5
      if (what === 'sessions') return list(toOccurrences(SESSIONS, { now: CLOCK }).filter((o) => o.sport === u.searchParams.get('sport') && occurrenceDate(o) <= u.searchParams.get('to')));
      if (what === 'places') return list(placeRows(parts), { courtsNote: SCHEDULE.publicCourts.note });
      if (what === 'sources') return list(sourceRows(parts));
      if (what === 'courts') return json(200, { generatedAt: COURTS.fetchedAt, errors: [], data: COURTS.venues.filter((v) => v.region === city), next: null });
      return json(200, { generatedAt: PROGRAMS.generatedAt, errors: [{ id: 'y', name: 'y' }], data: PROGRAMS.programs.filter((x) => x.region === city || !x.region), next: null });
    });
  };
  const lists = () => dataCalls.filter((c) => /\/(courts|programs|schedule)\.json$/.test(c)), firstPages = () => asked.filter((a) => !/cursor/.test(a)).sort();
  const screens = { booking: '#cal .g-meet', leagues: '#programs .prog', tournaments: '#programs .prog', 'openplay&sport=ice_skating': '#list .sx-row', openplay: '#list .heads-up' };
  const said = { file: {}, v1: {} };
  for (const from of ['file', 'v1']) for (const [view, ready] of Object.entries(screens)) {
    asked.length = 0;
    await open({ programs: PROGRAMS, index: INDEX, regions: { austin: SCHEDULE, dallas: SCHEDULE }, url: `/?view=${view}&region=austin`, waitFor: ready, setup: from === 'v1' ? onV1 : null });
    await page.waitForTimeout(200);
    if (from === 'v1') assert.deepEqual([firstPages(), lists()], [['courts?city=austin', ...ONE_TIME, 'programs?city=austin', week('austin', /ice/.test(view) ? 'ice_skating' : 'volleyball')].sort(), []], view);
    said[from][view] = await page.locator('main').innerText();
    assert.deepEqual(pageErrors, []);
    if (from === 'file' || view !== 'openplay') await context.close();
  }
  assert.deepEqual(said.v1, said.file);
  assert.ok(asked.some((a) => /^sessions.*cursor=o5$/.test(a)), 'a list of more than one page was compared');
  // Subscribing is /v1's calendar too; on a copy without /v1 it is the file.
  assert.equal(await page.locator('#subscribe a').first().getAttribute('href'), `${origin.replace('http:', 'webcal:')}/v1/calendar/austin/volleyball.ics`);
  // Another sport is its own week, and nothing else again; going back asks nothing.
  asked.length = 0;
  await page.locator('#sportsOpts [data-sport="ice_skating"]').click();
  await page.locator('#list .sx-title', { hasText: 'Adult Skate' }).waitFor();
  await page.locator('#sportsOpts [data-sport="volleyball"]').click();
  await page.locator('#list .sx-title', { hasText: 'Evening Indoor Open Gym' }).waitFor();
  assert.deepEqual(firstPages(), [week('austin', 'ice_skating')]);
  // Another city is asked for its own; Austin's leagues don't stay.
  await page.locator('#calendarModes [data-view="leagues"]').click();
  asked.length = 0;
  await pickCity('dallas');
  await page.waitForFunction(() => document.querySelector('#programs')?.innerText.includes('Dallas League'));
  assert.deepEqual([firstPages(), await progTitles()], [['courts?city=dallas', 'places?city=dallas', 'programs?city=dallas', week('dallas', 'volleyball'), 'sources?city=dallas'], ['Dallas League']]);
  await context.close();
  // /v1 refuses: the files. Events alone asks for neither.
  net.up = false;
  await open({ programs: PROGRAMS, index: INDEX, regions: { austin: SCHEDULE, dallas: SCHEDULE }, url: '/?view=leagues&region=austin', waitFor: '#programs .prog', setup: onV1 });
  await page.waitForTimeout(200);
  assert.deepEqual([lists().sort(), await page.locator('main').innerText()], [['/data/courts.json', '/data/programs.json', '/data/regions/austin/schedule.json'], said.file.leagues]);
  await context.close();
  asked.length = 0;
  await open({ events: EVENTS, programs: PROGRAMS, index: INDEX, regions: { austin: SCHEDULE, dallas: SCHEDULE }, url: '/?view=events&region=austin', waitFor: EV_WAIT, setup: onV1 });
  await page.waitForTimeout(1500);
  assert.deepEqual([asked, lists()], [['cities'], []], 'nor does it once the rest has loaded');
  asked.length = 0;
  await goTab('sports');
  await page.locator('#list .heads-up').waitFor();
  assert.deepEqual(firstPages(), ['courts?city=austin', ...ONE_TIME, 'programs?city=austin', week('austin', 'volleyball')].sort());
  assert.deepEqual(pageErrors, []);
});

// #258: a visitor downloads one city's events, not every city's (on a first visit, the city it
// opens on); the map still counts the other cities; a city without its own file yet
// falls back to the whole feed.
test('site: one city\'s events are loaded, on a first visit too (#258, #330)', async () => {
  const feed = { ...EVENTS, events: [...EVENTS.events, { ...EVENTS.events[0], id: 'dal-1', region: 'dallas', title: 'Dallas Thing' }] };
  const INDEX2 = { generatedAt: SCHEDULE.generatedAt, regions: [{ id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago', center: [30.27, -97.74], sports: ['volleyball'] }, { id: 'dallas', name: 'Dallas, TX', timezone: 'America/Chicago', center: [32.78, -96.8], sports: ['volleyball'] }] };
  await open({ events: feed, index: INDEX2, regions: { austin: SCHEDULE, dallas: SCHEDULE }, url: '/?view=events&region=austin', waitFor: EV_WAIT, split: true });
  assert.ok(dataCalls.includes('/data/regions/austin/events.json'), dataCalls.join(', '));
  assert.ok(!dataCalls.includes('/data/events.json'), 'not the whole feed');
  assert.ok((await rowTitles()).length + (await tileTitles()).length > 0);
  assert.ok(!(await rowTitles()).includes('Dallas Thing'));
  // Switching city loads that city's file.
  await pickCity('dallas');
  await page.locator('#events .hm-row, #events .hm-tile').filter({ hasText: 'Dallas Thing' }).first().waitFor();
  assert.ok(dataCalls.includes('/data/regions/dallas/events.json'));
  assert.ok(!dataCalls.includes('/data/events.json'));
  assert.deepEqual(pageErrors, []);
  // A first visit, with no city linked or saved: the first one's events; from /v1 where the site has it.
  await context.close();
  await open({ events: feed, index: INDEX2, regions: { austin: SCHEDULE, dallas: SCHEDULE }, url: '/?view=events', waitFor: EV_WAIT, split: true });
  assert.deepEqual(eventFiles(), ['/data/regions/austin/events.json']);
  await context.close();
  const asked = [];
  await open({ events: feed, index: INDEX2, regions: { austin: SCHEDULE, dallas: SCHEDULE }, url: '/?view=events', waitFor: '#events .hm-row:not(.hm-wait), #events .hm-tile:not(.hm-wait)', split: true, setup: phoneOnV1(feed, asked, undefined, INDEX2.regions) });
  assert.deepEqual([eventFiles(), dataCalls.filter((c) => /index/.test(c)), asked.slice(0, 3), pageErrors], [[], [], ['token', 'cities', 'event-index?city=austin'], []]);
  // The cities stay on the device for a day: the next visit doesn't ask.
  asked.length = 0;
  await page.reload();
  await page.locator('#events .hm-row:not(.hm-wait), #events .hm-tile:not(.hm-wait)').first().waitFor();
  await pickCity('dallas');
  await page.locator('#events .hm-row, #events .hm-tile').filter({ hasText: 'Dallas Thing' }).first().waitFor();
  assert.deepEqual([asked.filter((a) => a === 'cities'), dataCalls.filter((c) => /index/.test(c))], [[], []]);
  // Not split (an older deploy): the whole feed, as before.
  await context.close();
  await open({ events: feed, index: INDEX2, regions: { austin: SCHEDULE, dallas: SCHEDULE }, url: '/?view=events&region=austin', waitFor: EV_WAIT });
  assert.ok(dataCalls.includes('/data/events.json'));
  assert.ok(!(await rowTitles()).includes('Dallas Thing'));
});

// #258: a return visit with no connection still draws Events from the service worker's copies,
// and a return visit doesn't wait on the network for the page or the data.
test('site: offline on a return visit, Events still draws from the service worker\'s copies (#258)', async () => {
  // The worker's own requests skip Playwright's routing, so this test serves its data as files
  // (paths every other test answers itself), and removes them after.
  const { mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const dist = repoPath('dist/data');
  const files = { 'events.json': EVENTS, 'index.json': MAP_INDEX, 'regions/austin/schedule.json': MAP_SCHED };
  for (const [f, v] of Object.entries(files)) { mkdirSync(join(dist, f, '..'), { recursive: true }); writeFileSync(join(dist, f), JSON.stringify(v)); }
  try {
    context = await browser.newContext({ timezoneId: 'America/Chicago', locale: 'en-US' });
    page = await context.newPage();
    pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await page.clock.setFixedTime(CLOCK);
    await context.route(/^(?!http:\/\/(127\.0\.0\.1|localhost))/, (route) => route.abort()); // nothing leaves the machine
    await page.goto(`${origin}/?view=events`);
    await page.locator(EV_WAIT).first().waitFor({ state: 'attached' });
    await page.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout: 15000, polling: 250 });
    await page.reload(); // this load goes through the worker and leaves its copies
    await page.locator('#events .hm-row, #events .hm-tile').first().waitFor({ state: 'attached' });
    await context.setOffline(true);
    await page.reload();
    await page.locator('#events .hm-row, #events .hm-tile').first().waitFor({ state: 'attached', timeout: 15000 });
    assert.deepEqual(pageErrors, []);
  } finally {
    for (const f of Object.keys(files)) rmSync(join(dist, f), { force: true });
  }
});

// Nov 29: "Use my location" read one position when tapped and kept it for a day, so "Using your
// location · Near …" went on naming where the phone had been. It now follows the phone while on.
test('site: "Use my location" follows the phone: Near <town> and the city change as it moves; off stays off', async () => {
  const cfg = (id) => JSON.parse(readFileSync(new URL(`../config/regions/${id}/region.json`, import.meta.url), 'utf8'));
  const reg = (id, name) => ({ id, name, timezone: 'America/Chicago', center: cfg(id).center, towns: cfg(id).towns, sports: ['volleyball'] });
  const INDEX2 = { generatedAt: SCHEDULE.generatedAt, regions: [reg('austin', 'Austin, TX'), reg('dallas', 'Dallas–Fort Worth, TX')] };
  const place = () => page.locator('#placeBtn').textContent();
  const DOWNTOWN = { latitude: 30.2672, longitude: -97.7431 }, DELL_DIAMOND = { latitude: 30.5273, longitude: -97.6309 }, DALLAS = { latitude: 32.7755, longitude: -96.8089 };
  await open({ index: INDEX2, regions: { austin: SCHEDULE, dallas: SCHEDULE }, geolocation: DOWNTOWN, url: '/?view=openplay&region=austin' });
  await locate();
  await page.waitForFunction(() => /Near Austin/.test(document.getElementById('placeBtn').textContent));
  assert.equal(await page.locator('#nearest').getAttribute('aria-pressed'), 'true');
  // Drive to Round Rock: the town follows (a move redraws within ~10 s).
  await context.setGeolocation(DELL_DIAMOND);
  await page.waitForFunction(() => /Near Round Rock/.test(document.getElementById('placeBtn').textContent), null, { timeout: 20000 });
  // On to Dallas: the city switches at once.
  await context.setGeolocation(DALLAS);
  await page.waitForFunction(() => /region=dallas/.test(location.search) && /Near Dallas/.test(document.getElementById('placeBtn').textContent), null, { timeout: 20000 });
  // Tap to stop: off, and moving no longer changes anything.
  await locate();
  assert.equal(await page.locator('#nearest').getAttribute('aria-pressed'), 'false');
  await context.setGeolocation(DOWNTOWN);
  await page.waitForTimeout(1500);
  assert.match(page.url(), /region=dallas/);
  assert.doesNotMatch(await place(), /Near Austin|Near Round Rock/);
  // Off stays off on the next visit.
  await page.reload();
  await page.locator('#placeBtn').waitFor();
  await page.waitForTimeout(1000);
  assert.notEqual(await page.locator('#nearest').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(pageErrors, []);
});

test('site: left on, "Use my location" resumes on the next visit only where the browser already allows it', async () => {
  const at = { latitude: 30.2672, longitude: -97.7431 };
  await open({ geolocation: at });
  await locate();
  await page.waitForFunction(() => document.getElementById('nearest').getAttribute('aria-pressed') === 'true');
  await page.reload();
  await page.waitForFunction(() => document.getElementById('nearest').getAttribute('aria-pressed') === 'true', null, { timeout: 15000 });
  // The permission taken away (settings): the next visit is off, and nothing asks.
  await context.clearPermissions();
  await page.reload();
  await page.locator('#placeBtn').waitFor();
  await page.waitForTimeout(1500);
  assert.notEqual(await page.locator('#nearest').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(pageErrors, []);
});

test('site: one way around (#280): Sports sits beside the map on a computer like Events; the On now row has ‹ › and a wheel', async () => {
  // Eight things on now, more than fit beside the map.
  const many = { ...EVENTS, events: Array.from({ length: 8 }, (_, i) => ({ ...EVENTS.events[2], startTime: '12:00', endTime: '20:00', id: `evt-now-${i}`, title: `Pop-up ${i + 1}`, lat: 30.24 + i / 100 })) };
  await open({ events: many, maps: MAPS_AUSTIN, index: AUSTIN_ONLY, regions: { austin: austinSched() }, url: '/?view=events', waitFor: EV_WAIT });
  await page.waitForFunction(() => document.body.classList.contains('split'));
  const rail = page.locator('#events .hm-rail');
  const next = page.locator('#events .rail-arr.next'), prev = page.locator('#events .rail-arr.prev');
  await next.waitFor(); // the arrows show once the row has measured itself, just after it is drawn
  assert.equal(await prev.isVisible(), false, 'nothing to go back to at the start');
  await next.click();
  await page.waitForFunction(() => document.querySelector('#events .hm-rail').scrollLeft > 100);
  await prev.waitFor();
  // A vertical wheel over the row moves it sideways.
  const before = await rail.evaluate((el) => el.scrollLeft);
  await rail.hover();
  await page.mouse.wheel(0, 200);
  await page.waitForFunction((b) => document.querySelector('#events .hm-rail').scrollLeft !== b, before);
  // Sports: the same split, the list on the left and the map on the right.
  await goTab('sports');
  await page.locator('#list .sx-row').first().waitFor({ state: 'attached' });
  assert.equal(await page.evaluate(() => document.body.classList.contains('split')), true);
  assert.equal(await page.locator('#mapCard').isVisible(), true);
  const [list, map] = await Promise.all([page.locator('#sessionsPanel').boundingBox(), page.locator('#mapCard').boundingBox()]);
  assert.ok(list.x + list.width <= map.x, 'the list is left of the map');
  assert.deepEqual(pageErrors, []);
});

test('site: Sports\' When (#280, #350): a 📅 range lists each day in turn; the map pins all of them', async () => {
  // Wed Oct 28: the weekend is Sat 31 and Sun Nov 1.
  const at = (id, date, venueId) => ({ ...SESSIONS[1], id, title: `Sand ${id}`, date, venueId, start: '10:00', end: '12:00' });
  const sched = austinSched();
  sched.venues = [{ id: 'a', name: 'Court A', city: 'Austin', lat: 30.3, lng: -97.7 }, { id: 'b', name: 'Court B', city: 'Austin', lat: 30.35, lng: -97.75 }];
  sched.sessions = [at('wed', '2026-10-28', 'a'), at('sat', '2026-10-31', 'a'), at('sun', '2026-11-01', 'b'), { ...at('sun2', '2026-11-01', 'a'), start: '18:00', end: '20:00' }];
  await open({ index: AUSTIN_ONLY, regions: { austin: sched }, maps: MAPS_AUSTIN, url: '/?view=openplay', clock: new Date('2026-10-28T17:00:00Z') });
  assert.deepEqual(await page.locator('#spWhen .hm-chip').allTextContents(), ['Pick a day', 'Filters']);
  await pickWhen('#spWhen', '2026-10-31..2026-11-01');
  assert.match(await page.locator('#dayTitle').textContent(), /^Saturday, Oct 31/);
  assert.match(await page.locator('#moreDays .day-more h2').textContent(), /^Sunday, Nov 1/);
  assert.deepEqual(await titles(), ['Sand sat']);
  assert.deepEqual(await page.locator('#moreDays .list .sx-row .sx-title').allTextContents(), ['Sand sun', 'Sand sun2']);
  assert.equal(new URL(page.url()).searchParams.get('day'), '2026-10-31..2026-11-01');
  // Filters counts every day listed (only Saturday's until Dec 19).
  await page.locator('#spFiltersBtn').click();
  assert.equal(await page.locator('#spFiltersSheet .go-btn').textContent(), 'Show 3 sessions');
  assert.deepEqual(await page.locator('#tabs .tab .n').allTextContents(), ['3', '', '3', '']); // all, indoor, sand, grass
  await page.locator('#spFiltersSheet .go-btn').click();
  await page.locator('#map .pin').first().waitFor({ state: 'attached' });
  assert.equal(await page.locator('#map .pin').count(), 2, 'both days\' places');
  // Court A is open on both: its pin has both days' sessions, each with its day (only Saturday's until Dec 19).
  await page.locator('#map .pin[data-pin="a"]').click();
  assert.deepEqual(await page.locator('#placeSheet .pop-item').evaluateAll((els) => els.map((e) => [e.querySelector('.pop-t small').textContent, e.querySelector('.pop-w').textContent])), [['Sat, Oct 31', 'Sand sat$10'], ['Sun, Nov 1', 'Sand sun2$10']]);
  await page.locator('#placeSheet .ps-x').click();
  await goTab('map');
  assert.equal(await page.locator('#mapTitle').textContent(), 'Open play · Sat, Oct 31 – Sun, Nov 1');
  assert.match(await page.locator('#mapPanel .map-hint').textContent(), /^2 places with volleyball from Sat, Oct 31 to Sun, Nov 1\. Tap one for its days and sign-ups\.$/);
  await goTab('sports');
  // Back to one day: Sunday's list steps aside.
  await pickDay(0);
  assert.equal(await page.locator('#moreDays .day-more').count(), 0);
  assert.deepEqual(await titles(), ['Sand wed']);
  assert.deepEqual(pageErrors, []);
});

test('site: with 📍 on, the blue dot is on the map and in sight: phone Map, Events map and beside the list on a computer', async () => {
  for (const [vp, url] of [[{ width: 390, height: 844 }, '/?view=openplay&layout=map'], [{ width: 390, height: 844 }, '/?view=events&layout=map'], [{ width: 1280, height: 800 }, '/?view=openplay'], [{ width: 1280, height: 800 }, '/?view=events']]) {
    await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, maps: MAPS_AUSTIN, events: EVENTS_MAP, url, waitFor: '#tabBar .tb, #topNav .tb', geolocation: { latitude: 30.27, longitude: -97.75 } });
    await page.setViewportSize(vp);
    await locate();
    const dot = page.locator('#map .you');
    await dot.waitFor();
    const [d, m] = await Promise.all([dot.boundingBox(), page.locator('#map').boundingBox()]);
    assert.ok(d.x >= m.x && d.x + d.width <= m.x + m.width && d.y >= m.y && d.y + d.height <= m.y + m.height, `${url} at ${vp.width}px: the dot is inside the map`);
    assert.equal(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.you, .maplibregl-marker') != null, { x: d.x + d.width / 2, y: d.y + d.height / 2 }), true, `${url} at ${vp.width}px: nothing covers it`);
  }
  assert.deepEqual(pageErrors, []);
});

test('site: 📍 on the map turns location on and shows the dot; outside the city it says so (Dec 2)', async () => {
  await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, maps: MAPS_AUSTIN, events: EVENTS_MAP, url: '/?view=events&layout=map', waitFor: '#map .pin', geolocation: { latitude: 30.27, longitude: -97.75 } });
  await page.setViewportSize({ width: 390, height: 844 });
  const btn = page.locator('#mapLocate .map-locate');
  assert.equal(await btn.getAttribute('aria-pressed'), 'false', 'location off: the button offers it');
  assert.equal(await page.locator('#map .you').count(), 0);
  await btn.click();
  await page.locator('#map .you').waitFor();
  assert.equal(await btn.getAttribute('aria-pressed'), 'true');
  await page.locator('#mapNear .mn-you').waitFor();
  // Far from the city: the map says so rather than leaving the dot off its edge.
  await context.setGeolocation({ latitude: 40.71, longitude: -74.0 });
  await open({ index: AUSTIN_ONLY, regions: { austin: austinSched() }, maps: MAPS_AUSTIN, events: EVENTS_MAP, url: '/?view=events&layout=map', waitFor: '#map .pin', geolocation: { latitude: 40.71, longitude: -74.0 } });
  await page.locator('#mapLocate .map-locate').click();
  assert.equal(await page.locator('#mapLocate .map-outside').textContent(), "You're outside the Austin map");
  assert.deepEqual(pageErrors, []);
});

test('site: the map\'s switch offers Events and every sport here, picked on the map itself (Dec 2)', async () => {
  const index = { generatedAt: SCHEDULE.generatedAt, regions: [{ id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago', center: [30.27, -97.74], sports: ['volleyball', 'pickleball'] }] };
  const sched = structuredClone(PICKLE_SCHEDULE); sched.region = { id: 'austin', name: 'Austin, TX', timezone: 'America/Chicago' };
  await open({ index, regions: { austin: sched }, maps: MAPS_AUSTIN, events: EVENTS_MAP, url: '/?view=openplay&layout=map', waitFor: '#mapSwitch .map-switch' });
  await page.setViewportSize({ width: 390, height: 844 });
  const sw = page.locator('#mapSwitch .map-switch button');
  assert.deepEqual(await sw.allTextContents(), ['Events', 'Volleyball', 'Pickleball', 'Ice skating']);
  // They scroll sideways rather than run under + −.
  const [last, zoom] = await Promise.all([page.locator('#mapSwitch .map-switch').boundingBox(), page.locator('.maplibregl-ctrl-top-right').boundingBox()]);
  assert.ok(!zoom || last.x + last.width <= zoom.x, 'the switch stops short of the zoom buttons');
  await page.locator('#mapSwitch [data-mapsw="pickleball"]').click();
  await page.waitForFunction(() => new URL(location.href).searchParams.get('sport') === 'pickleball');
  assert.equal(await page.locator('#mapSwitch [data-mapsw="pickleball"]').getAttribute('aria-pressed'), 'true');
  assert.equal(new URL(page.url()).searchParams.get('layout'), 'map', 'still on the map');
  assert.equal(await tabOn(), 'sports');
  await page.locator('#mapSwitch [data-mapsw="events"]').click();
  assert.equal(new URL(page.url()).searchParams.get('view'), 'events');
  // The Sports tab follows the sport picked on the map.
  await page.locator('#mapSwitch [data-mapsw="pickleball"]').click();
  await goTab('sports');
  assert.equal(await page.locator('#sportsOpts [data-sport="pickleball"]').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(pageErrors, []);
});
