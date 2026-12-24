# Remote Library and Backups

The Remote Library page shows the library this device shares with others; the Backups pages show private copies of it.

## Sub-features

- `rem-tabs` switches between Sync, Members and Settings.
- `rem-share` leaves the library, then starts or joins one.
- `bak-list` lists the Backups and how each stands.
- `bak-add` adds one and shows its first run.

## How to get to it (user POV)

- Open `Remote Library` or `Backups` in the sidebar (routes `/remote` and `/backups`). Outside a library the first row says `Share a library…`.

## Driving it with the harness

Preconditions: baseline; `bun run harness goto /remote`.

- **Remote Library.** `bun run harness text 'main header'`: heading `Remote Library`, `Booth Library`, `102/114`, tabs `Sync`, `Members`, `Settings`.
- **Leave, then start.** More actions, `Leave library…`, `Keep a copy`; then `Start a library`, `Tailscale folder`, `studio-nas`, `Backups` (an empty share), `Use this folder`. `Music` instead holds Booth Library, to join.
- **Backup.** `bun run harness goto /backups/2`: tabs `Backup`, `Restore`, `Settings`.
- **Add a Backup.** `bun run harness goto /backups/add`, then the same picks; the page of the new Backup fills as it copies.
- **Proof.** `bun run harness shot verify-remote`.

## Gotchas

- The state is made up again on every `goto`: follow a flow with clicks.
- `Sync now` and a review's `Sync` succeed but move nothing: they prove the button, not a sync. Check sync in Rust with `cargo test`.
- Its history is the History page (`/history`, also in More actions); the old `/remote?tab=history` and `/changes` lead there.
- Old `/export` addresses lead to the page that took their place (`src/lib/export-links.ts`).
- USB drives and rekordbox XML live under DJ gear in the sidebar, at `/usb` and `/rekordbox`. `/usb` opens `DJ STICK` at once, as the only drive; `/usb?mount=%2FVolumes%2FDJ%20STICK` names it.
