// The iPhone widget (ios/App/SkellyWidget) reads data/widget/<region>.json and data/index.json and
// draws art from its asset catalog. A field the Swift models require, or an art name the code asks
// for, that goes missing would leave the widget blank, so these break the build first (Dec 5 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { widgetFeed } from '../lib/widget.js';

const swift = readFileSync(new URL('../ios/App/SkellyWidget/Feed.swift', import.meta.url), 'utf8');
const assets = new URL('../ios/App/SkellyWidget/Assets.xcassets/', import.meta.url);

/** The non-optional `let` fields of a Swift struct in Feed.swift. */
const required = (name) => {
  const start = swift.indexOf('{', swift.indexOf(`struct ${name}`));
  let depth = 0, end = start;
  for (; end < swift.length; end++) { if (swift[end] === '{') depth++; else if (swift[end] === '}' && --depth === 0) break; }
  const body = swift.slice(start + 1, end);
  return [...body.matchAll(/let (\w+): ([^;\n]+)/g)].filter((m) => !m[2].replace(/\/\/.*/, '').trim().endsWith('?')).map((m) => m[1]);
};

test('the widget feed has every field the iPhone widget requires', () => {
  const region = { id: 'r', name: 'R', timezone: 'America/Chicago' };
  const now = Date.parse('2026-12-06T18:00:00Z');
  const feed = widgetFeed({
    region, now,
    events: [{ id: 'e', region: 'r', title: 'T', kind: 'popup', startDate: '2026-12-06', lat: 1, lng: 2 }],
    occurrences: [{ id: 'o', region: 'r', session_id: 's', sport: 'volleyball', title: 'Open play', lat: 1, lng: 2, starts_at: '2026-12-06T20:00:00Z' }],
  });
  for (const f of required('WidgetFeed')) assert.ok(f in feed, `feed.${f}`);
  for (const f of required('RegionRef')) assert.ok(f in feed.region, `region.${f}`);
  for (const f of required('FeedEvent')) assert.ok(f in feed.events[0], `event.${f}`);
  for (const f of required('FeedSession')) assert.ok(f in feed.sessions.volleyball[0], `session.${f}`);
  assert.ok(required('FeedEvent').includes('url') && required('FeedSession').includes('starts'), 'the Swift parse found the fields');
});

test('the city list has what the widget needs to find the nearest city', () => {
  const pipeline = readFileSync(new URL('../lib/pipeline.js', import.meta.url), 'utf8');
  const line = pipeline.split('\n').find((l) => l.includes('index.regions.push'));
  assert.ok(line, 'lib/pipeline.js writes data/index.json regions');
  for (const f of ['id', 'name', 'timezone', 'center']) assert.match(line, new RegExp(`\\b${f}:`), `index regions carry ${f}`);
});

test('every art name the widget asks for is in its asset catalog, and every asset is used', () => {
  const asked = new Set([...swift.matchAll(/"(art-[a-z-]+)"/g)].map((m) => m[1]));
  const have = new Set(readdirSync(assets).filter((d) => d.endsWith('.imageset')).map((d) => d.replace('.imageset', '')));
  assert.ok(asked.size >= 8);
  for (const a of asked) assert.ok(have.has(a), `${a} has no imageset`);
  for (const h of have) assert.ok(asked.has(h), `${h} is in the catalog but nothing draws it`);
  for (const h of have) assert.ok(existsSync(new URL(`${h}.imageset/${h}.svg`, assets)), `${h}.svg`);
});

