# app

A minimal TanStack Start app with one route and plain CSS.

Tool versions are in `mise.toml`: install [mise](https://mise.jdx.dev), then

```bash
mise install
bun install
bun run dev
```

Edit `src/routes/index.tsx` to get started. Add route files under
`src/routes`; TanStack Router updates `src/routeTree.gen.ts` for you.

Build the production app with:

```bash
bun run build
```


## ffmpeg

The app ships its own static ffmpeg (a Tauri sidecar, GPL v3) for converting songs to MP3. `bun install` downloads it for this machine into
`src-tauri/binaries/` (checked against a pinned SHA-256); `bun run ffmpeg <target triple>` fetches
another target's. Builds and hashes live in `scripts/fetch-ffmpeg.mjs`.

## Windows

Builds and runs on Windows 10/11 (x64). To develop there, install mise and the Visual Studio
C++ Build Tools. Then `mise install && bun install && bun run tauri dev`.

Differences from macOS: USB sticks have no Recycle Bin, so resetting a drive deletes for good;
AIFF and ALAC songs (which WebView2 cannot decode) stream through the `pcm://` scheme, decoded
as they play. Set `MANPLAY_PCM=1` to use that path on a Mac too.

## Linux

Builds on x86_64 (work in progress, see `docs/plans/linux-build.md`). To develop there, install
mise and, on Debian or Ubuntu, run `mise bootstrap packages apply` for the system packages listed in
`mise.toml`; to hear AAC and ALAC, install `gstreamer1.0-libav`. Then
`mise install && bun install && bun run tauri dev`.

Differences from macOS: the webview plays nothing from the app's own URL schemes, so the player
loads songs from a server the app runs on `127.0.0.1` (`local_audio.rs`; set
`MANPLAY_HTTP_AUDIO=1` to use it on a Mac too), and AIFF is decoded as on Windows. Logins are
kept in the desktop's keyring (GNOME Keyring, KWallet).

## Releasing

1. Bump nothing by hand: the version comes from the git tag.
2. `git tag v0.2.0 && git push origin v0.2.0`
3. The `Release` workflow builds an Apple Silicon DMG and a Windows installer
   (`*-setup.exe`), signs the updater artifacts, and publishes a GitHub release with
   `latest.json`. The Windows installer is not code-signed yet, so SmartScreen warns on first run.
4. Installed apps pick it up via Settings → About (checked on launch too), and the
   website (separate repo `manplay-web`, Laravel) links the new DMG automatically (the Windows `.exe` needs a link there too) (10 min cache).

Required repo secrets: `TAURI_SIGNING_PRIVATE_KEY` (contents of `~/.tauri/manplay.key`)
and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (empty string if none).
