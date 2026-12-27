# Harness

The harness runs manplay's frontend in a headless browser and drives it from the command line,
so an agent (or a person) can open a screen, click through it, read it and take screenshots
without the desktop app, a window server or OS screen capture.

The Rust backend does not run. A fake one in `src/harness/` answers every Tauri command from
memory with a made-up library, so each run shows the same songs and the same sources and
destinations. That makes the harness right for layout, wording, states and flows of the UI, and
wrong for anything the backend does: scanning, tags on disk, syncing, exports. Check those with
`cargo test` or `bun run tauri dev`.

## Setup

```bash
bun install
bunx playwright install webkit chromium   # once per machine
```

Where WebKit cannot be installed, `MANPLAY_HARNESS_CHROMIUM=/path/to/chromium` runs every platform
in that Chromium instead.

## Use

```bash
bun run harness start                 # dev server + browser, left running in the background
bun run harness goto /backups         # open a route
bun run harness text                  # the page as an accessibility tree
bun run harness text 'role=dialog'    # one part of it
bun run harness shot backups          # PNG in node_modules/.cache/manplay-harness/shots/
bun run harness shot out/x.png --selector 'main header'
bun run harness click 'text=New Backup'
bun run harness fill 'role=textbox[name="Bucket"]' my-bucket
bun run harness press Meta+k
bun run harness errors                # console errors; commands the fake backend lacks
bun run harness stop
```

`bun run harness help` lists every command. Selectors are Playwright's: `text=…`,
`role=button[name="…"]`, or CSS.

The page stays open between commands, so a click followed by `shot` shows the result of the
click. Each command waits for the page to settle and then prints any console error, uncaught
error or unanswered backend command seen since the last one, so a broken screen is noticed at the
step that broke it.

`text` costs far less than a screenshot. Read the page with it first and take a screenshot when
the question is how something looks.

### In a real iPhone's web view

The harness's iPhone is a desktop browser: it has no safe areas, no keyboard and no finger. To see
the phone app as iOS draws it, on the same made-up library, run `bun run ios:sim --made-up` with a
simulator booted.

### All pages at once

```bash
bun run harness tour before     # one screenshot per kind of page, in shots/before/
# …change the UI…
bun run harness tour after
```

The routes are the `TOUR` list in `scripts/harness.mjs`. Add a route there when a new kind of
page appears.

### Walking the tutorial

```bash
bun run harness walk-tutorial             # every chapter in a row, then each on its own
bun run harness walk-tutorial perform     # one chapter, on the library the earlier ones leave
bun run harness walk-tutorial --shots     # and a screenshot of each step, in shots/tutorial/
```

It walks the tutorial of the device the harness runs as: a computer's with a pointer and keys, and
with `start --platform iphone` the phone's by touch, where every lit control and every button on the
card must also take a finger (44 px). Run both after a change to the steps, the card or the ring.
Screenshots go to `shots/tutorial/computer/` and `shots/tutorial/phone/`.

It does each step's gesture and fails at the first that stalls, saying what is lit and where the
card is. Run it after moving or renaming a control the tutorial lights (`tourTarget`). A step that
ends on a state needs a line in `COMPUTER_ACTIONS` or `PHONE_ACTIONS` (`src/harness/tutorial-walk.ts`); a test says when
one is missing.

### Platforms and sizes

`start` takes `--platform mac` (default: WebKit, as in the macOS app), `--platform windows`
(Chromium with a Windows user agent, as WebView2) or `--platform linux` (WebKit with a Linux user
agent, as WebKitGTK), plus `--width`, `--height` and `--scale`. `--platform iphone` is a 390×844
touch screen with an iPhone's user agent: the fake backend then answers as a device that streams
every song, and `tour` does more there (below).
`resize <width> <height>` changes the window while running; the app's smallest window is 960×600.

On the phone, `tour` also visits the stops in `scripts/phone-tour.mjs`: the phone's own pages, and
the sheets, menus and player states that hold most of its controls. It says when a page scrolls
sideways, and fails when a control's area is under 44 px either way or a neighbour's reach covers
part of what is drawn of it. The area is what a press really reaches, so give a small control
`touch-target`, `touch-line` (one line of text that is cut short) or padding. `targets` checks the
page as it stands. What may stay smaller is `ALLOWED_SMALL_TARGETS` in `scripts/finger-targets.mjs`,
each with its reason. Add a stop when a new sheet or state appears.

On the phone, `tap` presses with a finger, and `swipe` drags one across the screen, from the
middle of what a selector finds or from a point, by `dx dy` pixels, in `--steps` moves over `--ms`
milliseconds (8 and 240 by default; fewer, quicker moves are a fling). `swipe` says when the page
took the moves for itself, i.e. a gesture caught them instead of the page scrolling:

```bash
bun run harness swipe 'role=button[name="Close the player"]' 0 300   # pull the player down
bun run harness swipe 8,400 220 0                             # from the left edge: back
bun run harness swipe 'role=button[name^="Open the player"]' -120 0 --steps 4 --ms 80
```

