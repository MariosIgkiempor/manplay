import AVFoundation
import MediaPlayer
import UIKit

/// A song as Rust hands it over.
struct Song: Decodable {
  /// Names this place in the queue, so a song that is in it twice is told apart.
  let key: UInt64
  let url: String
  let title: String
  let artist: String
  let album: String
  let duration: Double?
}

/// What the player tells Rust.
struct PlayerEvent: Encodable {
  enum Kind: String, Encodable {
    /// Play state, position or length changed.
    case state
    /// The next song started on its own.
    case advanced
    /// The last song ended.
    case ended
    case failed
    /// Pressed on the lock screen or on headphones.
    case next
    case previous
  }
  var kind: Kind
  var key: UInt64?
  var playing = false
  var position = 0.0
  var duration = 0.0
  var message: String?
}

/// Plays the song it was given and holds the next one, so the next starts while the app's page
/// sleeps. The queue itself is Rust's. Main thread only.
final class SongPlayer: NSObject {
  private let player = AVQueuePlayer()
  private var songs: [ObjectIdentifier: Song] = [:]
  private var current: Song?
  private var artwork: (key: UInt64, image: UIImage)?
  private var watches: [NSKeyValueObservation] = []
  private var itemWatch: NSKeyValueObservation?
  private var wasPlayingBeforeInterruption = false
  private var ready = false
  var send: (PlayerEvent) -> Void = { _ in }

  // MARK: what Rust asks for

  func load(_ song: Song, next: Song?, at: Double, play: Bool) {
    prepare()
    guard let item = item(for: song) else {
      send(PlayerEvent(kind: .failed, key: song.key, message: "not a playable address"))
      return
    }
    // Without this, emptying the queue would read as the playing song having ended.
    current = nil
    player.removeAllItems()
    songs = songs.filter { $0.value.key == song.key }
    current = song
    player.insert(item, after: nil)
    if at > 0 {
      item.seek(to: time(at), toleranceBefore: .zero, toleranceAfter: .zero, completionHandler: nil)
    }
    setNext(next)
    watch(item)
    if play {
      resume()
    } else {
      player.pause()
    }
    tell()
  }

  func setNext(_ song: Song?) {
    let playing = player.currentItem
    for item in player.items() where item !== playing {
      if let song, songs[ObjectIdentifier(item)]?.key == song.key { return }
      songs[ObjectIdentifier(item)] = nil
      player.remove(item)
    }
    if let song, let item = item(for: song) {
      player.insert(item, after: playing)
    }
  }

  func resume() {
    guard current != nil else { return }
    do {
      try AVAudioSession.sharedInstance().setActive(true)
    } catch {
      send(PlayerEvent(kind: .failed, key: current?.key, message: error.localizedDescription))
      return
    }
    player.play()
  }

  func pause() {
    player.pause()
  }

