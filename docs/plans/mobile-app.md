# Mobile app (iPhone, TestFlight)

Date: 2026-12-15. Status: steps 1 to 3 and the code for 4 to 6 written; no iOS app has been built or
run yet.

manplay on an iPhone: join the shared library on a destination, then browse, play, tag, edit and
export it. TestFlight only.

## Where this stands, for whoever picks it up

| Step | Written | Checked |
|---|---|---|
| 0 | | Everything links for the iOS simulator, SQLCipher included. On a real iPhone 15 Plus (2026-12-17) another app reaches Taildrive at `100.100.100.100:8080` with Tailscale on: no R2 or other route is needed |
| 1 | `device.rs` and what asks it | Two throwaway apps on a Mac sharing generated songs (below) |
| 2 | `src/lib/audio-engine.ts` and the two engines | Unit tests; computers play as before |
| 3 | `src/components/phone/`, `bun run harness start --platform iphone` | The harness tour and first run at 390×844. 16 of 18 desktop pages are pixel-identical to before; the other two are the changed wording in Settings and a tiny difference on the rekordbox page that was not looked into |
| 4 | `plugins/phone` (Swift), `player.rs`, `NativeAudioEngine` | iPhone 18 Pro simulator, made-up library: join, leave, play, play on in the background into the next song, an edit sent within 2 seconds of leaving the app. iOS is handed the song, cover and play state, but the simulator draws no lock screen or Control Centre player, for a bare `AVAudioPlayer` app either: those buttons need a real iPhone. On a real iPhone 15 Plus with a test library on Taildrive: songs play, and the lock screen shows the player and its buttons work. Not tried: pickers |
| 5 | Full player and deck by touch | Harness |
| 6 | `usb_ios.rs`, the drive picker | Compiles; nothing was written to a drive |
| 7 | Nothing | Needs its own design |

**The rehearsal of step 1:** a "computer" and a `MANPLAY_DEVICE=phone` app, each built with its own
`identifier` through `TAURI_CONFIG`, with `MANPLAY_DAV_BASE` pointing at a small WebDAV server on
this Mac. The phone joined, played, kept and analysed songs. Tags, playlists, smart playlists, song
tags, covers, a Tag Database value, BPM, key, grid and cues edited on the phone all reached the
computer about 30 seconds later with nothing pressed, and edits made with the server down survived
a restart and went out once it was back. Never point a test build at the default address: the
simulator shares the Mac's network, so it would reach the real library.

**Never wait for Swift in Rust that a sync or the main thread calls:** `block_on` panics in the
first and hangs in the second. Joining hung on "Joining…" this way; the phone's name is now learned
once at the start (`manplay_phone::learn_model`).

**Next:** the rest of the features on a real iPhone. `bun run ios:sim` builds for the simulator and
refuses a build whose built-in address is the real Taildrive. On a real iPhone with a free Apple
account, `tauri ios run` builds and signs but its export step fails (`Couldn't load
-exportOptionsPlist`): install `src-tauri/gen/apple/build/manplay_iOS.xcarchive/Products/Applications/manplay.app`
with `xcrun devicectl device install app`. The phone must first be picked as the run destination
in Xcode once, so the free team registers it. The Xcode project is committed in `src-tauri/gen/apple`, with dubpl8's icons in its asset
catalogue; `bun run tauri icon assets/icon-ios.svg --ios-color "#F2EEE6"` rewrites them there and in
`src-tauri/icons/ios`. Run `bunx tauri ios init` (needs XcodeGen and CocoaPods) only to
regenerate the project after a Tauri upgrade, then check the icons are still ours.
`src-tauri/Info.ios.plist` holds background audio and local networking.

**Read first:** `CLAUDE.md`, then `docs/plans/shared-library/09-streaming.md` (streamed songs, which
the phone is built on), `10-cues.md` next to it, and `docs/harness.md`.

