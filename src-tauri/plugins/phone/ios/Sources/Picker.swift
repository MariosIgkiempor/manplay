import PhotosUI
import UIKit
import UniformTypeIdentifiers

/// One question to the person in a system picker. It keeps itself alive until it is answered.
final class Picker: NSObject, UIDocumentPickerDelegate, PHPickerViewControllerDelegate,
  UIAdaptivePresentationControllerDelegate
{
  private var answer: (([URL]) -> Void)?
  private var me: Picker?

  private func present(_ controller: UIViewController, on host: UIViewController,
    answer: @escaping ([URL]) -> Void)
  {
    self.answer = answer
    me = self
    controller.presentationController?.delegate = self
    var top = host
    while let above = top.presentedViewController { top = above }
    top.present(controller, animated: true)
  }

  private func finish(_ urls: [URL]) {
    answer?(urls)
    answer = nil
    me = nil
  }

  func folder(on host: UIViewController, answer: @escaping (URL?) -> Void) {
    let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder])
    picker.delegate = self
    present(picker, on: host) { answer($0.first) }
  }

  /// Songs, copied to where the app can read them.
  func songs(on host: UIViewController, answer: @escaping ([URL]) -> Void) {
    let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.audio], asCopy: true)
    picker.allowsMultipleSelection = true
    picker.delegate = self
    present(picker, on: host, answer: answer)
  }

  /// A picture from the photo library, as a JPEG. Needs no permission: the person picks it.
  func picture(on host: UIViewController, answer: @escaping (URL?) -> Void) {
    var options = PHPickerConfiguration()
    options.filter = .images
    let picker = PHPickerViewController(configuration: options)
    picker.delegate = self
    present(picker, on: host) { answer($0.first) }
  }

  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    finish(urls)
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    finish([])
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    finish([])
  }

  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    picker.dismiss(animated: true)
    guard let provider = results.first?.itemProvider, provider.canLoadObject(ofClass: UIImage.self)
    else {
      finish([])
      return
    }
    provider.loadObject(ofClass: UIImage.self) { object, _ in
      let file = FileManager.default.temporaryDirectory
        .appendingPathComponent("\(UUID().uuidString).jpg")
      let written = (object as? UIImage)?.jpegData(compressionQuality: 0.92)
        .flatMap { try? $0.write(to: file) } != nil
      DispatchQueue.main.async { self.finish(written ? [file] : []) }
    }
  }
}
