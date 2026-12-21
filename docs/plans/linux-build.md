# Linux build

What has to change for manplay to build, run and ship on Linux (x86_64), in the order to do it.
Written from a read of the code on macOS. Only playback (step 1) has been tried on Linux; the
items marked **check** are guesses until someone runs them.

## Where things stand

Most of the app is already portable: the Rust backend has only 20 platform branches, the UI
draws everything itself (no native pickers or dialogs), HTTP uses rustls, SQLCipher builds its
own OpenSSL, and `file_picker.rs` and `setup-worktree.mjs` already have a "neither macOS nor
Windows" path.

Two things stop it compiling today:

- `usb.rs` picks its `sys` module with `cfg(target_os = "macos")` or `cfg(windows)`; Linux
  has none.
- `tailscale.rs` defines `APP_BINARY` only for those two.

Three things would compile and then quietly misbehave:

- **Secrets would not be saved.** `keyring` is built with `apple-native` and `windows-native`
  only. On Linux with no store feature it falls back to a mock store that forgets everything
  when the app quits, so R2, Jellyfin and Discogs logins would vanish on restart with no error.
- **The UI would think it is a Mac.** `platform.ts` has `isMac = /Mac/ || !/Windows/`, so
  Linux gets ⌘ symbols, "Finder", the macOS privacy hint and the Full Disk Access button.
- **`bun install` would fail** in `postinstall`: `fetch-ffmpeg.mjs` has no Linux build listed.

And one thing does not work at all as built: **playback in WebKitGTK** (step 1).

## 1. Playback: custom schemes do not play, a local HTTP server does

The player is an `<audio>` element fed from custom schemes: `asset://` for local files,
`remote://` for streamed songs and `pcm://` for decoded AIFF and ALAC. On Linux the webview is
WebKitGTK, which hands media to GStreamer.

This was tried with a minimal Tauri 2 app in Ubuntu containers (headless, sound into a null
sink): six 30 s files, each loaded three ways, played and then sought to 0:12.

| | `asset://` | custom scheme answering ranges like `remote://` and `pcm://` | `http://127.0.0.1` |
|---|---|---|---|
| Ubuntu 24.04, WebKitGTK 2.52 | nothing plays | nothing plays | everything plays and seeks |
| Ubuntu 22.04, WebKitGTK 2.50 | nothing plays | nothing plays | MP3, FLAC, AAC, ALAC play and seek; AIFF hung; WAV not reached |

- The custom schemes fail for every format with `MEDIA_ERR_SRC_NOT_SUPPORTED`, and the scheme
  handler is never asked for the file. `fetch` of the same URLs works (206, right type), so it
  is the media pipeline that will not read them, not the schemes.
- Over HTTP, which formats play follows the GStreamer plugins installed: MP3, FLAC and WAV
  with `plugins-base` and `plugins-good`; AAC and ALAC need `gstreamer1.0-libav`; AIFF needs
  `plugins-bad`, and on 22.04 it hung even with it.

Not covered: Fedora, a real sound card, x86_64 (the containers were arm64; none of this should
depend on it), and the app itself rather than a stand-in.

Two simpler ways were tried the same way, on both Ubuntu versions:

- **`file://` addresses**: nothing plays; the page is not allowed to load local files.
- **Fetching the file in the page and playing it from memory** (`fetch` the `asset://` address,
  make a `Blob`, play its `blob:` address): files of a few megabytes play, but from 10 MB up
  about half of the song changes fail to start (WAV and FLAC alike), and one run hung. A fresh
  audio element per song, a wait, reading the data first and a larger `/dev/shm` did not help;
  one retry reduced it without ending it. Memory itself was fine (bounded while releasing each
  copy, back to where it started when the queue ended). Not usable.

So, on Linux:

1. **Audio comes from a small HTTP server on `127.0.0.1`** (`local_audio.rs`: a random port, a
   token made at each start in every URL, loopback only) that answers with what the three
   schemes would. `playableUrl` in `api.ts` points the player at it when `local_audio_base`
   returns its address. macOS and Windows keep the schemes; `MANPLAY_HTTP_AUDIO=1` turns the
   server on there to try it. Built, and run in the webview on both Ubuntu versions: eight files
   (MP3, FLAC, AAC, ALAC, WAV; 0.2 to 101 MB) played and sought eight times each, then 24 changes
   between them, with no failure, and memory flat over 12 changes of the 101 MB file.
