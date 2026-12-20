// Skelly's home screen widget (mock: "Chosen: Poster, by mode", Dec 5 2026). Each pick is a
// poster: the kind's art, a top line (kind and dates, or level · price), the title, and a chip with
// when and how far. Small shows 1; medium 1 and large 4 at a time, with ‹ › to flip through up to
// 12 without opening the app (#377).
import WidgetKit
import SwiftUI
import AppIntents
import CoreLocation

// MARK: Edit Widget choices

enum ShowOption: String, AppEnum {
    case events, volleyball, pickleball, ice_skating
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Show"
    static var caseDisplayRepresentations: [ShowOption: DisplayRepresentation] = [
        .events: "Events", .volleyball: "Volleyball", .pickleball: "Pickleball", .ice_skating: "Ice skating",
    ]
    var topic: Topic { Topic(rawValue: rawValue) ?? .events }
}

/// A city, or "Near me". The cities come from the site's list, so a new city needs no app update.
struct PlaceEntity: AppEntity {
    static let nearMe = PlaceEntity(id: "near", name: "Near me")
    let id: String
    let name: String
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Where"
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
    static var defaultQuery = PlaceQuery()
}

struct PlaceQuery: EntityQuery {
    func entities(for identifiers: [String]) async throws -> [PlaceEntity] {
        try await suggestedEntities().filter { identifiers.contains($0.id) }
    }
    func suggestedEntities() async throws -> [PlaceEntity] {
        let cities = (try? await Store.cities())?.regions ?? []
        return [.nearMe] + cities.map { PlaceEntity(id: $0.id, name: $0.name) }
    }
    func defaultResult() async -> PlaceEntity? { .nearMe }
}

struct ConfigIntent: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Skelly"
    static var description = IntentDescription("What's on near you, soonest first.")
    @Parameter(title: "Show", default: .events) var show: ShowOption
    @Parameter(title: "Where") var place: PlaceEntity?
}

// MARK: Flipping (#377)

/// Where each widget is in its picks. Keyed by size and its Edit Widget choices, so a medium and a
/// large widget flip on their own. A page older than half an hour is forgotten: the widget goes
/// back to the nearest picks, as the next refresh would.
enum PageStore {
    static let maxAge: TimeInterval = 30 * 60
    static func key(_ family: String, _ c: ConfigIntent) -> String {
        "skelly.widget.page.\(family).\(c.show.rawValue).\(c.place?.id ?? PlaceEntity.nearMe.id)"
    }
    static func page(_ key: String, now: Date = Date()) -> Int {
        guard let v = UserDefaults.standard.array(forKey: key) as? [Double], v.count == 2,
              now.timeIntervalSince1970 - v[1] < maxAge else { return 0 }
        return Int(v[0])
    }
    /// True for the redraw right after ‹ ›.
    static func justFlipped(_ key: String, now: Date = Date()) -> Bool {
        guard let v = UserDefaults.standard.array(forKey: key) as? [Double], v.count == 2 else { return false }
        return now.timeIntervalSince1970 - v[1] < 60
    }
    static func set(_ key: String, _ page: Int, now: Date = Date()) {
        UserDefaults.standard.set([Double(page), now.timeIntervalSince1970], forKey: key)
    }
}

/// ‹ or ›: runs in the widget, which WidgetKit then redraws; the app doesn't open.
struct FlipIntent: AppIntent {
    static var title: LocalizedStringResource = "Flip through picks"
    static var isDiscoverable = false
    @Parameter(title: "Widget") var key: String
    @Parameter(title: "Step") var step: Int
    @Parameter(title: "Pages") var pages: Int
    init() {}
    init(key: String, step: Int, pages: Int) { self.key = key; self.step = step; self.pages = pages }
    func perform() async throws -> some IntentResult {
        let n = max(1, pages)
        PageStore.set(key, ((PageStore.page(key) + step) % n + n) % n)
        return .result()
    }
}

// MARK: Data

