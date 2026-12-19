// Loads a URL into an AVPlayer the way SongPlayer.swift does and prints how long until it is
// ready and until sound plays. usage: avprobe <url> <precise: 1|0>
import AVFoundation
import Foundation

let url = URL(string: CommandLine.arguments[1])!
let precise = CommandLine.arguments[2] == "1"
let start = Date()
let asset = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: precise])
let item = AVPlayerItem(asset: asset)
let player = AVQueuePlayer()
player.insert(item, after: nil)
var ready = -1.0
let w1 = item.observe(\.status, options: [.initial, .new]) { item, _ in
  if item.status == .readyToPlay, ready < 0 { ready = Date().timeIntervalSince(start) }
  if item.status == .failed {
    print("failed \(item.error?.localizedDescription ?? "")")
    exit(1)
  }
}
player.play()
let deadline = Date().addingTimeInterval(120)
while Date() < deadline {
  RunLoop.main.run(until: Date().addingTimeInterval(0.01))
  if player.currentTime().seconds > 0.05 {
    let playing = Date().timeIntervalSince(start)
    print(String(format: "ready=%.2f sound=%.2f", ready, playing))
    exit(0)
  }
}
print("timeout ready=\(ready)")
exit(2)
