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

    /// "Now", "In 40 min", "6 PM" (today), "Sun 8 AM".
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

    /// The tiles to show, best first: happening now, then nearest (within a mile counts as a tie),
    /// then soonest. Same order as the Scriptable widget, plus "now" first (Dec 5 2026 mock).
    static func picks(_ feed: WidgetFeed, topic: Topic, at: (Double, Double), now: Date, tz: TimeZone) -> [Pick] {
        let today = dayKey(now, tz)
        var out: [Pick] = []
        if topic == .events {
            for e in feed.events {
                let last = e.end ?? e.start
                guard last >= today else { continue }
                let on = e.start <= today
                let dayKey = on ? today : e.start
                guard let start = dayDate(dayKey, time: e.time, tz) else { continue }
                var isNow = on && e.time == nil
                if on, let t = e.time, let s = dayDate(today, time: t, tz) {
                    let endT = e.endTime.flatMap { dayDate(today, time: $0, tz) } ?? s.addingTimeInterval(3 * 3600)
                    if endT < now && e.end == nil { continue }
                    isNow = s <= now && now < endT
                }
                let mi = miles(at, (e.lat, e.lng))
                var accent = eventLabel(e.kind)
                if let end = e.end, end != e.start, let ed = dayDate(end, time: nil, tz) {
                    let c = cal(tz).dateComponents([.month, .day], from: ed)
                    accent += on ? " · TILL \(months[c.month! - 1].uppercased()) \(c.day!)" : ""
                } else if isNow, let et = e.endTime, let d = dayDate(today, time: et, tz) {
                    accent += " · TILL \(clock(d, tz))"
                }
                let when = Self.when(start, isNow: isNow, now: now, tz, hasTime: e.time != nil || !on)
                out.append(Pick(id: e.id, title: e.title, art: eventArt(e.kind), accent: accent,
                                chip: "\(when) · \(distance(mi))", place: e.venue ?? e.city ?? "",
                                miles: mi, starts: start, isNow: isNow, url: e.url))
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
                                miles: mi, starts: start, isNow: isNow, url: s.url))
            }
        }
        return out.sorted { a, b in
            if a.isNow != b.isNow { return a.isNow }
            let ma = a.miles.rounded(), mb = b.miles.rounded()
            if ma != mb { return ma < mb }
            if a.starts != b.starts { return a.starts < b.starts }
            return a.miles < b.miles
        }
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
