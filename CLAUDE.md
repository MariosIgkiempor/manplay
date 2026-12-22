# dubpl8

dubpl8 is a desktop music library for DJs: scan, tag, play, analyse (BPM, key, beat grid, waveform, cues),
sync to remote destinations, and export to rekordbox and Pioneer USB drives. macOS,
Windows 10/11 x64, Linux x86_64 (in progress: `docs/plans/linux-build.md`), and iPhone (in
progress: `docs/plans/mobile-app.md`).

Formerly manplay: stored names (`.manplay/` folders, `PIONEER/manplay-backup`, `manplay.*` localStorage keys, `MANPLAY_*` env vars, keychain services, the crate and plugin names) keep the old name so existing data keeps working.

## Stack

- **App shell:** Tauri 2. Rust backend in `src-tauri/src/`, app state lives in one SQLite database
  (`library.db` in the app data dir; rusqlite with bundled SQLCipher).
- **Frontend:** React 19, TanStack Router (file routes in `src/routes/`, `routeTree.gen.ts` is
  generated), TanStack Query, Tailwind 4, UI SDK (`@ui-sdk/react`; menus and popovers go through
  `src/components/ui/popup.tsx`). Zod schemas in `src/lib/api.ts` validate every `invoke` result.
- **Sidecar:** static ffmpeg in `src-tauri/binaries/`, fetched by `bun install`
  (`scripts/fetch-ffmpeg.mjs`).

## Map

