// Schelagg front end. Its data is rebuilt by the scrape (every 30 minutes by day, hourly overnight):
// web/sports-data.ts (the cities, schedules, courts, sign-ups) and web/events-data.ts say which files.
// A visitor loads one region. Times are shown in the region's own time zone, wherever the viewer is.

import { startPings, track } from './usage.js';
import { windowLabel, windowNote } from './when.js';
import { createCalSheet, IOS } from './cal-sheet.ts';
import { createDistance, fmtMiles } from './distance.ts';
import { addDays, DAYS, dowOf, fmtDate } from './dates.ts';
import { createDayList } from './day-list.ts';
import { createDaySessions } from './day-sessions.ts';
import { fmtT } from './times.ts';
import { createBooking } from './booking.ts';
import { BOOKABLE, createSportsOptions } from './sports-options.ts';
import { createSportsPanels } from './sports-panels.ts';
import { createCourtTimeline } from './components/CourtTimeline.tsx';
import { metaLine } from './meta-line.ts';
import { eventsForRegion, nextOn, checkedOn } from './events-ui.js';
import { createViewState, PROGRAM_VIEWS } from './view-state.ts';
import { SPORTS, tabOf, tabsOf } from './sports.ts';
import { normalWhen, stillOn } from './home.js';
import { regionNow, watchClock } from './clock.ts';
import { createHome } from './events-tab.tsx';
import { createShell, sportsDataWait } from './shell.ts';
import { createLocation, notePickedByHand } from './location.ts';
import { createEventsData } from './events-data.ts';
import { createSportsData, getJson } from './sports-data.ts';
import { createHeadFold } from './head-fold.tsx';
import { createSearch } from './search-box.ts';
import { dataBase, pagesBase } from './pages.js';
import { createPrograms } from './programs.ts';
import { createProgramList } from './program-list.ts';
import { createMapTab } from './map-tab.ts';
import { drawFooter } from './components/Sheets.tsx';
import { closeSheets, initSheets, openSheet } from './sheets.ts';
import { initFooterForms } from './footer-forms.ts';
import { drawSourceList, drawSubscribe } from './components/SportsPanels.tsx';
import { createSportsWhen } from './sports-when.tsx';
import { createSportsPicks } from './sports-picks.ts';
import { initUsageTaps } from './usage-taps.ts';
import { setSportDays, sportDays } from './sport-days.js';
const PAGES = await pagesBase(); // '' next to the page, or the GitHub Pages address that answers (public/pages.js)

const $ = (id) => document.getElementById(id);

// The region's time zone (set from data/index.json); everything date- and time-like uses it.
let TZ = 'America/Chicago';
const clock = (iso) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: TZ });
/** "just now", "12 min ago", "3 hr ago", "on Oct 24": how long ago an ISO time was. */
function ago(iso) {
  const m = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 24 * 60) return `${Math.floor(m / 60)} hr ago`;
  return `on ${new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: TZ })}`;
}

let NOW = regionNow(TZ);
let WEEK = [];
const setClock = () => { NOW = regionNow(TZ); WEEK = Array.from({ length: 7 }, (_, i) => addDays(NOW.iso, i)); };
setClock(); watchClock(() => regionNow(TZ), () => { setClock(); render(); }); // lists drop what has ended as time passes (web/clock.ts)