enum Store {
    static let site = URL(string: "https://skellyevents.com/data/")!
    static func cacheURL(_ name: String) -> URL {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("skelly-\(name)")
    }
    /// Fresh copy if the network answers, else the last one kept (offline still shows something).
    /// `fresh`: a kept copy younger than this is used without asking the network (a flip redraws
    /// the widget, and shouldn't wait on the network to show the next pick).
    static func fetch<T: Decodable>(_ path: String, as: T.Type, fresh: TimeInterval = 0) async throws -> T {
        let cache = cacheURL(path.replacingOccurrences(of: "/", with: "-"))
        if fresh > 0, let at = (try? FileManager.default.attributesOfItem(atPath: cache.path))?[.modificationDate] as? Date,
           Date().timeIntervalSince(at) < fresh, let data = try? Data(contentsOf: cache),
           let value = try? JSONDecoder().decode(T.self, from: data) {
            return value
        }
        do {
            var req = URLRequest(url: site.appendingPathComponent(path)); req.timeoutInterval = 15
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard (resp as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
            let value = try JSONDecoder().decode(T.self, from: data)
            try? data.write(to: cache)
            return value
        } catch {
            return try JSONDecoder().decode(T.self, from: Data(contentsOf: cache))
        }
    }
    static func cities(fresh: TimeInterval = 0) async throws -> CityIndex { try await fetch("index.json", as: CityIndex.self, fresh: fresh) }
}

// MARK: Timeline

struct Entry: TimelineEntry {
    var date: Date
    let topic: Topic
    var picks: [Pick]
    let cityName: String?
    let cityId: String?
    let needsCity: Bool
    /// Location is allowed but no fix came yet: say so, don't tell them to allow it.
    var locating = false
    /// Which page of picks this widget is on, and the key its ‹ › buttons flip (#377).
    var page = 0
    var pageKey = ""
}

struct Provider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> Entry { Entry.sample }
    func snapshot(for configuration: ConfigIntent, in context: Context) async -> Entry {
        context.isPreview ? Entry.sample : await entry(configuration, family: context.family).0
    }
    /// One entry per redraw moment (Ranking.redrawDates), each ranked for its own time, so "Now",
    /// "In 40 min" and what's listed stay true between reloads (Dec 15 2026: a single entry kept
    /// saying "Now" after things ended). Reloads for fresh data every 30 minutes as before; the
    /// entries run on for 6 hours in case iOS reloads later than asked.
    func timeline(for configuration: ConfigIntent, in context: Context) async -> Timeline<Entry> {
        let (e, rank) = await entry(configuration, family: context.family)
        let reload = Date().addingTimeInterval(e.locating ? 5 * 60 : 30 * 60)
        guard let rank else { return Timeline(entries: [e], policy: .after(reload)) }
        let entries = Ranking.redrawDates(from: e.date, picks: e.picks, hours: 6, rank.tz).map { d -> Entry in
            var x = e
            x.date = d
            x.picks = d == e.date ? e.picks : rank.at(d)
            return x
        }
        return Timeline(entries: entries, policy: .after(reload))
    }

    func entry(_ c: ConfigIntent, family: WidgetFamily) async -> (Entry, Ranker?) {
        let key = PageStore.key("\(family)", c)
        let got = await picks(c, flipping: PageStore.justFlipped(key))
        var e = got.0
        e.pageKey = key
        e.page = PageStore.page(e.pageKey)
        return (e, got.1)
    }

    /// Ranks the same feed for another moment.
    struct Ranker {
        let tz: TimeZone
        let at: (Date) -> [Pick]
    }

