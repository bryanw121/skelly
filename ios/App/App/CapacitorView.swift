import SwiftUI
import Capacitor
import CoreLocation
import StoreKit
import WebKit
import WidgetKit

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> SkellyBridgeViewController {
        SkellyBridgeViewController()
    }

    public func updateUIViewController(_ vc: SkellyBridgeViewController, context: Context) {}
}

/// The web view, plus two things the widget needs: a location permission (asked once, so "Near me"
/// works in the widget) and skelly://open?<query> links, which open that page of the site in the app.
public final class SkellyBridgeViewController: CAPBridgeViewController {
    static let openPage = Notification.Name("SkellyOpenPage")
    /// A link that arrived before the web view was ready (the widget opened the app from cold).
    static var pending: String?
    private let location = PageLocation()
    private let review = PageReview()
    private var loading: NSKeyValueObservation?

    /// Before the first page loads: the page finds the app's location when it starts.
    public override func capacitorDidLoad() {
        webView?.configuration.userContentController.addScriptMessageHandler(location, contentWorld: .page, name: "skellyLocation")
        webView?.configuration.userContentController.addScriptMessageHandler(review, contentWorld: .page, name: "skellyReview")
    }

    public override func viewDidLoad() {
        super.viewDidLoad()
        NotificationCenter.default.addObserver(forName: Self.openPage, object: nil, queue: .main) { [weak self] n in
            if let q = n.object as? String { Self.pending = nil; self?.open(query: q) }
        }
        if let q = Self.pending { Self.pending = nil; open(query: q) }
        // The page draws under the status bar and pads itself with env(safe-area-inset-top)
        // (styles.css). With the scroll view also insetting by the safe area, the gap was counted
        // twice: a black status bar strip plus an empty band above the header (Dec 7 2026).
        webView?.scrollView.contentInsetAdjustmentBehavior = .never
        // Pull down to refresh (Dec 7 2026, Bryan: "I should be able to hard pull down to refresh").
        // The empty band he saw before was the doubled inset above, not the bounce, so the page
        // bounces again and the band a pull opens is the header's colour with a spinner in it.
        // Guard: test/app-build.test.mjs.
        let panel = UIColor { $0.userInterfaceStyle == .dark
            ? UIColor(red: 0x17/255, green: 0x20/255, blue: 0x2a/255, alpha: 1)   // --panel, dark
            : .white }                                                              // --panel, light
        webView?.isOpaque = false
        webView?.backgroundColor = panel
        webView?.scrollView.backgroundColor = panel
        webView?.scrollView.bounces = true
        webView?.scrollView.alwaysBounceVertical = true
        let refresh = UIRefreshControl()
        refresh.addTarget(self, action: #selector(pullToRefresh(_:)), for: .valueChanged)
        webView?.scrollView.refreshControl = refresh
        loading = webView?.observe(\.isLoading, options: [.new]) { [weak self] web, _ in
            if !web.isLoading { DispatchQueue.main.async { self?.webView?.scrollView.refreshControl?.endRefreshing() } }
        }
        location.askOnce()
        // Each time Skelly comes up, the widget looks again: where the phone is now, and fresh picks.
        // Opening the app after a trip is when a widget still showing the last city gets noticed (Dec 20 2026).
        NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
            WidgetCenter.shared.reloadAllTimelines()
        }
    }

    /// Reloads the page it's on (same address, so the same filters and day), which fetches fresh data.
    @objc func pullToRefresh(_ control: UIRefreshControl) {
        guard let web = webView else { control.endRefreshing(); return }
        web.reload()
        // Never leave the spinner up if the reload doesn't report back.
        DispatchQueue.main.asyncAfter(deadline: .now() + 10) { control.endRefreshing() }
    }

    func open(query: String) {
        guard let url = URL(string: "capacitor://localhost/index.html" + (query.isEmpty ? "" : "?" + query)) else { return }
        webView?.load(URLRequest(url: url))
    }

    /// skelly://open?region=austin&view=events&event=… → the query, or nil for any other link.
    static func query(from url: URL) -> String? {
        guard url.scheme == "skelly", url.host == "open" else { return nil }
        return URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedQuery ?? ""
    }
}

/// Where the phone is, for the page (web/app-location.ts), with the app's own permission. The web view
/// forgets its permission on every start, so Skelly went on showing the last city (Dec 21 2026).
/// "status" answers granted, denied or prompt; "fix" answers { lat, lng, accuracy }, waiting for the
/// permission question when it is still up. Nothing is sent anywhere: only the app's own page asks.
final class PageLocation: NSObject, WKScriptMessageHandlerWithReply, CLLocationManagerDelegate {
    typealias Reply = (Any?, String?) -> Void
    private let manager = CLLocationManager()
    private var waiting: [Reply] = []

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
    }

    func askOnce() {
        if manager.authorizationStatus == .notDetermined { manager.requestWhenInUseAuthorization() }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping Reply) {
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == "localhost" else { replyHandler(nil, "not allowed"); return }
        if message.body as? String == "status" { replyHandler(status, nil); return }
        if let last = manager.location, abs(last.timestamp.timeIntervalSinceNow) < 30, status == "granted" { replyHandler(answer(last), nil); return }
        waiting.append(replyHandler)
        look()
    }

    private var status: String {
        switch manager.authorizationStatus {
        case .authorizedAlways, .authorizedWhenInUse: return "granted"
        case .notDetermined: return "prompt"
        default: return "denied"
        }
    }

    private func look() {
        guard !waiting.isEmpty else { return }
        switch status {
        case "granted": manager.requestLocation()
        case "prompt": askOnce()
        default: finish(nil, "denied")
        }
    }

    private func answer(_ at: CLLocation) -> [String: Double] {
        ["lat": at.coordinate.latitude, "lng": at.coordinate.longitude, "accuracy": at.horizontalAccuracy]
    }

    private func finish(_ value: Any?, _ error: String?) {
        let all = waiting
        waiting = []
        for reply in all { reply(value, error) }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) { look() }
    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        if let at = locations.last { finish(answer(at), nil) }
    }
    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) { finish(nil, "unavailable") }
}

/// Apple's own App Store rating box, when the page asks (web/rate.ts, Dec 23 2026). iOS decides whether
/// it shows: at most three times a year, and never in a TestFlight build.
final class PageReview: NSObject, WKScriptMessageHandlerWithReply {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == "localhost", message.body as? String == "ask" else { replyHandler(nil, "not allowed"); return }
        guard let scene = message.webView?.window?.windowScene, scene.activationState == .foregroundActive else { replyHandler(nil, "no window"); return }
        SKStoreReviewController.requestReview(in: scene)
        replyHandler("asked", nil)
    }
}