// The scrape publishes data files to GitHub Pages only (the data branch); the copy Vercel bundles
// from main goes stale. So the Vercel-hosted page reads them from Pages (which allows cross-origin
// reads). Pages itself and local server.js use their own data/ folder.
const DATA = `${dataBase(PAGES)}data/`;
const data = createSportsData({ base: DATA, maps: `${PAGES}maps/`, getJson });
const eventsData = createEventsData({ base: DATA, getJson, loaded: () => { if (state.section === 'events') render(); } }); // pop-ups and seasonal events
// What is open and picked, read from the last visit and the address, and written back to both (web/view-state.ts).
const view = createViewState({ search: location.search, storage: () => localStorage, week: WEEK }), { state, link, save } = view;
const { win: activeWindow, query: activeQuery } = view;
const syncUrl = () => view.syncUrl({ week: WEEK, today: NOW.iso, oneCity: data.regions().length <= 1, here: !!here, openEvent: home?.openId() ?? null, mapMayOpen: mapTab.ready() || !data.maps }); // !maps: maps.json not in yet; keep a link's map (Dec 7)
let home = null; // the Events tab, its sheets and Saved (web/events-tab.tsx), made once the data's address is known
const search = createSearch({ st: state, hasSchedule: () => !!data.schedule, sportLabel: () => SPORTS[state.sport].label, region: () => usageRegion(), changed: () => { state.place = null; render(); }, toEvents: () => shell.go('events') });
const headFold = createHeadFold({ st: state, programView: () => !!PROGRAM_VIEWS[state.view], resizeMap: () => mapTab.resize(), win: () => (state.win ? windowLabel(state.win) : ''),
  day: () => (state.to > state.di ? [state.di, state.to].map((i) => `${DAYS[dowOf(WEEK[i])]} ${+WEEK[i].slice(8)}`).join(' – ') : state.di === 0 ? 'Today' : state.di === 1 ? 'Tomorrow' : `${DAYS[dowOf(WEEK[state.di])]} ${+WEEK[state.di].slice(8)}`),
  tab: () => (state.tab !== 'all' ? tabsOf(state.sport)[state.tab]?.label ?? '' : '') });
const picks = createSportsPicks({ st: state, save, render: () => render(), closeSheets });
const sportsWhen = createSportsWhen({ st: state, today: () => picks.day(0), week: () => WEEK, count: (iso) => (state.view === 'booking' ? 0 : sessions.on(iso).length), changed: () => { state.place = null; save(); render(); },
  dayName: (iso) => fmtDate(iso, { weekday: 'short', month: 'short', day: 'numeric' }), timeOn: () => !!state.win,
  level: () => ({ off: !SPORTS[state.sport].by || !!(SPORTS[state.sport].filter && state.view === 'booking'), on: state.tab !== 'all' && !!tabsOf(state.sport)[state.tab] }) });
const shell = createShell({ st: state, region: () => data.region, regions: () => data.regions(), here: () => here, saved: () => home?.savedCount() ?? 0, mapReady: () => mapTab.ready(),
  pick: (id) => { userPickedRegion = true; notePickedByHand(true); chooseRegion(id); }, changed: () => { state.place = null; save(); render(); } });

// The day's sessions for the list, the chart, the map and the counts (web/day-sessions.ts).
// Add to calendar: web/cal-sheet.ts draws the sheet.
const cal = createCalSheet({
  today: () => NOW.iso,
  pickedDay: () => { const w = home?.when() ?? 'today'; return /^\d/.test(w) ? w : w === 'tomorrow' ? addDays(NOW.iso, 1) : NOW.iso; },
  fmtDate, fmtT,
});
const sessions = createDaySessions({
  st: state, schedule: () => data.schedule, cityName: () => data.region?.name?.split(',')[0] ?? '', week: () => WEEK, now: () => NOW, tz: () => TZ, win: activeWindow, query: activeQuery,
  milesTo: (id) => milesTo(id), calendar: (key, item, from) => cal.open(key, item, from), save: (x, day) => home.toggleSession(x, day), isSaved: (key) => !!home?.isSessionSaved(key),
});
const dayList = createDayList({ sessions, today: () => NOW.iso, days: () => sportDays(state, WEEK), more: sportsWhen.moreDays, headsUp: () => (state.view === 'openplay' ? programs.headsUp() : null), act: { tomorrow: () => picks.day(1), view: picks.headsUp } });
// Leagues and tournaments open for sign-up: what each says (web/programs.ts) and their tabs (web/program-list.ts).
const programs = createPrograms({ st: state, feed: () => data.programs, region: () => data.region, today: () => NOW.iso, ago });
const programList = createProgramList({ programs, st: state, data, pickHost: picks.host, hostGone: () => { syncUrl(); save(); }, ago, clock });
const eventCalendar = (ev, from) => cal.open(`ev:${ev.id}`, eventCalItem(ev), from);
/** An event: its hours when it is a single day (a listed-days pop-up: its next day), otherwise the whole days it runs. */
const eventCalItem = (ev) => ({ title: ev.title, date: ev.dates?.length ? nextOn(ev, NOW.iso) ?? ev.startDate : ev.startDate, endDate: ev.dates?.length ? undefined : ev.endDate, start: ev.startTime, end: ev.endTime, tz: TZ, location: ev.venue ?? '', url: ev.sourceUrl ?? '',
  details: [!ev.dates?.length && ev.endDate && ev.endDate !== ev.startDate && ev.startTime ? `${fmtT(ev.startTime)}${ev.endTime ? `–${fmtT(ev.endTime)}` : ''} each day` : '', ev.price ?? ''].filter(Boolean).join(' · ') });
