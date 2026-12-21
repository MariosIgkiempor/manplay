# The checks CI runs, one recipe each: CI calls these, so a check that passes here passes there.
# `just check` runs them all; run it before pushing.

set shell := ["bash", "-euc"]

manifest := "--manifest-path src-tauri/Cargo.toml"

[private]
default:
    @just --list

# Everything CI checks that this machine can.
[macos]
check: fmt frontend build clippy doc deps test ios

# Everything CI checks that this machine can.
[linux]
[windows]
check: fmt frontend build clippy doc deps test

# Typecheck, Biome and the frontend tests.
frontend:
    bun run verify

# The frontend as the Tauri build embeds it: clippy, doc, test and ios need it built.
build:
    bun run build

# Rust formatting.
fmt:
    cargo fmt --check --all {{ manifest }}

# Clippy over the app, its tests and examples; a warning fails.
clippy:
    cargo clippy --all-targets {{ manifest }} -- -D warnings

# The doc comments: a link to something that is gone fails.
doc:
    RUSTDOCFLAGS="-D warnings" cargo doc --no-deps --document-private-items {{ manifest }}

# No unused dependency, and src-tauri/deny.toml's rules: advisories, licences, sources.
deps:
    cd src-tauri && cargo machete
    cargo deny {{ manifest }} check --hide-inclusion-graph

# The Rust tests. Every test is in the library; the binary and the doc tests hold none.
test:
    cargo test --lib {{ manifest }}

# Only that the iPhone app's Rust and Swift compile; nothing runs on a phone.
[macos]
ios:
    rustup target add aarch64-apple-ios-sim
    # The oldest iOS the app runs on (tauri.ios.conf.json). Without it the Swift code is built
    # for iOS 13, which lacks the pickers it uses.
    IPHONEOS_DEPLOYMENT_TARGET=16.0 cargo check --lib {{ manifest }} --target aarch64-apple-ios-sim

# Installs what `deps` needs (compiles them: several minutes, once).
tools:
    cargo install --locked cargo-machete cargo-deny
