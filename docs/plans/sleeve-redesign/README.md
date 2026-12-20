# Sleeve redesign

Every screen is one container with its content running to the container's edges, and the app
looks like it belongs to a DJ. The prototypes in this folder are the reference:
`desktop.html` (flavour B1, keys `←` `→` step through the screens, `d` turns on dark) and
`mobile.html` (nine iPhone screens on one board). Open them straight from disk. They are
throwaway HTML: their curves, colours and copy are sketches, and the app's own tokens win.

![Albums](shots/desktop-albums.png)

## Why

Today a page is a card (`CARD`) with a title row, a tab row under it, and then frames (`FRAME`)
that each hold a well (`WELL`). That makes three borders deep. On Settings at 1280×820 the first
setting starts at y≈218. In the prototype it starts at y≈106. The app also has almost no
personality beyond its wordmark.

## The container

One frame per screen, and one well inside it.

- **Frame.** The rounded outer edge. Its top part is the header: the page's title and tabs live
  there, not in the well.
- **Well.** One inset panel, 5px inside the frame on the sides and bottom. Content runs to its
  edges: rows split by hairlines, tables, grids. Nothing inside the well draws another card
  around a group. A group is a full-width section, never a nested frame.

Floating cards (popups, dialogs, the detail card) keep their own frame and well. They float
over the page and are not inside it.

## The header (flavour B1, "Sleeve")

- Row 1: the title in the wordmark's type (Archivo, extra bold, `font-stretch: 125%`,
  `letter-spacing: -0.035em`, about 24px), then one or two pieces of meta in the mono face
  (OpenMono Condensed), split by a small orange dot. Meta is figures and short facts only.
- Row 2: tabs on the left with their counts in mono, the active one underlined in orange. The
  page's buttons sit on the right of the same row.
- A record peeks out of the header's top right corner. Its label takes a colour that says what the
  page is: orange for the library, the cover's colour for a playlist, green for a healthy
  backup, amber for a Remote Library that needs the person, purple for a USB drive.

Keep the header calm: no groove patterns, no more than two pieces of meta, at most three
buttons, the rest in the `⋯` menu.

## Inside the well

- **Groups** are full-width. On a wide page a group is a two-column spec sheet: a label
  column (its name in the wide face) and its rows. On a narrow page the label sits above the
  rows.
- **Text earns its place.** Titles, rows and controls explain themselves. Text under them says
  only what a person cannot see and would act wrongly without: what is deleted, overwritten,
  shared or sent, what is required, an error and its fix, or a status to act on. A group whose
  name repeats the page's title or its rows takes `titleHidden`.
- **Numbers.** Songs in an order (a playlist, the queue) count 1, 2, 3. Groups have no numbers.
- **Figures** (BPM, key, counts, sizes, times) are in the mono face.
- **Keys** are chips coloured by their place on the Camelot wheel, one hue per number. The
  B (major) keys are 12° further round than the A keys.
- **Cues** are small coloured ticks in the cue's own colour.
- **Albums** are sleeves in a grid with 30px between rows and 24px between columns. Each
  sleeve's record slides out a little on hover. BPM and key sit under the title.
- **Readouts.** Status pages (Remote Library, a Backup, a USB drive) open with one row of
  large mono figures across the top of the well.

## Loading, empty and failed states

Each state is an animation built on records and turntables, and each one stops under Reduce
Motion. All motion uses the app's own tokens (`src/lib/motion.ts`), never a new curve.

| State | Animation |
|---|---|
| Opening, loading a page | Spinning up: the tonearm swings in, the platter gets to speed, the light comes on |
| A job finished, nothing left to do | Run-out: the record slows to a stop and its label turns into a tick |
| Progress (analysis, export, backup) | Cutting the plate: a lathe cuts the groove inward, with the percentage on the label |
| A search with no results | The needle skips across the grooves |
| An empty playlist | Test pressing: a white-label record slides out of a blank sleeve |
| A short wait in a row or button | Four bars at 120 BPM with the first in orange, or a 16px spinning record |
| A read that failed | A warped plate: the record wobbles and the needle jumps |
| A drop target while dragging | The slipmat turns under the held record |
| Two devices syncing | Beat-matching: a second platter nudges until it locks to the first |

![States](shots/desktop-states.png)

## The player

