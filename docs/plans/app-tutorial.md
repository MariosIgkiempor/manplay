# App tutorial (draft)

A guided path from "music scattered across Downloads" to "an organised, analysed, tagged, backed-up,
grid-edited library on a USB stick". Each step says what a feature is for, then has the user do it.

## One build, two places

The website demo (`manplay-web` `/demo`) is this app built on the fake backend
(`src/harness/`). So the tutorial is written once, in the app, and the demo gets it for free. The
fake backend has to make each step actually happen (an import adds songs, analysis fills in BPM,
a sync finishes), so the demo walks the same path a real user does. The website shows the app on a
computer and an iPhone beside it, each with its own tutorial on one library: a chapter both have runs
on both, and what is done on either moves both on (`docs/harness.md`, "The website's demo").

## One tutorial per device

A chapter is a subject, and its id is the same on every device that has it. What differs is the
path through it: `src/lib/tutorials.ts` holds a `Tutorial` (its chapters and its steps) for a
computer and one for a phone, and `useTutorial` gives the one for this device. An iPad streams like a
phone in a computer's layout, where neither's steps can be done, so it has none and Getting started
says so. The rest of this document is about the computer's; the phone's is under "On an iPhone".

Progress (`manplay.tutorial`) is by chapter id, so it reads the same on both.

## The path

| # | Chapter | What it is for | Where | Done when |
|---|---|---|---|---|
| 1 | Pick a home | One folder manplay owns and keeps tidy | Settings → Library | library folder set |
| 2 | Bring it in | Watch Downloads/iTunes; zips opened, releases grouped, songs you have marked before copying | `/import` | first import copied |
| 3 | Clean it up | Duplicates, missing files, bulk tag fixes, online lookup (MusicBrainz/Discogs), covers, file names from tags | `/metadata`, `/files` | — |
| 4 | Organise | Nested tags (Genre/House/Deep), playlists, smart playlists; drag songs onto them | sidebar, `/tags`, `/playlists`, `/smart` | one tag + one playlist |
| 4b | Tidy the sidebar | An emoji for a tag, a folder that holds a playlist per tag, a smart playlist named from a template | tag page, sidebar, `/smart/$id` | a smart playlist named from a template |
| 4c | Tag fast | The "No tags" search pill, paint mode, tagging while listening, a tag key | Songs list, sidebar tag menu, tagging strip | a song tagged with its key |
| 5 | Analyse | BPM, key, beat grid, waveform, cues, computed locally; progress in the status bar | analysis settings, job pills | analysis job finished |
| 6 | Fix the grid | Check a song's downbeat, nudge the grid, set cues | song card → grid editor, cue pads | one grid saved |
| 6b | Mix it | Two decks and a mixer on screen, with or without a DDJ-400; computers only | `/perform` | the crossfader slid across to deck 2 |
| 7 | Back it up | A Backup (WebDAV over Tailscale, or R2) that copies on its own | `/backups/add`, `/backups/$id` | first sync done |
| 7b | Share it | A Remote Library every device syncs with on its own; a song deleted in the app leaves every device and comes back with Restore for everyone; every edit kept in History | `/remote`, `/remote/add`, `/files`, `/deleted`, `/history` | History opened |
| 8 | Take it to the gig | USB for Pioneer/Serato/VirtualDJ/Gemini, or rekordbox XML; play from the player bar | `/usb`, `/rekordbox` | first export |

## Constraints from the codebase rules

- No modals, drawers or coach-mark overlays (inline over overlays; grow from the click; one motion).
- Hints only where an action is unclear; the tutorial must not litter the UI with permanent hints.
- No native UI; all motion through `src/lib/motion.ts`.
- Progress is read from real state where possible (songs exist, a job finished), not only "clicked
  next".

## Decisions

- **Form:** a "Getting started" page (`/getting-started`, a sidebar row while unfinished) listing
  the chapters. Each chapter ticks itself from real state. "Show me" goes to the page and grows a
  short explainer card out of the control to press (`GrowCard` / `useGrowFromAction`); the card
  closes when the step's state changes.
- **When:** opens on first launch while the library is empty; can be dismissed; reopened from
  Settings and the command palette.
- **Demo:** starts on the `empty` scenario with fake scattered files (Downloads with loose MP3s, a
  zip, a duplicate, badly tagged files). The visitor does each step; the fake backend makes it
  happen. The website's demo opens on `/getting-started`, and the page around it starts chapters
  too: each feature card its own, and the Perform section Mix it. While Mix it runs, a visitor with a
  DDJ-400 or DDJ-FLX4 connects it from the computer's title bar. On a narrow page the phone stands
  alone, and a card whose chapter only a computer has says so.
- **Scope:** all 8 chapters in the first version.

## Build order

