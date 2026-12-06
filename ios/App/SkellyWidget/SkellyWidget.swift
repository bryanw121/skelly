// Skelly's home screen widget (mock: "Chosen: Poster, by mode", Dec 5 2026). Each pick is a
// poster: the kind's art, a top line (kind and dates, or level · price), the title, and a chip with
// when and how far. Small shows 1, medium 2, large a big one and 2 more.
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
    static var description = IntentDescription("The nearest things on this week.")
    @Parameter(title: "Show", default: .events) var show: ShowOption
    @Parameter(title: "Where") var place: PlaceEntity?
}

// MARK: Data

enum Store {
    static let site = URL(string: "https://skellyevents.com/data/")!
    static func cacheURL(_ name: String) -> URL {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("skelly-\(name)")
    }
    /// Fresh copy if the network answers, else the last one kept (offline still shows something).
    static func fetch<T: Decodable>(_ path: String, as: T.Type) async throws -> T {
        let cache = cacheURL(path.replacingOccurrences(of: "/", with: "-"))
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
    static func cities() async throws -> CityIndex { try await fetch("index.json", as: CityIndex.self) }
}

// MARK: Timeline

struct Entry: TimelineEntry {
    let date: Date
    let topic: Topic
    let picks: [Pick]
    let cityName: String?
    let cityId: String?
    let needsCity: Bool
    /// Location is allowed but no fix came yet: say so, don't tell them to allow it.
    var locating = false
}

struct Provider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> Entry { Entry.sample }
    func snapshot(for configuration: ConfigIntent, in context: Context) async -> Entry {
        context.isPreview ? Entry.sample : await entry(configuration)
    }
    func timeline(for configuration: ConfigIntent, in context: Context) async -> Timeline<Entry> {
        let e = await entry(configuration)
        return Timeline(entries: [e], policy: .after(Date().addingTimeInterval(e.locating ? 5 * 60 : 30 * 60)))
    }

    func entry(_ c: ConfigIntent) async -> Entry {
        let topic = c.show.topic, now = Date()
        let index = try? await Store.cities()
        let wantsHere = c.place == nil || c.place?.id == PlaceEntity.nearMe.id
        let located = wantsHere ? await WidgetLocation.current() : .unknown
        var here: CLLocationCoordinate2D?
        if case .here(let h) = located { here = h }
        var city: CityIndex.City?
        if let id = c.place?.id, id != PlaceEntity.nearMe.id { city = index?.regions.first { $0.id == id } }
        else if let here, let index { city = Ranking.nearestCity(index, at: (here.latitude, here.longitude)) }
        guard let city else {
            if case .notAllowed = located {
                return Entry(date: now, topic: topic, picks: [], cityName: nil, cityId: nil, needsCity: true)
            }
            return Entry(date: now, topic: topic, picks: [], cityName: nil, cityId: nil, needsCity: true, locating: true)
        }
        let at = wantsHere && here != nil
            ? (here!.latitude, here!.longitude) : (city.center[0], city.center[1])
        let tz = city.timezone.flatMap(TimeZone.init(identifier:)) ?? .current
        guard let feed = try? await Store.fetch("widget/\(city.id).json", as: WidgetFeed.self) else {
            return Entry(date: now, topic: topic, picks: [], cityName: city.name, cityId: city.id, needsCity: false)
        }
        return Entry(date: now, topic: topic, picks: Ranking.picks(feed, topic: topic, at: at, now: now, tz: tz),
                     cityName: city.name, cityId: city.id, needsCity: false)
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
    var body: some View {
        ZStack(alignment: .bottomLeading) {
            art
            LinearGradient(colors: [.clear, .black.opacity(0.66)], startPoint: .center, endPoint: .bottom)
            VStack(alignment: .leading, spacing: 2) {
                Text(pick.accent)
                    .font(.system(size: big ? 12 : 10, weight: .heavy)).foregroundStyle(.white.opacity(0.92))
                    .lineLimit(1).minimumScaleFactor(0.7)
                Text(pick.title)
                    .font(.system(size: big ? 26 : 16, weight: .black)).foregroundStyle(.white)
                    .lineLimit(2).minimumScaleFactor(0.75)
                if !pick.place.isEmpty {
                    Text(pick.place).font(.system(size: big ? 13 : 11, weight: .semibold))
                        .foregroundStyle(.white.opacity(0.9)).lineLimit(1).minimumScaleFactor(0.8)
                }
            }
            .padding(big ? 16 : 11)
        }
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
            Text(entry.locating ? "Finding where you are. Or long-press › Edit Widget to pick a city." : entry.needsCity ? "Allow location for Skelly in Settings, or long-press › Edit Widget to pick a city." : "Tap to see \(entry.cityName ?? "your city") in Skelly.")
                .font(.system(size: 12)).foregroundStyle(Palette.muted)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .padding(4)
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
                    VStack(spacing: 8) {
                        link(entry.picks[0]) { Poster(pick: entry.picks[0], big: true) }
                        HStack(spacing: 8) {
                            ForEach(Array(entry.picks.dropFirst().prefix(2).enumerated()), id: \.offset) { _, p in
                                link(p) { Poster(pick: p) }
                            }
                        }
                    }
                default:
                    HStack(spacing: 8) {
                        ForEach(Array(entry.picks.prefix(2).enumerated()), id: \.offset) { _, p in
                            link(p) { Poster(pick: p) }
                        }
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
        .description("The nearest events or games this week.")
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
// so a slow or failed fix still shows the city the phone was last in.

enum WidgetLocation {
    enum Result { case here(CLLocationCoordinate2D), notAllowed, unknown }

    private static let key = "skelly.widget.lastLocation"

    static func current(timeout: TimeInterval = 6) async -> Result {
        let manager = CLLocationManager()
        switch manager.authorizationStatus {
        case .denied, .restricted: return remembered().map(Result.here) ?? .notAllowed
        case .notDetermined: return remembered().map(Result.here) ?? .notAllowed
        default: break
        }
        if let fix = await fresh(timeout: timeout) ?? manager.location?.coordinate {
            remember(fix)
            return .here(fix)
        }
        return remembered().map(Result.here) ?? .unknown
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
        UserDefaults.standard.set([r(c.latitude), r(c.longitude)], forKey: key)
    }

    private static func remembered() -> CLLocationCoordinate2D? {
        guard let v = UserDefaults.standard.array(forKey: key) as? [Double], v.count == 2 else { return nil }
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