**Ask the person:**

- Before changing stored data or a format other builds read. This design changes neither.

**Good to know:**

- Every edit made on the phone has to reach the shared library with no button to press (section 6).
  This is a requirement, not an idea.
- `cargo` may need `export PATH="$HOME/.cargo/bin:$PATH"`.
- Do not run `cargo fmt` on the whole crate: it rewrites files that have nothing to do with the
  change. Use `rustfmt --edition 2024 <file>` and check the diff.
- `bun run verify` stops at the formatting of `.claude/settings.json`, which was so before this plan.
  Run `bun run typecheck`, `bunx biome check src scripts` and `bunx vitest run` one by one.

## Short answer

Tauri 2 builds iOS apps from the same project, so this is a second build of manplay, not a second
app. The phone is **a device that streams every song**: it has no library folder. Playing with the
screen locked needs a small native (Swift) player. The pages stay; the frame around them (sidebar,
side panel, status bar) gets a phone version.

## What the code says today

| Finding | Where | What it means |
|---|---|---|
| A streamed song can already be listed, played, tagged, analysed, given a cover and put on a USB drive, with no file in a library folder | `docs/plans/shared-library/09-streaming.md`, 9.1–9.6 | Most of the phone's backend exists |
| Streamed songs are skipped by everything that reads "no file" as "removed" | same, "Rules that keep streamed songs safe" | A phone with only streamed songs cannot remove songs for everyone by losing files |
| `tracks.path` and `library_root` are absolute paths | `schema.sql`, `lib.rs` `SETTING_ROOT` | iOS may move an app's folder at each update, so a library folder on the phone would break |
| Destinations are Taildrive at `100.100.100.100:8080`, or R2 over HTTPS | `webdav.rs`, `r2.rs` | Tailscale documents Taildrive access on iOS through the Files app. Another app calling the address directly is **not confirmed** |
| Machines are found by running the `tailscale` program | `tailscale.rs` | Not possible on iOS. Listing the WebDAV root may give the same names; check in step 0 |
| The page owns the queue and an `<audio>` element | `player-provider.tsx` | iOS developers report a web view cannot start a new `<audio>` song while locked |
| ffmpeg, `trash`, `diskutil`, the updater and `scutil` are used | `convert.rs`, `fsops.rs`, `usb_mac.rs`, `membership.rs` | None work on iOS. `trash` 5.3 has no iOS code; the updater plugin lists iOS as unsupported |
| After a sync, every waveform is downloaded | `transfer_waveforms` | About 1 GB for 20k songs: wrong for a phone |
| At 390×844 the sidebar takes 60% of the width and the page is cut off | harness | The frame is the problem, more than the pages |
| Row menus are data (`MenuEntry[]`), popups go through `popup.tsx`, details through `DetailBody` | `menu.tsx`, `detail-content.tsx` | One phone version of each covers every page |

## Two designs

**A. The same app, built for iOS, streaming every song.** Same Rust crate, same pages, a phone frame
and a native player.

**B. A SwiftUI app over the Rust core.** Split the sync, database and analysis into a library crate,
call it from Swift, write the screens again.

| | A | B |
|---|---|---|
| Owner of library rules | The Rust crate | The Rust crate, after splitting it out of `lib.rs` (about 9,000 lines) |
| Ways to do each task in the UI | One | Two: each feature is written for React and for Swift |
| What a new feature has to know | Whether it fits a narrow screen | Two UIs and the bindings between them |
| Feel | Good enough; a web view | Best |
| Reaching "all features" | Pages exist; adapt them | About 80,000 lines of frontend to match |

**A is chosen.** B feels better, but "all manplay features" would mean keeping two frontends level.
What B does best, sound, is the one part A makes native.

Within A, giving the phone a library folder like a computer's was rejected. It needs paths that
survive updates, scans, file sync, a trash and tags written into files, and it brings back the risk
of a lost file being read as a removed song.