1. Done: chapter model (`src/lib/tutorial.ts`, facts in `src/lib/use-library-facts.ts`). Clean-up,
   and export to USB, finish by a mark (`markChapterDone`) set when their action completes.
2. Done: `/getting-started` page, sidebar row (chapters left), opens on launch from `/` with an
   empty library, Hide, reopen from Settings → About and the command palette
   (`src/components/tutorial-entries.tsx`).
3. Explainer cards grown from the target control, one per chapter.
4. Fake backend: a `tutorial` starting state and the simulated import, analysis, sync, export.
5. Website: the tutorial as the demo in `home.blade.php`, rebuild `public/demo`.

- **Progress and dismissal:** per device, in `localStorage`. Chapters that read real state tick
  themselves regardless.

## Explainer cards

One line of text, one thing to press. The card grows out of that control; the app's own reaction
(songs flying in, the waveform filling, the grid clicking) does the explaining.

| # | Card text | Grows from | What the user sees happen |
|---|---|---|---|
| 1 | Your library lives in one folder. manplay keeps it tidy. | Library folder setting | The picker opens; the folder appears in the sidebar |
| 2 | Point manplay at your Downloads. It finds the music. | Add folder on Import | Releases group up, zips open, songs you have get marked |
| 2b | Already have it? It's marked. Press Import. | Import button | Songs fly into the library; the count climbs |
| 3 | Look these up online. | Lookup on a badly tagged song | Found tags slide in beside the old ones; one press keeps them |
| 3b | Same song twice. Keep one. | Duplicates row | The pair side by side; the spare leaves the list |
| 3c | Names from tags. | File names setting on Files | The preview rewrites the names live |
| 4 | Drag songs onto a tag. | First song in the list | The song flies into the sidebar tag; the tag's count ticks up |
| 4b | Or let a rule fill a playlist. | New smart playlist | Songs matching "BPM 120–126" appear as the rule is typed |
| 5 | Work out BPM, key and the grid. | Analyze | A pill in the status bar counts down; BPM and key fill in row by row |
| 6 | Is beat 1 on the kick? | Metronome in the grid editor | Clicks play over the song; if late, press "Make the playhead beat 1 of a bar" |
| 6b | Mark the drop. | Hot cue A | A coloured marker lands on the waveform |
| 7 | Back up to your own server or R2. | New Backup | It copies on its own and never changes the library |
| 7b | Nothing is lost. | History | Each edit with its old value and Undo |
| 7c | One library on every device. | Start a library | The songs upload on their own; a deleted song leaves every device and is restored for everyone |
| 8 | Ready for the booth. | USB export with a drive in | Choose players; the drive fills; eject |

Demo: the fake backend gives each "what happens" a real response (import adds songs, analysis
fills values over a few seconds, the drive shows its files).

## Still open

- Card copy for the Windows and Linux wording (Recycle Bin, drive names).

## Redesign (2026-12-08): a guided simulation

- **Sandbox:** "Start the tutorial" reloads the window onto the fake backend's `tutorial`
  scenario (`src/lib/tutorial-sandbox.ts`, `src/client.tsx`). The user's library is never
  touched; leaving reloads back to it.
- **Spotlight:** the app dims except for a ring around the control to press, with the card beside
  it (`src/components/tutorial-layer.tsx`). It springs in (`popMotion`) and travels between
  controls (`tripMotion`); the card grows in for each step. Clicks are not blocked.
- **Steps:** `src/lib/tutorial-script.ts`. Controls carry `data-tour` (`tourTarget`). A step moves
  on when its control is pressed or the made-up library reaches a state.
- **Done:** chapters 1–2 (library folder, import from Downloads).
- **Next:** chapters 3–8, each needing its controls tagged and the fake backend to respond.
- **Getting started page:** an overview of the chapters with "Start the tutorial"; the
  self-ticking checklist is gone.

## Index, progress and chapter ends (2026-12-10)

- **Index:** Getting started lists the chapters, with a progress bar and "N of 12 chapters
  done". Each built chapter has Start (or Again once done); the rest say Soon.
  The header button continues at the first chapter not done yet.
- **Progress:** `done` and `seen` chapters in `manplay.tutorial` (localStorage, this device).
  Chapters finished since the index was last open tick in one after another as it opens.
- **Any chapter on its own:** the sandbox remembers the chapter it started at, and the fake
  backend builds the made-up library as the earlier chapters leave it (`tutorialState(start)`).
- **Chapter end:** the spotlight lifts, the card moves to the middle, a tick springs in with a
  turn, sparks burst out as it lands, and the chapter's dot fills. Then "Next: …" or "Back to the
  index". Each part starts when the last lands (`src/lib/celebrate-motion.ts`); nothing is timed.

