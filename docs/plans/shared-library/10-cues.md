# Step 10: Cues

Date: 2026-12-15. Status: built.

Hot cues and the start cue follow a song to every device in the shared library, with no button to
press. This replaces the decision of 2026-11-27 that each device keeps its own. The mobile app
(`docs/plans/mobile-app.md`) needs it before its first build.

## What was there before

| Finding | Where |
|---|---|
| Cues are rows by `audio_fp`, so they already belong to the audio and not to a file | `cues` in `schema.sql` |
| `analysis.cues_edited` tells "never set" (a drive keeps its own cues) from "cleared" (the export clears them) | `db::cues_of` |
| One writer: `db::set_cues` replaces a song's whole list | `set_track_cues` |
| The editor sends the whole list whenever anything in it changed | `useSave` in `grid-editor.tsx` |
| An entity a build does not know is stored, forwarded and put in snapshots, but not shown | `Entity::Other` in `ops.rs` |
| After a sync the page does not read cues or the beat grid again | `useLibrarySyncWatch` in `queries.ts` |
| **Bug:** carrying a re-encoded song over moves its cue rows but not `cues_edited`, so the cues are there and never shown or exported | `carry.rs` |

## Design

### In the log

A new entity, `cues`; its id is the `audio_fp`. One field per thing a person sets:

| Field | Value |
|---|---|
| `pad_0` … `pad_7` | `{"start", "name", "color"}`, or `null` when cleared |
| `memory` | the list of memory cues: `[{"start", "name", "color", "main"}]` |

The newest edit of each field wins, as everywhere else. So pad A set on the phone and pad B set on a
laptop, both offline, both stay. With one field for the whole list, one of them would be lost.
Memory cues have no number to tell them apart, so they share a field; the editor only makes one, the
start cue.

Fields on the existing `analysis` entity were considered. They would mix what a person set with what
is worked out from the audio, which `analysis` already needs extra flags to keep apart.

### One owner

`libsync/cues.rs` is the only writer of the `cues` table and of `cues_edited`.

```rust
/// One change to a song's cues. What it does not name stays as it is.
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CueEdit {
    Pad { pad: Pad, cue: Option<PadCue> },
    Memory { cues: Vec<MemoryCue> },
}

/// A person's edits: writes the rows, and ops when the library is shared, in one transaction.
pub fn edit(conn: &mut Connection, audio_fp: &str, edits: &[CueEdit]) -> Result<(), Error>;
/// The song's rows, from the registers. Nothing happens for audio the library does not have.
pub fn materialize(conn: &Connection, audio_fp: &str) -> Result<(), Error>;
/// Registers whose songs have no cues here yet: the song arrived later, or an older version read
/// the ops and did not know them.
pub fn materialize_waiting(conn: &Connection) -> Result<usize, Error>;
```

- `Pad` can only be 0 to 7. Times that are not finite or below 0 are refused, from the page and from
  the log.
- `db::set_cues` and `set_track_cues` go; the command is `edit_track_cues(trackId, edits)`.
- `cues_edited` is raised when a song has any `cues` register. All pads `null` therefore still means
  "cleared", on every device.
- `materialize` must not be what makes a song's `analysis` row: `materialize_waiting_analysis` skips
  songs that have one, so BPM and grid would never arrive. It runs after the analysis one, and a
  test covers cues arriving first.

Also told about the new entity: `remap.rs` (`SONG_ENTITIES`), `history::song_of`, the History
page's Other devices (`journal.rs`: "Cues changed on 3 songs", and Undo of a first cue writes `null`)
and its words, and `carry.rs`, which uses `edit` and so also fixes the bug above.

### The editor

- It sends only the fields that differ from what was saved.
- After a sync the page reads cues and the beat grid again.
- A change arriving while the song is open is put into the draft **and every undo step**, except in
  fields edited here and not saved yet. Otherwise the next save, or Undo, would put another device's
  pad back to what it was.

### Cues that exist before this

