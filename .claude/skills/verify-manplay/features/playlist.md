# Playlist

A playlist page lists its songs with BPM, key and tag chips, and a switch for whether other devices share it.

## Sub-features

- `pl-list` shows the songs with BPM, key and tag chips.
- `pl-share` toggles `Shared` and `Private`.
- `pl-remove-tag` removes a tag chip from a song.

## How to get to it (user POV)

- Choose `Friday Warm-up` in the sidebar under Playlists (route `/playlists/1`).

## Driving it with the harness

Preconditions: baseline; `bun run harness goto /playlists/1`.

- **List.** `bun run harness text main`. Heading `Friday Warm-up`, `18 songs`, listbox `Songs`; first row `Midnight Hours (Kaito Brandt Remix)`, BPM 120, key 4A.
- **Privacy question.** `bun run harness click 'role=button[name="Private"]'`. `bun run harness text 'role=dialog'` shows a dialog `Make playlist “…” private?` with `Cancel` and `Make private`. Finish with `click 'role=button[name="Cancel"]'` (or `Make private`); an open dialog blocks every other click.
- **Remove tag.** `bun run harness click 'role=button[name="Remove tag Energy/Warm-up"]'`. `bun run harness text main | grep -c 'Remove tag Energy/Warm-up'` drops (8 to 6 in the `full` scenario).
- **Proof.** `bun run harness shot verify-playlist`.

## Gotchas

- Playlist and tag edits live in the fake backend's memory; `goto` of another route keeps them, a full reload does not.
- The privacy dialog's title named `Peak Time` while the page was `Friday Warm-up` when this map was written: read the title and report it if wrong.
- Several rows share the same chip name, so `click` takes the first match only.
- Playlists 4 and 5 are `Only on this device`: no privacy switch expected.