## The design

### 1. One place says what this device can do

`src-tauri/src/device.rs`. Nothing else asks "is this a phone?".

```rust
/// Where this device's songs are.
pub enum Songs { Folder, Streamed }
/// How USB drives are reached: listed by the system, or a folder the person picked.
pub enum Drives { Listed, Picked }

pub struct Device {
    pub songs: Songs,
    pub drives: Drives,
    /// Whether ffmpeg is there to convert songs.
    pub converts: bool,
    /// Whether the app updates itself (TestFlight does it on a phone).
    pub updates_itself: bool,
}

pub fn this() -> Device;
```

The page reads it once (`device` command, zod schema in `api.ts`, `useDevice()`), and hides what
cannot work.

`MANPLAY_DEVICE=phone` turns phone mode on in `bun run tauri dev` on a Mac, **with its own data
folder**, so it never opens the real library. Most of this plan can be built and tested that way.

Layout is separate: it follows the window's width, and touch follows the pointer
(`pointer: coarse`). An iPad gets the wide layout with touch.

### 2. The phone has no library folder

- `library_root()` becomes the only reader of `SETTING_ROOT`. On a phone it answers a fixed made-up
  folder (`/manplay`) that never exists on disk; `tracks.path` is a name below it, so an app update
  changes nothing.
- `scan_and_store` refuses when `songs` is `Streamed`. It is what adds kept rows, so every row on a
  phone stays `streamed`. A test covers this.
- Tag and cover edits go to the shared library's log, as streamed songs' edits do now. BPM and key
  edits go through the analysis.
- Workers are started from one list that depends on `Device`. A phone runs the shared library sync
  and the analysis of songs already downloaded. It does not run destination reads, auto import or
  reprinting.
- Waveforms and covers are fetched when a song is shown, not all after a sync. This device's own
  still upload.

**Keep on this device** stays, with another meaning underneath: the song's file goes in a folder
that is never trimmed. iOS may empty the cache folder, so kept files live in the app's data folder
and are left out of iCloud backup.

```rust
pub struct StreamCache { dir: PathBuf, kept: PathBuf }
// cached() and peek() look in both; trim() and empty() only touch `dir`.
// keep() moves a file in; release() moves it back, so un-keeping deletes nothing at once.
```

`keep_rules` is used as it is. `Track` gains `kept`, so lists do not read `fileState` for it.

### 3. The player: one interface, two engines

Whoever plays the sound owns the queue, position and play state. The page only shows them.

```ts
interface AudioEngine {
	play(queue: readonly Track[], index: number, at?: Seconds): void;
	load(queue: readonly Track[], index: number): void;
	/** Changes what comes after the playing song. */
	setQueue(queue: readonly Track[], index: number): void;
	resume(): void;
	pause(): void;
	seek(to: Seconds): void;
	/** Read every frame by the waveform; between reports the native engine works it out. */
	getTime(): Seconds;
	subscribe(listener: (state: EngineState) => void): () => void;
}
```

- `WebAudioEngine`: today's `<audio>` code, moved out of `player-provider.tsx`. Computers use it.
- `NativeAudioEngine`: calls `player.rs`, which holds the queue and asks for each song's source with
  the code behind `stream_source`. A Swift plugin (`AVQueuePlayer`) holds the playing song and the
  next one, so the next starts while the page sleeps. The plugin also does the lock screen,
  headphone buttons and phone calls.

`PlayerApi` does not change, so the components that use the player do not either.

A song not downloaded yet plays from `local_audio.rs`, the server Linux already uses. iOS may close
that server while the app is suspended, so it starts again when the app comes back, and its address
is asked for per song instead of remembered.

The plugin is its own crate (`src-tauri/plugins/phone/`), because manplay forbids `unsafe`, which
the Swift bindings need. It has three jobs: audio, picking a folder or files, and a little time to
finish a sync when the app is left.