| Area | Where |
|---|---|
| Tauri commands | `src-tauri/src/lib.rs` |
| Schema and queries | `src-tauri/src/schema.sql`, `src-tauri/src/db.rs` |
| Library scan, file tags | `scan.rs`, `tags.rs`, `tag_region.rs` |
| Audio identity | `audioprint.rs` (`audio_fp`: audio only), `scan::fingerprint` (whole file) |
| Analysis, waveforms | `analysis.rs`, `anlz.rs` |
| Where the player loads a song from: the app's schemes (`asset://`, `pcm://` for what the webview cannot decode, `remote://` for streamed songs), and on Linux, whose webview plays none of them, a server on `127.0.0.1` answering with the same | `playback.rs`, `stream.rs`, `local_audio.rs`, `playableUrl` in `src/lib/api.ts` |
| The play queue: Play next and Add to the queue, the "Up next" card on the player bar and the iPhone player's Up next view (play, take out, drag or Alt+arrow to move, Clear), shuffle (a reorder of the one queue by the page, put back in order when turned off), repeat (off, the queue, the song; `nextIndex` decides every step, mirrored by `next_index` in Rust for the iPhone), mute, and volume, mute, shuffle and repeat remembered per device (`manplay.player.*`), as are the queue, its song and the position in it, put back paused at launch (on the iPhone remembered by Rust in `<data dir>/player/`, which goes on while the page sleeps) | `src/lib/queue.ts`, `src/lib/audio-engine.ts`, `web-audio-engine.ts`, `native-audio-engine.ts`, `player.rs`, `player/session.rs`, `src/context/player-provider.tsx`, `src/lib/player-settings.ts`, `src/lib/player-session.ts`, `src/components/up-next.tsx`, `player-modes.tsx`, `player-bar.tsx`, `src/components/phone/phone-player.tsx` |
| Hot cues and the start cue: one field a pad in the shared library's log, the only writer of `cues`; cues from before they were shared, and the songs where two computers had different ones (status bar notice, pick a set); the deck's editor taking in other devices' changes while open | `libsync/cues.rs`, `src/lib/cues.ts`, `src/lib/deck-draft.ts`, `src/components/grid-editor.tsx`, `src/components/differing-cues.tsx`, `docs/plans/shared-library/10-cues.md` |
| Tag and cover lookup online (MusicBrainz, Cover Art Archive, and Discogs once a token is saved in the keychain; on demand, behind the `lookup` service switch) | `lookup.rs`, `lookup/musicbrainz.rs`, `lookup/discogs.rs`, `src/lib/tag-lookup.ts`, `src/lib/use-tag-suggestions.ts`, `src/components/tag-lookup-strip.tsx` (found values shown in the tag editor), `cover-card.tsx` (the cover grown into a card to change it) |
| Background jobs in the status bar (sync, backup, restore, analysis, song and waveform downloads, exports to a USB drive, rereads of the music folder): one pill each, pressed to open the jobs card with what each is on, what it went past, how much and how long is left, and the jobs that ended | `src/lib/jobs.ts`, `src/context/jobs-provider.tsx`, `src/components/job-pills.tsx`, `src/components/jobs-panel.tsx` |
| History: every edit to the shared library's data (this device's and other devices', field by field with the old value, the device and the time, kept 90 days) on the History page, a song's card and each sync on the Changes page; every file each sync run touched, under Remote Library → History and on each Backup | `libsync/history.rs`, `edit_history` and `sync_run_files` in `lib.rs`, `db::record_run`, `src/lib/library-history.ts`, `src/components/library-history-list.tsx`, `edit-history.tsx`, `src/routes/history.tsx`, `src/components/run-files.tsx` |
| Destinations sync (WebDAV over Tailscale, R2); when an upload that hangs is given up | `sync.rs`, `sync/transfer.rs`, `sync/patience.rs`, `webdav.rs`, `r2.rs`, `tailscale.rs` |
| What each destination is for (`TargetRole`: the Remote Library, at most one, or a Backup; `sync_targets.role`, null until the user has chosen, and nothing runs there before) and the service it is on (`TargetService`, Tailscale or R2, read from `sync_targets.tailnet` in one place) | `SyncTarget` in `db.rs`, `targetSchema` in `src/lib/api.ts`, `src/lib/destination-role.ts`, `src/components/choose-role.tsx` (asks about a folder added without a use), `docs/plans/remote-library-and-backups.md` |
| Backups: a private one-way copy of the library that runs on its own (30 s after a change, at launch, every 10 minutes), never changes the library, moves what it replaces or removes to `.manplay/replaced/` for 30 days, holds more than 25 removals until the user says so, and keeps a daily copy of the database; how one stands is `BackupStatus` from Rust to zod | `backup.rs` (the types), `backup/` (`worker.rs` when, `run.rs` one run, `plan.rs` what to do, `claim.rs` whose folder, `database.rs`, `keep.rs` 30 days, `store.rs`), `src/lib/backup-status.ts`, `src/components/backup-view.tsx` |
| Restore from a Backup, the only way a Backup changes the library: one song back from `.manplay/replaced/`, or the whole library from a database copy. A whole restore lives in `<data dir>/restore/`, resumes after a quit, and changes nothing before the next launch (`at_launch`): its songs wait in a hidden folder of the library folder, then take their places all or not at all, and the database is swapped, as a new device that is in no shared library until it rejoins; backups and syncs wait while one is active. Not on iPhone | `backup/restore.rs` (the types, the run, the commands), `backup/restore/` (`choose.rs` which files, `place.rs` one file down and in its place, `waiting.rs` the songs that wait, placed and put back, `settle.rs` the swap), `src/lib/restore-status.ts`, `src/components/restore.tsx` |
| A WebDAV server for tests, in the test process: ranges, MOVE with Overwrite, failing or stopping midway, counting requests | `src-tauri/src/test_dav.rs` |
| Background destination reads, per-destination plans | `sync_scans.rs`, `scan_worker` in `lib.rs`, `src/lib/sync-status.ts`, `src/lib/review-reads.ts` |
| Song files of the Remote Library syncing on their own after each read of it: which planned changes go without asking and why the rest waits ("Needs you": `Handling`, `NeedsYou`), the pass in parts behind the library's data, its rests and retries, Pause on this device; it never deletes a file (removals are the next row). The Remote Library's page starts with what needs the user, and the join and start dialogs count what will upload | `sync/auto_files.rs`, `sync_songs` in `lib.rs`, `sync.rs` (`Run`, `Since`), `src/lib/needs-you.ts`, `src/components/needs-you.tsx`, `sync-summary.tsx` |
| A song deleted in the app leaving the Remote Library and every device: the one function that decides what goes, what waits and why (`decide`, `WhyKept`), what this device remembers about it (`Ledger`, in `settings`), the files moved to `.manplay/trash/` there and to the system Trash here, kept 30 days; more than 25 at once ask. The removals that wait (on Changes and the Remote Library's page) and **Restore for everyone** in Recently deleted | `libsync/removals.rs`, `sync/trash.rs`, `delete_songs` in `lib.rs`, `fsops::trash_unattended`, `src/lib/removals.ts`, `src/components/held-removals.tsx`, `recently-deleted.tsx`, `src/lib/use-confirm-delete.ts` |
| Shared library syncing on its own (when it runs, the list of what other devices changed with Undo, the stop before many deletions at once) | `libsync/auto.rs`, `libsync/journal.rs`, `libsync/brake.rs`, `libsync_worker` in `lib.rs`, `src/components/library-changes.tsx`, `src/lib/library-changes.ts` |
| Where each song's file is and which songs were removed on purpose, written to the shared library's log, the library following moves and renames other devices made, and the download of songs other devices added (moved and added songs are listed on the Changes page with Undo) | `libsync/files.rs`, `record_files`, `follow_file_moves`, `fetch_shared_songs` and `fs_trash` in `lib.rs`, `sync::fetch_songs`, `src/context/jobs-provider.tsx` (download progress in the status bar) |
| The tags written in each song's file (title, artist, genre, ...; not BPM and key), one field at a time in the shared library's log, and other devices' tag edits written into the files here after a copy is saved under `sync-backups` | `libsync/song_tags.rs`, `keep_song_tags` in `lib.rs` |
| Cover pictures in the shared library: each song's cover named by the hash of the picture in the log, the pictures themselves as files under `.manplay/covers/` on the destination, asked for under `.manplay/covers-wanted/` when a device lacks one, and removed 30 days after the last song stopped using them | `libsync/covers.rs`, `transfer_covers` in `lib.rs` and `sync.rs` |
| The Remote Library's page (`/remote`: Sync, Members, History, Settings; outside a library, the two ways into one) and its one state, said the same by the sidebar row and the page; `/remote/add` starts or joins one, the service picked second | `src/routes/remote.*.tsx`, `src/components/remote-library*.tsx`, `add-remote-page.tsx`, `join-library.tsx`, `src/lib/remote-library.ts`, `use-remote-library.ts` |
| Backup pages (`/backups`, `/backups/$targetId`: Backup, Restore, Settings; `/backups/add`, which makes the folder a Backup as it adds it); a folder nobody chose the use of asks there | `src/routes/backups.*.tsx`, `src/components/backups.tsx`, `backup-page.tsx`, `add-backup-page.tsx`, `add-place.tsx`, `place-settings.tsx` |
| Where a folder has its page (`targetPage`), and where each old `/export` address leads now | `src/lib/target-page.ts`, `src/lib/export-links.ts`, `src/routes/export.$.tsx` |
| What the places songs go to are called: never "destination" or "Files only" in a text a person reads (code may), and "Export" only for DJ gear | `src/lib/place-wording.test.ts`, `src/lib/shown-texts.ts` |
| Source pages, and the crumb and pickers over every place | `src/routes/import.*.tsx`, `src/lib/places.ts`, `src/components/place-crumb.tsx` |
| DJ gear, under Import & export in the sidebar: USB drives (`/usb` lists the drives plugged in, opens the only one, or says to plug one in; a phone picks its drive there) and the rekordbox XML file (`/rekordbox`, set up from there the first time). Both are written when Export is pressed, so their screens never say "sync" (`usb-wording.test.ts`) | `src/routes/usb.tsx`, `src/routes/rekordbox.tsx`, `src/components/sidebar-gear.tsx`, `usb-drives.tsx`, `rekordbox-source.tsx`, `useGearPlaces` in `src/lib/places.ts` |
| Shared library data (op log: tags, playlists, smart playlists, analysis, cues, Tag Database values; waveform files; one shared library per device, joined or left per destination) | `src-tauri/src/libsync/`, `docs/plans/shared-library/` |
| Library-wide settings: key notation, re-analysis of hand edits, where new tags and playlists start, the Remote Library's ignored paths, smart playlist name templates and emoji in exported names, one `LibrarySetting` register each in the log (`library.json` format 3); every reader asks `settings::current`, the library's value inside one, the device's own outside; the library's name in `library.json` only (`membership::rename`); "For everyone in <library>" on those settings | `libsync/settings.rs`, `libsync/membership.rs`, `src/components/library-wide.tsx`, `src/lib/library-wide.ts` |
| rekordbox / USB export | `rekordbox.rs`, `usb*.rs`, `pdb/`, `onelib/` |
| The Export tab of a drive's page: a chip per format, one list of playlists, smart playlists, tags and what only the drive has, each with what the export does to it, the songs of the row in focus, and the question before anything is removed. Every number comes from the backend's preview (`usb_export_preview`), worked out again as the choice changes; what is on the drive is kept between previews until the drive changes (`usb_library_cache.rs`). rekordbox XML and Jellyfin choose from the same list | `src/components/usb-export.tsx`, `usb-export-run.tsx`, `usb-format-chips.tsx`, `export-list.tsx`, `export-songs.tsx`, `export-checklist.tsx`, `src/lib/use-usb-export.ts`, `export-rows.ts`, `export-question.ts`, `src/harness/fake-usb.ts` |
| The formats a USB export writes (`usb_export::Outputs`): rekordbox, Serato crates, VirtualDJ library (`VirtualDJ/`), Gemini MDJ library (`GEMINI/`, the V-CASE format), playlists as folders (`Playlists/`); the drive's own song list when rekordbox is off (`.manplay/`). Smart playlists are in their folders in the rekordbox libraries and named with them in the others (`labels::flat_name`) | `usb_export.rs`, `serato.rs`, `virtualdj.rs`, `gemini.rs`, `playlist_folders.rs`, `usb_files.rs`, `src/lib/usb-outputs.ts`, `docs/virtualdj.md`, `docs/gemini-vcase.md` |
| Filters: smart playlist rules as rows (tags, artist, album, genre, key, BPM, year, added, empty) joined by all or any, built in one `FilterBuilder` (rows reordered by drag or Alt+arrow; their order names the playlist) on the library search (where they can be saved as a smart playlist) and on a smart playlist's page; matched in Rust for exports and the live count and in TypeScript for search, both held to `filter-cases.json`; rules from before rows are read as rows | `smart.rs`, `src/lib/filter-rules.ts`, `src/lib/smart-rules.ts`, `src/lib/search.ts`, `src/lib/filter-cases.json`, `src/components/filter-builder.tsx`, `search-palette.tsx`, `smart-playlists.tsx`, `docs/plans/filter-builder.md` |
| Smart playlist names: made after its tags or from one of the library's name templates (a slot per tag branch), or given by hand and reset from the name's menu; the tags' icons in the name; the naming a field of its own in the log beside the plain name older builds read, a rename by an older build read as by hand; Rust and TypeScript held to `smart-name-cases.json` | `smart_name.rs`, `src/lib/smart-name.ts`, `src/lib/smart-name-cases.json`, `src/components/smart-naming.tsx`, `name-templates.tsx`, `name-settings.tsx`, `src/lib/use-smart.ts`, `docs/plans/filter-builder.md` |
| Smart playlists in folders: ones made by hand, which hold the user's, and "Group by" folders, which hold a playlist for each tag below the ones they group by, worked out from the tags each time the tree is read and never stored (`ComputedKey` names one: its page, `/smart/computed/$key`, and its tick in an export), and leave the user's playlists where they are; one function (`resolve`) decides what is where for the sidebar, Perform and the exports (`export_places`), held with the harness's fake to `smart-tree-cases.json`; what is stored (`smart_folders`, `smart_playlists.folder` and `pos`), shared as the `smart_folder` entity and two fields of `smart_playlist`; every edit and what it refuses; the tree as rows (`smart-rows.ts`: which show, the open page's always, and where a dragged one may go), opened in place in the sidebar and on Perform and page by page on the iPhone (`/smart/folder/$`), the open folders remembered per device | `smart_tree.rs`, `smart_tree/store.rs`, `src/lib/smart-tree-cases.json`, `src/lib/use-smart.ts`, `src/lib/smart-rows.ts`, `open-smart-folds.ts`, `use-smart-drops.ts`, `src/components/sidebar-smart-playlists.tsx`, `sidebar-smart-folder.tsx`, `group-by-form.tsx`, `tag-picker.tsx` (shared with the filter rows), `smart-playlist-view.tsx` (`ComputedPlaylistView`), `src/components/phone/phone-smart.tsx`, `src/harness/fake-smart-tree.ts`, `docs/plans/smart-playlist-folders.md` |
| Tags as they are named: a tag's icon is one emoji (a symbol an older build kept reads as the same emoji through one table, `SYMBOL_EMOJI`, both sides held to `symbol-emoji-cases.json`; a symbol it does not name is no icon); each part of the app shows a tag its own way (last level, whole path, or emoji alone), the whole path on hover, per device | `labels.rs` (`TagIcon`), `src/lib/item-labels.ts`, `src/lib/tag-icons.ts`, `src/components/tag-icon.tsx` (`TagName`; in a row with an icon slot, `TagMark` in it and `TagWords` beside it), `tag-icon-picker.tsx`, `src/lib/tag-display.ts`, `src/components/tag-display-settings.tsx` |
| Names written to drives, rekordbox and Jellyfin: an item's export name, else its words; with the library's "Emoji icons in exported names" on, a tag's emoji in place of its words; the tags still in words listed on the Export tab, each given an emoji there | `labels::ExportNames`, `labels::word_tags`, `export_word_tags` in `lib.rs`, `src/components/word-tags.tsx`, `src/lib/use-export-emoji.ts` |
| Frontend API wrappers | `src/lib/api.ts`, `src/lib/queries.ts` |
| Shared sections, built from parts given as children: a song's cells (`Song`: cover, names, figures, tags; any song-shaped data fits `SongLike`); a list of songs, where what a page can do with its songs is a part it adds (`SongList`: `Select`, `Sort`, `DragOut`, `Paint`, `Opens`, `Menu`, `Edit`, `Remove`, `Pages`; `LibrarySongs` is the library's set); one mark, colour and word per operation (`OPS`) and old to new values (`Change`); events by day and moment (`Timeline`, with `Device` and `When`); file rows, ticked or not (`FileOps`, `FilePath`); keep or let go as an icon pair and named sides as one joined control (`Answer`, `Pick`); one choice out of a few as a pill, the chosen side lit (`ChoicePill`: Shared or Private, Perform's view, and the sidebar's Library or Perform mode); "Show N more" (`Fold`); a place's page with its tabs in the address (`PlacePage`); progress, how a place stands, option rows and status bar notices (`Progress`, `Standing`, `OptionRow`, `StatusNotice`) | `src/components/song.tsx`, `song-list.tsx`, `library-songs.tsx`, `change.tsx`, `timeline.tsx`, `when.tsx`, `file-ops.tsx`, `answer.tsx`, `ui/choice-pill.tsx`, `ui/fold.tsx`, `place-page.tsx`, `progress.tsx`, `standing.tsx`, `option-row.tsx`, `status-notice.tsx`, `item-icon.tsx`, `src/lib/ops.ts`, `song-facts.ts`, `timeline.ts`, `fold.ts`, `use-place-tab.ts`, `countOf` in `src/lib/format.ts` |
| Keys and focus: one router decides who gets each key (an open question, menu or picker; a field being typed in; the player's keys, the same wherever the focus is; the active pane; the page's song list for its moves; the app), with a `[keys]` line in the dev console for each key. The player's keys are one set (`isPlayerKey`: play, the queue, mute, the grid editor's, ...), which no list or file key may share, and which a list, the file browser and tag keys let pass. Space is play/pause even on a focused button; Enter presses a focused control. The active pane (page, side panel, player) is state, set by a press or focus. A song list's cursor is state that the focus follows. Focus is handed back after edits, menus, cards and dialogs | `src/lib/key-routing.ts`, `keys.ts`, `active-pane.ts`, `keyboard.ts`, `use-list-keys.ts`, `use-tile-grid-keys.ts`, `shortcuts.ts`, `use-shortcuts.ts`, `src/components/ui/popup.tsx` (`ModalKeys`) |
| The app's own file picker, confirm question, two-press confirm button and hover hints, in place of native UI | `file_picker.rs`, `src/lib/file-picker.ts`, `src/components/file-picker.tsx`, `src/lib/confirm.ts`, `src/components/ui/confirm-button.tsx`, `src/components/hint-layer.tsx`, `src/components/text-field-menu.tsx` |
| Details (a song, an album, an artist, a review) as a card grown out of what was pressed, pinned into the side panel to stay beside the page; the one spring and the other timings everything moves with | `src/components/detail-card.tsx`, `detail-content.tsx`, `split-pane.tsx`, `ui/grow-card.tsx`, `src/context/detail-provider.tsx`, `src/lib/grow-card.ts`, `grow-motion.ts`, `motion.ts`, `use-grow-from-action.ts`, `docs/plans/inline-interactions.md` |
| Actions that take time (a delete; later save, sync start, export): idle, pending, done, failed, and what the row or button shows in each (working pulse, leaving the list at once, a shake) | `src/lib/action-state.ts`, `startLeaving` in `src/lib/list-motion.ts`, `claimLeaving` in `src/lib/action-anchor.ts` |
| Dragging inside the app with the pointer: songs, a selection or an album onto a playlist or tag in the sidebar (a smart playlist refuses), sidebar items into their own order (kept per device in localStorage; smart playlists and their folders in the library's order, shared), tags under other tags, names in a metadata editor field (`tag-combobox.tsx`); the card that follows the pointer and flies into its target or back | `src/lib/drag-drop.ts`, `src/components/drag-layer.tsx`, `src/components/sidebar-drop-row.tsx`, `src/lib/sidebar-order.ts`, `src/lib/sidebar-drop.ts`, `src/lib/use-ordered-list.ts`, `src/lib/use-tag-drops.ts`, `src/lib/use-smart-drops.ts`, `src/lib/drop-motion.ts` |
| Quick tagging: a key of its own for any tag (per computer, by tag id), pressed in a song list for the songs at the cursor or anywhere for the playing song; tagging while listening (a strip above the player, the song's tags first, each song started at its first hot cue or a third in); paint mode (a tag as a brush over song rows); one-of tags (a song takes one subtag, enforced in `db::tag_tracks`, shared as `one_of`; songs that hold several anyway are a status bar notice, "subtag clashes", with Keep per subtag); the ideas still waiting | `src/lib/one-of-clashes.ts`, `src/components/subtag-clashes.tsx`, `src/lib/paint-mode.ts`, `src/components/paint-bar.tsx`, `labels::set_tag_one_of`, `src/lib/tag-keys.ts`, `src/lib/use-tag-keys.ts`, `src/components/tag-keys-listener.tsx`, `src/components/tag-key-settings.tsx`, `src/components/key-recorder.tsx`, `src/lib/tagging-session.ts`, `src/components/tagging-strip.tsx`, `docs/plans/quick-tagging.md` |
| iPhone: what a device can do, asked in one place (`device.rs`, `useDevice`); every song streamed, no library folder; the phone's frame, player, details and first run; the system player behind `AudioEngine`; the Swift plugin (player, pickers, leaving the app); USB drives picked by the person. The frame keeps a stack of pages per tab (push, pop, edge swipe, scroll); every menu is the one sheet, every name is asked in the name sheet; the launch screen stays up until the page has something to show; haptics | `src-tauri/src/device.rs`, `phone_feel.rs`, `player.rs`, `usb_ios.rs`, `remote_art.rs`, `src-tauri/plugins/phone/`, `src/components/phone/`, `src/lib/phone-navigator.ts`, `phone-menu.ts`, `haptics.ts`, `use-keyboard-inset.ts`, `audio-engine.ts`, `use-phone-layout.ts`, `docs/plans/mobile-app.md` |
| Performance mode (computers only): two decks and a mixer for DJing from the library with a Pioneer DDJ-400 (or DDJ-FLX4, untried on the hardware): the engine and what each control does (`Control`), how it stands (`Snapshot`), the controller's MIDI read and its lights set (`midi/pioneer.rs`, numbers from Mixxx), its ports found by name and looked for again every moment, the sound card (master on 1-2, headphones on 3-4) whose thread owns the engine, chosen in the page's header (`OutputChoice`: Automatic, the controller's card else the computer's, or one by name, remembered per computer as `manplay.perform.output`) and moved to with the decks as they stand, hot cues set on a deck kept through the cue log, the `perform_*` commands and `perform-state`/`perform-browse` events; a made-up DDJ-400 for tests and for trying it without one (`cargo run --example fake_ddj400`); on the website's demo a real controller plays the made-up engine through the browser's MIDI, read by a copy of the mapping held to the Rust one by `ddj-cases.json` | `src-tauri/src/perform.rs`, `src-tauri/src/perform/`, `src-tauri/examples/fake_ddj400.rs`, `docs/performance-mode.md`, `src/routes/perform.tsx`, `src/components/perform/`, `src/lib/perform.ts`, `src/harness/ddj-midi.ts`, `web-controller.ts`, `ddj-cases.json` |
| The order tags are listed in: the sidebar's, everywhere (`useLibraryTags` for the library's tags, `useInTagOrder` for a song's), held by `library-tags-only.test.ts`; not where the order means something else (a filter's chips, rules, names, ⌘K's ranking, the Metadata page's own sort) | `src/lib/use-library-tags.ts`, `tagPlaces` and `inTagOrder` in `src/lib/sidebar-order.ts` |
| Picking a tag: one tree under a field that filters it, wherever a tag is picked (right-click Tag, filters and "Group by", the playing song's picker, tag keys, Merge into, name templates); its rows and what Enter picks, and the cursor any list under a field uses | `src/components/tag-tree.tsx`, `tag-field.tsx`, `tag-picker.tsx`, `tag-submenu.tsx`, `src/lib/tag-options.ts`, `option-cursor.ts` |
| Perform's view, per computer (`manplay.perform.view`, each setting falling back on its own): how much of the decks' and mixer's controls shows (all, one slim row, none); what a deck shows of its song (a scrolling waveform, both waveforms stacked across the page, or a turntable whose record turns as the song moves, with a platter that spins up and runs down and a record swapped on a load); how a waveform is drawn (colour, shape, playhead, beat grid, zoom; `DetailLook`); the song list's row height and extra columns (one registry, `COLUMNS`), and songs that suit the live one in key or tempo, marked or the rest dimmed (`matchOf`) | `src/lib/perform-view.ts`, `turntable.ts`, `waveform-draw.ts`, `src/components/perform/view-settings.tsx`, `turntable.tsx`, `deck.tsx`, `browser.tsx` |
| Getting started: the tutorial that has you do the app's steps on a made-up library in a sandbox (the fake backend, a `localStorage` of its own): its chapters, its steps with the control each lights (`tourTarget`) and the state that ends it, the ring and card; after moving a control it lights, `bun run harness walk-tutorial` does every step | `src/lib/tutorial.ts`, `tutorial-script.ts`, `tutorial-sandbox.ts`, `tutorial-storage.ts`, `mix-facts.ts`, `src/components/tutorial-layer.tsx`, `src/harness/tutorial-sorted.ts` (what the Group it chapter brings), `tutorial-walk.ts`, `docs/plans/app-tutorial.md` |
| Harness: the UI in a headless browser on a fake backend, for looking at and driving the app | `scripts/harness.mjs`, `src/harness/`, `docs/harness.md` |
| Releases: a `v*` tag builds every desktop app (the Mac one signed with Developer ID and notarized) into a GitHub release, and uploads the iPhone app to TestFlight; the Apple certificates, profile and API key it needs as GitHub secrets | `.github/workflows/release.yml`, `docs/release-signing.md` |
| Plans and research | `docs/plans/`, `docs/*.md` |

## Commands

```bash
bun install              # also fetches ffmpeg
bun run tauri dev        # run the app
bun run verify           # typecheck + biome + vitest
bun run setup-worktree   # in a new git worktree: clone the main checkout's Rust build, then install
bun run ios:sim          # build dubpl8 for the iOS Simulator, install it and open it
just check               # every check CI runs; `just --list` names each one (fmt, clippy, test, ...)
```

CI runs the recipes in the `justfile` on macOS, Windows and Linux, so `just check` here is what
CI will say. Run it before pushing or opening a pull request, and before calling work done; after
a failure, rerun only the recipe that failed (`just clippy`). It needs `just` (`brew install just`)
and, for `just deps`, `just tools` once.

## Seeing the UI

To look at a screen or check a UI change, use the harness instead of the desktop app or OS
screenshots. It runs the frontend in a headless browser against a made-up library:

```bash
bun run harness start            # once; --platform windows, or iphone for the phone layout
bun run harness goto /settings
bun run harness text             # the page as an accessibility tree (cheap; read this first)
bun run harness shot settings    # a PNG; prints its path
bun run harness click 'role=tab[name="Songs"]'
bun run harness tour             # a screenshot of every kind of page
bun run harness stop
```

Every command also prints new console errors. `docs/harness.md` has the rest: scenarios, backend
events, adding a command to the fake backend. The backend is fake, so anything in Rust still needs
`cargo test` or the real app.

## Rules for agents

- **Schema changes are migrations.** A new database is made from `src-tauri/src/schema.sql`; an
  existing one is brought up to date by `db::MIGRATIONS`, one step per layout
  (`db::SCHEMA_VERSION`). A change to a table adds a step and changes `schema.sql` to match (the
  migration test compares the two).
- **Ask about back-compat.** Before changing stored data or a format another build reads (the
  database, settings, files on destinations or drives), ask the user whether data and builds from
  older versions should keep working, and do what they choose. Never assume either way.
- **Rust:** `unwrap` is denied, and a clippy warning (pedantic included) fails CI. Return `Result<_, Error>`
  (`error.rs`). No `unsafe`. A lint that is wrong for one place gets
  `#[expect(clippy::…, reason = "…")]` on the smallest item, never a crate-wide allow. A new
  dependency's licence has to be in `src-tauri/deny.toml`.
- **TypeScript:** Biome formats (tabs, double quotes, width 100). Import with `#/…` paths.
  Parse backend data with zod in `api.ts`; don't call `invoke` from components.
- **No native UI.** The app draws everything itself: no system file pickers or message boxes, no
  browser tooltips (`title`), `<select>`, `<datalist>` or date inputs. Use `pickPath`
  (`src/lib/file-picker.ts`), `data-hint` or `Hint`, `Select`, `SuggestInput`, `DateField`
  (`src/components/ui/`). An action worth a second thought that starts from a button uses
  `ConfirmButton` (it turns into its question), not a dialog; one that starts from a menu or shortcut uses
  `askConfirm` (`src/lib/confirm.ts`). A right-click opens an app menu or, in a text field,
  `TextFieldMenu`; never the webview's. The one exception is the iPhone's own picker, for a USB
  drive, photos and files outside the app, which nothing else may read. `src/lib/no-native-ui.test.ts` enforces what it can.
- **Same information, same part.** A song, a change from old to new, an operation's mark, a time,
  a device, a file row, a keep-or-remove answer, a "Show N more" and a progress bar are each drawn
  by one shared part (the Map's "Shared sections" row). Use it; do not draw a second one. A page
  says what it shows and what it can do by the parts it lists as children, not by boolean props
  that switch a component between behaviours. Phone and desktop differ by CSS where it is size.
- **Keys go through the router.** No new `keydown` listener on `window` or `document` and no new
  "is the user typing" test: register a scope (`useKeyScope`, `useModalKeys` in `src/lib/keys.ts`).
- **Text earns its place.** The UI explains itself: no captions, descriptions or hints that
  restate a label or say how a feature works. Keep only what someone would act wrongly without
  (what is deleted, shared or sent, a requirement, an error and its fix, a status to act on).
- **One motion.** Never write a curve or a spring: use `motion-pop`, `motion-leave`,
  `motion-travel`, `press-squash` or `fold-in` in classes and `popMotion()`, `LEAVE_MOTION`,
  `TRAVEL_MOTION` in scripts (`src/lib/motion.ts`). Animate `transform`, `scale` and `opacity`
  only. What a click opens grows out of the thing clicked (`GrowCard`, `GrowPopup`,
  `useGrowFromAction`). A button that asks a question turns into it (`Dialog` and
  `ConfirmButton` do it by default; `src/lib/morph.ts`, on `MORPH_SPRING`): the card covers the button, its
  answers sit at the card's foot and take presses only once it settles, and closing fades it back
  into the button, which lands with a wobble. `src/lib/one-motion.test.ts` enforces the curves.
- **Comments:** doc comments say what something is or why, in plain words. No change logs.
- **Times:** store Unix time in UTC; show local time.
- **Platform parity:** paths, trash/Recycle Bin wording, USB handling and how the player loads
  songs differ per platform (`src/lib/platform.ts`, `usb_mac.rs`, `usb_windows.rs`,
  `usb_linux.rs`, `local_audio.rs`). Keep macOS, Windows and Linux working.
- **Destructive file actions** (delete, overwrite on a destination or drive) need a review step
  and a backup or trash copy, like `sync::apply_target`. One exception: a song someone deletes in
  the app leaves the Remote Library and the other devices without a review there, because its file
  is kept for 30 days in `.manplay/trash/` and goes to each device's system Trash, and because more
  than 25 at once stop and ask. It covers nothing else: a file that is only missing, a removal
  without that mark in the log, a file the log does not know and a song changed after its removal
  all wait for a person (`removals::decide`).
- **Secrets** live in the OS keychain (`r2.rs`), never in the database or `localStorage`.
- **Commits:** subject starts with the area (`Sync: …`, `Tags: …`) and describes what the user
  now sees. Commit only when asked.