/** Each source for this sport: name, ok or not, how long ago it was checked, sessions found. */
function renderSourceList() {
  const list = (data.schedule?.sources || []).filter((s) => (s.sport || 'volleyball') === state.sport);
  drawSourceList($('sourceList'), list.map((s) => ({ key: s.id, ok: !!s.ok, name: s.name || s.id,
    line: `${s.ok ? '✓' : '⚠'} ${s.checkedAt ? `checked ${ago(s.checkedAt)}` : ''}${s.ok ? ` · ${s.count} session${s.count === 1 ? '' : 's'}` : ` · couldn't read, showing last good copy`}`,
    warnings: s.warnings || [] })));
  // Calendar subscription for this sport (public/data/<sport>.ics, rebuilt every scrape).
  const ics = new URL(`${data.folder()}${state.sport}.ics`, location.href);
  drawSubscribe($('subscribe'), { webcal: ics.href.replace(/^https?:/, 'webcal:'), https: ics.href, sport: SPORTS[state.sport].label.toLowerCase() });
}

// ---------- render ----------
// Sports' controls (web/sports-options.ts), court bookings and venue cards (web/booking.ts), drawn by web/sports-panels.ts.
const booking = createBooking({ st: state, schedule: () => data.schedule, courts: () => data.courts, region: () => data.region, today: () => NOW.iso, day: () => WEEK[state.di], near: () => !!here, milesTo: (id) => milesTo(id), placeOf: sessions.placeOf });
const options = createSportsOptions({ st: state, schedule: () => data.schedule, region: () => data.region, today: () => NOW.iso, days: () => sportDays(state, WEEK), sessions });
const panels = createSportsPanels({ st: state, booking, options, picks });

// ---------- distance (the viewer's 📍, only after they tap it) ----------
// Kept on this device only, rounded to ~100 m, forgotten after a day. Never sent anywhere: distances
// are worked out here in the browser from the venues' coordinates (config/regions/<id>/venues.json).
let here = null; // where the phone is while "Use my location" is on (web/location.ts keeps it current)
/** Straight-line miles from the viewer to a venue (its own coordinates, else its parent's), or null. */
const { milesTo, milesToCoords, placeMiles } = createDistance({
  here: () => here,
  venue: (id) => (data.schedule?.venues || []).find((x) => x.id === id) ?? (id.startsWith('court:') ? booking.courtById(id) : null),
});

// ---------- the Sports chart (web/components/CourtTimeline.tsx) ----------
const timeline = createCourtTimeline({ card: $('glance'), cal: $('cal'), title: $('calTitle'), key: document.querySelector('#glance .key'), note: $('calNote'), errors: $('calErrors') });
function renderGlance() {
  const iso = WEEK[state.di], isToday = state.di === 0, onBooking = state.view === 'booking', live = onBooking && booking.live(), sp = SPORTS[state.sport];
  const timed = (opts) => sessions.on(iso, opts).filter((x) => x.start && x.end).sort((a, b) => a.start.localeCompare(b.start));
  timeline.render({
    hidden: state.section === 'events' || (onBooking && !live), booking: onBooking, live, iso, now: isToday ? NOW.minutes : null, dayKey: [state.sport, state.view, iso, state.tab].join('|'),
    title: `${onBooking ? 'Court bookings' : sp.chart ?? 'Open-play calendar'} · ${isToday ? 'today' : fmtDate(iso)}`, group: sp.group,
    sessions: timed(), meets: live ? timed({ ignoreTab: true, ignoreWindow: true }) : [],
    facilities: live ? booking.facilities().filter((f) => state.tab === 'all' || sp.filter || f.surface === state.tab) : [], // level chips don't apply to courts
    courtsState: data.courts ? 'ready' : data.courtsError ? 'failed' : 'loading',
    errors: [...(data.courts?.errors || []).filter((e) => (e.sport || 'volleyball') === state.sport).map((e) => ({ venue: e.venue, calendar: e.calendar || null })), ...(data.courtsError ? [{ venue: '', calendar: null }] : [])],
    color: (x) => tabOf(x).c, price: (id) => booking.price(data.schedule?.venues?.find((v) => v.id === id)?.bookingLink), milesTo,
  });
}

