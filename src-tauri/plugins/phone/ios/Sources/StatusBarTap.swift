import UIKit
import WebKit

/// Hears a tap on the status bar for the page. The app's pages scroll inside the web view, where
/// iOS finds nothing to take to the top, so it is given a scroll view of its own to ask: one that
/// shows nothing, lies behind the page, and rests a point down, as iOS skips one already at its top.
final class StatusBarTap: NSObject, UIScrollViewDelegate {
  private static let resting = CGPoint(x: 0, y: 1)

  private let scroller = UIScrollView()
  private weak var webview: WKWebView?

  func listen(in webview: WKWebView) {
    self.webview = webview
    // iOS asks no scroll view at all when a window has two that would go to the top.
    webview.scrollView.scrollsToTop = false
    scroller.frame = CGRect(x: 0, y: 0, width: webview.bounds.width, height: 1)
    scroller.autoresizingMask = .flexibleWidth
    scroller.contentInsetAdjustmentBehavior = .never
    scroller.contentSize = CGSize(width: 1, height: 2)
    scroller.contentOffset = Self.resting
    scroller.accessibilityElementsHidden = true
    scroller.delegate = self
    webview.insertSubview(scroller, at: 0)
  }

  func scrollViewShouldScrollToTop(_ scrollView: UIScrollView) -> Bool {
    // `STATUS_BAR_TAP` in `phone-navigator.ts`.
    webview?.evaluateJavaScript("window.dispatchEvent(new Event('phone-status-bar-tap'))")
    return false
  }
}
