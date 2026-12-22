# Smart playlist folders

With a name template and a few tag branches, a library soon holds dozens of smart playlists
("Instro + Mellow + Dubstep", ...). They are grouped into folders: ones made by hand, and
"Group by" folders whose insides are worked out from the playlists' tags.

Decided with the user: the tree is part of the shared library (it syncs through the log), and
older builds need not keep working with it (they may show the lists flat and lose placement).
The order of the smart playlists section was per device (`sidebar-order.ts`, kind `smart`); it is
now the tree's order, shared, and the per-device order of that section goes away.

## What is stored

- A `smart_folder` entity in the log, a row in `smart_folders`: `name`, `parent` (a hand-made
  folder's uid, or null for the top), `pos` (a fractional index, `libsync/frac.rs`), `group_by`
  (null for a folder made by hand; for a "Group by" folder the tag branches it groups by, in
  order, as tag uids), and the usual `_delete`.
- A smart playlist gains two fields: `folder` (a hand-made folder's uid, or null) and `pos`.
- Like other items a folder is shared or only on this device (`scope`, the default for new items).
  One only here becomes shared, with the folders it is in, once something shared is put in it.

Nothing else is stored. The folders inside a "Group by" folder are never stored.

## The one function that decides where a list is

`smart_tree::resolve(folders, lists, templates) -> Vec<SmartNode>` in Rust, pure, is the only place
that decides. The sidebar, Perform and every export read its result.

```
SmartNode = Folder  { id, name, kind: Hand | Grouped { by }, children }
          | Group   { key, name, nameParts, children }   // derived, inside a Grouped folder
          | List    { id, label, labelParts }            // its name without what the groups above say
```

The parts hold the tags, so they can be drawn with their icons. A playlist that asks for several
tags of a branch is in one group named as a template's slot is filled (`House or Techno`). A name
given by hand is its label whole, and so is a name of which nothing would be left. The templates
make the labels; the tag tree's order needs only the tags' paths.

Rules:

1. A list with a `folder` sits in that hand-made folder, at its `pos`.
2. A list without one is claimed by the first "Group by" folder (in tree order) whose first
   branch its rules fill (a rule tag at or below the branch, as name template slots are filled,
   `smart_name.rs`). Inside, one `Group` level per branch the list fills, in the folder's order;
   a list that fills fewer branches is a leaf beside the deeper groups. A group with one list is
   still a group (the tree does not change shape as lists come and go).
3. A list nobody claims sits at the top, at its `pos`.
4. Each list is in the tree once. Groups and leaves inside a "Group by" folder are in the tag
   tree's order, the groups first.
5. A hand-made folder can hold lists, hand-made folders and "Group by" folders. A "Group by"
   folder holds only what it claims: dropping a list on it, or dragging a claimed list out to the
   top, is refused (put it in a hand-made folder to keep it out). A list in a hand-made folder can
   go to the top, which gives it back to the "Group by" folder that claims it.
6. Deleting a folder moves what it holds to its parent; it never deletes a smart playlist.

Only the library's own smart playlists are in the tree (not the ones that belong to an export
destination, nor hidden ones).

## Sidebar

The Smart playlists section draws the tree: folders open in place, "New folder" and "New group
by" beside "New smart playlist", rename and delete from a folder's menu, the branches of a
"Group by" folder chosen and reordered in its menu/card. Lists are dragged into hand-made
folders and into order; folders too. Which folders are open is per device.

## Perform

"Open in place": the browse knob and the arrow keys walk the rows the sidebar shows, folders
included. A press on a folder (knob press, Right/Left as today's pane switch does for a list)
opens or closes it; on a list it goes to its songs. While a folder holds the highlight, the song
pane lists every song of the lists in it, each song once. No back button.

## Exports

- Formats with folders get the tree as folders: rekordbox XML (below its `Smart` folder) and the
  rekordbox USB library. Only folders that hold an exported list are written.
- Flat formats (Serato as written today, VirtualDJ, Gemini, playlists as folders, Jellyfin) get
  one name per list: the folder names and the label joined with ` › `. `labels::flat_name` is the
  only place that joins them; `usb_files::flattened` uses it for the drive's own folders too.
  Names follow `labels::ExportNames`, so "Emoji icons in exported names" shortens them.
- Two lists that say the same in one folder are written by their whole names.
- On a drive a playlist is known by its place: its folders and its name. A drive written before
  folders has the smart playlist at the top, under its whole name. The next export moves that one
  into the folders (`usb_export::already_there`), unless the list is already in its folders there
  or another exported list goes at that place. The Serato crate and VirtualDJ list of the old name
  go, after a copy to `PIONEER/manplay-backup`.
- A list moved to another folder later leaves its copy at the old place on the drive, as a renamed
  playlist does, unless the export replaces what is there.
- The Export tab still lists and ticks single smart playlists, in the order of the tree. A row says
  its folders before the name it is exported under, and "Moved" when only its place changes.