Two computers may hold different cues for one song, and nothing may be lost or mixed pad by pad.

A table `cues_unshared` (additive) keeps a copy of this device's cues from before they were shared.
The migration fills it on a device already in a library; joining a library fills it otherwise. After
each sync that finished without an error or a hold, each song in it is settled:

| The shared library has | What happens |
|---|---|
| No cues for the song | This device's are sent, as what the library simply had (`stamp_early`), so a real edit always wins. The copy goes |
| The same cues | The copy goes |
| Other cues | The shared ones are used. The copy stays, and is offered |

Two devices can both find nothing and both send. Each set is stamped in one go, so one of them wins
every field. The device whose set lost sees another device's *first word* arrive for a song it has
cues of its own for, keeps the replaced set as a copy, and offers it (`at_risk`, `keep_replaced`).
This works however much later the other set arrives. (The plan had a "sent" mark on the copy until
the next sync; a set arriving after that sync would have been lost.)

What stays is a status bar notice, "Different cues on 4 songs", like the one for re-encoded songs.
Its card lists each song with both sets, and **Use these** or **Keep the shared ones**, per song or
for all. Using these writes every pad, as an ordinary edit that History shows and Undo takes back.

Editing a song whose set nobody has heard of yet sends that set first, then all of its fields, empty
pads too, so it is never mixed with another.

## Stored data

- Database: one new table, so `SCHEMA_VERSION` goes to 7 with a migration. As with every layout
  change, an older manplay cannot open the database afterwards.
- Destination: only new lines in the log. `LIBRARY_FORMAT` and the op format stay as they are.
- Drives: no change.

## Steps

| # | What | Done when |
|---|---|---|
| 1 | Fix `carry.rs` on its own: carried cues show | A test that reads them with `cues_of` |
| 2 | `cues.rs`, `CueEdit`, the command, the editor sending changes only | Cues work as before with sharing off |
| 3 | Ops, replay, waiting cues, remap, history, journal, undo | The tests below |
| 4 | Page refresh after a sync, and the open editor taking changes in | Harness: a sync event while the editor is open |
| 5 | `cues_unshared`, settling, the notice and its card | Two libraries with clashing cues join, and none is lost |
| 6 | README, `CLAUDE.md` map and step 9's decision updated | |

Steps 2 to 5 ship together: without 5, the first sync could replace cues someone set.

## Tests

- Different pads edited offline on two devices: both stay. The same pad: the newer wins, the same on
  both, in either order.
- A pad cleared here is cleared there, and an export to a drive clears it.
- Never set is still different from cleared after a sync.
- Cues for a song that arrives later, and cues that arrive before its analysis.
- Ops read by an older build show after it is updated, with no new edit.
- Each row of the settling table; two devices sending at once; a sync that stops halfway.
- A new audio fingerprint, and a re-encoded song, take the cues along.
- Undo on the History page (Other devices) after a first cue, a move and a clear.
- A streamed song's cues go into a USB export.

## Decided (2026-12-15)

1. **Older versions keep syncing.** They do not show other devices' cues, and cues set on them stay
   there until that device is updated; then they are settled as above.
2. **Two computers with different cues:** the first set shared is used and the other is offered.

## As built

- All of the steps above. `libsync/cues.rs`, its tests in `libsync/tests/cues.rs`; the draft that
  takes changes in is `src/lib/deck-draft.ts`; the notice is `src/components/differing-cues.tsx`.
- The layout 7 migration also marks cues as set wherever there are some without the mark, so cues a
  re-encode hid come back.
- A re-encoded song with cues and nothing else is now offered for carrying over too. The old audio
  keeps its cues.
- Undo on the History page (Other devices) of a song's first cue leaves it "cleared", not "never set".
- Leaving a library keeps the cues in use, and the sets still offered.
- Not tested on its own: a USB export of a streamed song's shared cues. It reads them by `audio_fp`
  with `db::cues_of`, like any other song's.
