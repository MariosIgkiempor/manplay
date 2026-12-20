import UIKit

/// The launch screen, kept over the web view until the page has something to show. iOS takes its
/// own launch screen away as soon as the app has a window, while the page is still blank.
final class LaunchCover {
  /// The page lifts the cover itself. Should it never say so (it failed to load), what is there
  /// is shown rather than a logo for good.
  private static let longest: TimeInterval = 8

  private var screen: UIViewController?

  func cover(_ webview: UIView) {
    guard screen == nil,
      let screen = UIStoryboard(name: "LaunchScreen", bundle: .main).instantiateInitialViewController(),
      let view = screen.view
    else { return }
    self.screen = screen
    // Under the cover, the web view's own colour before its first paint is the app's, not white.
    webview.isOpaque = false
    webview.backgroundColor = view.backgroundColor
    view.frame = webview.bounds
    view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    webview.addSubview(view)
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.longest) { [weak self] in self?.lift() }
  }

  func lift() {
    guard let view = screen?.view else { return }
    screen = nil
    UIView.animate(
      withDuration: 0.22, delay: 0, options: [.curveEaseOut, .allowUserInteraction],
      animations: { view.alpha = 0 },
      completion: { _ in view.removeFromSuperview() })
  }
}
