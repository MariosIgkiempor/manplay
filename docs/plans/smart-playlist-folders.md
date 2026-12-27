# Smart playlist folders

Smart playlists are in folders of two kinds. A folder made by hand holds the user's own smart
playlists, and other folders. A "Group by" folder holds a playlist for each tag below the tags it
groups by, worked out from the library's tags every time the tree is read. It never holds, moves or
renames a smart playlist the user made.

Decided with the user:

- The tree is part of the shared library (it syncs through the log).
- What a "Group by" folder holds is worked out, not stored: it follows the tags as they are added,
  renamed, moved and deleted.
- Every tag gets its playlist, whether or not a song has it.
- The groups mirror the tag tree, and several tags to group by nest.
- Each tag with tags below it has a "No subtags" playlist.
- Older builds need not keep working. v0.46.0 cannot open a database of layout 12, and in a shared
  library it shows the user's playlists inside "Group by" folders until it is updated.

## What is stored

- A `smart_folder` entity in the log, a row in `smart_folders`: `name`, `parent` (a hand-made
  folder's uid, or null for the top), `pos` (a fractional index, `libsync/frac.rs`), `group_by`
  (null for a folder made by hand; for a "Group by" folder the tags it groups by, in order, as tag
  uids), and the usual `_delete`.
- A smart playlist has two fields for its place: `folder` (a hand-made folder's uid, or null) and
  `pos`.
- Like other items a folder is shared or only on this device (`scope`, the default for new items).
  One only here becomes shared, with the folders it is in, once something shared is put in it.
  Its menu shares it or makes it private, as a playlist's does (`store::share`,
  `store::make_private`): shared, the tags it groups by that only this device has are shared along
  or no longer grouped by; made private, it is deleted for the others and kept here under a new
  uid, and what is shared in it comes after it in the folder it was in.
- Per device, the worked-out playlists chosen for a drive or an export, by their keys
  (`export_selections.computed`).

## The one function that decides what is where

`smart_tree::resolve(folders, lists, tags) -> Vec<SmartNode>` in Rust, pure, is the only place that
decides. The sidebar, Perform and every export read its result. The harness's fake has the same
function in TypeScript; both are held to `src/lib/smart-tree-cases.json`.

```
SmartNode = Folder   { id, name, kind: Hand | Grouped { by }, children }
          | Group    { key, name, nameParts, children }   // inside a Grouped folder
          | List     { id, label, labelParts }            // the user's own, by its whole name
          | Computed { key, name, nameParts, rules }      // inside a Grouped folder
```

The user's own:

1. A playlist with a `folder` is in that hand-made folder, at its `pos`. Any other is at the top, at
   its `pos`. Each is in the tree once. Hidden ones, and the ones that belong to an export
   destination, are not in it.
2. A hand-made folder can hold playlists, hand-made folders and "Group by" folders. Nothing can be
   put in a "Group by" folder.
3. Deleting a folder moves what was put in it to its parent; it never deletes a smart playlist.

Inside a "Group by" folder:

4. Each tag directly below the tag grouped by is a value. The tag grouped by is not one itself.
5. A tag with no tags below it is one value. A tag with tags below it is a group named after it,
   which holds the tag itself (its songs and those of the tags below), "No subtags" (only the songs
   that have the tag itself), and then the tags below it, by this same rule.
6. With several tags to group by, each value of one is a group that holds the values of the next. A
   value of the last is a playlist. One before a tag with nothing below it is an empty group.
7. A playlist's rules are one row, all of the tags picked on the way to it, the "No subtags" ones in
   `tagOnly`.
8. The order is the sidebar's order of the tags on the device that asks: the page sends it
  (`TagOrder`) with every read of the tree and every export. Tags it does not name come after the
  others, by their names level by level, ignoring case.
9. A tag hidden on this device has no playlist. With tags below it that are not hidden it is a group
   of only those.

A song that has both `Genre/House` and `Genre/House/Deep` is in House's "No subtags", as `tagOnly`
means everywhere: it asks for the tag itself, not for the absence of the ones below.

## Keys

A worked-out playlist is named by `ComputedKey`: the folder's uid and the uid of each tag picked,
with `~` after a "No subtags" one (`<folder>.<tag>.<tag>~`). It is its address
(`/smart/computed/<key>`), its row in the sidebar and Perform (`computed:<key>`) and its tick in an
export. A group's key is the same up to where it is, with `<tag>_` last for the group of a tag that
has tags below it.

A renamed tag keeps its uid, so the keys, open folds and an open page hold. A tag merged into
another (renamed onto a name that is taken) or made private has another uid from then on. The tags
the folders group by and the keys chosen for an export follow it (`store::repoint_tag`). Open folds
and an open page do not: a group under that tag is closed, and the page of a playlist that is gone
says so.

## Sidebar

The Smart playlists section draws the tree: folders open in place, "New folder" and "New group
by" beside "New smart playlist", rename and delete from a folder's menu, the tags of a "Group by"
folder chosen and reordered in its card. The user's playlists are dragged into hand-made folders
and into order; folders too. Which folders are open is per device.

A tag with subtags is one row (`smartRowTree` in `src/lib/smart-rows.ts`; the tree itself and the
exports keep the group with its own two playlists). Its name opens the tag's playlist, its arrow
unfolds its subtags. "With subtags" or "No subtags" is a choice on that page, which goes to the other
playlist's page; the row stays the current one for both. With another tag to group by after it there
is no such page: the row only unfolds, to what the next tag gives for the tag itself, then "No
subtags", then its subtags.

A worked-out playlist opens a page of its songs, and can be played, queued and exported. It cannot
be renamed, edited, deleted, hidden, dragged or given an export name. "Save as smart playlist", in
its menu and on its page, makes one of the user's own from its rules. Where no folder says the rest,
its name is all of its tags ("House (no subtags) + Peak").

The tree's query is under the `["tags"]` key, so whatever reads the tags again reads it again.

On the iPhone each folder is a page. A tag with subtags opens its playlist's page, which has the
subtags as chips, as a tag's own page does. "+" on Playlists makes a folder or a "Group by" one (named
after its tags, as a phone asks for names only in its name sheet). Holding a folder's row, or `⋯`
on its page, renames, moves and deletes it; Move, on smart playlists too, stands in for dragging
and offers what a drag could do (`smartMovesFor`).