// Dec 5 2026: the widget's background and empty state were hardcoded dark, unreadable in light
// mode. Outside the posters (own art + dark fade, so white text is right there), colours come
// from Palette, which has a light and a dark value.
test('widget colours outside the posters follow light and dark mode', () => {
  const src = readFileSync(new URL('../ios/App/SkellyWidget/SkellyWidget.swift', import.meta.url), 'utf8');
  const cut = (s, from, to) => { const a = s.indexOf(from), b = s.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return s.slice(0, a) + s.slice(b); };
  let rest = cut(src, 'struct Poster: View', 'enum Palette');
  rest = cut(rest, 'enum Palette', 'struct EmptyState');
  for (const bad of [/\.white\b/, /\.black\b/, /Color\(red:/, /\.foregroundStyle\(\.(primary|secondary)\)/]) {
    assert.doesNotMatch(rest, bad, `fixed colour outside the posters: ${bad}`);
  }
  assert.match(src, /containerBackground\(Palette\.panel/);
});

// App Store uploads are refused for an icon with transparency or the wrong size (Dec 5 2026).
test('the app icon is a 1024×1024 PNG with no alpha channel', () => {
  const dir = new URL('../ios/App/App/Assets.xcassets/AppIcon.appiconset/', import.meta.url);
  const { images } = JSON.parse(readFileSync(new URL('Contents.json', dir), 'utf8'));
  const files = images.map((i) => i.filename).filter(Boolean);
  assert.ok(files.length >= 1, 'an icon file is listed');
  for (const f of files) {
    const png = readFileSync(new URL(f, dir));
    assert.equal(png.toString('latin1', 1, 4), 'PNG', `${f} is a PNG`);
    assert.equal(png.readUInt32BE(16), 1024, `${f} width`);
    assert.equal(png.readUInt32BE(20), 1024, `${f} height`);
    assert.ok([0, 2].includes(png[25]), `${f} has no alpha (colour type ${png[25]})`);
  }
});

// App Store privacy answers. On Dec 7 2026 the app began counting usage, but the label still said it
// collected only feedback until Dec 24: this test checked one regex the change had gone around.
// Now every usage event, stored column and server address the app has is listed in
// docs/app-privacy.json under the label's data types, and a new one fails here until the label in App
// Store Connect covers it. The widget still never sends the phone's location.
test('the app keeps to its App Store privacy answers', async () => {
  const p = JSON.parse(readFileSync(new URL('../docs/app-privacy.json', import.meta.url), 'utf8'));
  const { USAGE_EVENTS, insertUsage } = await import('../lib/usage.js');
  const fix = 'update the label in App Store Connect, then docs/app-privacy.json';
  assert.deepEqual(Object.keys(p.sends.usageEvents).sort(), Object.keys(USAGE_EVENTS).sort(), `usage events: ${fix}`);
  let sql = '';
  await insertUsage({ query: async (text) => { sql = text; return []; } }, [{ props: {} }]);
  const columns = sql.match(/usage_events \(([^)]+)\)/)[1].split(', ');
  assert.deepEqual(Object.keys(p.sends.usageColumns).sort(), columns.sort(), `usage columns: ${fix}`);
  const used = new Set();
  for (const dir of ['../web/', '../ios/App/']) {
    const root = new URL(dir, import.meta.url);
    for (const f of readdirSync(root, { recursive: true }).filter((x) => /\.(js|ts|tsx|swift)$/.test(x) && !/node_modules|public/.test(x))) {
      for (const m of readFileSync(new URL(String(f).replaceAll('\\', '/'), root), 'utf8').matchAll(/\/api\/[a-z][a-z-]*/g)) used.add(m[0]);
    }
  }
  assert.deepEqual([...used].sort(), Object.keys(p.sends.addresses).sort(), `server addresses: ${fix}`);
  const known = new Set([...Object.keys(p.label), ...Object.keys(p.notOnLabelYet)]);
  const sent = new Set(Object.values(p.sends).flatMap((group) => Object.values(group).flat()));
  for (const type of sent) assert.ok(known.has(type), `${type} is sent but not on the label: ${fix}`);
  for (const type of Object.keys(p.label)) assert.ok(sent.has(type), `${type} is on the label but nothing sends it`);
  // The one known gap. This list only shrinks.
  for (const type of Object.keys(p.notOnLabelYet)) assert.ok(['Performance Data'].includes(type), `${type}: add it to the label instead of the waiting list`);
  const widget = readFileSync(new URL('../ios/App/SkellyWidget/SkellyWidget.swift', import.meta.url), 'utf8');
  const fetches = [...widget.matchAll(/fetch\("([^"]+)"/g)].map((m) => m[1]);
  assert.ok(fetches.length >= 2);
  for (const f of fetches) assert.doesNotMatch(f, /lat|lng|coordinate|here/i, `widget sends location in ${f}`);
  assert.doesNotMatch(widget, /URLQueryItem\(name: "(lat|lng|ll|near)"/, 'widget puts location in a link');
});

// Dec 5 2026: ios/checks/RankingCheck.swift had top-level statements, which swiftc refuses when it
// compiles more than one file, and every Mac build failed on it. Each Swift check is an @main type
// and every swiftc line compiles with -parse-as-library.
test('Swift checks compile as libraries with an @main entry point', () => {
  const dir = new URL('../ios/checks/', import.meta.url);
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.swift'))) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    assert.match(src, /^@main\s*\nstruct /m, `${f} needs an @main struct`);
    const top = src.split('\n').filter((l) => /^(let|var|for|if|print|exit|try)\b/.test(l));
    assert.deepEqual(top, [], `${f} has top-level statements`);
  }
  for (const wf of ['ios-app.yml', 'test.yml']) {
    const y = readFileSync(new URL(`../.github/workflows/${wf}`, import.meta.url), 'utf8');
    for (const line of y.split('\n').filter((l) => l.includes('swiftc '))) assert.match(line, /-parse-as-library/, `${wf}: ${line.trim()}`);
  }
});

// Dec 5 2026: signing the archive failed twice: automatic signing means development signing
// (needs a registered device; the team has none), and forcing "Apple Distribution" conflicts with
// automatic signing. The archive is built unsigned and the App Store export signs it.
test('the TestFlight archive is unsigned and the export signs it for the App Store', () => {
  const y = readFileSync(new URL('../.github/workflows/testflight.yml', import.meta.url), 'utf8');
  const a = y.indexOf('xcodebuild -project');
  const archive = y.slice(a, y.indexOf(' archive', a) + 8);
  assert.match(archive, /CODE_SIGNING_ALLOWED=NO/);
  assert.doesNotMatch(archive, /CODE_SIGN_IDENTITY|allowProvisioningUpdates|AUTH\[@\]/, 'no signing settings on the archive');
  const e = y.indexOf('xcodebuild -exportArchive');
  assert.ok(e > a, 'there is an export step');
  assert.match(y.slice(e, y.indexOf('\n', y.indexOf('AUTH[@]', e))), /AUTH\[@\]/, 'the export signs with the API key');
  const opts = readFileSync(new URL('../ios/ExportOptions.plist', import.meta.url), 'utf8');
  assert.match(opts, /<key>method<\/key>\s*<string>app-store-connect<\/string>/);
  assert.match(opts, /<key>signingStyle<\/key>\s*<string>automatic<\/string>/);
});

// "Near me" said "Set your city" with location allowed (Dec 6 2026): the widget only read
// CLLocationManager().location, iOS's cached fix, which a widget process almost never has. It must
// ask for a fix, keep the last one, and not tell someone who allowed location to allow it.
test('the widget asks for a location fix instead of reading a cached one', () => {
  const src = readFileSync(new URL('../ios/App/SkellyWidget/SkellyWidget.swift', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /CLLocationManager\(\)\.location/, 'a bare cached read: use WidgetLocation.current()');
  assert.match(src, /requestLocation\(\)/, 'asks CoreLocation for a fix');
  assert.match(src, /UserDefaults\.standard\.set\(/, 'keeps the last fix for when a new one is slow');
  assert.match(src, /entry\.locating \?/, 'a widget that is still locating says so');
  const plist = readFileSync(new URL('../ios/App/SkellyWidget/Info.plist', import.meta.url), 'utf8');
  assert.match(plist, /NSWidgetWantsLocation<\/key>\s*<true\/>/, 'the widget declares it uses location');
});

// Dec 20 2026: back in Austin, the widget still showed Houston and "No events nearby". Its kept fix
// counted forever, so once it couldn't get a new one it stayed in the last city for good. Guard the
// pattern: everything the widget keeps (a place, a page) is read with its age, iOS's own fix too, and
// the app asks the widget to look again whenever it opens.
test('the widget never treats a place or page it kept as current without its age', () => {
  const src = readFileSync(new URL('../ios/App/SkellyWidget/SkellyWidget.swift', import.meta.url), 'utf8');
  const lines = src.split('\n');
  const reads = lines.flatMap((l, i) => (/UserDefaults\.standard\.(array|object|double|string|value)\(forKey:/.test(l) ? [i] : []));
  assert.ok(reads.length >= 3, 'the kept place and pages are found');
  for (const i of reads) assert.match(lines.slice(i, i + 3).join('\n'), /timeIntervalSince1970 - v\[\d\] </, `line ${i + 1} reads a kept value without its age`);
  for (const m of src.matchAll(/manager\.location\b.*/g)) assert.match(m[0], /timestamp/, "iOS's last fix is used only when it is recent");
  assert.match(src, /static let keepFor: TimeInterval = (\d+) \* 60/);
  assert.ok(Number(src.match(/keepFor: TimeInterval = (\d+) \* 60/)[1]) <= 120, 'a kept fix stops counting within two hours');
  assert.match(src, /isAuthorizedForWidgetUpdates/, 'says how to let the widget look when iOS gives it no fix');
  const app = readFileSync(new URL('../ios/App/App/CapacitorView.swift', import.meta.url), 'utf8');
  assert.match(app, /didBecomeActiveNotification[\s\S]{0,200}WidgetCenter\.shared\.reloadAllTimelines\(\)/, 'opening the app makes the widget look again');
});

// Dec 10 2026: the medium widget cut off the title ("…Milwood Market o") and hid the chip. The
// poster's art was a scaledToFill Image placed as a ZStack child, which sizes the stack to the
// image rather than the slot. Guard the pattern in every Swift view in the app and widget: an
// image that fills (scaledToFill / aspectRatio .fill) is only ever drawn as a .background, and a
// view built on one fills its slot with a frame first.
test('fill images in the iPhone app and widget never size their view', () => {
  const roots = ['../ios/App/SkellyWidget/', '../ios/App/App/'];
  const files = roots.flatMap((r) => readdirSync(new URL(r, import.meta.url))
    .filter((f) => f.endsWith('.swift')).map((f) => new URL(r + f, import.meta.url)));
  let checked = 0;
  for (const file of files) {
    const src = readFileSync(file, 'utf8').replace(/\/\/.*$/gm, '');
    const fills = /\.scaledToFill\(\)|aspectRatio\([^)]*contentMode:\s*\.fill/;
    // Named views that hold a fill image (`var art: some View { … scaledToFill() … }`).
    const ranges = [];
    const named = [...src.matchAll(/(?:var|func) (\w+)[^{\n]*some View\s*\{/g)].filter((m) => {
      let depth = 0, i = src.indexOf('{', m.index);
      const start = i;
      for (; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) break; }
      const hit = m[1] !== 'body' && fills.test(src.slice(start, i));
      if (hit) ranges.push([start, i]);
      return hit;
    }).map((m) => m[1]);
    for (const name of named) {
      checked++;
      // Standalone uses only: not `pick.art`, not an `art:` argument label, not its declaration.
      const uses = [...src.matchAll(new RegExp(`^.*(?<![.\\w"-])${name}(?![\\w:("-]).*$`, 'gm'))].map((m) => m[0])
        .filter((l) => !/(?:var|func) /.test(l));
      assert.ok(uses.length > 0, `${name} is never drawn`);
      for (const l of uses) assert.match(l, /\.background\s*[({]/, `${file.pathname.split('/').pop()}: ${name} (a fill image) is drawn outside a .background: ${l.trim()}`);
    }
    // A fill image anywhere else must sit on a .background line itself.
    for (const m of src.matchAll(new RegExp(fills.source, 'g'))) {
      if (ranges.some(([a, b]) => m.index > a && m.index < b)) continue;
      const line = src.slice(src.lastIndexOf('\n', m.index) + 1, src.indexOf('\n', m.index));
      assert.match(line, /\.background/, `${file.pathname.split('/').pop()}: fill image outside a .background: ${line.trim()}`);
    }
  }
  assert.ok(checked >= 1, 'the poster art was found and checked');
  const w = readFileSync(new URL('../ios/App/SkellyWidget/SkellyWidget.swift', import.meta.url), 'utf8');
  const poster = w.slice(w.indexOf('struct Poster: View'), w.indexOf('enum Palette'));
  assert.match(poster, /\.frame\(maxWidth: \.infinity, maxHeight: \.infinity[^)]*\)\s*\n\s*\.background \{ art \}/,
    'the poster fills its slot before the art is laid behind it');
});
