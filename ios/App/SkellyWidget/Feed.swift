// The widget's data: one city's file, data/widget/<region>.json (lib/widget.js writes it), and the
// list of cities, data/index.json. Foundation only, so CI can compile and check the ranking
// without WidgetKit (ios/checks/RankingCheck.swift, test/fixtures/widget-rank.json).
import Foundation

struct RegionRef: Codable, Hashable { let id: String; let name: String }

struct FeedEvent: Codable {
    let id: String
    let title: String
    let kind: String
    let start: String       // YYYY-MM-DD, the city's day
    let end: String?
    let time: String?       // HH:MM
    let endTime: String?
    let venue: String?
    let city: String?
    let lat: Double
    let lng: Double
    let avatar: String?
    let url: String
}

struct FeedSession: Codable {
    let id: String
    let title: String
    let starts: String      // ISO 8601
    let ends: String?
    let venue: String?
    let city: String?
    let lat: Double
    let lng: Double
    let level: String?
    let price: String?
    let url: String
}

struct WidgetFeed: Codable {
    let v: Int
    let generatedAt: String
    let region: RegionRef
    let events: [FeedEvent]
    let sessions: [String: [FeedSession]]
}

struct CityIndex: Codable {
    struct City: Codable { let id: String; let name: String; let timezone: String?; let center: [Double] }
    let regions: [City]
}

/// What the widget can show (Edit Widget › Show). Raw values are the feed's sport keys.
enum Topic: String, CaseIterable, Codable {
    case events, volleyball, pickleball, ice_skating
}

/// One tile: everything a poster draws, already worded.
struct Pick: Equatable {
    let id: String
    let title: String
    let art: String          // asset name, art-<…>
    let accent: String       // top line: kind and dates, or level · price
    let chip: String         // "Now · 0.8 mi", "In 40 min · 1.4 mi", "Sun 8 AM · 2.4 mi"
    let place: String
    let miles: Double
    let starts: Date
    let isNow: Bool
    let url: String
    /// When it's over (nil: its hours aren't listed). The widget redraws at each start and end.
    var ends: Date? = nil
}

enum Ranking {
    static func miles(_ a: (Double, Double), _ b: (Double, Double)) -> Double {
        let r = Double.pi / 180
        let x = pow(sin((b.0 - a.0) * r / 2), 2) + cos(a.0 * r) * cos(b.0 * r) * pow(sin((b.1 - a.1) * r / 2), 2)
        return 7917.6 * asin(min(1, sqrt(x)))
    }

    /// The covered city nearest to `at`, from the city list (no city is named in code).
    static func nearestCity(_ index: CityIndex, at: (Double, Double)) -> CityIndex.City? {
        index.regions.filter { $0.center.count == 2 }
            .min { miles(at, ($0.center[0], $0.center[1])) < miles(at, ($1.center[0], $1.center[1])) }
    }