    /// `flipping`: the redraw after ‹ ›, which uses the kept feed and the last place (a few
    /// minutes old at most) rather than waiting on the network and a location fix.
    func picks(_ c: ConfigIntent, flipping: Bool) async -> (Entry, Ranker?) {
        let topic = c.show.topic, now = Date()
        let fresh: TimeInterval = flipping ? 10 * 60 : 0
        let index = try? await Store.cities(fresh: fresh)
        let wantsHere = c.place == nil || c.place?.id == PlaceEntity.nearMe.id
        let located = wantsHere ? await WidgetLocation.current(recent: flipping ? 10 * 60 : 0) : .unknown
        var here: CLLocationCoordinate2D?
        if case .here(let h) = located { here = h }
        var city: CityIndex.City?
        if let id = c.place?.id, id != PlaceEntity.nearMe.id { city = index?.regions.first { $0.id == id } }
        else if let here, let index { city = Ranking.nearestCity(index, at: (here.latitude, here.longitude)) }
        guard let city else {
            if case .notAllowed = located {
                return (Entry(date: now, topic: topic, picks: [], cityName: nil, cityId: nil, needsCity: true), nil)
            }
            return (Entry(date: now, topic: topic, picks: [], cityName: nil, cityId: nil, needsCity: true, locating: true), nil)
        }
        let at = wantsHere && here != nil
            ? (here!.latitude, here!.longitude) : (city.center[0], city.center[1])
        let tz = city.timezone.flatMap(TimeZone.init(identifier:)) ?? .current
        guard let feed = try? await Store.fetch("widget/\(city.id).json", as: WidgetFeed.self, fresh: fresh) else {
            return (Entry(date: now, topic: topic, picks: [], cityName: city.name, cityId: city.id, needsCity: false), nil)
        }
        let rank = Ranker(tz: tz) { d in Array(Ranking.picks(feed, topic: topic, at: at, now: d, tz: tz).prefix(Paging.maxPicks)) }
        return (Entry(date: now, topic: topic, picks: rank.at(now),
                      cityName: city.name, cityId: city.id, needsCity: false), rank)
    }
}

extension Entry {
    static let sample = Entry(date: Date(), topic: .volleyball, picks: [
        Pick(id: "a", title: "Open play", art: "art-volleyball", accent: "B/BB · $10", chip: "In 40 min · 1.4 mi",
             place: "Example Gym", miles: 1.4, starts: Date(), isNow: false, url: "https://skellyevents.com/"),
        Pick(id: "b", title: "Beach doubles", art: "art-volleyball-beach", accent: "ALL LEVELS · FREE", chip: "Sun 10 AM · 4.2 mi",
             place: "Example Park", miles: 4.2, starts: Date(), isNow: false, url: "https://skellyevents.com/"),
        Pick(id: "c", title: "Evening skate", art: "art-skate", accent: "PUBLIC SKATE · $14", chip: "Today 7:30 PM · 3.0 mi",
             place: "Example Rink", miles: 3, starts: Date(), isNow: false, url: "https://skellyevents.com/"),
    ], cityName: "Example City", cityId: nil, needsCity: false)
}

// MARK: Links

/// Skelly's own pages open inside the app (skelly://open?<the page's query>); a sign-up page on
/// another site opens straight in Safari.
func openURL(_ s: String) -> URL? {
    guard let u = URLComponents(string: s) else { return nil }
    if u.host == "skellyevents.com" || u.host == "www.skellyevents.com" {
        var c = URLComponents(); c.scheme = "skelly"; c.host = "open"; c.percentEncodedQuery = u.percentEncodedQuery
        return c.url
    }
    return u.url
}
func cityURL(_ id: String?, _ topic: Topic) -> URL? {
    var c = URLComponents(); c.scheme = "skelly"; c.host = "open"
    var q: [URLQueryItem] = []
    if let id { q.append(URLQueryItem(name: "region", value: id)) }
    q.append(topic == .events ? URLQueryItem(name: "view", value: "events")
                              : URLQueryItem(name: "sport", value: topic.rawValue))
    c.queryItems = q
    return c.url
}

// MARK: Views

