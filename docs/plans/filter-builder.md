# Filter builder: one set of rules for search and smart playlists

Search and smart playlists describe songs the same way: rows, each a test on one field, joined by
"all" or "any". Search builds them in a card under the search bar and can save them as a smart
playlist; a smart playlist's page edits its rules with the same builder.

## The rules

```jsonc
{
  "match": "all",            // "all" | "any": a song needs every row, or one
  "rows": [
    { "kind": "tags",  "match": "any", "tags": ["Genre/House"], "tagOnly": [] }, // "all" | "any" | "none"
    { "kind": "names", "field": "artist", "names": ["Bicep"], "not": false },   // artist | album | genre | key
    { "kind": "range", "field": "bpm", "min": 120, "max": null },               // bpm | year; inclusive
    { "kind": "added", "when": { "kind": "within", "amount": 30, "unit": "days" } }, // after | before | within
    { "kind": "empty", "field": "genre", "empty": true }                        // tags | genre | key | bpm | year | analysis
  ]
}
```

- A row with nothing filled in (no tags, no names, a range with neither end) asks nothing: it is
  left out before the rows are joined. Rules with no row that asks anything pick every song.
- Tags reach the tags below them (`Genre` finds `Genre/House`) unless named in `tagOnly`, and
  compare ignoring case. Stored and shared rules name tags by uid; the editor sees names.
- Names compare ignoring case. Artist matches any one name of the song's list (split as
  `splitNames` does). Key compares the stored spelling (`Am`, `F#m`); the UI shows the user's
  notation. "not" keeps songs that have no value.
- Year reads the first four digits of the `year` tag field. A song without the value never
  matches a range.
- An empty string counts as missing. `analysis` is empty when the song has not been analyzed.
- The order of rows is the user's and is kept, and so is the order of the tags inside a tag row
  (drag a chip, or Alt+arrow). A made name follows both.

Search has three more rows that smart playlists cannot store: one song, a playlist and
"on this device". "Save as smart playlist" is offered only when every row is storable.

## Older rules

Rules stored before this change (`allTags`, `anyTags`, `noneTags`, `tagOnly`, `added`, `bpmMin`,
`bpmMax`) are read as rows in that order with `match: "all"`, and written back in the new form.
Builds from before this change do not read the new form; every device needs the new build to
edit or export smart playlists (decided 2026-12-20).

## Names

A smart playlist's naming (`smart_name::Naming`) is one of:

- **After its tags**: the tags of its tag rows in order, joined by ` + ` (an "any of" row as
  `House or Techno`); rows of tags a song must not have say nothing.
- **A template**: one of the library's name templates (Settings → Names), text with a slot per tag
  branch (`{Vocals} {Genre}`); a slot takes the row tag under that branch, and the separators
  around an empty slot fold away.
- **By hand**: the name the person gave it; rule and tag changes leave it alone. Reset to the
  made name from the name's menu.

Made names can show each tag's icon (an emoji) in place of its words. Each part of the app names a
tag its own way (last level, whole path, or emoji alone; Settings → Tags), with the whole path on
hover.

The naming travels in the shared log as its own field (`naming`), written right after every
name this build gives, and the made name is also stored as the plain `name`, so builds from before
naming show the same words. A name op newer than the naming op means an older build renamed it:
it reads as by hand. Rust (`smart_name.rs`) and TypeScript (`src/lib/smart-name.ts`) both run
every case in `src/lib/smart-name-cases.json`.

Exported names are text: an export name when the item has one, else its words. With the library's
"Emoji icons in exported names" on, a tag with an emoji goes by its emoji, in a tag playlist's path
and in a made name that shows icons; the Export tab lists every chosen tag still in words, with
the lists that show it, and its emoji can be picked right there. Nothing blocks the export.

## Parity

The Rust matcher (`smart.rs`, used at export and for the editor's live count) and the TypeScript
one (`src/lib/filter-rules.ts`, used by search and the harness's fake backend) both run every case
in `src/lib/filter-cases.json`.