`drag` presses the mouse on one selector or point and lets go on another; `--hold` keeps it pressed
there, to look at what is dragged and what a drop would do, until `drop`:

```bash
bun run harness drag '#perform-song-3' 'role=region[name="Deck 2"]' --hold
bun run harness shot held
bun run harness drop
```

The harness asks for reduced motion, so screenshots are steady and animations skip to their end.
`start --motion` plays them, to measure one frame by frame with `eval`.

Windows mode shows the Windows wording (`Ctrl+K`, Recycle Bin). Fonts are still this machine's.

### Scenarios

```bash
bun run harness scenario empty   # a first launch: no library folder, no Remote Library, no Backups
bun run harness scenario large   # about 1,400 songs, the size of a real collection
bun run harness scenario full    # the default
bun run harness scenario newer-library   # a library a newer manplay set up: only the update notice
bun run harness scenario restored   # just started again after restoring a whole library from a Backup
bun run harness scenario usb-first    # an empty USB drive nothing was exported to yet
bun run harness scenario usb-changes  # an export that removes playlists and deletes songs from the drive
bun run harness scenario usb-tight    # a nearly full drive: one more playlist does not fit
bun run harness scenario usb-gemini   # Gemini is on and some chosen songs are FLAC, which its players cannot load
bun run harness scenario perform-set  # a DDJ-400 plugged in and both decks of /perform playing mid-set
bun run harness scenario usb-emoji    # emoji are on in exported names and one chosen tag has none, on the drive, the rekordbox file and Jellyfin
```

### Backend events

Progress arrives from the backend as events. Send one by hand to see a screen mid-run:

```bash
bun run harness emit sync-progress '{"targetId":1,"done":3,"total":12,"failed":0,"current":"a.mp3","automatic":true}'
```

Event names and payloads are the `listen(...)` calls in `src/lib/api.ts`.

## How it works

- `vite --mode harness` serves the app. In that mode only, `src/client.tsx` loads
  `src/harness/install.ts` before the app starts; every other build drops the import.
- `install.ts` puts the fake backend where Tauri's IPC would be (`@tauri-apps/api/mocks`), draws
  album covers from the album's name, and gives the player silent audio of the right length.
- `fake-backend.ts` holds the commands. Reads come from `fake-library.ts` (songs, tags, playlists)
  and `fake-places.ts` (destinations, drives, import folders). Playlist, tag and settings edits
  change that state so a click shows its result; other writes succeed and do nothing. On the
  made-up server, the `Music` share holds Booth Library, to join, and `Backups` is empty, to start
  a library or a Backup in.
- `scripts/harness.mjs` is the driver: `start` leaves one process holding Vite, the browser and
  the page, and the other commands are requests to it.

`window.__harness` in the page has the scenario, the commands called so far and `emit`.

### Slow and failing commands

To watch what an action shows while it runs or when it fails, make its command slow or fail:

```bash
bun run harness eval 'window.__harness.fault("delete_playlist", { delayMs: 800 })'
bun run harness eval 'window.__harness.fault("tag_values_migrate", { delayMs: 400, error: "Disk full" })'
bun run harness eval 'window.__harness.fault("delete_playlist", null)'   # back to normal
bun run harness eval 'window.__harness.fault("*", { delayMs: 60000 })'           # every read hangs: loading states
bun run harness eval 'window.__harness.fault("list_tracks", { error: "Disk full" })'  # one read fails
```

A fault lasts until cleared, through reloads and `goto`, so a page's first reads can be slow or
fail too. `"*"` covers every command that has no fault of its own.

### A Backup in another state

```bash
bun run harness eval 'window.__harness.backup(2, { kind: "held", removals: 31, differing: 0 })'
bun run harness eval 'window.__harness.backup(2, { kind: "held", removals: 0, differing: 3 })'
bun run harness eval 'window.__harness.backup(2, { kind: "claimedByAnotherDevice", deviceName: "studio-mac" })'
```

The states are `backupStatusSchema` in `src/lib/api.ts`. One lasts until the Backup's next run or
a reload. **Back up now** plays a run of about 4 seconds, with its events.

### A restore in another state

