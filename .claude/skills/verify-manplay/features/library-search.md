# Library browse and search

The Library page shows the whole collection as albums, songs or artists, and a page search narrows what is listed.

## Sub-features

- `lib-views` switches between Albums, Songs and Artists.
- `lib-search` narrows the Songs list to matching text.

## How to get to it (user POV)

- Open `Library` in the sidebar (route `/`).
- Press `⌘F` or choose `Search this page (⌘F)` to open page search.

## Driving it with the harness

Preconditions: baseline; `bun run harness goto /`.

- **Views.** `bun run harness click 'role=tab[name="Songs"]'`. `bun run harness text 'role=listbox[name="Songs"]'` lists `option "Play …"` rows; first is `Distant Current`.
- **Search.** `bun run harness click 'role=button[name^="Search this page"]'`, then `bun run harness type neon`. The Songs listbox has 6 options, including `Neon Hours`, `Neon Letters`, `Neon Harbour (Original Mix)`.
- **Proof.** `bun run harness shot verify-library-search`.

## Gotchas

- The `Search` combobox is hidden until opened; `fill` on it times out. Open it with the button, then `type`.
- Searching opens a ResizeObserver console error; see README noise.
- Count rows with `role=option`; Albums view has no listbox.
