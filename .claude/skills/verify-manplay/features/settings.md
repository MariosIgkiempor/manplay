# Settings

Settings groups options into sections shown as tabs.

## Sub-features

- `set-sections` switches among Library, BPM & key, Tag lookup, Appearance, Shortcuts and About.

## How to get to it (user POV)

- Open Settings from the sidebar (route `/settings`).

## Driving it with the harness

Preconditions: baseline; `pnpm harness goto /settings`.

- **Sections.** `pnpm harness text main` shows tablist `Settings section` with `Library` selected and music folder `/Users/dj/Music/Library`.
- **Switch.** `pnpm harness click 'role=tab[name="Shortcuts"]'`. `pnpm harness text main` shows a `Shortcuts` region.
- **Proof.** `pnpm harness shot verify-settings`.

## Gotchas

- `Reset database` and `Rescan` do nothing in the fake backend; never treat them as verified.
- Windows wording differs: restart with `pnpm harness start --platform windows` to check it.
