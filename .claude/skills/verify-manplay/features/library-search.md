# Library browse and search

The Library page shows the whole collection as albums, songs or artists, and a page search narrows what is listed.

## Sub-features

- `lib-views` switches between Albums, Songs and Artists.
- `lib-search` narrows the Songs list to matching text.

## How to get to it (user POV)

- Open `Library` in the sidebar (route `/`).
- Press `⌘F` or choose `Search this page (⌘F)` to open page search.

## Driving it with the harness

Preconditions: baseline; `pnpm harness goto /`.

- **Views.** `pnpm harness click 'role=tab[name="Songs"]'`. `pnpm harness text 'role=listbox[name="Songs"]'` lists `option "Play …"` rows; first is `Distant Current`.
- **Search.** `pnpm harness click 'role=button[name^="Search this page"]'`, then `pnpm harness type neon`. The Songs listbox has 6 options, including `Neon Hours`, `Neon Letters`, `Neon Harbour (Original Mix)`.
- **Proof.** `pnpm harness shot verify-library-search`.

## Gotchas

- The `Search` combobox is hidden until opened; `fill` on it times out. Open it with the button, then `type`.
- Searching opens a ResizeObserver console error; see README noise.
- Count rows with `role=option`; Albums view has no listbox.
