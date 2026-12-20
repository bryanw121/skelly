import SwiftUI
import Capacitor
import CoreLocation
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
    private let location = CLLocationManager()
    private var loading: NSKeyValueObservation?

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
        if location.authorizationStatus == .notDetermined { location.requestWhenInUseAuthorization() }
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
