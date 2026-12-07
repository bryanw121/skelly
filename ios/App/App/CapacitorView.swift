import SwiftUI
import Capacitor
import CoreLocation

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

    public override func viewDidLoad() {
        super.viewDidLoad()
        NotificationCenter.default.addObserver(forName: Self.openPage, object: nil, queue: .main) { [weak self] n in
            if let q = n.object as? String { Self.pending = nil; self?.open(query: q) }
        }
        if let q = Self.pending { Self.pending = nil; open(query: q) }
        // No rubber band past the top or bottom (Dec 7 2026: dragging down left an empty band above
        // the header). CSS overscroll-behavior on the page (#361) doesn't stop the web view's own
        // scroll view from bouncing, so it's turned off here. Guard: test/app-build.test.mjs.
        // The page draws under the status bar and pads itself with env(safe-area-inset-top)
        // (styles.css). With the scroll view also insetting by the safe area, the gap was counted
        // twice: a black status bar strip plus an empty band above the header (Dec 7 2026).
        webView?.scrollView.contentInsetAdjustmentBehavior = .never
        webView?.scrollView.bounces = false
        webView?.scrollView.alwaysBounceVertical = false
        if location.authorizationStatus == .notDetermined { location.requestWhenInUseAuthorization() }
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
