import Foundation

/// A drive (or folder) the person picked, as Rust's `usb::Drive` wants it.
struct Drive: Encodable {
  let id: String
  let name: String
  let mount: String
  let filesystem: String
  let totalBytes: Int
  let freeBytes: Int
  let writable: Bool
}

/// The folders the person let manplay write to. The permission is kept as a bookmark, so a drive
/// plugged in again later needs no picking. Main thread only.
final class PickedDrives {
  private static let saved = "manplay.picked-drives"
  private var open: [URL] = []

  init() {
    let bookmarks = UserDefaults.standard.array(forKey: Self.saved) as? [Data] ?? []
    open = bookmarks.compactMap(Self.resolve)
  }

  private static func resolve(_ bookmark: Data) -> URL? {
    var stale = false
    guard let url = try? URL(resolvingBookmarkData: bookmark, bookmarkDataIsStale: &stale),
      url.startAccessingSecurityScopedResource()
    else { return nil }
    return url
  }

  func add(_ url: URL) -> Drive? {
    if let known = open.first(where: { $0.path == url.path }) { return describe(known) }
    guard url.startAccessingSecurityScopedResource() else { return nil }
    open.append(url)
    if let bookmark = try? url.bookmarkData() {
      var bookmarks = UserDefaults.standard.array(forKey: Self.saved) as? [Data] ?? []
      bookmarks.append(bookmark)
      UserDefaults.standard.set(bookmarks, forKey: Self.saved)
    }
    return describe(url)
  }

  func forget(mount: String) {
    for url in open where url.path == mount { url.stopAccessingSecurityScopedResource() }
    open.removeAll { $0.path == mount }
    let bookmarks = UserDefaults.standard.array(forKey: Self.saved) as? [Data] ?? []
    UserDefaults.standard.set(
      bookmarks.filter {
        var stale = false
        let url = try? URL(resolvingBookmarkData: $0, bookmarkDataIsStale: &stale)
        // One that does not resolve now is a drive that is not plugged in: it stays.
        return url?.path != mount
      }, forKey: Self.saved)
  }

  /// The ones that can be reached now.
  func list() -> [Drive] {
    let bookmarks = UserDefaults.standard.array(forKey: Self.saved) as? [Data] ?? []
    for bookmark in bookmarks {
      var stale = false
      guard let url = try? URL(resolvingBookmarkData: bookmark, bookmarkDataIsStale: &stale),
        !open.contains(where: { $0.path == url.path }), url.startAccessingSecurityScopedResource()
      else { continue }
      open.append(url)
    }
    return open.compactMap(describe)
  }

  private func describe(_ url: URL) -> Drive? {
    var isFolder: ObjCBool = false
    guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isFolder), isFolder.boolValue
    else { return nil }
    let values = try? url.resourceValues(forKeys: [
      .volumeUUIDStringKey, .volumeURLKey, .volumeNameKey, .volumeTotalCapacityKey,
      .volumeAvailableCapacityKey, .volumeIsReadOnlyKey, .volumeLocalizedFormatDescriptionKey,
    ])
    let isWholeDrive = values?.volume?.standardizedFileURL.path == url.standardizedFileURL.path
    let name = (isWholeDrive ? values?.volumeName : nil) ?? url.lastPathComponent
    // A folder of a drive is told apart from the drive and from its other folders.
    let volume = values?.volumeUUIDString ?? "name"
    return Drive(
      id: isWholeDrive && values?.volumeUUIDString != nil ? volume : "\(volume):\(name)",
      name: name,
      mount: url.path,
      filesystem: values?.volumeLocalizedFormatDescription ?? "",
      totalBytes: values?.volumeTotalCapacity ?? 0,
      freeBytes: values?.volumeAvailableCapacity ?? 0,
      writable: !(values?.volumeIsReadOnly ?? false)
        && FileManager.default.isWritableFile(atPath: url.path))
  }
}
