# Quick tagging

Ways to tag a big pile of songs faster. 1, 2, 6 and 9 are built; the rest wait their turn.

## Built

1. **Tag keys.** Any tag can have a key of its own, kept on this computer (`manplay.tag-keys` in
   localStorage, by tag id, so a rename keeps it). The key turns the tag on or off: in a focused
   song list for the songs at the cursor (the selection when the cursor is in it), anywhere else
   (and always while tagging while listening) for the playing song. Set in Settings → Shortcuts →
   Tag keys, or from the tagging strip. App and list shortcuts come first, and so do the grid
   editor's while it is shown, except while tagging while listening (so 1–8 can be tag keys
   without losing the hot cue pads); the recorders on both sides say when a key is taken.
   `src/lib/tag-keys.ts`, `src/lib/use-tag-keys.ts`, `src/components/tag-keys-listener.tsx`,
   `src/components/tag-key-settings.tsx`.
2. **Tag while listening.** "Tag while listening" in a song's right-click menu plays the songs
   (the selection, or the list from that song on) with a strip above the player: the playing
   song's tags as lit chips, then the other tags with keys (with a finger, every other tag), both
   in the sidebar's order, a chip sliding to the front as its tag goes on; how many are left, Next (N) and
   Back (⇧N). Each song starts at its first hot cue, else a third of the way in, so it is heard
   where it says the most. `src/lib/tagging-session.ts`, `src/components/tagging-strip.tsx`.

6. **Paint mode.** "Paint songs with this tag" in a tag's sidebar menu makes the tag a brush:
   pressing a song row, or dragging across rows, gives them the tag. The first song of a stroke
   says whether it puts the tag on or takes it off; the rows light up as the stroke goes and the
   change lands as one undo when the button is let go. A bar says what is being painted; Esc or
   Stop ends it. Library song lists only. `src/lib/paint-mode.ts`, `src/components/paint-bar.tsx`,
   `useRowPointer` in `src/components/song-list.tsx`.
9. **One-of tag groups.** "One subtag per song" in a tag's sidebar menu (a level that exists
   only for its subtags becomes a tag first). Adding a subtag then takes the song's other
   subtags of that tag off, with their own subtags (`Energy/Low` takes off `Energy/Mid` and
   `Energy/Mid/Plus`, keeps `Energy/Low/Soft`); undo puts them back. Enforced in
   `db::tag_tracks`, so every way of tagging follows it. Shared through the shared library
   (`one_of` field on the tag's ops, `tags.one_of`, library layout 6); older builds store the
   field and ignore it, so songs tagged there can hold several. `labels::set_tag_one_of`.
   Songs that hold several anyway (tagged there, or before the tag took one) show as "N subtag
   clashes" in the status bar, beside duplicates and missing files; its panel lists them by tag
   with Keep per subtag, which tags the song again with the kept one so the rest come off (one
   undo each). `src/lib/one-of-clashes.ts`, `src/components/subtag-clashes.tsx`.

The tutorial's "Tag fast" chapter walks through the "No tags" pill, paint mode, tagging while
listening and a tag key (`docs/plans/app-tutorial.md`).

## Waiting

3. **Recent and frequent tags first.** The tag submenu and pickers list the last few tags used,
   and tags often used together with the ones a song has, before the full tree.
4. **Suggestions from similar songs.** Tags that songs by the same artist, on the same album or
   label, or close in BPM, key and genre already have, as one-press chips (like
   `tag-lookup-strip.tsx` for metadata).
5. **Repeat the last change.** One key applies the last tag change (add X, remove Y, set genre Z)
   again to the current selection: next, repeat, next.
7. **Rating or energy with number keys.** A 1–5 field with its own keys. A new stored field:
   needs a migration, a choice about writing it into the file's tags, and the back-compat
   question asked before it is built.
8. **More "missing" pills.** Search pills such as "no genre", "nothing under *Vibe*" or "no cover"
   beside "No tags", to make work lists of half-tagged songs.