### 4. The frame and touch

| Computer | Phone |
|---|---|
| Sidebar | Tab bar: Library, Playlists, Tags, Sync, More |
| Detail card and side panel | A page pushed in from the right with the same `DetailBody`; Back or a swipe from the left edge leaves it, and each tab keeps its own pages |
| Player bar with the deck above it | Small player above the tabs; tap for the full one with the waveform and cue pads |
| Right-click menu | Long press, and a "…" button on each row; opens as a bottom sheet |
| Dragging songs onto a playlist or tag | "Add to…" in that sheet |
| Tag keys | The tagging strip's chips |
| Hover buttons and hints | Always shown, written out, or in the "…" sheet |
| Renaming in place, a button that turns into its question | A sheet at the foot of the screen |
| Files, Import, Backups, rekordbox XML | A page that says they are done on a computer |
| Status bar | Jobs and notices under Sync |

`Shell` chooses the frame; routes and pages are shared. Pages get fixes for narrow widths where the
harness shows they need them.

### 5. First run

One flow: Tailscale or R2 → the folder → who is in the library there → Join. A phone never starts a
library. If the folder has none, it says to share one from a computer first. Without Tailscale
connected, it says so and links to the app. **Try it first** on its first page starts the phone's own
tutorial, on a made-up library, before any library is joined (`docs/plans/app-tutorial.md`, "On an
iPhone"); it is under More from then on.

### 6. Every edit reaches the shared library on its own

A requirement (2026-12-15): whatever is changed on the phone lands in the shared library with no
button to press.

| Change | Goes to the shared library today |
|---|---|
| Tags, playlists, smart playlists, song tags, covers, Tag Database values, BPM, key, beat grid | Yes |
| Waveforms | Yes, as files |
| Cues | Yes, since step 10 of the shared library (2026-12-15) |
| Tags and playlists made private on purpose | No, and that stays |

- Automatic sync is always on for a phone (no switch), and new tags and playlists start shared.
- Edits are saved on the phone first, so they survive being offline or the app being closed.
- Today edits go out about 30 seconds after the last one. A phone may be locked before that, so
  leaving the app sends what is waiting at once, in the short time iOS allows. What does not make it
  goes the next time the app is open. The Sync tab says how many changes are waiting.
- The audio file on the destination is not rewritten: a song's new tags are in the shared library,
  and reach the file when a computer that keeps the song writes and syncs it. Jellyfin reads the
  file, so it shows them only then.
- `set_tempo_key` saves a BPM or key edit, then always tries to write the song's file. For a streamed
  song it has to stop after the first part (step 1), or the phone would report an error for an edit
  that was saved.
- Test, per row of the table: edit on a phone-mode device, sync, and read it on a second device.

## Features

| Feature | Phone |
|---|---|
| Library, search, albums, artists, playlists, smart playlists, tags, Metadata | Yes |
| Play, queue, lock screen, tag while listening | Yes |
| Tag editor, online lookup, covers | Yes |
| Analysis, grid editor, cues | Yes; a song is downloaded to analyse it. Cues are shared between devices |
| History, changes, clashes, recently deleted | Yes |
| Jellyfin playlists | Yes |
| USB export | Planned; needs a USB-C iPhone and step 0 to pass. The drive is picked in the iOS picker and cannot be ejected from manplay |
| Adding songs | Planned, last: picked in Files, sent to the destination |
| Removing songs from the library | Planned with adding songs; needs a review first |
| Files page, duplicates, file sync, import folders | No: there is no library folder |
| rekordbox XML, converting to MP3, keyboard shortcuts | No |

## Steps

Each ends with `bun run verify`, `cargo clippy` and `cargo test` passing.

| # | What | Done when |
|---|---|---|
| 0 | **Try the risky parts** in a throwaway iOS build (below) | Each has a yes or no from a real iPhone |
| 1 | `device.rs`, no library folder, worker list, waveforms on demand, kept songs | `MANPLAY_DEVICE=phone` on a Mac joins a test library, plays, tags, and the edit shows on another device |
| 2 | `AudioEngine`, with `WebAudioEngine` moved out | Computers play as before |
| 3 | Phone frame, sheets, touch, first run; `bun run harness start --platform iphone` | The harness tour at 390×844 has no sideways scroll and every row action works by touch |
| 4 | iOS project, signing, plugin, `NativeAudioEngine`, sending edits on leaving the app; first TestFlight build | A playlist plays through with the phone locked, and a tag and a cue edited just before leaving reach a computer |
| 5 | Full-screen player, grid and cue editing by touch | A grid and cues can be set by touch alone |
| 6 | USB export through the picked drive | A CDJ or rekordbox reads the drive |
| 7 | Adding and removing songs | Has its own design first |

Steps 1 to 3 need no Xcode. Step 4 gives the first build worth using daily.

### Step 0: what could stop this

| Question | If no |
|---|---|
| Can manplay's own requests reach `100.100.100.100:8080` on an iPhone with Tailscale on? | R2 works; Tailscale needs another way in, such as an ordinary WebDAV server on the tailnet |
| Does everything link for iOS (SQLCipher with its own OpenSSL is the likeliest problem)? | Use Apple's crypto for SQLCipher |
| Does `AVQueuePlayer` play from `127.0.0.1`, and go to the next song while locked? | Download each song before playing it |
| Can Rust's file calls write to a USB drive picked in the iOS picker? | Step 6 copies through Swift instead; dropped only if that fails too |

Quick check for the first: on the iPhone, with Tailscale on, open `http://100.100.100.100:8080` in
Safari. Any answer, even an error page, is a good sign; a timeout is a bad one.

## What it needs

- Xcode 26 or later: App Store Connect takes nothing older. This Mac has only the command line
  tools, and its macOS (15.4) may need updating for Xcode.
- A free Apple ID for step 0 (an install lasts 7 days). A paid Apple Developer account for
  TestFlight, from step 4. Internal testers need no review; each build stops after 90 days,
  so a build has to go out at least that often.
- The `aarch64-apple-ios` Rust target, and a macOS job in CI that at least compiles for iOS.

## Stored data

No change to the database layout, the log or anything on destinations. Computers see the phone as
one more device.

## Decided

- **Cues are shared between devices**, built as a separate change (2026-12-15,
  `docs/plans/shared-library/10-cues.md`), so no cue set on a phone is ever stuck there. It replaces
  the decision of 2026-11-27 that each device keeps its own.
- **The phone may use the iOS file picker**, only to reach a USB drive or files outside the app
  (2026-12-15). Step 4, which adds the picker, also writes this exception into `CLAUDE.md`.
- **USB export from the phone is wanted** (2026-12-15). Step 0 tries it on a real drive, so we know
  early whether it can work.

## Sources

- [Taildrive on iOS](https://tailscale.com/docs/features/taildrive?tab=ios)
- [Tauri: App Store and TestFlight](https://v2.tauri.app/distribute/app-store/)
- [Background audio in WKWebView](https://developer.apple.com/forums/thread/781787),
  [WebKit bug 198277](https://bugs.webkit.org/show_bug.cgi?id=198277)
- [WebKit bug 203302: no `Range` header for media on custom schemes on iOS](https://auto-bugs.webkit.org/show_bug.cgi?id=203302)
- [App folder paths after an update](https://forum.ionicframework.com/t/ios-local-file-path-changes-after-app-update/148978)
- [Access to picked folders](https://developer.apple.com/documentation/uikit/providing-access-to-directories)
- [App Store Connect requirements](https://developer.apple.com/news/upcoming-requirements/),
  [TestFlight](https://developer.apple.com/help/app-store-connect/test-a-beta-version/overview-of-testflight/)