    static let iso: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return f
    }()
    static func date(_ s: String) -> Date? {
        iso.date(from: s) ?? ISO8601DateFormatter().date(from: s)
    }

    static func cal(_ tz: TimeZone) -> Calendar { var c = Calendar(identifier: .gregorian); c.timeZone = tz; return c }
    static func dayKey(_ d: Date, _ tz: TimeZone) -> String {
        let c = cal(tz).dateComponents([.year, .month, .day], from: d)
        return String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!)
    }
    static func dayDate(_ key: String, time: String?, _ tz: TimeZone) -> Date? {
        let p = key.split(separator: "-").compactMap { Int($0) }
        guard p.count == 3 else { return nil }
        let t = (time ?? "12:00").split(separator: ":").compactMap { Int($0) }
        return cal(tz).date(from: DateComponents(year: p[0], month: p[1], day: p[2], hour: t.first ?? 12, minute: t.count > 1 ? t[1] : 0))
    }

    static func clock(_ d: Date, _ tz: TimeZone) -> String {
        let c = cal(tz).dateComponents([.hour, .minute], from: d)
        let h = c.hour ?? 0, m = c.minute ?? 0
        return "\(h % 12 == 0 ? 12 : h % 12)\(m == 0 ? "" : String(format: ":%02d", m)) \(h < 12 ? "AM" : "PM")"
    }
    static let weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    static let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    static func weekday(_ d: Date, _ tz: TimeZone) -> String { weekdays[cal(tz).component(.weekday, from: d) - 1] }

    /// "Now", "In 40 min", "6 PM" (today), "Sun 8 AM"; with no time listed, just the day: "Today", "Sun".
    /// "Now" only for something inside its listed hours (Dec 7 / Dec 15 2026, Bryan: "if unsure it
    /// should say today rather than now").
    static func when(_ start: Date, isNow: Bool, now: Date, _ tz: TimeZone, hasTime: Bool = true) -> String {
        if isNow { return "Now" }
        let mins = Int(start.timeIntervalSince(now) / 60)
        if hasTime && mins >= 0 && mins < 60 { return "In \(max(mins, 1)) min" }
        let today = dayKey(start, tz) == dayKey(now, tz)
        let day = today ? "Today" : weekday(start, tz)
        return hasTime ? (today ? clock(start, tz) : "\(day) \(clock(start, tz))") : day
    }

    static func distance(_ mi: Double) -> String { mi < 10 ? String(format: "%.1f mi", mi) : "\(Int(mi.rounded())) mi" }

    /// "$18 / person (venue rate; confirm)" → "$18"; nil when there's no amount.
    static func shortPrice(_ p: String?) -> String? {
        guard let p else { return nil }
        if let r = p.range(of: #"\$\d+(\.\d\d)?"#, options: .regularExpression) { return String(p[r]) }
        return p.lowercased().contains("free") ? "Free" : nil
    }

    static func eventArt(_ kind: String) -> String {
        switch kind {
        case "popup", "food": return "art-popup"
        case "market", "weekly": return "art-market"
        case "seasonal": return "art-seasonal"
        default: return "art-event"
        }
    }
    static func eventLabel(_ kind: String) -> String {
        switch kind {
        case "popup": return "POP-UP"
        case "market", "weekly": return "MARKET"
        case "seasonal": return "SEASONAL"
        case "food": return "FOOD"
        default: return "EVENT"
        }
    }
    static func sessionArt(_ topic: Topic, title: String) -> String {
        let t = title.lowercased()
        switch topic {
        case .volleyball: return (t.contains("sand") || t.contains("beach") || t.contains("grass")) ? "art-volleyball-beach" : "art-volleyball"
        case .pickleball: return "art-pickleball"
        case .ice_skating: return (t.contains("stick") || t.contains("hockey") || t.contains("puck")) ? "art-hockey" : "art-skate"
        case .events: return "art-event"
        }
    }

    /// From 9 PM, a last day with no hours listed stops showing (the site's LATE_MIN, web/home.js).
    static let lateMinute = 21 * 60

    /// When a timed event ends on `day`: its end time (after midnight when it's earlier than the
    /// start), else three hours after it starts, like the site (web/home.js doneToday).
    static func endOf(day: String, start: Date, endTime: String?, _ tz: TimeZone) -> Date {
        guard let et = endTime, var e = dayDate(day, time: et, tz), e != start else { return start.addingTimeInterval(3 * 3600) }
        if e < start { e = cal(tz).date(byAdding: .day, value: 1, to: e) ?? e }
        return e
    }
    static func nextDay(_ key: String, _ tz: TimeZone) -> String? {
        guard let d = dayDate(key, time: nil, tz), let n = cal(tz).date(byAdding: .day, value: 1, to: d) else { return nil }
        return dayKey(n, tz)
    }

    /// When the widget should redraw itself, without a reload (Dec 15 2026: one entry per half hour
    /// meant "Now" stayed up long after things ended, and iOS often reloads less often than asked):
    /// every 5 minutes for `hours`, plus the exact minute anything shown starts or ends, plus the
    /// city's midnight. Each date gets the ranking recomputed for that moment.
    static let redrawEvery: TimeInterval = 5 * 60
    static func redrawDates(from now: Date, picks: [Pick], hours: Double, _ tz: TimeZone) -> [Date] {
        let until = now.addingTimeInterval(hours * 3600)
        var out: Set<Date> = [now]
        var t = now.addingTimeInterval(redrawEvery)
        while t < until { out.insert(t); t = t.addingTimeInterval(redrawEvery) }
        for p in picks {
            for d in [p.starts, p.ends].compactMap({ $0 }) where d > now && d < until { out.insert(d) }
        }
        if let next = nextDay(dayKey(now, tz), tz), let midnight = dayDate(next, time: "00:00", tz), midnight < until { out.insert(midnight) }
        if let late = dayDate(dayKey(now, tz), time: "21:00", tz), late > now, late < until { out.insert(late) }
        return out.sorted()
    }

    /// The tiles to show: happening now, then soonest, then nearest, within `reach` miles
    /// (widget/scriptable/skelly.js does the same).
    static func picks(_ feed: WidgetFeed, topic: Topic, at: (Double, Double), now: Date, tz: TimeZone) -> [Pick] {
        let today = dayKey(now, tz)
        var out: [Pick] = []
        if topic == .events {
            let minuteNow = cal(tz).dateComponents([.hour, .minute], from: now)
            let lateNight = (minuteNow.hour ?? 0) * 60 + (minuteNow.minute ?? 0) >= lateMinute
            for e in feed.events {
                let last = e.end ?? e.start
                guard last >= today else { continue }
                let on = e.start <= today
                var day = on ? today : e.start
                var isNow = false
                var ends: Date? = nil
                if on, let t = e.time, let s = dayDate(today, time: t, tz) {
                    let endT = endOf(day: today, start: s, endTime: e.endTime, tz)
                    if now >= endT {
                        // Over for today: gone if today was its last day, else it's on again tomorrow.
                        guard last > today, let next = nextDay(today, tz) else { continue }
                        day = next
                    } else {
                        isNow = s <= now
                        ends = endT
                    }
                } else if on && e.time == nil && last == today && lateNight {
                    continue // late at night, a last day with no hours listed is as good as over (the site's rule too)
                }
                guard let start = dayDate(day, time: e.time, tz) else { continue }
                if ends == nil, e.time != nil { ends = endOf(day: day, start: start, endTime: e.endTime, tz) }
                let mi = miles(at, (e.lat, e.lng))
                var accent = eventLabel(e.kind)
                if let end = e.end, end != e.start, let ed = dayDate(end, time: nil, tz) {
                    let c = cal(tz).dateComponents([.month, .day], from: ed)
                    accent += on ? " · TILL \(months[c.month! - 1].uppercased()) \(c.day!)" : ""
                } else if isNow, e.endTime != nil, let ends {
                    accent += " · TILL \(clock(ends, tz))"
                }
                let when = Self.when(start, isNow: isNow, now: now, tz, hasTime: e.time != nil)
                out.append(Pick(id: e.id, title: e.title, art: eventArt(e.kind), accent: accent,
                                chip: "\(when) · \(distance(mi))", place: e.venue ?? e.city ?? "",
                                miles: mi, starts: start, isNow: isNow, url: e.url, ends: ends))
            }
        } else {
            for s in feed.sessions[topic.rawValue] ?? [] {
                guard let start = date(s.starts) else { continue }
                let end = s.ends.flatMap(date) ?? start.addingTimeInterval(2 * 3600)
                if end <= now { continue }
                let isNow = start <= now
                let mi = miles(at, (s.lat, s.lng))
                let accent = [s.level, shortPrice(s.price)].compactMap { $0 }.joined(separator: " · ").uppercased()
                let when = Self.when(start, isNow: isNow, now: now, tz)
                out.append(Pick(id: s.id, title: s.title, art: sessionArt(topic, title: s.title),
                                accent: accent.isEmpty ? topic.rawValue.replacingOccurrences(of: "_", with: " ").uppercased() : accent,
                                chip: "\(when) · \(distance(mi))", place: s.venue ?? s.city ?? "",
                                miles: mi, starts: start, isNow: isNow, url: s.url, ends: end))
            }
        }
        // Soonest first, within a distance that suits where you are (Dec 17 2026, Bryan: "sort by date
        // and cap at some sort of distance"). Was: nearest first, at any distance.
        let cap = reach(out, now: now)
        return out.filter { $0.miles <= cap }.sorted { a, b in
            if a.isNow != b.isNow { return a.isNow }
            if a.starts != b.starts { return a.starts < b.starts }
            return a.miles < b.miles
        }
    }

    /// How far the widget looks: the first of these with `enough` things in the coming week. Downtown
    /// Austin stays at 5 mi; Dallas–Fort Worth, where half the events are 19+ mi from its centre,
    /// reaches further, with no setting per city. Dec 20 2026: it stopped at 25 mi, so someone 90 mi
    /// from Houston saw "No events nearby this week" over a week of events. It keeps widening, and
    /// past the last step it shows whatever the city has (`.infinity`), so a city with events is
    /// never empty (ios/checks/RankingCheck.swift).
    static let reachSteps: [Double] = [5, 10, 15, 25, 50, 100, 200]
    static let enough = 6
    static func reach(_ picks: [Pick], now: Date) -> Double {
        let week = now.addingTimeInterval(7 * 24 * 3600)
        let soon = picks.filter { $0.starts < week }.map(\.miles)
        return reachSteps.first { r in soon.filter { $0 <= r }.count >= enough } ?? .infinity
    }
}