struct Poster: View {
    let pick: Pick
    var big = false
    /// Full colour even on a tinted (iOS 18) home screen, where images would otherwise be recoloured.
    @ViewBuilder var art: some View {
        if #available(iOS 18.0, *) {
            Image(pick.art).resizable().widgetAccentedRenderingMode(.fullColor).scaledToFill()
        } else {
            Image(pick.art).resizable().scaledToFill()
        }
    }
    // The art is a background, never a layout child: a scaledToFill image as a ZStack child sizes the
    // ZStack to the image, wider and taller than the slot, so the clip cut off the title, the place
    // and the chip (Dec 10 2026, medium widget). test/widget-ios.test.mjs keeps every fill image in
    // a .background.
    var body: some View {
        ZStack(alignment: .bottomLeading) {
            LinearGradient(colors: [.clear, .black.opacity(0.66)], startPoint: .center, endPoint: .bottom)
            VStack(alignment: .leading, spacing: 2) {
                Text(pick.accent)
                    .font(.system(size: big ? 12 : 10, weight: .heavy)).foregroundStyle(.white.opacity(0.92))
                    .lineLimit(1).minimumScaleFactor(0.7)
                Text(pick.title)
                    .font(.system(size: big ? 22 : 16, weight: .black)).foregroundStyle(.white)
                    .lineLimit(2).minimumScaleFactor(0.7).truncationMode(.tail)
                if !pick.place.isEmpty {
                    Text(pick.place).font(.system(size: big ? 13 : 11, weight: .semibold))
                        .foregroundStyle(.white.opacity(0.9)).lineLimit(1).minimumScaleFactor(0.8)
                }
            }
            .padding(.horizontal, big ? 16 : 11).padding(.bottom, big ? 14 : 11)
            // Below the chip: room for the chip at the top, so the text never runs under it.
            .padding(.top, big ? 44 : 38)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
        .background { art }
        .clipped()
        .overlay(alignment: .topLeading) {
            Text(pick.chip)
                .font(.system(size: 11, weight: .heavy)).foregroundStyle(Color(red: 0.08, green: 0.13, blue: 0.17))
                .lineLimit(1).minimumScaleFactor(0.75)
                .padding(.horizontal, 8).padding(.vertical, 4)
                .background(.white, in: Capsule())
                .padding(big ? 12 : 9)
        }
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

/// Widget colours, light and dark (the site's tokens: --panel, --ink, --muted, --accent).
enum Palette {
    static let panel = Color(light: (1, 1, 1), dark: (0.07, 0.09, 0.13))
    static let ink = Color(light: (0.08, 0.13, 0.17), dark: (0.91, 0.93, 0.95))
    static let muted = Color(light: (0.31, 0.36, 0.40), dark: (0.67, 0.71, 0.75))
    static let accent = Color(light: (0.12, 0.31, 0.82), dark: (0.48, 0.64, 1))
}
extension Color {
    init(light: (Double, Double, Double), dark: (Double, Double, Double)) {
        self.init(uiColor: UIColor { t in
            let c = t.userInterfaceStyle == .dark ? dark : light
            return UIColor(red: c.0, green: c.1, blue: c.2, alpha: 1)
        })
    }
}

struct EmptyState: View {
    let entry: Entry
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Image(systemName: entry.needsCity ? "location" : "calendar")
                .font(.system(size: 22, weight: .semibold)).foregroundStyle(Palette.accent)
            Text(entry.needsCity ? "Set your city" : "No \(entry.topic == .events ? "events" : entry.topic.rawValue.replacingOccurrences(of: "_", with: " ")) nearby this week")
                .font(.system(size: 15, weight: .bold)).foregroundStyle(Palette.ink)
            Text(entry.locating ? "Finding where you are. Or long-press › Edit Widget to pick a city." : entry.needsCity ? "In Settings › Skelly › Location, pick While Using the App or Widgets. Or long-press › Edit Widget to pick a city." : "Tap to see \(entry.cityName ?? "your city") in Skelly.")
                .font(.system(size: 12)).foregroundStyle(Palette.muted)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .padding(4)
    }
}

/// ‹ "2 of 8" ›. Each arrow is a 44-pt button running FlipIntent; the count says where you are.
struct Flipper: View {
    let entry: Entry
    let per: Int
    let vertical: Bool
    var body: some View {
        let pages = Paging.pageCount(entry.picks.count, per: per)
        let label = Text(Paging.label(page: entry.page, count: entry.picks.count, per: per))
            .font(.system(size: 12, weight: .bold)).foregroundStyle(Palette.muted)
            .lineLimit(1).minimumScaleFactor(0.7)
        let back = arrow("chevron.left", step: -1, pages: pages, name: "Previous")
        let next = arrow("chevron.right", step: 1, pages: pages, name: "Next")
        if vertical {
            VStack(spacing: 2) { back; label; next }.frame(width: 44)
        } else {
            HStack(spacing: 8) { back; label; next }.frame(height: 30)
        }
    }
    func arrow(_ symbol: String, step: Int, pages: Int, name: String) -> some View {
        Button(intent: FlipIntent(key: entry.pageKey, step: step, pages: pages)) {
            Image(systemName: symbol)
                .font(.system(size: 15, weight: .bold)).foregroundStyle(Palette.accent)
                .frame(width: 44, height: vertical ? 44 : 30)
                .background(Palette.accent.opacity(0.12), in: Circle().inset(by: vertical ? 6 : 0))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(name)
    }
}

struct SkellyWidgetView: View {
    @Environment(\.widgetFamily) var family
    let entry: Entry
    var body: some View {
        Group {
            if entry.picks.isEmpty {
                EmptyState(entry: entry)
            } else {
                switch family {
                case .systemSmall:
                    Poster(pick: entry.picks[0])
                case .systemLarge:
                    // Four at a time, two by two, with ‹ 1–4 of 8 › under them.
                    let shown = Paging.slice(entry.picks, page: entry.page, per: 4)
                    VStack(spacing: 8) {
                        ForEach(0..<2, id: \.self) { row in
                            HStack(spacing: 8) {
                                ForEach(0..<2, id: \.self) { col in
                                    let i = row * 2 + col
                                    if i < shown.count { link(shown[i]) { Poster(pick: shown[i]) } }
                                    else { Color.clear }
                                }
                            }
                        }
                        if entry.picks.count > 4 { Flipper(entry: entry, per: 4, vertical: false) }
                    }
                default:
                    // One at a time, with ‹ 2 of 8 › beside it.
                    let shown = Paging.slice(entry.picks, page: entry.page, per: 1)
                    HStack(spacing: 6) {
                        if let p = shown.first { link(p) { Poster(pick: p, big: true) } }
                        if entry.picks.count > 1 { Flipper(entry: entry, per: 1, vertical: true) }
                    }
                }
            }
        }
        .padding(family == .systemSmall && !entry.picks.isEmpty ? 0 : 10)
        .widgetURL(family == .systemSmall ? entry.picks.first.flatMap { openURL($0.url) } : cityURL(entry.cityId, entry.topic))
        .containerBackground(Palette.panel, for: .widget)
    }
    @ViewBuilder func link<V: View>(_ p: Pick, @ViewBuilder _ v: () -> V) -> some View {
        if let u = openURL(p.url) { Link(destination: u) { v() } } else { v() }
    }
}

struct SkellyWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "SkellyWidget", intent: ConfigIntent.self, provider: Provider()) { entry in
            SkellyWidgetView(entry: entry)
        }
        .configurationDisplayName("Near you")
        .description("Events or games near you, soonest first. Tap ‹ › to see more.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
        .contentMarginsDisabled()
    }
}

