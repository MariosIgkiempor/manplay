# manplay verification map

Maintained source for verifying manplay's UI in the harness. Pick the feature file, follow its recipe.

## Baseline preconditions

- `bun run harness start`, then `.claude/skills/verify-manplay/doctor.sh` prints `OK`.
- Scenario `full` (default). Fresh page: `bun run harness goto /`.
- Ids below are the `full` scenario's: playlist 1 "Friday Warm-up", Remote Library 1 "DJ Library", Backup 2 "manplay-backup".

## Driving conventions

- Prefer role and accessible-name selectors.
- Start each recipe with `bun run harness goto <route>`; that reloads the page and resets in-memory edits.
- Known noise: `uncaught: ResizeObserver loop completed with undelivered notifications.` after opening page search. Ignore it, report anything else.

## Proof and skip reporting

- Capture `text` before and after the action, plus one `shot`.
- A feature whose entry point you could not reach is reported with the command tried and the unmet precondition, never as verified through another path.

## Feature entry contract

Each file: H1, one paragraph, then H2s `Sub-features`, `How to get to it (user POV)`, `Driving it with the harness`, `Gotchas`.

## Features

- [Library browse and search](./library-search.md) tabs Albums/Songs/Artists and page search.
- [Playlist](./playlist.md) song list, tag chips, who-has-it switch.
- [Remote Library and Backups](./remote-and-backups.md) the shared library, its tabs, starting and joining, Backups.
- [Settings](./settings.md) section tabs.