The deck under the page keeps its two columns. The playing song's record spins in the
sidebar's column, its cover as the label. The transport column has the waveform with lettered
cues and mono readouts for BPM, key and time.

## iPhone

The phone uses familiar iOS patterns, not a smaller desktop.

- A large title in the wide face on the background, with mono meta under it and the record in
  the corner. Pushed screens have a nav bar with a back chevron.
- Under the title, one full-width sheet with rounded top corners holds the content. There are
  no side gutters.
- Tabs become a segmented control under the title. Search and sort are round buttons in the
  nav bar.
- Settings, a USB drive and other forms are grouped inset lists with chevrons and switches.
- A row's actions are a left swipe. Actions on many rows at once are a bar pinned at the
  bottom of the sheet.
- A long press on a song opens a bottom sheet with tag chips and the song's actions.
- The mini player floats above the tab bar and opens Now playing: a full turntable with the
  cover as the label, BPM, key and cue readouts, the waveform, eight cue pads and the transport.

![Phone](shots/phone-1.png)

## Foundation API

What an area uses to move onto the foundation. The files listed under "Shared" belong to the
foundation. An area does not edit them. When an area needs a change in one, it says so in its
report.

### The screen

- `Screen` (`src/components/screen.tsx`) is a whole page: `header` on the frame, `children` in
  the one well, which scrolls. `className` goes on the well, for example `flex flex-col` for a
  screen whose content fills it and scrolls its own parts. A screen with nothing to show but why
  leaves out `header`. A `FormFooter` in the well, outside a `Group`, sits on the frame under the
  well.
- `Page` (`src/components/page.tsx`) is `Screen` with a `PageHeader` built from `title`, `meta`,
  `actions`, `tabs` and `record`.
- `PageHeader` (`src/components/page-header.tsx`) with the default `variant="page"` draws the
  Sleeve header. Its props are `title`, `meta` (each child is one figure, and the header puts the
  orange dot between them), `tabs` (a `Segmented` with `ruled={false}`), `search`, `actions`,
  `badge`, `kind` (a crumb before the title), `art` (a small mark before the title), `titleIcon`,
  `children` (a line under the title, such as subtags), `below` (a row under the tabs) and
  `record`, the label of the record in the corner. `CollectionHeader` puts the first album's
  cover on that record.
- `Group` (`src/components/screen.tsx`) is a full-width spec-sheet group in the well. Its props
  are `title`, `description`, `action`, `count`, `icon`, `titleHidden` and `rowsClassName`. On a
  wide well the label is a column on the left. On a narrow one it sits above the rows. A group
  without a title in view gives its rows the whole width, and `titleHidden` keeps the name for
  screen readers.
- `FieldRow` (`src/components/screen.tsx`) is one setting in a group: the name on the left,
  the control on the right. `description` is for what the name cannot tell.
- Tokens in `src/lib/page-layout.ts`. `PAGE_SIDES` is the sides of content in the well, which
  line up with the header and the rows. `PAGE_BODY` pads content that is not rows, such as a
  grid of covers. `ROWS` splits rows by hairlines. Every row in a well takes `PAGE_SIDES`, never a
  bare `px-5`, so it keeps 16px sides on a phone. `ROW_HOVER` tints a row under the pointer,
  `ROW_CHOSEN` a chosen one, and `ROW_RULE` draws the rule down the start of a row that is
  playing, chosen or open. `INSET_BOX` is a box of choices inside a form. `SCREEN_FRAME` and
  `SCREEN_WELL` are the frame and the well that `Screen` and the app shell draw. `WELL`,
  `FLOATING_FRAME` and `DIALOG_FRAME` are for cards that float over the page and never go on a
  page.
