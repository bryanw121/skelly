// Skelly home screen widget for iPhone (#238), for the Scriptable app (free, App Store).
//
// Shows "EVENTS NEAR YOU" (or "VOLLEYBALL NEAR YOU", …): what's on near you in the next week,
// soonest first, within a distance that widens until there's enough. Each one opens in Skelly. Tiles look (direction B in the mock):
// a card per event in its kind's colour with the organizer's picture or an icon.
//
// Set up:
//   1. Install Scriptable, tap +, paste this file, name it "Skelly".
//   2. Long-press the home screen → + → Scriptable → pick a size → Add Widget.
//   3. Long-press the widget → Edit Widget → Script: Skelly. Parameter (optional):
//        events (default), volleyball, pickleball or ice_skating
//        add a city to skip location: "events, dallas" (any city Skelly covers)
//   4. The first run asks for your location ("While Using"). It stays on the phone: the widget
//      downloads the city's list and works out distances itself.
//
// Data: https://skellyevents.com/v1/widget (the cities) and /v1/widget/<city> (its next week).

const DATA = 'https://skellyevents.com/v1/widget';
const PICTURES = 'https://skellyevents.com/data/';
const SPORTS = { volleyball: 'VOLLEYBALL', pickleball: 'PICKLEBALL', ice_skating: 'ICE SKATING' };
const BLUE = new Color('#1f4fd1');
const INK = Color.dynamic(new Color('#0f151b'), new Color('#f3f5f7'));
const MUTED = Color.dynamic(new Color('#4f5b67'), new Color('#aab4bf'));
const BG = Color.dynamic(new Color('#ffffff'), new Color('#121820'));
// Kind colours (tile background, icon) — light and dark.
const KINDS = {
  popup: ['#f8ecdf', '#3a2a1a', '#b8641c', 'bag'],
  market: ['#eaf3e4', '#1f2e18', '#3f7a2a', 'leaf'],
  weekly: ['#eaf3e4', '#1f2e18', '#3f7a2a', 'leaf'],
  seasonal: ['#e4eef7', '#172636', '#1f6fa8', 'sparkles'],
  food: ['#e7f2ea', '#18291e', '#2f7d4a', 'cup.and.saucer'],
  session: ['#e8edfb', '#18203a', '#1f4fd1', 'figure.volleyball'],
  event: ['#eef1f4', '#1c232b', '#4f5b67', 'calendar'],
};
const SYMBOL = { bag: 'bag', leaf: 'leaf', sparkles: 'sparkles', 'cup.and.saucer': 'cup.and.saucer', 'figure.volleyball': 'figure.volleyball', calendar: 'calendar' };

const param = String(args.widgetParameter ?? '').toLowerCase().split(/[\s,]+/).filter(Boolean);
const topic = param.find((p) => SPORTS[p]) ?? 'events';