- **Crossing in and out:** entering or leaving the sandbox reloads the window, so a cover (the
  window's background, a badge naming the chapter or "Back to your library") is drawn in before
  the reload, carried through it in sessionStorage, and lifted once the page is ready: the first
  control lit, or the index rendered (`src/lib/tutorial-transition.ts`,
  `src/components/tutorial-crossing.tsx`). The spotlight, the card and the index's newly
  finished rows wait for it to lift, then land in turn.

## Walked end to end (2026-12-22)

`bun run harness walk-tutorial` does every step with a pointer and keys, all chapters in a row and
then each on its own (`src/harness/tutorial-walk.ts`, `docs/harness.md`). At each step the lit
control, its ring and its card must be in place and at rest, the card clear of the control and
inside the window. The rules it holds the tutorial to:

- **What the device remembers stays out of the sandbox.** Otherwise the made-up queue takes the place
  of the person's own, and a sidebar, a section or Perform's controls they have put away leave a
  step with nothing to light. In the sandbox `localStorage` starts empty and is forgotten; only the
  tutorial's progress, the theme and the shortcuts are the device's (`src/lib/tutorial-storage.ts`).
- **A control behind an open popup is not lit.** The popup has the keys, and a press outside only
  closes it. The key recorder stays up a moment after saving a key, and would swallow the press
  the next card asks for (`behindPopup` in `tutorial-layer.tsx`).
- **The layer is raised before its card is measured.** Until then the card has no size, and is put
  partly below the window (`AboveTopLayer`).
- **The made-up backend keeps no history before a library is shared**, as the real one does not.
  So the History step ends Share it: during Back it up the app has no History row yet.
- **A lit control can be seen.** The buttons on the Smart playlists heading, otherwise see-through
  until pointed at, show while lit.

## Chapters 3–8: sketch

One line per step. **Moves on** is `press` (its control is pressed) or a state (`when`).
**Backend** names what the fake backend still needs for the step to show a real response.

### 3. Clean it up (built)

Starts on the Songs list, whose first row is a song that came in with hand-typed tags
(`distant_current (free dl)`, artist in lowercase, no album). The cover step comes right after the
tags, while the song's panel is still open; the duplicates close the chapter.

| Step | Light up | Card | Moves on | Backend |
|---|---|---|---|---|
| open | The first song's title (`song-title`) | "Some tags came in messy. Open one." | press | `library_view` seeded to songs |
| lookup | Look up tags (`lookup-start`) | "Look it up online." | press | ok |
| allow | Turn on and look up (`lookup-allow`) | "Only the title and artist are sent. Allow it." | press | `tags_lookup` answers a sure match fixing title, artist, album |
| accept | Use all (`lookup-use-all`) | "Found. Keep it." | `songsWithoutAlbum = 0` | `tags_write`, `tags_write_many` write the song |
| cover | The song's cover (`song-cover`) | "No cover on this one. Press it." | press | the song starts with no cover (`covers`) |
| download | Download (`cover-download`) | "Covers come from the web too." | press | `cover_search` ok |
| confirm | This song (`cover-confirm`) | "Use this one." | press | `tags_lookup_cover` sets the song's picture |
| duplicates | "1 duplicate" in the status bar (`duplicates-notice`) | "Same song twice." | press | one undecided pair (`buildTutorialDuplicates`) |
| keep | Keep on the first copy (`duplicate-keep`) | "Keep one. The other goes to the Trash." | press | ok |
| review | Review (`duplicate-review`) | "See what will move first." | press | ok |
| trash | Move 1 to Trash (`duplicate-trash`) | "Nothing is deleted outright." | press | ok |
| sure | The answer to its question (`duplicate-trash-confirm`) | "Say yes." | `duplicateCopies = 0` | `trash_duplicates` empties the pair |

"File names from tags" is dropped. Later chapters start on a library with the song's tags fixed,
its cover set and the spare copy in the Trash (`tutorialState`).

Shared: a control inside a popover is lit above the browser's top layer (the layer turns itself
into a popover while it is lit); the lit control carries `data-tour-lit`, so a control shown only
on hover adds a `data-tour-lit:` variant beside its hover one (`HOVER_ONLY` in `duplicates.tsx`);
`ConfirmButton` takes `confirmTour` to name the answer button of its question.

### 4. Organise (built)

Starts on the Songs list. The sidebar's + buttons show while lit (`data-tour-lit`). Pressing + on
Tags or Playlists opens a named-in-place row; the tag or playlist exists once Enter is pressed.