/** "6 sources" next to the city: opens the sources page for this city and sport. */
function renderMeta() {
  if (!data.schedule) return;
  const sp = SPORTS[state.sport];
  const m = metaLine({ schedule: data.schedule, courts: data.courts, sport: state.sport, sportLabel: sp.label, sportFooter: sp.footer, regionId: data.region?.id ?? null,
    regionCourts: booking.calendars(), now: Date.now(), sourcesPage: 'sources.html', ago, clock });
  $('asof').textContent = m.asof;
  $('asof').title = m.asofTitle;
  const link = $('sourcesLink');
  link.hidden = !m.sourcesLink;
  if (m.sourcesLink) { link.href = m.sourcesLink.href; link.textContent = m.sourcesLink.text; }
  $('calNote').textContent = m.calNote;
  $('sourceStatus').textContent = m.sourceStatus;
  drawFooter($('footer'), m.footer);
  renderSourceList();
  if (PROGRAM_VIEWS[state.view]) programList.meta();
}

/** The city the page is showing, as the Events list decides it. */
const usageRegion = () => data.region?.id ?? state.region ?? 'austin';
/** Usage: the page opening, then each change of tab, sport, view, city or list/map (one event per change). */
let usageKey = null;
const usageWhere = () => ({ tab: state.section, sport: state.section === 'sports' ? state.sport : undefined, region: usageRegion(), layout: state.layout });
function trackView() {
  // Wait (up to 3 s) for the city, so the first event says where; then record it either way.
  if (!data.index && performance.now() < 3000) { setTimeout(trackView, 300); return; }
  const w = { ...usageWhere(), how: state.section === 'sports' ? state.view : state.section === 'events' ? normalWhen(state.evWhen, NOW.iso) : undefined };
  const key = JSON.stringify(w);
  if (key === usageKey) return;
  if (usageKey === null) {
    let ref; try { ref = document.referrer && new URL(document.referrer).host !== location.host ? new URL(document.referrer).host : undefined; } catch {}
    track('open', { ...w, ref }); startPings(() => ({ tab: state.section, region: usageRegion() }));
  } else track('view', w);
  usageKey = key;
}
/** No schedule: a city just picked is still loading, or its file failed. The last city's lists and charts go. */
function renderNoSchedule() {
  for (const id of ['glance', 'bookingCalendarsCard', 'venueCalendarsCard', 'courtsCard', 'sessionFreshness', 'sourcesLink']) $(id).hidden = true;
  $('sessionsPanel').hidden = !!PROGRAM_VIEWS[state.view] || document.body.classList.contains('layout-map');
  if (!PROGRAM_VIEWS[state.view]) { $('asof').textContent = ''; drawFooter($('footer'), ''); }
  dayList.without(data.scheduleError ? { status: 'error', message: data.scheduleError } : { status: 'loading', city: data.region?.name?.split(',')[0] ?? 'schedules' });
}
function render() {
  syncUrl(); shell.render(); panels.sports();
  queueMicrotask(trackView);
  headFold.render();
  $('sportHead').hidden = state.section !== 'sports';
  $('savedPanel').hidden = state.section !== 'saved';
  if (state.section === 'saved') { for (const id of ['eventsPanel', 'sessionsPanel', 'glance', 'bookingCalendarsCard', 'venueCalendarsCard', 'courtsCard', 'sessionFreshness', 'signupsPanel', 'mapCard', 'searchWrap']) $(id).hidden = true; document.body.classList.remove('layout-map', 'split', 'view-booking'); home.renderSaved(); $('asof').textContent = ''; drawFooter($('footer'), ''); $('sourcesLink').hidden = true; headFold.fit(); return; }
  // Events: the feed is the source of truth, so the view works without the day's schedule.
  if (state.section === 'events') { renderEvents(); mapTab.render(); headFold.fit(); return; }
  $('eventsPanel').hidden = true;
  $('filters').hidden = false;
  $('searchWrap').hidden = true; // shown again by search.render on open play
  // Without the day's schedule, Leagues and Tournaments (their own file) still work.
  if (!data.schedule) { if (data.programs || data.programsError) { panels.modes(); programList.render(); } renderNoSchedule(); headFold.fit(); return; }
  if (!BOOKABLE.includes(state.sport)) state.view = 'openplay';
  panels.render(); search.render(); sportsWhen.render(); renderGlance(); dayList.render(); renderMeta(); mapTab.render(); programList.render(); headFold.fit();
}

