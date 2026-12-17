# Export destinations

The Export page lists where the library is synced to and how far each destination is behind.

## Sub-features

- `exp-list` lists destinations with their state.
- `exp-tabs` switches between Destinations, History and Settings.

## How to get to it (user POV)

- Open `Export` in the sidebar (route `/export`).

## Driving it with the harness

Preconditions: baseline; `pnpm harness goto /export`.

- **List.** `pnpm harness text main`. Heading `Export`, region `Destinations` with `DJ Library` (`102 of 114 songs`) and `manplay-backup` (`77 of 114 songs`).
- **Tabs.** `pnpm harness click 'role=tab[name="History"]'`; the `Destinations` region is replaced.
- **Proof.** `pnpm harness shot verify-export`.

## Gotchas

- `Sync` and `Sync all` succeed but do nothing: they prove the button, not a sync. Check sync in Rust with `cargo test`.
- USB drives and rekordbox XML are not destinations: they live under DJ gear in the sidebar, at `/usb` and `/rekordbox`. `/usb` opens `DJ STICK` at once, as the only drive; `/usb?mount=%2FVolumes%2FDJ%20STICK` names it.