Start a whole restore first (**Restore from a Backup** on an empty library, or **Whole library…** on a
Backup's page). It plays for a few seconds with its events, and **Restart now** opens the
`restored` scenario. To hold it in one state:

```bash
bun run harness eval 'window.__harness.restore({ kind: "failed", at: "songs", error: "The machine is offline", triesAgain: true })'
```

The states are `restoreStateSchema` in `src/lib/api.ts`.

### Performance mode and a made-up DDJ-400

`/perform` runs on a made-up engine (`src/harness/fake-perform.ts`): two decks and a mixer that
take the same `Control`s as the Rust engine, move on in time while the page has them started, and
send `perform-state` about thirty times a second. A song takes 0.7 s to load, as the real engine
decodes it first. Every scenario starts with nothing plugged in; `perform-set` opens with a DDJ-400
and two songs playing: deck one in a four-beat loop with its bass cut, deck two synced to it with
its filter, headphone cue and the echo on.

Be the controller with `ddj`: a `Control` (`controlSchema` in `src/lib/api.ts`) is a button, knob
or fader; a `Browse` (`browseSchema`) is the browse knob and the LOAD buttons.

```bash
bun run harness scenario perform-set && bun run harness goto /perform
bun run harness ddj '{"kind":"turn","steps":3,"fast":false}'   # browse knob: three rows down
bun run harness ddj '{"kind":"press"}'                         # browse knob pressed: the sidebar's lists ⇄ songs
bun run harness ddj '{"kind":"load","deck":"one"}'             # LOAD on deck 1
bun run harness ddj '{"kind":"play","deck":"one"}'
bun run harness ddj '{"kind":"hotCue","deck":"two","pad":0,"button":"pressed"}'
bun run harness ddj '{"kind":"equaliser","deck":"one","band":"low","position":0.2}'
bun run harness ddj '{"kind":"crossfader","position":0.8}'
bun run harness eval 'window.__harness.perform({ controller: null })'   # pull out the controller
bun run harness eval 'window.__harness.perform({ output: { name: "MacBook Pro Speakers", headphones: false } })'
bun run harness eval 'window.__harness.fault("perform_load", { error: "This file could not be read" })'
```

A real DDJ-400 or DDJ-FLX4 plays the made-up engine too, through the browser's MIDI
(`src/harness/web-controller.ts`): `window.__harness.controller()` asks the browser for it and
answers `connected`, `none`, `refused` or `unsupported`. Its messages are read by
`src/harness/ddj-midi.ts`, a copy of the Rust mapping (`perform/midi/pioneer.rs`); both are held
to `src/harness/ddj-cases.json`, which the TypeScript test writes
(`UPDATE_DDJ_CASES=1 bun x vitest run src/harness/ddj-midi.test.ts`, then
`bun x biome format --write src/harness/ddj-cases.json`) and the Rust tests read. The website's
page calls `controller()` on the demo's computer from its "Connect a controller" button, which it
shows while the tutorial's “Mix on two decks” chapter runs.


In the `full` library, every sixth song (ids 5, 11, …) is streamed, so loading one fails with the
engine's sentence.

## Keeping it honest

`src/harness/fake-backend.test.ts` runs with `bun run test` and fails when:

- `api.ts` calls a command the fake backend has no answer for, or
- an answer no longer passes the zod schema `api.ts` checks the real backend with.

So after adding or changing a command in `api.ts`, add or update it in `fake-backend.ts`. A read
goes in one of the `…Commands` functions and in the test's `READS`; a write that needs no visible
effect goes in `ACCEPTED`.

## The website's demo

The live demo on the website is this harness built as a static site, in the `demo` mode: the same
fake backend, opening on Getting started (the tutorial) instead of the Library.

```bash
bun run build:demo                 # into ../manplay-web/public/demo
bun run build:demo path/to/out     # anywhere else
```

It is served under `/demo/`, so the build uses that base. Rebuild it after a UI change worth
showing, and commit the result in manplay-web.

The website's page shows it twice, side by side: a computer and an iPhone, told apart by the names
of their frames (`demo-frames.ts`: `dubpl8-computer`, `dubpl8-iphone`). In a window of its own,
`/demo/` is the computer and `/demo/?device=iphone` the phone, each with a library of its own. A
narrow page lays out the phone's frame alone: the computer's never loads, and the phone, which looks
for it with `standsBeside`, makes its own library. The page loads the phone again when it is widened
or narrowed past that.

- **Messages** (`demo-protocol.ts`, `demo-bridge.ts`): a frame and the page talk with
  `postMessage`, read by zod on the app's side. A frame reports that it is ready, where the visitor
  goes, the tutorial chapter it is in, the computer's title, and the colours at the phone's top and
  foot. The page asks a frame to follow the other one or to start a chapter as **Start** on Getting
  started does, and tells it the chapter the other one is in. The app itself does not carry the bridge: only the `demo` build loads it.
- **Following** (`demo-following.ts`): a link pressed on one device opens the same page on the
  other. `pageOn` says which page that is, or none: the phone has no Files page, the computer none
  for the phone's Playlists tab, and the other device then stays where it is. A page opened by
  following is not reported, so the two never chase each other.
- **Chapters** (`follow` in the same file): a chapter started on one device starts on the other when
  it has it, and leaving it leaves both; one the other does not have leaves it alone. While a
  chapter runs on either, no page is followed, since each tutorial moves its own device. Which
  chapters are done is shared.
- **The phone under a mouse** (`demo-finger.ts`): the app is told it is on a touch screen, and the
  mouse's button is a finger, so a click plays a song and holding it opens its menu.
- **One library** (`shared-library.ts`): the computer's frame owns the fake backend and the phone's
  asks it. A command about the phone itself is answered in its own frame and listed in
  `ANSWERED_BY_THE_PHONE`; add a new one there. When a chapter starts or is left, the computer
  loads again with another library: the phone's questions wait for it, then the phone starts again
  on its first page. There is one made-up drive: what either exports is on it.