// ---------- events ----------
// data/events.json (the events feed): pop-ups, seasonal events and weekly markets. The Events tab,
// its sheets and Saved are web/events-tab.tsx (#249); the map pins the same events by venue.
/** The context an event card needs from the page (the map's place sheet, components/EventCard.tsx). */
const cardContext = () => ({
  today: NOW.iso, query: activeQuery() || '', dataBase: DATA, linkedId: null,
  milesTo: (ev) => (here && Number.isFinite(ev.lat) && Number.isFinite(ev.lng) ? milesToCoords(ev.lat, ev.lng) : null),
  fmtMiles, fmtTime: fmtT, fitNote: (start, end) => windowNote(start, end, activeWindow()) || '', nowMin: () => regionNow(TZ).minutes,
  calendar: eventCalendar, topic: search.topic, openPost: (id, from) => home.open(id, from),
});
/** The events this region has, or null when it has no feed yet. */
const regionEvents = () => (eventsData.feed ? eventsForRegion(eventsData.feed, data.region?.id ?? 'austin') : null);
function renderEvents() {
  // Events aren't about a day or a sport: the Sports lists and charts step aside (the map, when open, is web/map-tab.ts's).
  for (const id of ['filters', 'sessionsPanel', 'glance', 'bookingCalendarsCard', 'venueCalendarsCard', 'courtsCard', 'sessionFreshness', 'signupsPanel']) $(id).hidden = true;
  $('eventsPanel').hidden = false;
  document.body.classList.remove('view-booking');
  $('sourcesLink').hidden = true; // the sources link is per sport
  const list = regionEvents(), events = eventsData.feed;
  $('asof').textContent = events ? `${list.length} events · checked ${fmtDate(checkedOn(events.generatedAt, TZ))}` : eventsData.error ? '' : 'Loading…';
  if (events) { $('asof').title = `Events checked ${clock(events.generatedAt)}`; drawFooter($('footer'), 'Each event links to its own page or post. Dates and prices change, so check it before you go.'); }
  search.render(list?.filter((e) => stillOn(e, NOW.iso, NOW.minutes)) ?? null);
  home.render();
  // A link to one event opens its sheet once the feed is here.
  if (link.event && events) { home.open(link.event); link.event = null; }
}

// ---------- map view ----------
// When the map shows, its places and the place sheet (web/map-tab.ts, web/map-panels.ts).
const mapTab = createMapTab({
  st: state, link, save, syncUrl, dataBase: DATA, schedule: () => data.schedule, region: () => data.region, regions: () => data.regions(), maps: () => data.maps, regionEvents,
  week: () => WEEK, now: () => NOW, tz: () => TZ, here: () => here, sessions, facilities: booking.facilities, publicCourts: booking.publicCourts, price: booking.price, milesTo, placeMiles, card: cardContext,
  events: () => ({ shown: home.shown(), label: home.label() }), upcoming: (id) => eventsData.upcoming(id, NOW.iso), occurrences: data.occurrences,
  locate: () => { if (!loc.on()) loc.toggle(); }, chooseRegion: (id, o) => chooseRegion(id, o), sports: options.sports, onSwitch: picks.onMap, toList: shell.toList,
}, PAGES);

let userPickedRegion = false; // once someone picks a city, a late "nearest city" answer never overrides it
const loc = createLocation({ regions: () => data.regions(), region: () => data.region, switchCity: (id) => chooseRegion(id), changed: (h) => { here = h; if (h && $('citySheet').open) $('citySheet').close(); render(); },
  busy: (on) => { document.body.classList.toggle('locating', on); for (const b of [$('nearest'), $('placeBtn')]) if (b) { if (on) b.setAttribute('aria-busy', 'true'); else b.removeAttribute('aria-busy'); } } });
