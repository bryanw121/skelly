// The page's entry: makes each part, tells it about the others, and loads the data. What a part says or
// does is in its own file; this one only connects them. It is type-checked (npm run typecheck), so a
// part moved or renamed while something here still uses it fails before it ships.
//
// The data is rebuilt by the scrape (every 30 minutes by day, hourly overnight): web/sports-data.ts (the
// cities, schedules, courts, sign-ups) and web/events-data.ts say which files. A visitor loads one city.
import { createBooking } from './booking.ts';
import { createCalSheet, IOS } from './cal-sheet.ts';
import { createCityClock } from './city-clock.ts';
import { agoText, clockTime, watchClock } from './clock.ts';
import { createCourtTimeline } from './components/CourtTimeline.tsx';
import { drawFooter } from './components/Sheets.tsx';
import { addDays, DAYS, dowOf, fmtDate } from './dates.ts';
import { createDayList } from './day-list.ts';
import { createDaySessions } from './day-sessions.ts';
import { createDistance } from './distance.ts';
import { createEventsData } from './events-data.ts';
import { createEventsPanel } from './events-panel.ts';
import { createHome, type Home } from './events-tab.tsx';
import { eventCity, eventsForRegion } from './events-ui.js';
import { initFooterForms } from './footer-forms.ts';
import { createHeadFold } from './head-fold.tsx';
import { createLocation, notePickedByHand } from './location.ts';
import { createMapTab } from './map-tab.ts';
import { createOpenCity } from './open-city.ts';
import { createPage } from './page.ts';
import { dataBase, pagesBase } from './pages.js';
import { $ } from './parts.ts';
import { createProgramList } from './program-list.ts';
import { createPrograms } from './programs.ts';
import { createSearch } from './search-box.ts';
import { closeSheets, initSheets, openSheet } from './sheets.ts';
import { createShell } from './shell.ts';
import { sportDays } from './sport-days.js';
import { createImport } from './retry.ts';
import { createSportsChart } from './sports-chart.ts';
import { createSportsData, getJson } from './sports-data.ts';
import { createSportsMeta } from './sports-meta.ts';
import { createSportsOptions } from './sports-options.ts';
import { createSportsPanels } from './sports-panels.ts';
import { createSportsPicks } from './sports-picks.ts';
import { createSportsWhen } from './sports-when.tsx';
import { SPORTS, tabsOf } from './sports.ts';
import { fmtT } from './times.ts';
import { initUsageTaps } from './usage-taps.ts';
import { createUsageView } from './usage-view.ts';
import { siteV1 } from './v1.ts';
import { createViewState, PROGRAM_VIEWS } from './view-state.ts';
import { windowLabel } from './when.js';

// ---------- the data, the clock, and what is open ----------
const PAGES = await pagesBase(); // '' next to the page, or the GitHub Pages address that answers (web/pages.js)
const DATA = `${dataBase(PAGES)}data/`;
const kept = (() => { try { return localStorage; } catch { return null; } })(); // null: storage off
const data = createSportsData({ base: DATA, maps: `${PAGES}maps/`, getJson, v1: siteV1, store: kept });
const countsCode = createImport(() => import('./city-counts.ts'));
const placeCode = createImport(() => import('./location-on-open.ts'));
const eventsData = createEventsData({ base: DATA, getJson, loaded: () => { if (state.section === 'events') render(); },
  cityCounts: async (today) => { const { loadCityCounts } = await countsCode(); return loadCityCounts({ v1: siteV1(), file: () => getJson(`${DATA}events-summary.json`), today }); },
  v1: siteV1, store: kept,
  query: () => (state.evTopic ? '' : state.evQ.trim()) });
const clock = createCityClock();
const { tz, today, week } = clock;
watchClock(clock.live, () => { clock.set(); render(); }); // lists drop what has ended as time passes (web/clock.ts)
const at = (iso: string) => clockTime(iso, tz()), ago = (iso: string) => agoText(iso, tz());

const view = createViewState({ search: location.search, storage: () => localStorage, week: week(), entry: history.state }), { state, link, save } = view;
const syncUrl = () => view.syncUrl({ week: week(), today: today(), oneCity: data.regions().length <= 1, here: !!here, openEvent: home?.openId() ?? null, mapMayOpen: mapTab.ready() || !data.maps?.maps.length }); // none: maps.json not in yet, or it failed; keep a link's map (Dec 7)
/** A choice that moves the map's places: forget the one picked, keep the choice, draw. */
const changed = () => { state.place = null; save(); render(); };

/** The city on screen: the open one; before the cities are here, the saved or linked one; without a list of cities, the one the events are from. Null: not known yet. */
const cityId = () => data.region?.id ?? state.region ?? (data.maps && eventsData.feed ? eventCity(eventsData.feed) : null);
/** Its events, or null until the feed and the city are known. */
const regionEvents = () => { const city = cityId(); return eventsData.feed && city ? eventsForRegion(eventsData.feed, city) : null; };

