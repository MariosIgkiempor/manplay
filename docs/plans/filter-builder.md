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
- The order of rows is the user's and is kept. The name of a playlist not renamed by hand
  follows its tag rows in order.

Search has three more rows that smart playlists cannot store: one song, a playlist and
"on this device". "Save as smart playlist" is offered only when every row is storable.

## Older rules

Rules stored before this change (`allTags`, `anyTags`, `noneTags`, `tagOnly`, `added`, `bpmMin`,
`bpmMax`) are read as rows in that order with `match: "all"`, and written back in the new form.
Builds from before this change do not read the new form; every device needs the new build to
edit or export smart playlists (decided 2026-12-20).

## Parity

The Rust matcher (`smart.rs`, used at export and for the editor's live count) and the TypeScript
one (`src/lib/filter-rules.ts`, used by search and the harness's fake backend) both run every case
in `src/lib/filter-cases.json`.