$('nearest').addEventListener('click', () => { notePickedByHand(false); loc.toggle(); });

// ---------- sheets and the footer's forms (web/sheets.ts, web/footer-forms.ts) ----------
initSheets();
initFooterForms({
  target: () => (state.section === 'events' ? 'events' : (SPORTS[state.sport] ? state.sport : 'volleyball')),
  sports: SPORTS,
  cities: () => (data.index?.regions?.length ? data.index.regions : data.region?.id ? [data.region] : [{ id: 'austin', name: 'Austin, TX' }]).map((r) => ({ id: r.id, name: r.name })),
  cityId: () => data.region?.id ?? null,
});
initUsageTaps({ section: () => state.section, sport: () => state.sport, region: usageRegion });
$('showAll').checked = state.showAll;
// The place button opens Where?
$('placeBtn').addEventListener('click', (e) => openSheet('citySheet', e.currentTarget));
$('showAll').addEventListener('change', (e) => { state.showAll = e.target.checked; save(); render(); });

home = createHome({
  st: state, events: regionEvents, markets: () => (eventsData.feed?.markets ?? []).filter((m) => m.region === (data.region?.id ?? 'austin')), error: () => eventsData.error, regionName: () => data.region?.name ?? 'this city', generatedAt: () => eventsData.feed?.generatedAt ?? null,
  today: () => NOW.iso, nowMin: () => regionNow(TZ).minutes, here: () => here, town: () => shell.town(), dataBase: DATA, tz: () => TZ, ios: IOS, inApp: document.documentElement.classList.contains('app'), usageRegion: () => usageRegion(),
  calendar: eventCalendar, toSports: () => shell.go('sports'),
  changed: () => { state.place = null; save(); render(); }, syncUrl, locate: () => $('nearest').click(),
});

/** Switch to a region: its time zone, its schedule, a sport it has (null: the one city of data from before regions). */
async function chooseRegion(id, { keepDay = false, day = null } = {}) {
  const last = data.region, region = data.pick(id);
  if (region) { state.region = region.id; TZ = region.timezone ?? TZ; }
  eventsData.load(state.region);
  setClock();
  if (day) setSportDays(state, day, WEEK); else if (!keepDay) state.di = state.to = 0; // a link's day, read in this city's own week
  if (last && !data.schedule) render(); // another city: its name, and that it's loading
  if (!data.schedule) await sportsDataWait(state.section); // Events first: Sports' data waits until Events has drawn (#258)
  const { stale } = await data.loadSchedule(region);
  if (stale) return; // another city was opened meanwhile: its own call draws it
  if (data.scheduleError) { document.body.classList.remove('layout-map', 'split'); $('mapCard').hidden = true; render(); return; } // the error in the list, not a map of the last city
  if (region?.sports?.length && !region.sports.includes(state.sport)) { state.sport = region.sports[0]; state.tab = 'all'; }
  save();
  render();
}

// The events feed (web/events-data.ts) starts first and in parallel; it renders as soon as it lands.
eventsData.load(state.region);
// Then the regions, the chosen region's schedule, court calendars, and leagues and tournaments.
const knewRegion = !!state.region; // a saved or linked city
await data.loadIndex();
await chooseRegion(state.region, { day: link.day });
void import('./location-on-open.ts').then((m) => m.locateOnOpenNow({ regions: () => data.regions(), region: () => data.region, choose: (id) => chooseRegion(id), pickedNow: () => userPickedRegion, linked: !!link.region, knewRegion, loc })).catch(() => {});
await data.loadCourts(); render();
await data.loadPrograms(); render();
setInterval(() => { if (state.section === 'sports') renderMeta(); }, 60_000); // keep "x min ago" current while the page stays open (the events line is an absolute date)

// Warm the map's libraries once the page is idle, so the first tap on Map doesn't wait for them.
if (mapTab.ready() && state.layout !== 'map') (window.requestIdleCallback ?? ((f) => setTimeout(f, 1500)))(() => mapTab.preload());