  func seek(to seconds: Double) {
    player.seek(to: time(seconds), toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] _ in
      DispatchQueue.main.async { self?.tell() }
    }
  }

  func stop() {
    current = nil
    player.pause()
    player.removeAllItems()
    songs = [:]
    MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    tell()
  }

  func setVolume(_ volume: Float) {
    player.volume = volume
  }

  func setArtwork(key: UInt64, path: String) {
    guard let image = UIImage(contentsOfFile: path) else { return }
    artwork = (key, image)
    showNowPlaying()
  }

  func state(_ kind: PlayerEvent.Kind = .state) -> PlayerEvent {
    let length = player.currentItem?.duration.seconds ?? .nan
    let position = player.currentTime().seconds
    return PlayerEvent(
      kind: kind, key: current?.key,
      playing: current != nil && player.timeControlStatus != .paused,
      position: position.isFinite ? max(0, position) : 0,
      duration: length.isFinite ? length : current?.duration ?? 0)
  }

  // MARK: inside

  private func time(_ seconds: Double) -> CMTime {
    CMTime(seconds: seconds, preferredTimescale: 44_100)
  }

  private func item(for song: Song) -> AVPlayerItem? {
    let url = song.url.hasPrefix("/") ? URL(fileURLWithPath: song.url) : URL(string: song.url)
    guard let url else { return nil }
    // Precise timing, so beats and cues land where the analysis put them.
    let asset = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
    let item = AVPlayerItem(asset: asset)
    songs[ObjectIdentifier(item)] = song
    return item
  }

  private func tell(_ kind: PlayerEvent.Kind = .state) {
    send(state(kind))
    showNowPlaying()
  }

  private func watch(_ item: AVPlayerItem) {
    itemWatch = item.observe(\.status, options: [.initial, .new]) { [weak self] item, _ in
      DispatchQueue.main.async {
        guard let self, item === self.player.currentItem else { return }
        if item.status == .failed {
          self.send(
            PlayerEvent(
              kind: .failed, key: self.current?.key,
              message: item.error?.localizedDescription ?? "could not be played"))
        } else if item.status == .readyToPlay {
          self.tell()
        }
      }
    }
  }

  private func prepare() {
    if ready { return }
    ready = true
    try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
    watches = [
      player.observe(\.timeControlStatus) { [weak self] _, _ in
        DispatchQueue.main.async { self?.tell() }
      },
      player.observe(\.currentItem) { [weak self] _, _ in
        DispatchQueue.main.async { self?.currentItemChanged() }
      },
    ]
    player.addPeriodicTimeObserver(forInterval: time(0.5), queue: .main) { [weak self] _ in
      guard let self, self.current != nil else { return }
      self.send(self.state())
    }
    let center = NotificationCenter.default
    center.addObserver(
      self, selector: #selector(ended(_:)), name: .AVPlayerItemDidPlayToEndTime, object: nil)
    center.addObserver(
      self, selector: #selector(interrupted(_:)),
      name: AVAudioSession.interruptionNotification, object: nil)
    center.addObserver(
      self, selector: #selector(routeChanged(_:)),
      name: AVAudioSession.routeChangeNotification, object: nil)
    takeRemoteCommands()
  }

  private func currentItemChanged() {
    guard current != nil, let item = player.currentItem,
      let song = songs[ObjectIdentifier(item)], song.key != current?.key
    else { return }
    current = song
    songs = songs.filter { $0.value.key == song.key }
    watch(item)
    tell(.advanced)
  }

  @objc private func ended(_ notification: Notification) {
    DispatchQueue.main.async {
      guard let item = notification.object as? AVPlayerItem,
        let song = self.songs[ObjectIdentifier(item)], song.key == self.current?.key,
        self.player.items().allSatisfy({ $0 === item })
      else { return }
      self.send(PlayerEvent(kind: .ended, key: song.key))
    }
  }

  /// A phone call or another app takes the sound, and may give it back.
  @objc private func interrupted(_ notification: Notification) {
    let info = notification.userInfo
    guard let raw = info?[AVAudioSessionInterruptionTypeKey] as? UInt,
      let type = AVAudioSession.InterruptionType(rawValue: raw)
    else { return }
    DispatchQueue.main.async {
      switch type {
      case .began:
        self.wasPlayingBeforeInterruption = self.state().playing
        self.player.pause()
      case .ended:
        let options = AVAudioSession.InterruptionOptions(
          rawValue: info?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0)
        if self.wasPlayingBeforeInterruption && options.contains(.shouldResume) {
          self.resume()
        }
      @unknown default: break
      }
    }
  }

  /// Headphones pulled out: pause, rather than go on out loud.
  @objc private func routeChanged(_ notification: Notification) {
    guard let raw = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
      AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable
    else { return }
    DispatchQueue.main.async { self.player.pause() }
  }

  private func takeRemoteCommands() {
    let commands = MPRemoteCommandCenter.shared()
    commands.playCommand.addTarget { [weak self] _ in
      self?.resume()
      return .success
    }
    commands.pauseCommand.addTarget { [weak self] _ in
      self?.pause()
      return .success
    }
    commands.togglePlayPauseCommand.addTarget { [weak self] _ in
      guard let self else { return .commandFailed }
      self.state().playing ? self.pause() : self.resume()
      return .success
    }
    commands.nextTrackCommand.addTarget { [weak self] _ in
      guard let self else { return .commandFailed }
      self.send(self.state(.next))
      return .success
    }
    commands.previousTrackCommand.addTarget { [weak self] _ in
      guard let self else { return .commandFailed }
      self.send(self.state(.previous))
      return .success
    }
    commands.changePlaybackPositionCommand.addTarget { [weak self] event in
      guard let event = event as? MPChangePlaybackPositionCommandEvent else {
        return .commandFailed
      }
      self?.seek(to: event.positionTime)
      return .success
    }
  }

  private func showNowPlaying() {
    guard let song = current else { return }
    let now = state()
    var info: [String: Any] = [
      MPMediaItemPropertyTitle: song.title,
      MPMediaItemPropertyArtist: song.artist,
      MPMediaItemPropertyAlbumTitle: song.album,
      MPMediaItemPropertyPlaybackDuration: now.duration,
      MPNowPlayingInfoPropertyElapsedPlaybackTime: now.position,
      MPNowPlayingInfoPropertyPlaybackRate: now.playing ? 1.0 : 0.0,
    ]
    if let artwork, artwork.key == song.key {
      let image = artwork.image
      info[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
    }
    MPNowPlayingInfoCenter.default().nowPlayingInfo = info
  }
}
