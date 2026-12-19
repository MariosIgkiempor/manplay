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
  column (side number, name in the wide face, one line on what it is for) and its rows. On a
  narrow page the label sits above the rows.
- **Side numbers.** Groups and playlist songs are numbered like the sides of a record: A1 to
  A4, then B1 to B4. Lists that are not an order (the library's songs) use plain numbers.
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
