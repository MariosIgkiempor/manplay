# Quick tagging

Ways to tag a big pile of songs faster. The first two are built; the rest wait their turn.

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
   (the selection, or the list from that song on) with a strip above the player: the tags with
   keys as chips lit for the playing song, the song's other tags, how many are left, Next (N) and
   Back (⇧N). Each song starts at its first hot cue, else a third of the way in, so it is heard
   where it says the most. `src/lib/tagging-session.ts`, `src/components/tagging-strip.tsx`.

## Waiting

3. **Recent and frequent tags first.** The tag submenu and pickers list the last few tags used,
   and tags often used together with the ones a song has, before the full tree.
4. **Suggestions from similar songs.** Tags that songs by the same artist, on the same album or
   label, or close in BPM, key and genre already have, as one-press chips (like
   `tag-lookup-strip.tsx` for metadata).
5. **Repeat the last change.** One key applies the last tag change (add X, remove Y, set genre Z)
   again to the current selection: next, repeat, next.
6. **Paint mode.** Pick a tag, then click or drag down rows to apply it, without selecting first.
7. **Rating or energy with number keys.** A 1–5 field with its own keys. A new stored field:
   needs a migration, a choice about writing it into the file's tags, and the back-compat
   question asked before it is built.
8. **More "missing" pills.** Search pills such as "no genre", "nothing under *Vibe*" or "no cover"
   beside "No tags", to make work lists of half-tagged songs.
9. **One-of tag groups.** A parent tag (e.g. *Energy* → Low / Mid / High) marked as one-of, so a
   tag key swaps the value instead of adding a second. Stored data again: ask about back-compat.
