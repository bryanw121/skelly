// Checks the widget's order against test/fixtures/widget-rank.json, without WidgetKit:
//   swiftc -parse-as-library ios/App/SkellyWidget/Feed.swift ios/checks/RankingCheck.swift -o /tmp/rankcheck && /tmp/rankcheck test/fixtures/widget-rank.json
import Foundation

struct Fixture: Decodable {
    struct Case: Decodable {
        let name: String; let topic: String; let now: String; let tz: String
        let at: [Double]; let feed: WidgetFeed; let expect: [String]
        let chips: [String: String]?
    }
    let cases: [Case]
}

@main
struct RankingCheck {
    static func main() throws {
        let path = CommandLine.arguments.dropFirst().first ?? "test/fixtures/widget-rank.json"
        let fixture = try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: URL(fileURLWithPath: path)))
        var failed = 0
        for c in fixture.cases {
            let got = Ranking.picks(c.feed, topic: Topic(rawValue: c.topic)!, at: (c.at[0], c.at[1]),
                                    now: Ranking.date(c.now)!, tz: TimeZone(identifier: c.tz)!).map(\.id)
            if got == c.expect { print("ok  \(c.name)") }
            else { failed += 1; print("FAIL \(c.name)\n  expected \(c.expect)\n  got      \(got)") }
            let tz = TimeZone(identifier: c.tz)!, topic = Topic(rawValue: c.topic)!, start = Ranking.date(c.now)!
            let at = (c.at[0], c.at[1])
            let first = Ranking.picks(c.feed, topic: topic, at: at, now: start, tz: tz)
            for (id, want) in c.chips ?? [:] {
                let chip = first.first { $0.id == id }?.chip ?? "(not listed)"
                if !chip.hasPrefix(want + " · ") { failed += 1; print("FAIL \(c.name): \(id) chip \"\(chip)\", expected \"\(want) · …\"") }
            }
            // Dec 15 2026 (Bryan: it "says now when the event is over"): 48 hours ahead in 15-minute
            // steps, nothing that has ended is listed, and "Now" only inside listed hours.
            let untimed = Set(c.feed.events.filter { $0.time == nil }.map(\.id))
            var bad = 0
            for step in 0..<(48 * 4) {
                let t = start.addingTimeInterval(Double(step) * 15 * 60)
                let shown = Ranking.picks(c.feed, topic: topic, at: at, now: t, tz: tz)
                // Dec 17 2026: soonest first (what's on now ahead). Dec 20 2026: no distance limit is
                // checked here any more; the "90 mi from every event" case checks far away isn't empty.
                let ordered = zip(shown, shown.dropFirst()).allSatisfy { a, b in a.isNow != b.isNow ? a.isNow : a.starts <= b.starts }
                if !ordered {
                    bad += 1; if bad <= 5 { print("FAIL \(c.name) at \(Ranking.iso.string(from: t)): not soonest first") }
                }
                for p in shown {
                    let says = p.chip.hasPrefix("Now ")
                    var why: String?
                    if let e = p.ends, e <= t { why = "listed after it ended" }
                    else if says != p.isNow { why = "chip and isNow disagree" }
                    else if p.isNow && !(p.starts <= t && p.ends.map { t < $0 } == true) { why = "\"Now\" outside its hours" }
                    else if says && untimed.contains(p.id) { why = "\"Now\" with no hours listed" }
                    if let why { bad += 1; if bad <= 5 { print("FAIL \(c.name) at \(Ranking.iso.string(from: t)): \(p.id) \(why) (\(p.chip))") } }
                }
            }
            if bad > 0 { failed += 1 } else { print("ok  \(c.name): 48 h sweep") }
            // The timeline redraws at least every 5 minutes and on the minute anything shown starts or ends.
            let dates = Ranking.redrawDates(from: start, picks: first, hours: 6, tz)
            let gaps = zip(dates, dates.dropFirst()).allSatisfy { $1 > $0 && $1.timeIntervalSince($0) <= Ranking.redrawEvery }
            let until = start.addingTimeInterval(6 * 3600)
            let edges = first.flatMap { [$0.starts, $0.ends].compactMap { $0 } }.filter { $0 > start && $0 < until }
            if dates.first == start && gaps && edges.allSatisfy(dates.contains) { print("ok  \(c.name): redraw dates") }
            else { failed += 1; print("FAIL \(c.name): redraw dates miss a start/end or leave a gap over 5 min") }
        }
        // Every art name the ranking can return must be in the widget's asset catalog.
        let assets = URL(fileURLWithPath: "ios/App/SkellyWidget/Assets.xcassets")
        let topics: [Topic] = [.volleyball, .pickleball, .ice_skating]
        let names = Set(["popup", "market", "seasonal", "food", "weekly", "event", "other"].map(Ranking.eventArt)
            + topics.flatMap { t in ["", "sand", "stick and puck"].map { Ranking.sessionArt(t, title: $0) } })
        for n in names where !FileManager.default.fileExists(atPath: assets.appendingPathComponent("\(n).imageset").path) {
            failed += 1; print("FAIL art \(n) has no imageset")
        }
        // Paging (#377): wraps both ways, labels, and never more than maxPicks.
        let paging: [(String, Bool)] = [
            ("one at a time", Paging.label(page: 1, count: 8, per: 1) == "2 of 8"),
            ("four at a time", Paging.label(page: 1, count: 8, per: 4) == "5–8 of 8"),
            ("last page short", Paging.label(page: 2, count: 10, per: 4) == "9–10 of 10"),
            ("› on the last wraps", Paging.page(2, count: 8, per: 4) == 0),
            ("‹ on the first wraps", Paging.page(-1, count: 8, per: 1) == 7),
            ("capped", Paging.pageCount(30, per: 1) == Paging.maxPicks && Paging.label(page: 0, count: 30, per: 1) == "1 of 12"),
            ("slice", Paging.slice(Array(0..<10), page: 2, per: 4) == [8, 9]),
            ("empty", Paging.slice([Int](), page: 3, per: 4).isEmpty && Paging.pageCount(0, per: 4) == 1),
        ]
        for (name, ok) in paging {
            if ok { print("ok  paging: \(name)") } else { failed += 1; print("FAIL paging: \(name)") }
        }
        exit(failed == 0 ? 0 : 1)
    }
}