| Step | Light up | Card | Moves on | Backend |
|---|---|---|---|---|
| tag | New tag, + on Tags (`tag-add`) | "Tags are how you find songs later. Start one." | press | ok |
| tagName | The name field (`tag-name`) | "Name it, then press Enter." | `tags > 0` | `create_tag` |
| tagDrag | The first song row (`song-row`); once a drag starts, the tag's row (`tag-row`) | "Drag a song onto the tag." | `tagsWithSongs > 0` | `tag_tracks` |
| playlist | New playlist, + on Playlists (`playlist-add`) | "Playlists hold a set in order." | press | ok |
| playlistName | The name field (`playlist-name`) | "Name it, then press Enter." | `playlists > 0` | `create_playlist` |
| playlistDrag | The song row; while dragging, the playlist's row (`playlist-row`) | "Drag the song in." | `playlistsWithSongs > 0` | `add_to_playlist` |
| smart | New smart playlist, + on Smart playlists (`smart-add`) | "Or let a rule fill one." | press | makes an empty one |
| smartTag | "Your biggest tags" chip (`smart-suggestion`) | "Pick your tag. Songs with it join by themselves." | `smartPlaylistsWithRules > 0` | `smart_playlist_save` |

Dragging: `TourStep.whileDragging` names the control the ring moves to once a drag has started
(`useDragPayload`); the drag card follows the pointer on its own and the ring never takes pointer
events. Dragging a song is not the only way: a row menu's tag or playlist entries change the same
state, so they advance the step too. A new smart playlist starts empty, so the last step waits for
a rule (`smartPlaylistsWithRules`), not for the playlist. Later chapters start on a library with
the tag "Warm-up", the playlist "First set" and a smart playlist on that tag, each holding the
first song (`organisedLibrary`).

### 4b. Tidy the sidebar (built, added 2026-12-22)

Emoji tag icons, "Group by" folders (`docs/plans/smart-playlist-folders.md`) and smart playlist name
templates (`docs/plans/filter-builder.md`), as the chapter after Organise (id `group`). All need
nested tags, more than anyone would make step by step, so the chapter starts on a library sorted by
genre meanwhile, and its first card says so.

What is brought (`src/harness/tutorial-sorted.ts`): the tags Genre/House, Genre/House/Deep,
Genre/Techno, Energy/Peak and Vocal, on the songs that have them in every other scenario; one smart
playlist, "House + Peak", to name; and the name template "Energy first" (`[Energy] [Genre]`). All of
it is added to what the person made, none of it replaces it.

| Step | Light up | Card | Moves on |
|---|---|---|---|
| icon | The mark beside the title on the page of Genre/House (`tag-icon`) | "Say you have tagged the rest by genre. Give House an icon." | press |
| emoji | The first emoji (`tag-emoji`) | "Pick one. It stands for the tag in the sidebar and on every song." | `tagsWithIcon > 0` |
| by | New group by, on the Smart playlists heading (`group-by-add`) | "A playlist for every genre? Let a folder make them." | press |
| byTag | Genre, in the tag tree (`group-by-tag`) | "Pick this one. Each tag below it gets a playlist." | press |
| byCreate | Create (`group-by-create`) | "Create it. Tags you add later get theirs too." | `groupByFolders > 0` |
| byOpen | House, the first tag with subtags in the new folder (`smart-group`) | "This tag has subtags. Open it: all its songs, those of its subtags too." | its page opens (`path` is under `/smart/computed/`) |
| playlist | "House + Peak" in the sidebar (`smart-row`) | "Your own playlists stay where they were. This one asks for two tags: open it." | its page opens (`path` is `/smart/` and an id) |
| name | The playlist's name (`smart-name`) | "Its name is made from its tags. Press it." | press |
| template | Energy first, in the choices (`name-template`) | "A template puts the words in your order. Pick this one." | `smartPlaylistsFromTemplate > 0` |

On `playlist` the whole section is in sight: the person's two playlists where they were, and under
them By Genre with House (Deep below it, once its arrow is pressed) and Techno. So the card is kept off all of
it (`TOUR_KEEP_CLEAR` on the section).

- Only a tag with several tags right below it is marked to group by: Energy is listed before Genre
  and has one.
- House has Deep below it so that the folder has a tag with subtags.
- `smart-row` marks only playlists someone made. One the folder works out has a page of its own
  (`/smart/computed/…`), which has no name to press, so opening it does not end `playlist`.

What this needed besides the marks:

- **A chapter can bring something.** Going on to a chapter tells the made-up library
  (`tutorial_start_chapter`), which does what no step does, before the first card shows. Started on
  its own, the chapter finds the same (`tidiedLibrary`).
- **"Your tag" is the tag made first** (`yourTagId`). `tag-row` and `tag-key-option` mark only
  that one: Energy is listed before it.
- **The icon goes on House, not on Genre**: songs carry House.
- **History leaves out what was brought** (`State.given`): its lines are what the person did.

Later chapters start with House's 🔥, the folder By Genre and "Peak House" (`tidied`). Left out:
writing a template (five steps; **Name templates…** is under the choices).

