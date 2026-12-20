import Tauri
import UIKit
import WebKit

struct ListenArgs: Decodable {
  let player: Channel
  let app: Channel
}
struct LoadArgs: Decodable {
  let song: Song
  let next: Song?
  let at: Double
  let play: Bool
}
struct NextArgs: Decodable { let next: Song? }
struct SeekArgs: Decodable { let to: Double }
struct VolumeArgs: Decodable { let volume: Float }
struct ArtworkArgs: Decodable {
  let key: UInt64
  let path: String
}
struct MountArgs: Decodable { let mount: String }
struct PathArgs: Decodable { let path: String }
struct UrlArgs: Decodable { let url: String }
struct HapticArgs: Decodable { let feel: Haptics.Feel }
struct AppearanceArgs: Decodable {
  enum Theme: String, Decodable { case system, light, dark }
  let theme: Theme
}

struct PickedDrive: Encodable { let drive: Drive? }
struct DriveList: Encodable { let drives: [Drive] }
struct PickedFiles: Encodable { let paths: [String] }
struct Opened: Encodable { let opened: Bool }
struct Model: Encodable { let model: String }

/// The app being left and opened again.
struct AppEvent: Encodable {
  enum Kind: String, Encodable { case left, opened }
  let kind: Kind
}

class PhonePlugin: Plugin {
  private lazy var player = SongPlayer()
  private lazy var drives = PickedDrives()
  private lazy var haptics = Haptics()
  private lazy var launchCover = LaunchCover()
  private lazy var statusBarTap = StatusBarTap()
  private var heldStill: NSKeyValueObservation?
  private var toApp: Channel?
  /// The time iOS gives after the app is left, held until Rust says it is done.
  private var extraTime = UIBackgroundTaskIdentifier.invalid

  @objc override func load(webview: WKWebView) {
    // The app draws to the screen's edges and keeps clear of the notch itself (`env(safe-area-…)`).
    webview.scrollView.contentInsetAdjustmentBehavior = .never
    webview.scrollView.bounces = false
    // To show a field over the keyboard, iOS scrolls the whole app up. The page makes room for the
    // keyboard itself (`use-keyboard-inset.ts`), so both together would put the field off the top.
    heldStill = webview.scrollView.observe(\.contentOffset) { scroller, _ in
      if scroller.contentOffset != .zero { scroller.contentOffset = .zero }
    }
    webview.allowsLinkPreview = false
    launchCover.cover(webview)
    statusBarTap.listen(in: webview)
    let center = NotificationCenter.default
    center.addObserver(
      self, selector: #selector(left), name: UIApplication.didEnterBackgroundNotification,
      object: nil)
    center.addObserver(
      self, selector: #selector(opened), name: UIApplication.willEnterForegroundNotification,
      object: nil)
  }

  @objc private func left() {
    endExtraTime()
    extraTime = UIApplication.shared.beginBackgroundTask(withName: "manplay sync") { [weak self] in
      self?.endExtraTime()
    }
    try? toApp?.send(AppEvent(kind: .left))
  }

  @objc private func opened() {
    try? toApp?.send(AppEvent(kind: .opened))
  }

  private func endExtraTime() {
    if extraTime != .invalid {
      UIApplication.shared.endBackgroundTask(extraTime)
      extraTime = .invalid
    }
  }

  /// Runs `work` on the main thread, where the player and the pickers live.
  private func onMain(_ invoke: Invoke, _ work: @escaping () throws -> Void) {
    DispatchQueue.main.async {
      do { try work() } catch { invoke.reject(error.localizedDescription) }
    }
  }

  @objc func listen(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(ListenArgs.self)
    onMain(invoke) {
      self.toApp = args.app
      self.player.send = { try? args.player.send($0) }
      invoke.resolve()
    }
  }

  @objc func doneAfterLeaving(_ invoke: Invoke) {
    onMain(invoke) {
      self.endExtraTime()
      invoke.resolve()
    }
  }

  // MARK: sound

  @objc func load(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(LoadArgs.self)
    onMain(invoke) {
      self.player.load(args.song, next: args.next, at: args.at, play: args.play)
      invoke.resolve()
    }
  }