/// Flipping through the picks with ‹ › (#377): widgets can't be swiped, so medium shows one pick at
/// a time and large four. Pure, so ios/checks/RankingCheck.swift checks it without WidgetKit.
enum Paging {
    /// The most picks one refresh keeps to flip through.
    static let maxPicks = 12
    static func pageCount(_ count: Int, per: Int) -> Int {
        max(1, (min(count, maxPicks) + per - 1) / per)
    }
    /// Any requested page, wrapped: › on the last goes back to the first, ‹ on the first to the last.
    static func page(_ requested: Int, count: Int, per: Int) -> Int {
        let n = pageCount(count, per: per)
        return ((requested % n) + n) % n
    }
    static func slice<T>(_ items: [T], page: Int, per: Int) -> [T] {
        let kept = Array(items.prefix(maxPicks))
        let p = self.page(page, count: kept.count, per: per)
        return Array(kept.dropFirst(p * per).prefix(per))
    }
    /// "2 of 8" for one at a time, "5–8 of 8" for four.
    static func label(page: Int, count: Int, per: Int) -> String {
        let total = min(count, maxPicks)
        let p = self.page(page, count: count, per: per)
        let first = p * per + 1, last = min(total, first + per - 1)
        return per == 1 || first == last ? "\(first) of \(total)" : "\(first)–\(last) of \(total)"
    }
}