### 4c. Tag fast (built, added 2026-12-13)

The quick-tagging features (`docs/plans/quick-tagging.md`) and the "No tags" search pill, as a
chapter after Tidy the sidebar. Starts on the Songs list with Organise's
tag "Warm-up" on one song.

| Step | Light up | Card | Moves on |
|---|---|---|---|
| search | The page's search (`page-search`, on the library's `ListBar`) | "Which songs still need a tag? Search." | press |
| untagged | The "No tags" suggestion (`search-untagged`) | "No tags: every song you have not sorted yet." | press |
| brushMenu | Your tag's sidebar row (`tag-row`) | "Right-click your tag." | right-click |
| brush | Paint songs with this tag (`paint-item`) | "Pick it up as a brush." | press |
| paint | The first song row (`song-row`) | "Press and drag down a few songs. One undo takes the stroke back." | two tags put on or taken off since the step's start |
| stopPaint | Stop on the paint bar (`paint-stop`) | "Put the brush down: Stop, or esc." | no brush in hand |
| listenMenu | The first song row | "Not sure what a song is? Right-click it." | right-click |
| listen | Tag while listening (`tag-listen-item`) | "Each song plays from its first cue, or a third in." | press |
| giveKey | Give a tag a key on the strip (`tagging-key`) | "Give your tag a key." | press |
| pickTag | Your tag in the finder (`tag-key-option`) | "This one." | press |
| record | The recorder (`key-recorder`) | "Press 1." | a tag has a key |
| press | The tagging strip (`tagging-strip`) | "Press it while the song plays. N goes to the next one." | a tag put on or taken off since the step's start |
| done | Done on the strip (`tagging-done`) | "The key works in any song list too. Press Done when you have heard enough." | press |

What this needed besides the marks:

- `TourWorld` grew `atStart` (the facts as the step found them, for "a few more songs tagged"),
  `painting` and `tagKeys`; `LibraryFacts` grew `songTags` (tags on songs, so a stroke over
  songs that already have other tags, or one taking the tag off, still counts).
- The tutorial's card is a `role=dialog`, which `typingKey` took as an open dialog holding the
  keys, so no shortcut (Esc for the brush, the tag key, N) worked during the tutorial. Dialogs
  inside the tutorial's overlay no longer count.
- In the sandbox, tag keys start empty and are kept in memory only: the made-up tags share ids
  with the user's, so their keys would otherwise show and change in the sandbox.
- The tag finder's rows pick on click (not mousedown), so the press reaches the tutorial.
- One-of tag groups are left out (see "Left out" below).

The fake backend needed nothing: tagging, painting and playing already answer. Later chapters
start as before (the chapter adds Warm-up to a few songs only when played, not in
`tutorialState`).

### 5. Analyse (built)

Starts on Settings → BPM & key (`/settings?section=analysis`), with every imported song waiting to
be analysed. In the real app new songs are analysed on arrival; the sandbox's import does not, so
the chapter has something to run.

| Step | Light up | Card | Moves on | Backend |
|---|---|---|---|---|
| start | Analyze N new (`analyze-new`) | "BPM, key and the grid, worked out here." | press | `analyze_tracks` |
| watch | The analysis pill in the status bar (`analysis-pill`) | "It runs in the background. Keep working meanwhile." | `analysedSongs = songs` | sends `analysis-progress` per song, then `analysis-finished` |