  @objc func setNext(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(NextArgs.self)
    onMain(invoke) {
      self.player.setNext(args.next)
      invoke.resolve()
    }
  }

  @objc func resume(_ invoke: Invoke) {
    onMain(invoke) {
      self.player.resume()
      invoke.resolve()
    }
  }

  @objc func pause(_ invoke: Invoke) {
    onMain(invoke) {
      self.player.pause()
      invoke.resolve()
    }
  }

  @objc func stop(_ invoke: Invoke) {
    onMain(invoke) {
      self.player.stop()
      invoke.resolve()
    }
  }

  @objc func seek(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(SeekArgs.self)
    onMain(invoke) {
      self.player.seek(to: args.to)
      invoke.resolve()
    }
  }

  @objc func setVolume(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(VolumeArgs.self)
    onMain(invoke) {
      self.player.setVolume(args.volume)
      invoke.resolve()
    }
  }

  @objc func setArtwork(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(ArtworkArgs.self)
    onMain(invoke) {
      self.player.setArtwork(key: args.key, path: args.path)
      invoke.resolve()
    }
  }

  // MARK: drives and files

  private func host() throws -> UIViewController {
    guard let host = manager.viewController else {
      throw NSError(
        domain: "manplay", code: 1, userInfo: [NSLocalizedDescriptionKey: "there is no window"])
    }
    return host
  }

  @objc func pickDrive(_ invoke: Invoke) {
    onMain(invoke) {
      Picker().folder(on: try self.host()) { url in
        invoke.resolve(PickedDrive(drive: url.flatMap(self.drives.add)))
      }
    }
  }

  @objc func listDrives(_ invoke: Invoke) {
    onMain(invoke) { invoke.resolve(DriveList(drives: self.drives.list())) }
  }

  @objc func forgetDrive(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(MountArgs.self)
    onMain(invoke) {
      self.drives.forget(mount: args.mount)
      invoke.resolve()
    }
  }

  @objc func pickSongs(_ invoke: Invoke) {
    onMain(invoke) {
      Picker().songs(on: try self.host()) { urls in
        invoke.resolve(PickedFiles(paths: urls.map(\.path)))
      }
    }
  }

  @objc func pickPicture(_ invoke: Invoke) {
    onMain(invoke) {
      Picker().picture(on: try self.host()) { url in
        invoke.resolve(PickedFiles(paths: url.map { [$0.path] } ?? []))
      }
    }
  }

  // MARK: how it looks and feels

  @objc func pageShown(_ invoke: Invoke) {
    onMain(invoke) {
      self.launchCover.lift()
      invoke.resolve()
    }
  }

  @objc func haptic(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(HapticArgs.self)
    onMain(invoke) {
      self.haptics.play(args.feel)
      invoke.resolve()
    }
  }

  /// Puts what iOS draws itself (the status bar's text, the keyboard, its pickers) on the app's theme.
  @objc func setAppearance(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(AppearanceArgs.self)
    onMain(invoke) {
      let style: UIUserInterfaceStyle =
        switch args.theme {
        case .system: .unspecified
        case .light: .light
        case .dark: .dark
        }
      try self.host().view.window?.overrideUserInterfaceStyle = style
      invoke.resolve()
    }
  }

  // MARK: the rest

  /// Leaves a folder out of the iCloud backup.
  @objc func leaveOutOfBackup(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(PathArgs.self)
    var url = URL(fileURLWithPath: args.path)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try url.setResourceValues(values)
    invoke.resolve()
  }

  @objc func openUrl(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(UrlArgs.self)
    onMain(invoke) {
      guard let url = URL(string: args.url) else {
        invoke.resolve(Opened(opened: false))
        return
      }
      UIApplication.shared.open(url) { invoke.resolve(Opened(opened: $0)) }
    }
  }

  @objc func model(_ invoke: Invoke) {
    onMain(invoke) { invoke.resolve(Model(model: UIDevice.current.model)) }
  }
}

@_cdecl("init_plugin_manplay_phone")
func initPlugin() -> Plugin {
  return PhonePlugin()
}