// ---------- where the viewer is (📍, only after they tap it; web/location.ts) ----------
let here: { lat: number; lng: number } | null = null;
let pickedCity = false; // once someone picks a city, a late "nearest city" answer never overrides it
const { milesTo, milesToCoords, placeMiles } = createDistance({
  here: () => here,
  venue: (id) => data.schedule?.venues?.find((x) => x.id === id) ?? (id.startsWith('court:') ? booking.courtById(id) : null),
});

// ---------- Sports ----------
const picks = createSportsPicks({ st: state, save, render: () => render(), closeSheets });
const cal = createCalSheet({
  today, fmtDate, fmtT,
  pickedDay: () => { const w = home?.when() ?? 'today'; return /^\d/.test(w) ? w : w === 'tomorrow' ? addDays(today(), 1) : today(); },
});
const sessions = createDaySessions({
  st: state, schedule: () => data.schedule, cityName: () => data.region?.name.split(',')[0] ?? '', week, now: clock.now, tz, win: view.win, query: view.query,
  milesTo, calendar: cal.open, save: (x, day) => home?.toggleSession(x, day), isSaved: (key) => !!home?.isSessionSaved(key),
});
const sportsWhen = createSportsWhen({ st: state, today: () => picks.day(0), week, count: (iso) => (state.view === 'booking' ? 0 : sessions.on(iso).length), changed,
  dayName: (iso) => fmtDate(iso), timeOn: () => !!state.win,
  level: () => ({ off: !SPORTS[state.sport].by || !!(SPORTS[state.sport].filter && state.view === 'booking'), on: state.tab !== 'all' && !!tabsOf(state.sport)[state.tab] }) });
const programs = createPrograms({ st: state, feed: () => data.programs, region: () => data.region, today, ago });
const programList = createProgramList({ programs, st: state, data, pickHost: picks.host, hostGone: () => { syncUrl(); save(); }, ago, clock: at });
const dayList = createDayList({ sessions, today, days: () => sportDays(state, week()), more: sportsWhen.moreDays, headsUp: () => (state.view === 'openplay' ? programs.headsUp() : null), act: { tomorrow: () => picks.day(1), view: picks.headsUp } });
const booking = createBooking({ st: state, schedule: () => data.schedule, courts: () => data.courts, region: () => data.region, today, day: () => week()[state.di], near: () => !!here, milesTo, placeOf: sessions.placeOf });
const options = createSportsOptions({ st: state, schedule: () => data.schedule, region: () => data.region, today, days: () => sportDays(state, week()), sessions });
const panels = createSportsPanels({ st: state, booking, options, picks });
const timeline = createCourtTimeline({ card: $('glance'), cal: $('cal'), title: $('calTitle'), key: document.querySelector('#glance .key')!, note: $('calNote'), errors: $('calErrors') });
const chart = createSportsChart({ st: state, week, now: clock.now, sessions, booking, data, milesTo, draw: timeline.render });
const meta = createSportsMeta({ st: state, data, booking, tz, programs: programList });

// ---------- Events, the map, and the frame around them ----------
let home: Home | null = null; // the Events tab, its sheets and Saved (web/events-tab.tsx)
const usage = createUsageView({ st: state, open: () => data.region, ready: () => !!data.index, today });
const shell = createShell({ st: state, region: () => data.region, regions: data.regions, here: () => here, saved: () => home?.savedCount() ?? 0, mapReady: () => mapTab.ready(),
  pick: (id) => { pickedCity = true; notePickedByHand(true); loc.picked(); openCity(id); }, changed });
const search = createSearch({ st: state, hasSchedule: () => !!data.schedule, sportLabel: () => SPORTS[state.sport].label, region: usage.region, changed: () => { state.place = null; render(); }, looking: () => state.section === 'events' && !!eventsData.search()?.looking, toEvents: () => shell.go('events') });
const dayLabel = (i: number) => `${DAYS[dowOf(week()[i])]} ${+week()[i].slice(8)}`;
const headFold = createHeadFold({ st: state, programView: () => !!PROGRAM_VIEWS[state.view], resizeMap: () => mapTab.resize(), win: () => (state.win ? windowLabel(state.win) : ''),
  day: () => (state.to > state.di ? `${dayLabel(state.di)} – ${dayLabel(state.to)}` : ['Today', 'Tomorrow'][state.di] ?? dayLabel(state.di)),
  tab: () => (state.tab !== 'all' ? tabsOf(state.sport)[state.tab]?.label ?? '' : '') });
const eventsPanel = createEventsPanel({ events: regionEvents, data: eventsData, now: clock.live, tz, link, open: (id, from) => !!home?.open(id, from), save: (ev) => home?.save(ev), saved: (ev) => !!home?.isSaved(ev), home: () => home?.render(), search: search.render, topic: search.topic,
  query: view.query, win: view.win, dataBase: DATA, milesToCoords, addToCalendar: cal.open });