@main
struct SkellyWidgets: WidgetBundle {
    var body: some Widget { SkellyWidget() }
}

// MARK: Location

// Where the phone is, for "Near me". A widget has no cached location of its own, so
// the cached fix (the location manager's .location) was nearly always nil and "Near me" said "Set your city" even with
// location allowed (Dec 6 2026). Ask for a fresh fix (a few seconds at most), and keep the last one
// so a slow or failed fix still shows the city the phone was last in, for a while.
//
// Only for a while (Dec 20 2026, Bryan back in Austin, the widget still on Houston saying nothing was
// nearby): a kept fix used to count forever, so a widget that couldn't get a new one stayed in the
// last city for good. A fix older than `keepFor` is no answer: the widget says it is looking, or how
// to let it look, instead of showing another city. Guard: test/widget-ios.test.mjs.

enum WidgetLocation {
    enum Result { case here(CLLocationCoordinate2D), notAllowed, unknown }

    private static let key = "skelly.widget.lastLocation"
    /// How long a fix still says where the phone is: a drive between two cities is longer than this.
    static let keepFor: TimeInterval = 90 * 60

    /// `recent` > 0: a fix kept within that many seconds is used as is (a flip redraw).
    static func current(timeout: TimeInterval = 6, recent: TimeInterval = 0) async -> Result {
        if recent > 0, let kept = remembered(within: recent) { return .here(kept) }
        let manager = CLLocationManager()
        switch manager.authorizationStatus {
        case .denied, .restricted, .notDetermined: return remembered(within: keepFor).map(Result.here) ?? .notAllowed
        default: break
        }
        let system = manager.location.flatMap { -$0.timestamp.timeIntervalSinceNow < keepFor ? $0.coordinate : nil }
        if let fix = await fresh(timeout: timeout) ?? system {
            remember(fix)
            return .here(fix)
        }
        if let kept = remembered(within: keepFor) { return .here(kept) }
        // "While Using the App" without "or Widgets": the widget is never given a fix, so say how to allow it.
        return manager.isAuthorizedForWidgetUpdates ? .unknown : .notAllowed
    }