2. **AIFF goes through the `pcm` decoder**, as on Windows (`needs_decoding`,
   `needs_local_file`): it becomes WAV, which needs no extra plugin.
3. **Codecs.** The `.deb` depends on `gstreamer1.0-plugins-good` and `gstreamer1.0-libav`; the
   AppImage sets `bundle.linux.appimage.bundleMediaFramework` to carry its own. Open choice:
   send ALAC (and even everything) through the `pcm` decoder too, which removes the `libav`
   dependency at the cost of decoding in the app. Start with the dependencies; widen the
   decoder only if users hit missing codecs.

Still to look at on a real Linux desktop, since they are webview behaviour:

- Motion. Everything animates on `transform`, `scale` and `opacity` with springs; **check** it
  is smooth in WebKitGTK, including on NVIDIA under Wayland (where the webview is known to
  need `WEBKIT_DISABLE_DMABUF_RENDERER=1` to draw at all; set it at startup if so).
- Dragging files in from the system file manager (`use-file-drag.tsx`; `dragDropEnabled` is
  off, so this relies on the webview's own drop events).
- The metronome (`AudioContext`), clipboard, and the theme switch (`set_theme`).

## 2. Make it compile and start

- **`usb_linux.rs`**, the third `sys` module (`list`, `eject`, `is_mount_point`, `on_drive`):
  - Drives are mounts under `/run/media/<user>/` (Fedora, Arch) and `/media/<user>/`
    (Debian, Ubuntu). `on_drive` and `is_mount_point` judge by those prefixes and depth.
  - `list` reads `lsblk --json` (label, UUID, filesystem, size, removable, hotplug, transport,
    read-only) and keeps removable or USB/SD ones. `sysinfo` (already used on Windows) can give
    the sizes instead if it does the job.
  - `eject` runs `udisksctl unmount` then `udisksctl power-off`.
  - Unit tests on captured `lsblk` output, as `usb_mac.rs` does with `diskutil`.
- **`tailscale.rs`**: no app binary on Linux; try `tailscale` on `PATH` only.
- **`keyring`**: add a Linux store. Recommended: the Secret Service (GNOME Keyring, KWallet)
  through `sync-secret-service` with `crypto-rust`, with D-Bus vendored so no system library is
  needed. When no Secret Service is running (bare window managers), saving must fail with a
  plain message, never fall back to the database or a file (rule: secrets live in the keychain).
  Add the matching case to `src/lib/errors.ts`.
- **`fetch-ffmpeg.mjs`**: add `x86_64-unknown-linux-gnu` → `linux-x64` (the same
  `ffmpeg-static` release has it) with its hash.
- **`tauri.linux.conf.json`**: bundle targets, and the asset scope for Linux: `$HOME/**`,
  `/run/media/**`, `/media/**`, `/mnt/**` (platform files replace arrays, so list all of them).
  `allow_assets` already adds a library kept anywhere else.
- **`file_picker.rs`**: list mounted drives as places instead of the single "Computer" entry.
- **`open_privacy_settings`**: stays a no-op; hide its button on Linux (`page.tsx`).
- **`convert.rs`**: nothing; the bundled ffmpeg and `PATH` are already searched.
- **`machine_name`**: nothing; it already falls back to `hostname`.

## 3. Wording and shortcuts

- `platform.ts`: three platforms, not two. `isLinux` from the user agent; `isMac` no longer
  means "not Windows". Linux uses the Windows key labels (`Ctrl+K`), "Files" for the file
  manager and "Trash" for the trash. Go through the 17 files that import from it.
- `history-list.tsx`: a Linux wording for "permission denied" (folder permissions).
- `usb-drives.tsx`: reset wording depends on step 4.
- "Keychain" in settings and errors: say "keyring" on Linux, or leave it (small).
- Harness: `--platform linux` (Playwright's WebKit with a Linux user agent), so Linux wording
  can be looked at from any machine. Update `docs/harness.md`.

## 4. Things that behave differently on Linux (each needs a look and a test)

- **Trash on USB drives.** `trash` follows the freedesktop rules and makes `.Trash-<uid>` on
  the drive itself. **Check** that this works on FAT32 and exFAT sticks; if it does, drive reset
  is "restorable from the drive's Trash" as on macOS, if not, "deleted for good" as on Windows.
  Add `.Trash-*` to what exports and `usb_files.rs` ignore, beside `._*` and `.DS_Store`.
- **Case-sensitive folders.** A Linux library can hold `Track.mp3` and `track.mp3` side by
  side; macOS and Windows cannot. Sync keys are lower-cased (`sync.rs`), and the shared library
  sends paths to devices that would see one file. Decide what happens (recommended: the scan
  reports the pair and the shared library carries only one) and test it in `libsync/files.rs`.
- **File names that are not UTF-8.** Possible only on Linux. Paths are turned into text in 64
  places (`to_string_lossy`), which would store a name that no longer opens. Recommended: the
  scan skips such files and says how many.
- **VirtualDJ export.** Done. `virtualdj.rs` writes each song's path as the computer VirtualDJ
  runs on sees the drive (`E:\…`, `/Volumes/STICK/…`), and there is no VirtualDJ for Linux. On
  Linux the export's VirtualDJ row asks which the drive is for, a Mac or a Windows PC
  (`DriveRoot::for_computer`; kept app-wide as the `ui.virtualDjComputer` setting, a Mac until
  chosen). A PC's drive letter is a guess (`E:`). **Check** in VirtualDJ on a Mac and on a PC
  that a drive exported from Linux shows its songs.
- **File manager.** "Show in Finder" goes through `tauri-plugin-opener`, which asks the desktop
  over D-Bus. **Check** on GNOME and KDE.
- **Window frame.** GTK draws the title bar; **check** it looks right in light and dark.

## 5. CI, packaging, release

- `ci.yml`: add `ubuntu-22.04` to the matrix, with an apt step for `libwebkit2gtk-4.1-dev`,
  `librsvg2-dev`, `libxdo-dev`, `libasound2-dev` (performance mode's MIDI and sound card),
  `patchelf` and build tools. 22.04, not latest, so the binary
  runs on older systems.
- `release.yml`: add `x86_64-unknown-linux-gnu` on `ubuntu-22.04` with the same apt step.
  `tauri-action` uploads the bundles and adds Linux to `latest.json`.
- **Updater.** Tauri's updater replaces only an AppImage. A `.deb` or `.rpm` install must not
  offer in-app updates: detect it (no `APPIMAGE` in the environment) and show "a new version is
  out" with a link instead.
- Icons: add the PNG sizes Linux desktops use; the `.desktop` entry comes from the bundler.
- README: a Linux section (build packages, GStreamer plugins, how playback differs).
  `CLAUDE.md`: "Windows parity" becomes three platforms and names `usb_linux.rs`; the first
  line and the Commands section mention Linux.
- Website (`manplay-web`): a Linux download link.

## Decisions to make

Decided:

1. **What to ship.** AppImage (updates itself) and `.deb`, for x86_64 (which Debian and Ubuntu
   call amd64; the `.deb` is named `manplay_<version>_amd64.deb`). Not now: `.rpm`, arm64,
   Flatpak (Flatpak's sandbox would hide USB drives and the Tailscale CLI, so it is a project
   of its own).
2. **What to support.** GNOME and KDE on Ubuntu 22.04+ and Fedora, Wayland and X11. Others may
   work; no promise. Fedora users take the AppImage.

3. **Case clashes and non-UTF-8 names** (step 4): the recommended behaviours. The scan reports
   two files whose names differ only in case and the shared library carries one of them; the
   scan skips files whose names are not UTF-8 and says how many.

4. **Playback.** A loopback HTTP server on Linux (step 1). Playing from memory was preferred but
   does not work reliably there.

Nothing here changes stored data or a format another build reads, except possibly the
case-clash rule in the shared library; if that turns out to need a change to what is written to
destinations, ask about older builds before making it.

## Order and size

| Step | Size | Notes |
|---|---|---|
| 1. Playback over loopback HTTP | Done | Still wants a listen on a real desktop |
| 2. Compile and start | Done in code; builds and its tests pass on Ubuntu 24.04 | Drives, eject and the keyring need a real desktop and real USB sticks |
| 3. Wording | Done | `bun run harness start --platform linux` |
| 4. Differences | 2 to 4 days | Mostly tests and decisions |
| 5. CI and release | Jobs added; updater on a `.deb` install, icons, README and website still to do | First CI run will show what the runners lack |

Step 2's first three bullets plus the CI job make a useful first pull request: the app builds
and its tests run on Linux, before anything is promised to users.