const mapTab = createMapTab({
  st: state, link, save, syncUrl, dataBase: DATA, schedule: () => data.schedule, region: () => data.region, regions: data.regions, maps: () => data.maps, regionEvents: () => (eventsData.waiting() ? null : regionEvents()),
  week, now: clock.now, tz, here: () => here, sessions, facilities: booking.facilities, publicCourts: booking.publicCourts, price: booking.price, milesTo, placeMiles, card: eventsPanel.card,
  events: () => ({ shown: home?.shown() ?? [], label: home?.label() ?? '' }), need: eventsData.need, eventsError: () => eventsData.error, upcoming: (id) => eventsData.upcoming(id, today()), plays: data.plays,
  locate: () => { if (!loc.on()) loc.toggle(); }, chooseRegion: (id, o) => openCity(id, o), sports: options.sports, onSwitch: picks.onMap, toList: shell.toList,
}, PAGES);

const redraw = () => { if (state.section === 'sports') render(); }; // more of Sports is here
const render = createPage({
  st: state, data, needSchedule: () => data.needSchedule(state.sport, week(), redraw), noMap: () => { document.body.classList.remove('layout-map', 'split'); $('mapCard').hidden = true; }, needLists: () => data.needLists(redraw), syncUrl, shell, panels, headFold, events: eventsPanel, map: mapTab, search, when: sportsWhen, chart, dayList, meta, programs: programList,
  saved: () => home?.renderSaved(), footer: (text) => drawFooter($('footer'), text), note: usage.note,
});
const openCity = createOpenCity({ st: state, data, clock, loadEvents: eventsData.load, save, render });
const loc = createLocation({ regions: data.regions, openedBy: view.openedBy, region: () => data.region, switchCity: (id) => openCity(id), changed: (h) => { here = h; const where = $('citySheet') as HTMLDialogElement; if (h && where.open) where.close(); render(); },
  back: () => { pickedCity = false; checkPlace(true); },
  busy: (on) => { document.body.classList.toggle('locating', on); for (const b of [$('nearest'), $('placeBtn')]) if (on) b.setAttribute('aria-busy', 'true'); else b.removeAttribute('aria-busy'); } });

// ---------- the controls in index.html ----------
initSheets();
initFooterForms({
  target: () => (state.section === 'events' ? 'events' : state.sport), sports: SPORTS,
  cities: () => data.regions().map((r) => ({ id: r.id, name: r.name })), cityId: () => data.region?.id ?? null,
});
initUsageTaps({ section: () => state.section, sport: () => state.sport, region: usage.region });
$('nearest').addEventListener('click', () => { notePickedByHand(false); loc.toggle(); });
$('placeBtn').addEventListener('click', (e) => openSheet('citySheet', e.currentTarget as Element)); // Where?
const showAll = $('showAll') as HTMLInputElement;
showAll.checked = state.showAll;
showAll.addEventListener('change', () => { state.showAll = showAll.checked; save(); render(); });

home = createHome({
  st: state, events: regionEvents, markets: () => { const city = cityId(); return eventsData.markets().filter((m) => m.region === city); }, full: eventsData.full, need: eventsData.need, search: eventsData.search, waiting: eventsData.waiting, error: () => eventsData.error, regionName: () => data.region?.name ?? 'this city', generatedAt: () => eventsData.feed?.generatedAt ?? null,
  today, nowMin: () => clock.live().minutes, here: () => here, town: shell.town, dataBase: DATA, tz, ios: IOS, inApp: document.documentElement.classList.contains('app-push'), usageRegion: usage.region,
  calendar: eventsPanel.calendar, toSports: () => shell.go('sports'), changed, redraw: () => render(), syncUrl, locate: () => $('nearest').click(),
});

// ---------- loading ----------
// A known city's events start first and in parallel; they draw as soon as they land. Then the cities (a
// first visit opens the first one, and only then knows whose events to ask for). The open one's schedule,
// court calendars, leagues and tournaments once Sports draws (web/page.ts).
if (state.section === 'sports') data.warm();
if (state.region) void eventsData.load(state.region);
const knewRegion = !!state.region; // a saved or linked city
/** Where is the phone? On open, and on coming back after a while away. */
const checkPlace = (knew: boolean) => void placeCode().then((m) => m.locateOnOpenNow({ regions: data.regions, region: () => data.region, choose: (id) => openCity(id), pickedNow: () => pickedCity, linked: view.openedBy === 'link', knewRegion: knew, loc })).catch(() => {});
await data.loadIndex(state.region, render);
openCity(state.region, { day: link.day });
checkPlace(knewRegion);
setInterval(() => { if (state.section === 'sports') meta.render(); }, 60_000); // keep "x min ago" current while the page stays open (the events line is an absolute date)
// Warm the map's libraries once the page is idle, so the first tap on Map doesn't wait for them.
if (mapTab.ready() && state.layout !== 'map') (window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 1500)))(() => mapTab.preload());