    /// One fix (CLLocationManager.requestLocation, what Apple documents for widgets), or nil after `timeout`.
    private static func fresh(timeout: TimeInterval) async -> CLLocationCoordinate2D? {
        await withTaskGroup(of: CLLocationCoordinate2D?.self) { group in
            let finder = await OneFix()
            group.addTask { await finder.find() }
            group.addTask {
                try? await Task.sleep(nanoseconds: UInt64(timeout * 1_000_000_000))
                return nil
            }
            let first = await group.next() ?? nil
            group.cancelAll()
            await finder.stop()
            return first
        }
    }
    /// Rounded to about a kilometre: enough to pick the city and sort by distance.
    private static func remember(_ c: CLLocationCoordinate2D) {
        let r = { (v: Double) in (v * 100).rounded() / 100 }
        UserDefaults.standard.set([r(c.latitude), r(c.longitude), Date().timeIntervalSince1970], forKey: key)
    }

    /// The kept fix, if it is younger than `age` seconds.
    private static func remembered(within age: TimeInterval) -> CLLocationCoordinate2D? {
        guard let v = UserDefaults.standard.array(forKey: key) as? [Double], v.count == 3,
              Date().timeIntervalSince1970 - v[2] < age else { return nil }
        return CLLocationCoordinate2D(latitude: v[0], longitude: v[1])
    }
}

/// requestLocation with a delegate, as one async call. Main actor: CLLocationManager wants a run loop.
@MainActor private final class OneFix: NSObject, CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private var waiting: CheckedContinuation<CLLocationCoordinate2D?, Never>?
    /// Set once the time ran out, so a find that starts late returns at once (the group waits for it).
    private var done = false

    func find() async -> CLLocationCoordinate2D? {
        if done { return nil }
        return await withCheckedContinuation { cont in
            waiting = cont
            manager.delegate = self
            manager.desiredAccuracy = kCLLocationAccuracyKilometer
            manager.requestLocation()
        }
    }

    func stop() { done = true; finish(nil) }

    private func finish(_ c: CLLocationCoordinate2D?) {
        waiting?.resume(returning: c)
        waiting = nil
    }

    nonisolated func locationManager(_ m: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        let c = locations.last?.coordinate
        Task { @MainActor in self.finish(c) }
    }

    nonisolated func locationManager(_ m: CLLocationManager, didFailWithError error: Error) {
        Task { @MainActor in self.finish(nil) }
    }
}
