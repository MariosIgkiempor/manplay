import UIKit

/// The taps a finger feels, by what they mean. iOS keeps them quiet where the person turned
/// system haptics off.
final class Haptics {
  enum Feel: String, Decodable {
    /// Something opened under a long press.
    case press
    /// A drag went far enough that letting go acts, or a choice moved on by one.
    case tick
    case done
    case failed
  }

  private let impact = UIImpactFeedbackGenerator(style: .medium)
  private let selection = UISelectionFeedbackGenerator()
  private let outcome = UINotificationFeedbackGenerator()

  func play(_ feel: Feel) {
    switch feel {
    case .press: impact.impactOccurred()
    case .tick: selection.selectionChanged()
    case .done: outcome.notificationOccurred(.success)
    case .failed: outcome.notificationOccurred(.error)
    }
  }
}