## Perform

The browse knob and the arrow keys walk the rows the sidebar shows, folders included. A press on a
folder (knob press, Right/Left as the pane switch does for a list) opens or closes it; on a playlist
it goes to its songs. While a folder holds the highlight, the song pane lists every song of the
playlists in it, each song once. No back button. On a tag with subtags a press unfolds them, and
goes to its songs once they are unfolded, so the knob alone reaches both; "No subtags" is a choice in
the page's header.

## Exports

- Formats with folders get the tree as folders: rekordbox XML (below its `Smart` folder) and the
  rekordbox USB library. Only folders that hold an exported playlist are written.
- Flat formats (Serato, VirtualDJ, Gemini, playlists as folders, Jellyfin) get one name per
  playlist: the folder names and its own joined with ` › `. `labels::flat_name` is the only place
  that joins them; `usb_files::flattened` uses it for the drive's own folders too. Names follow
  `labels::ExportNames`, so "Emoji icons in exported names" shortens them.
- A chosen worked-out playlist is worked out again at each export. One whose folder or tags are gone
  is left out.
- An export to a drive that has its folders already puts what it writes in them in the order of now
  (`usb_export::order_as_exported`). What only the drive has keeps its place.
- On a drive a playlist is known by its place: its folders and its name. A drive written before
  folders has the user's smart playlists at the top. The next export moves each into its folders
  (`usb_export::already_there`), unless it is already there or another exported playlist goes at that
  place. The Serato crate and VirtualDJ list of the old name go, after a copy to
  `PIONEER/manplay-backup`. A worked-out playlist never takes over one at the top.
- A drive v0.46.0 wrote has the user's playlists inside the "Group by" folders. The next export adds
  each at its own place. The copy in the folder stays, unless the export replaces what is there, as
  does the old copy of any playlist that was moved or renamed.
- The Export tab lists and ticks single playlists, in the order of the tree, the worked-out ones
  that have songs among them. A row says its folders before the name it is exported under, and
  "Moved" when only its place changes.
