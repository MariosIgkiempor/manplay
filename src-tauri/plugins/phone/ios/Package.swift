// swift-tools-version:5.7
import PackageDescription

let package = Package(
  name: "manplay-phone",
  platforms: [.macOS(.v10_15), .iOS(.v16)],
  products: [
    .library(name: "manplay-phone", type: .static, targets: ["manplay-phone"])
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api")
  ],
  targets: [
    .target(
      name: "manplay-phone",
      dependencies: [.byName(name: "Tauri")],
      path: "Sources")
  ]
)