The harness drives the work over time (`createAnalysisDriver` in `install.ts`, about four seconds
in all, whatever the library's size) with the same events the real backend sends, so the pill and
the Settings meter fill as in the app; the step ends when the last song is analysed, not on a
timer. Stop (`cancel_analysis`) ends the run early. Outside the tutorial `analyze_tracks` still
answers at once. A song not analysed yet is not listed as a failure in the tutorial. Later
chapters start on a library with every song analysed (`tutorialState`).

### 6. Fix the grid (built)

Starts on the Songs list. A song's menu is a right-click menu (rows have no menu button), so the
first step asks for the right-click itself (`StepAdvance` `gesture: "contextmenu"`; a control-click
on a Mac counts) and the next step lights the item inside the open menu (`MenuAction.tour`).
Opening the item loads the song paused on the deck with the waveform shown.

| Step | Light up | Card | Moves on | Backend |
|---|---|---|---|---|
| menu | The first song row (`song-row`) | "Right-click a song for its menu." | right-click on it | ok |
| open | Edit grid & cues… in the menu (`edit-grid-item`) | "Check the grid before a gig." | press | ok |
| metronome | Metronome on the deck's waveform (`deck-metronome`) | "Clicks on every beat. Play the song to hear them." | press | ok |
| setOne | Set 1 (`deck-set-one`) | "Late? Play, and press Set 1 on a kick: that is beat 1." | `songsWithEditedGrid > 0` | `set_beat_grid` kept |
| cue | Pad A (`deck-pad-a`, its "Set here" shows while lit) | "Mark the drop. Pad A jumps back to it." | `songsWithCues > 0` | `set_track_cues` kept |

The deck autosaves after a second, so the last two steps end a moment after the press. Set 1 at
the start of the song still changes the grid (the made-up grid begins a little after 0), so the
step cannot stall. `songsWithCues` counts songs with a hot cue among those whose cues the app has
read (the cached `track-cues` queries), so the facts hook never fetches cues for a whole library.
The harness keeps grids and cues in its state (`grids`, `cues`) and plays silent audio of the
song's length with the made-up waveform; the tutorial's songs start without cues. Later chapters
start with the first song's grid edited and a cue on pad A (`gridFixedLibrary`).

### 6b. Mix it (built, added 2026-12-22)

Performance mode (`docs/performance-mode.md`), as the chapter after Fix the grid (`perform`).
Computers only. Starts on the Library with every song analysed, so both
decks have a tempo and a grid.

| Step | Light up | Card | Moves on |
|---|---|---|---|
| mode | Perform, on the sidebar's switch (`mode-perform`) | "Two decks and a mixer, no controller needed. Switch to Perform." | the page opens (`path = /perform`) |
| loadOne | Load to deck 1, on the first song on neither deck (`load-deck-one`) | "Put this one on deck 1." | deck 1 loaded |
| playOne | Play on deck 1 (`deck-one-play`) | "Play it." | deck 1 playing |
| loadTwo | Load to deck 2, on the next song (`load-deck-two`) | "Line up the next one on deck 2." | deck 2 loaded |
| playTwo | Play on deck 2 (`deck-two-play`) | "Play it too." | deck 2 playing |
| sync | Sync on deck 2 (`deck-two-sync`) | "Out of step? Sync takes the tempo and the beat from deck 1." | deck 2 synced |
| crossfade | The crossfader (`crossfader`) | "Slide all the way to 2. That is a mix." | the crossfader is at deck 2's end |

What this needed besides the marks:

- `TourWorld` grew `mix` (`src/lib/mix-facts.ts`): each deck loaded, playing and synced, and the
  crossfader across, read from the engine's `perform-state`. So a key, a drag onto a deck or a
  controller moves a step on as the lit control does.
- Deck 2 plays before Sync: the engine lines the beats up at the press, and only with a deck that
  plays.
- The decks and the mixer are kept clear of the card (`TOUR_KEEP_CLEAR`), which sits over the list.
- A row's load keys show while lit.

The fake backend needed nothing (`fake-perform.ts`); its decks move and meter but make no sound.
Later chapters start as before: the decks leave nothing in the library. The View card is left out:
it changes how Perform looks, not how to mix.

### 7. Back it up (built)

Starts on Backups, with none yet (the sandbox hides the rekordbox file the other scenarios have;
the USB stick stays for chapter 8). **New Backup** already says what the folder is for, so nothing
asks again: the copy starts as the folder is added, and the Backup's page shows it.

| Step | Light up | Card | Moves on | Backend |
|---|---|---|---|---|
| add | + on Backups in the sidebar (`backup-add`) | "A copy somewhere safe. Add a Backup." | press | `list_sync_targets` is empty |
| kind | Tailscale folder (`service-tailscale`) | "Your own server, over Tailscale. R2 works too." | press | ok |
| machine | The first online machine that is not this one (`tailscale-machine`) | "Pick the machine that holds the folder." | press | `tailscale_status` |
| folder | The first folder on it (`tailscale-folder`) | "And the folder on it." | press | `drive_list` |
| addFolder | Use this folder (`tailscale-add`) | "The first copy starts at once. Nothing there ever changes your library." | press | `add_sync_target`, then `choose_backup` |
| copied | How the Backup stands (`backup-state`) | "It copies on its own from now on. Keep working meanwhile." | `finishedSyncRuns > 0` | `backup_views` |

The harness copies the songs over a short time (`createBackupDriver` in `install.ts`) with the
events the real backend sends, so the status bar's pill and the page fill; the run is written to
the history at the end, and every song's `syncedCount` turns 1. Later chapters start with the
Backup, one finished run and every song sent (`backedUpLibrary`).

### 7b. Share it (built)

A chapter of its own after Back it up (`share`). Starts on the
Remote Library's page outside a library: the sandbox is in none until this chapter, as on a first
launch, and the chapters before it never needed one. The made-up server lists two folders and
leaves out the ones in use, the empty one first (`drive_list`), so the Backup takes "Backups" and
the library "Music", each the first folder lit.

| Step | Light up | Card | Moves on | Backend |
|---|---|---|---|---|
| start | Start a library (`remote-start`) | "One library on every device you own. Start one." | press | `libsync_home` is none |
| kind | Tailscale folder (`service-tailscale`) | "The same server will do. A Backup's folder is never shared." | press | ok |
| machine | The first online machine (`tailscale-machine`) | "The same machine." | press | `tailscale_status` |
| folder | The folder left (`tailscale-folder`) | "A folder of its own." | press | `drive_list` |
| addFolder | Use this folder (`tailscale-add`) | "Nothing is written yet. You see what is there first." | press | `add_sync_target`; `libsync_inspect` finds no library; `sync_scan` counts every song as an upload |
| begin | Start a library, in the question (`library-start`) | "Empty, so a library starts here. Your songs upload on their own." | `inRemoteLibrary` | `libsync_join` |
| pick | The first folder on Files (`file-row`) | "Now delete something. Pick a folder of songs." | press | `fs_list` |
| trash | The bin in the toolbar (`file-trash`) | "To the Trash." | press | ok |
| sure | Remove for everyone (`remove-confirm`) | "It leaves every device, so it asks first. Say yes." | fewer songs than at the step's start | `fs_trash` notes the removed songs |
| deleted | Recently deleted in the sidebar (`deleted-link`) | "Kept for 30 days. Open Recently deleted." | the page opens (`path = /deleted`) | `list_removed_songs` |
| restore | Restore for everyone (`restore-everyone`) | "Back in the library, on every device." | more songs than at the step's start | `restore_removed_songs` |
| history | History at the sidebar's top (`history-link`) | "A shared library keeps every edit, with the old value. Open History." | the page opens (`path = /history`) | `edit_history` |

`inRemoteLibrary` is a fact (`libsync_home` is a folder on a server or a bucket). The question
before a delete carries its own name for the tutorial (`ConfirmQuestion.confirmTour`), as
`ConfirmButton` does. The harness does not move the songs over time here: the page reads in sync
once the library is started. History is built from what the chapters did (`fake-history.ts`: the
clean-up's tag fixes with their old values, the tag, the playlist, the smart playlist, the grid),
not from the made-up library's, and is empty before the library is shared, as in the app. The
delete and its undo are not in it. Later chapters start in the library, with every song on both the
Backup and the Remote Library (`sharedLibrary`).

### 8. Take it to the gig (built)

Starts on USB drives with the Backup from chapter 7, the Remote Library from 7b and DJ STICK plugged in and empty (the
sandbox's stick holds nothing until the chapter's export). The steps after
"open" light controls on the drive's Export tab. The last chapter: its
done card shows `TOUR_END`, and the index then reads "12 of 12 chapters done".

| Step | Light up | Card | Moves on | Backend |
|---|---|---|---|---|
| drive | DJ STICK in the sidebar (`usb-drive`) | "A stick plugged in shows up here. Open it." | press | `usb_drives` (tutorial: the stick until ejected) |
| open | The Export tab (`usb-export`) | "Put playlists on it for the booth's players." | press | `usb_export_selection` is null |
| pick | The first playlist's checkbox (`usb-playlist`; the list is scrolled into view) | "Tick what goes on the stick." | press | ok |
| players | The Serato chip (`usb-format`) | "rekordbox is on. Serato, VirtualDJ and Gemini are a press away." | press | ok |
| run | Export (`usb-run`) | "The list says what changes on the stick. Looks right? Export." | `usbDrivesExported > 0` | `usb_export_preview` marks the chosen playlists as new; `export_to_usb` over time; saves the selection |
| eject | Eject on the drive's sidebar row (`usb-eject`, shown while lit) | "Eject before you pull it out." | `usbDrives = 0` | `usb_eject` removes the stick |

Deviations from the sketch: a "pick" step was added (the tab starts with nothing chosen on a
new stick, and Export stays off until something is); "players" lights one chip (Serato) because a
press on it is what the step waits for. USB exports are not recorded in any activity history in the real app, so the fact is
what the app itself keeps: the saved selection of the last export to a drive
(`usb-export-selection`, null before the first), counted over the drives plugged in
(`usbDrivesExported`); `usbDrives` counts the plugged-in ones. `rekordboxExports` is gone (no step
used it), and in the tutorial `activity_history` for rekordbox is empty, so facts show only what
the tutorial did. Eject says "Eject" on every platform (the app has no per-platform wording).

The harness writes the stick over about four seconds (`createUsbExportDriver` in `install.ts`)
with the `usb-export-progress` events the real backend sends, so the tab's steps fill; the
selection is saved just before the answer. USB exports do not use the status bar's jobs. After
the export the stick holds the chosen playlists (`usb_library`, `usb_formats`). The tutorial's
scroll rule: when the lit control sits past the edge of a scrolling parent, the layer scrolls it
to the middle once per step (`scrollIntoReach`).

## On an iPhone

A phone streams a library a computer made, so its tutorial leaves out what only a computer does
(folder, import, clean-up, analysis, grid, Perform, Backups). Five chapters, each started on its own
or from the one before; the made-up library is tidied, analysed and shared by then
(`tutorialState` with `iphone`). The steps are in `src/lib/tutorial-phone-script.ts`.

| Chapter | Step | Light up | Card | Moves on |
|---|---|---|---|---|
| Play it anywhere (`listen`, phones only) | play | The first song (`song-row`) | "Your songs stream from the Remote Library. Tap one." | a song plays |
| | open | The small player (`player-open`) | "Tap the song to see it large." | the full player is open |
| | close | Its chevron (`player-close`) | "Pads, cues and what is up next. Put it away." | it is closed |
| | hold | The first song | "Hold a song for all you can do with it." | a song's menu opens |
| | keep | Keep on this device (`song-keep`) | "Keep it here, and it plays with no signal." | one more song kept |
| Organise (`organise`) | tag | New tag (`tag-add`) | "Tags are how you find songs later. Start one." | press |
| | tagName | The name field (`tag-name`) | "Name it, then tap Create." | `tags > 0` |
| | hold | The first song | "Now hold a song." | a song's menu opens |
| | tagSong | The tag in the menu (`song-tag`) | "Tap your tag to put it on the song." | `tagsWithSongs > 0` |
| | holdAgain | The first song | "Playlists hold a set in order. Hold the song again." | a song's menu opens |
| | playlist | Add to playlist (`song-playlist`) | "Put it in a playlist." | press |
| | playlistName | The new playlist's field (`song-playlist-name`) | "Name a new one, then tap Add." | `playlistsWithSongs > 0` |
| Tag fast (`quickTag`) | hold | The first song | "Not sure what a song is? Hold it." | a song's menu opens |
| | listen | Tag while listening (`tag-listen-item`) | "Each song plays from its first cue, or a third in." | press |
| | tag | The tagging strip (`tagging-strip`) | "Tap the tag that fits while it plays." | a tag put on or taken off |
| | done | Done (`tagging-done`) | "The next song is one tap away. Press Done when you have heard enough." | tagging has ended |
| Share it (`share`) | sync | Sync now (`sync-now`) | "Changes reach your other devices on their own. This sends them now." | press |
| | deleted | Recently deleted (`deleted-link`) | "A song was deleted on the computer. Open Recently deleted." | the page opens |
| | restore | Restore for everyone (`restore-everyone`) | "It is kept for 30 days. Bring it back." | press |
| | sure | Its answer (`restore-confirm`) | "Back on every device. Say yes." | one more song |
| Take it to the gig (`export`) | pick | Pick the drive (`usb-pick`) | "Plug a drive into the phone, then pick it." | `usbDrives > 0` |
| | open | The Export tab (`usb-export`) | "Put playlists on it for the booth's players." | press |
| | playlist | The first playlist's tick (`usb-playlist`) | "Tick what goes on the drive." | press |
| | run | Export (`usb-run`) | "The list says what changes on the drive. Looks right? Export." | `usbDrivesExported > 0` |

What is particular to a phone:

- **A step that something made elsewhere can end leaves a sheet or the player over the page.** So the
  step after one has a `route`, and starting it shuts the menu, the name sheet and the full player.
  Once a chapter's next `made` state is there, the presses that lead to it are passed over
  (`stepAfterMade`): a tag made on the computer is not asked for again.
- **A hold ends as the menu opens** (`onSongMenuOpened`), not as the finger lifts.
- **The card stays between the bars**: clear of the lit control, the tab bar, the safe areas and
  the keyboard, and of the sheet it is about (`roomForCard`, `TOUR_KEEP_CLEAR`). Its buttons, like
  every control it lights, take a finger 44 px wide.
- **Ways in:** "Try it first" on Welcome, "Getting started" under More, and Settings → About.
- **A phone cannot delete a song**, so Share it starts with one the computer deleted.
- **What reaches the phone from the sandbox:** the page shown, the haptics and the theme
  (`ASKED_OF_THE_PHONE` in `install.ts`), and the app's version. The fake backend answers the rest.
  Its player is the page's, so the system player, which outlives the page, is paused as the cover
  comes in.

### Left out

- **Smart playlist folders on the phone**: they are made on a computer, and opening one teaches
  nothing.
- **One-of tags** (4c): each song in the made-up library has one genre already, so making
  Genre one-of would change nothing to see.

### Shared work before these

- **Hover-only buttons:** the sidebar's + buttons show on hover. A lit control must show without it
  (a `data-tour` match counts as hovered).
- **Steps inside menus:** a lit item in a context menu needs the step before it to open the menu.
