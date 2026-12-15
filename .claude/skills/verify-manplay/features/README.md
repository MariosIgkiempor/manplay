# manplay verification map

Maintained source for verifying manplay's UI in the harness. Pick the feature file, follow its recipe.

## Baseline preconditions

- `pnpm harness start`, then `.claude/skills/verify-manplay/doctor.sh` prints `OK`.
- Scenario `full` (default). Fresh page: `pnpm harness goto /`.
- Ids below are the `full` scenario's: playlist 1 "Friday Warm-up", destination 1 "DJ Library".

## Driving conventions

- Prefer role and accessible-name selectors.
- Start each recipe with `pnpm harness goto <route>`; that reloads the page and resets in-memory edits.
- Known noise: `uncaught: ResizeObserver loop completed with undelivered notifications.` after opening page search. Ignore it, report anything else.

## Proof and skip reporting

- Capture `text` before and after the action, plus one `shot`.
- A feature whose entry point you could not reach is reported with the command tried and the unmet precondition, never as verified through another path.

## Feature entry contract

Each file: H1, one paragraph, then H2s `Sub-features`, `How to get to it (user POV)`, `Driving it with the harness`, `Gotchas`.

## Features

- [Library browse and search](./library-search.md) tabs Albums/Songs/Artists and page search.
- [Playlist](./playlist.md) song list, tag chips, who-has-it switch.
- [Export destinations](./export-destinations.md) destination list, sync buttons, page tabs.
- [Settings](./settings.md) section tabs.
