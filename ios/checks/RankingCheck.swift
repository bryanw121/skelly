// Checks the widget's order against test/fixtures/widget-rank.json, without WidgetKit:
//   swiftc -parse-as-library ios/App/SkellyWidget/Feed.swift ios/checks/RankingCheck.swift -o /tmp/rankcheck && /tmp/rankcheck test/fixtures/widget-rank.json
import Foundation

struct Fixture: Decodable {
    struct Case: Decodable {
        let name: String; let topic: String; let now: String; let tz: String
        let at: [Double]; let feed: WidgetFeed; let expect: [String]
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