- Theme steps in `src/styles.css`, beside Tailwind's own: `text-md` (15px, titles of cards, nav
  bars and groups), `text-2xs` (11px, figures, counts and keys), `text-3xs` (10px, captions under
  the deck's figures and cue letters), `tracking-caps` and `tracking-figure` for the mono face,
  `bezel` (5px, the frame round a well) for spacing, and `destructive-foreground` and
  `success-foreground` for text on those fills. `bun run style-drift` lists the styles that bypass
  them.
- Buttons in a group's rows are `size="sm"`, and per-item buttons in a list inside a row
  `size="xs"`. Header actions and dialog and footer buttons keep the default size.
- `Segmented` (`src/components/view-toggle.tsx`) is the one tab style: counts as mono figures
  and an orange underline. With `compact`, the icons stand in for the words on a narrow page.
- Type in `src/lib/type-scale.ts`: `screenTitle`, `groupTitle`, `eyebrow`, the mono small
  capitals over lists of places, a chart or a sleeve, and `figureCaption`, the smaller small
  capitals under the deck's figures. A row's name is `text-sm` and text under it `text-xs`.

### Records and figures

- `RecordTone` (`src/lib/vinyl.ts`) is the colour of a record's label. `cut` is the library and
  anything ordinary. `ok` is healthy or done, `warn` waits for the person, `bad` failed, `gear`
  is DJ gear, `plain` is settings and other quiet pages, and `blank` is a white label for what is
  still empty. A `RecordLabel` is a tone or `{ cover: trackId }`.
- `Disc` (`src/components/vinyl/disc.tsx`) is a record. Its props are `label`, `spin` and
  `className` for its size. Children are drawn on the label.
- `KeyChip` (`src/components/vinyl/key-chip.tsx`) shows a key in rekordbox spelling as its
  Camelot code on a chip in the wheel's colour, with the key's name as the hover text.
- `PlaceNumber` (`src/components/place-number.tsx`) is a song's place in an order.
- `Figure` (`src/components/vinyl/figure.tsx`) and the `FIGURE` class set a figure in the mono
  face.
- `backupRecord(statuses)` (`src/lib/backup-status.ts`) gives a Backup's header, or the header
  over every Backup, its tone: `ok` while each one is safe, `warn` while one waits for the person
  or cannot run, and `cut` otherwise.
- An `InlineEdit` (`src/components/inline-edit.tsx`) takes `display` to show something other
  than its text while it is not being edited. The track list uses it to put a `KeyChip` in the
  key column.
- `PaneWell` (`src/components/file-pane.tsx`) is the well of one pane on the Files page, with
  that pane's toolbar on the frame above it.

### States

- `EmptyState` (`src/components/page.tsx`) picks its record from `kind`. `empty` is a test
  pressing, `search` is the needle skipping, with `query` beside it, `gone` is a bare platter,
  `loading` is the turntable spinning up and `done` is the record running out to a tick. `icon`
  is printed on the record's label. It sits straight in the well, with no card of its own.
- `ErrorState` draws the warped plate. `LoadingLine` turns a 16px record beside its words.
  `Loaded` shows the spinning-up turntable while it reads, unless the caller gives a placeholder
  in the shape of what comes.
- From `src/components/vinyl/states.tsx`: `Turntable` takes `state` and `icon`. `CuttingPlate`
  takes `progress` from 0 to 1. `BeatLoader` is for a wait inside a button or a row.
  `SpinningRecord` is the 16px record. `Slipmat` is a drop target. `BeatMatch` takes `lead` and
  `follow` for two devices syncing. They all stop under Reduce Motion.
- Motion tokens: `--spin-ms` and `SPIN_MS` are one turn at 33⅓ rpm, and `--beat-ms` and
  `BEAT_MS` are one beat at 120 BPM. Keyframes live in `src/styles.css` beside the other motion
  tokens.

### Shared files

`src/components/screen.tsx`, `page.tsx`, `page-header.tsx`, `view-toggle.tsx`, `loaded.tsx`,
`app-shell.tsx`, `files-split-card.tsx`, `src/components/vinyl/`, `src/lib/page-layout.ts`,
`type-scale.ts`, `vinyl.ts`, `motion.ts`, `page-transition.ts`, `src/styles.css`,
`src/context/frame-footer.ts` and `src/components/form-frame.tsx`. The app shell's parts are
shared too: `sidebar*.tsx`, `status-bar.tsx`, `player-bar.tsx`, `waveform.tsx` and
`album-grid.tsx`.

## Rules that do not change

`CLAUDE.md` still holds: no native UI, one motion, the wording tests, platform parity. No
stored data changes and no new setting is stored as part of this redesign.

## Order of work

1. Foundation: the frame and well, the header, the brand parts (record, key chip, side
   number), the state animations, the deck and the sidebar.
2. Each area moves onto the foundation, in parallel: library, organise (playlists, tags,
   history), places (Remote Library, Backups, import), DJ gear and settings, iPhone.
3. One pass for consistency in type, spacing, colour, shadows and padding.
4. One pass for UX: feedback on what the app is doing, screens that explain themselves, density.