function miles([a, b], [c, d]) {
  const r = Math.PI / 180, x = Math.sin(((c - a) * r) / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(((d - b) * r) / 2) ** 2;
  return 7917.6 * Math.asin(Math.sqrt(x));
}
/** Where to look: { at, city, located }. `cities` come from Skelly, so a new one needs no new script. */
async function where(cities) {
  const fixed = cities.find((c) => param.includes(c.id));
  if (fixed) return { at: fixed.center, city: fixed, located: false };
  try {
    Location.setAccuracyToKilometer();
    const l = await Location.current();
    const at = [l.latitude, l.longitude];
    const city = [...cities].sort((x, y) => miles(at, x.center) - miles(at, y.center))[0];
    return { at, city, located: true };
  } catch {
    return { at: cities[0].center, city: cities[0], located: false };
  }
}
/** An answer from Skelly, kept for when the phone is offline or Skelly says to wait. */
async function load(path, name) {
  const fm = FileManager.local(), cache = fm.joinPath(fm.cacheDirectory(), `skelly-${name}.json`);
  try {
    const r = new Request(DATA + path); r.timeoutInterval = 15;
    const got = await r.loadJSON();
    if (r.response.statusCode !== 200) throw new Error(got.error);
    fm.writeString(cache, JSON.stringify(got));
    return got;
  } catch {
    return fm.fileExists(cache) ? JSON.parse(fm.readString(cache)) : null; // offline: the last copy
  }
}

const now = new Date();
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = dayKey(now);
const WEEKDAY = (d) => d.toLocaleDateString('en-US', { weekday: 'short' });
const clock = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`; };
const short = (s) => s.replace(/ (AM|PM)/, (x) => x.trim().toLowerCase()[0]);

/** Rows to show: { title, when, mi, kind, avatar, url, sortKey } */
function rows(feed, at) {
  const out = [];
  if (topic === 'events') {
    for (const e of feed.events) {
      const on = e.start <= today && (e.end ?? e.start) >= today;
      const day = on ? today : e.start;
      const d = new Date(`${day}T12:00:00`);
      const when = `${day === today ? 'Today' : WEEKDAY(d)}${e.time ? ` ${short(clock(e.time))}` : ''}`;
      out.push({ title: e.title, when, mi: miles(at, [e.lat, e.lng]), kind: KINDS[e.kind] ? e.kind : 'event', avatar: e.avatar ? `${PICTURES}${e.avatar}` : null, url: e.url, day, at: `${day} ${e.time ?? '12:00'}` });
    }
  } else {
    for (const s of feed.sessions?.[topic] ?? []) {
      const d = new Date(s.starts), day = dayKey(d);
      if (s.ends && new Date(s.ends) < now) continue;
      const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(':00', '');
      out.push({ title: s.venue ?? s.title, when: `${day === today ? 'Today' : WEEKDAY(d)} ${short(time)}`, mi: miles(at, [s.lat, s.lng]), kind: 'session', avatar: null, url: s.url, day, at: s.starts });
    }
  }
  // Soonest first, within the nearest of 5, 10, 15 or 25 mi that has 6 things this week (as the
  // iPhone widget does, ios/App/SkellyWidget/Feed.swift Ranking.reach; Dec 17 2026).
  const week = dayKey(new Date(now.getTime() + 7 * 864e5));
  const soon = out.filter((r) => r.day < week);
  const cap = [5, 10, 15, 25].find((r) => soon.filter((x) => x.mi <= r).length >= 6) ?? 25;
  return out.filter((r) => r.mi <= cap).sort((a, b) => String(a.at).localeCompare(String(b.at)) || a.mi - b.mi);
}

async function picture(url) {
  if (!url) return null;
  try { const r = new Request(url); r.timeoutInterval = 8; return await r.loadImage(); } catch { return null; }
}

function header(w, title, city, located) {
  const h = w.addStack(); h.centerAlignContent();
  const t = h.addText(title); t.font = Font.heavySystemFont(17); t.textColor = BLUE; t.lineLimit = 1; t.minimumScaleFactor = 0.7;
  h.addSpacer();
  const d = h.addText(located ? now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : city);
  d.font = Font.semiboldSystemFont(11); d.textColor = MUTED;
}

async function tile(parent, r, { w, h, big }) {
  const [light, dark, ink, sym] = KINDS[r.kind];
  const s = parent.addStack(); s.layoutVertically(); s.size = new Size(w, h); s.cornerRadius = 12;
  s.backgroundColor = Color.dynamic(new Color(light), new Color(dark)); s.setPadding(8, 8, 8, 8); s.url = r.url;
  const img = await picture(r.avatar);
  if (img) { const i = s.addImage(img); i.imageSize = new Size(big ? 40 : 30, big ? 40 : 30); i.cornerRadius = big ? 20 : 15; }
  else { const i = s.addImage(SFSymbol.named(SYMBOL[sym]).image); i.imageSize = new Size(big ? 30 : 24, big ? 30 : 24); i.tintColor = new Color(ink); }
  s.addSpacer();
  const t = s.addText(r.title); t.font = Font.boldSystemFont(big ? 12 : 11); t.textColor = INK; t.lineLimit = big ? 3 : 2;
  const m = s.addText(`${r.mi < 10 ? r.mi.toFixed(1) : Math.round(r.mi)} mi · ${r.when}`); m.font = Font.systemFont(10); m.textColor = MUTED; m.lineLimit = 1;
}

const family = config.widgetFamily ?? 'large';
const cities = (await load('', 'cities'))?.regions ?? [];
const { at, city, located } = cities.length ? await where(cities) : {};
const feed = city ? await load(`/${city.id}`, city.id) : null;
const w = new ListWidget(); w.backgroundColor = BG; w.setPadding(12, 12, 12, 12);
w.refreshAfterDate = new Date(Date.now() + 30 * 60e3);
const title = `${topic === 'events' ? 'EVENTS' : SPORTS[topic]} NEAR YOU`;
const cityName = city?.name.replace(/, [A-Z]{2}$/, '') ?? '';
const list = feed ? rows(feed, at) : [];

if (!list.length) {
  header(w, title, cityName, located);
  w.addSpacer();
  const t = w.addText(feed ? 'Nothing on nearby this week.' : "Couldn't load Skelly. It will try again soon.");
  t.font = Font.systemFont(13); t.textColor = MUTED;
  w.addSpacer();
  w.url = 'https://skellyevents.com/';
} else if (family === 'small') {
  const r = list[0];
  w.url = r.url;
  const t0 = w.addText('EVENTS\nNEAR YOU'.replace('EVENTS', topic === 'events' ? 'EVENTS' : SPORTS[topic])); t0.font = Font.heavySystemFont(14); t0.textColor = BLUE;
  w.addSpacer();
  const img = await picture(r.avatar);
  if (img) { const i = w.addImage(img); i.imageSize = new Size(36, 36); i.cornerRadius = 18; w.addSpacer(6); }
  const t = w.addText(r.title); t.font = Font.boldSystemFont(14); t.textColor = INK; t.lineLimit = 3;
  const m = w.addText(`${r.mi < 10 ? r.mi.toFixed(1) : Math.round(r.mi)} mi · ${r.when}`); m.font = Font.systemFont(11); m.textColor = MUTED;
} else {
  header(w, title, cityName, located);
  w.addSpacer(8);
  const large = family === 'large' || family === 'extraLarge';
  const n = large ? 6 : 3, cols = 3;
  const gap = 8, tileW = 98, tileH = large ? 140 : 100;
  for (let i = 0; i < Math.min(n, list.length); i += cols) {
    const row = w.addStack(); row.spacing = gap;
    for (const r of list.slice(i, Math.min(i + cols, n))) await tile(row, r, { w: tileW, h: tileH, big: large });
    if (i + cols < n) w.addSpacer(gap);
  }
  w.addSpacer();
}

if (config.runsInWidget) Script.setWidget(w);
else if (family === 'small') await w.presentSmall();
else if (family === 'medium') await w.presentMedium();
else await w.presentLarge();
Script.complete();
