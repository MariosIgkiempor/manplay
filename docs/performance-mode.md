# Performance mode

Two decks and a mixer for DJing from the library with a Pioneer DDJ-400. Computers only: the
iPhone's commands answer "Performance mode needs a computer".

## How it fits together

- **Engine** (`perform/engine.rs` and the DSP files): takes `Control`s, plays two decks into a
  master and a headphone buffer, and says how it stands in a `Snapshot`.
- **Sound card** (`perform/output.rs`, `perform/callback.rs`): where the DJ chose
  (`OutputChoice`). Automatic is the controller's own card when it is plugged in (an output named
  "DDJ-400" or "DDJ-FLX4"), else the computer's default. A named output plays when it is plugged
  in; when it is not, Automatic's pick plays and the page says the chosen one is unplugged
  (`OutputInfo.unplugged`). Four channels when the card has them (master on 1-2, headphones on
  3-4), else two (master only, and the page says there is no headphone output). The card's thread owns the engine. It takes
  controls and songs from a bounded line, hands a snapshot over about 30 times a second, and sends
  replaced songs back so they are freed elsewhere. It never allocates, locks or waits.
- **Controller** (`perform/midi.rs`, `perform/midi/pioneer.rs`, `perform/midi/ports.rs`): the ports
  are found by name ("DDJ-400", "DDJ-FLX4") and listed again every 1.5 s, because MIDI says
  nothing when a controller is plugged in or out. The input is opened before the greeting is
  sent, because the controller answers with its knob positions at once. On macOS a thread of its
  own runs the loop CoreMIDI updates the port list with; without it, a controller plugged in
  after Perform opened is never seen. The lights follow each snapshot: only what changed is sent,
  and everything is sent once on connect.
- **Session** (`perform/session.rs`, `perform/runtime.rs`, `perform/library.rs`): knows which
  library song is on each deck. When a snapshot shows a hot cue set, moved or cleared, it writes it
  through `libsync::cues::edit`, the same call the grid editor's save makes, on a thread of its
  own in the order they were set, so a busy database never holds up the decks or the lights. It
  writes nothing until a snapshot of that load shows the hot cues the deck was loaded with, so an
  engine that dropped them cannot clear the library's. A deck's changes count as kept only once
  the library took them; a refused write is offered again 2 s later and the page shows why
  (`hotCuesNotKept`), and each write taken is counted (`hotCuesKept`) so the decks read their
  pads' names and colours again. The session plays through what the choice comes to:
  when the DJ chooses another output, when the card goes away, and every 2 s while a better card
  could come (the chosen one is unplugged, or Automatic is on the computer's), it lists the
  outputs (about 3 ms on a Mac) and opens the card the choice comes to if that is not the one
  playing. Each new card has a new engine, put back as the old one stood: songs, positions, cue
  points, loops, speeds, hot cues, every knob and switch, and the decks that were playing go on
  playing. Moving from the
  DDJ-400 to a MacBook's speakers took about 25 ms, heard as a short gap. A named output that will
  not open leaves the computer's own playing and is not tried again until the choice changes.
- **Commands** (`perform/commands.rs`): `perform_start { output }`, `perform_stop`,
  `perform_control`, `perform_load { deck, trackId }`, `perform_outputs` (the outputs plugged in:
  name, whether it is the computer's default, whether it has a headphone pair) and
  `perform_set_output { output }`, and the events `perform-state` and `perform-browse`. The
  choice comes with `perform_start` so the first card opened is the chosen one. Sent again while
  running, `perform_start` only moves the decks to what the choice comes to, so it stays
  idempotent. Starting, stopping and moving to another output wait for the card without holding
  up controls, which go straight to the engine's line; there is never more than one session, and
  one whose card did not open in time is stopped and waited for before the next starts. Of two
  loads asked on one deck, only the later goes on it, and a load asked before a stop goes nowhere.

## The page

`/perform` (`src/components/perform/`) shows the two decks and the mixer over the songs of one
list. The list is in the address: `/perform` is the whole library, `/perform?list=playlist:3`
(or `smart:<id>`, `computed:<key>`, `folder:<id>`, `group:<key>`, `tag:<full name>`) a playlist,
smart playlist, playlist worked out by a "Group by" folder, folder of smart playlists, group in a
"Group by" folder, or tag. While Perform is open, the
sidebar's playlists, smart playlists and tags open their songs there instead of their own pages
(`usePerformedList` and `listRow` in `sidebar-row.ts`).

The header names the output the decks play on. Pressing it lists Automatic and the outputs
plugged in, the computer's default with a laptop and those with a headphone pair with headphones.
The choice is remembered on this computer in `localStorage` under `manplay.perform.output`
(`{"kind":"automatic"}` or `{"kind":"named","name":"…"}`; anything else reads as Automatic) and
sent with every start.

One highlight moves through the lists or the songs (`src/lib/perform-browse.ts`). The browse knob
and the arrow keys walk the lists in the sidebar's order, the user's dragged order included, and
the sidebar's current row holds the highlight while it is there. Pressing the knob, or Left and
Right, moves it between the lists and the songs. LOAD, the keys 1 and 2 and a double-click load
the highlighted song.

A folder of smart playlists, and a group in one, is a row of its own (`docs/plans/smart-playlist-folders.md`).
While the highlight is on it, the songs are those of every smart playlist in it, each once. Pressing
the knob or Enter opens or closes it in place; Right opens a closed one and goes to the songs of an
open one; Left closes it. The highlight walks past what a closed one holds. As a press there opens the
folder, LOAD, 1 and 2 load the marked song of a folder with the highlight still on the folder.

### Playing with the mouse and the keyboard

- **Mouse**: dragging a scrolling waveform, or a turntable's record round, is a hand on the jog
  wheel's top (`recordHand` in `perform.ts`): it scratches, and a playing song goes on when let go.
  Dragging along the whole song holds it in silence and seeks. Scrolling over a knob or fader
  turns it, with ⇧ for finer (`use-wheel-turn.ts`).
- **Keyboard**: the left half is deck 1 and the right half deck 2, in the same order. The keys can
  be changed in Settings (`perform` scope in `shortcuts.ts`; what each sends is `perform-keys.ts`).

| Deck 1 | Deck 2 | |
|---|---|---|
| Q W E R | U I O P | Hot cues A to D, ⇧ clears |
| A | H | Cue, for as long as it is held |
| S | J | Play or pause |
| D | K | Sync, ⇧ key lock |
| F | L | Loop 4 beats, or leave the loop |
| G | ; | Headphone cue |
| Z X | N M | Back and on 4 beats, ⇧ nudges |
| C V | , . | Halve and double the loop |

− and = move the crossfader towards deck 1 and deck 2, and 0 centres it. These keys come before
the player's and the app's while Perform is open. The arrow keys, 1 and 2 reach the song list even
with the focus on a deck's button.

### The view

**View**, in the header, changes how the page looks on this computer (`src/lib/perform-view.ts`,
kept in `localStorage` under `manplay.perform.view`). Each setting is read on its own, so a value
another build kept (a setting it lacked, a choice it did not have) falls back to the default for
that setting alone. None of it reaches the engine.

- **Controls**: all of them; a slim row of Cue, Play, Sync, Key lock and the hot cue pads, with
  the mixer cut to its levels and the crossfader; or none, for a set played from the controller
  alone. Without the tempo slider the change of speed is a figure in the deck's header.
- **Keyboard shortcuts**: each control's key written small under what it says, and the
  crossfader's under where they take it (`shortcut-cap.tsx`). Shown until turned off, and always
  the keys set in Settings.
- **Decks show**: a scrolling waveform in each deck; both waveforms across the page, deck 1 over
  deck 2, their playheads in line; or turntables.
- **Waveform**: its colour (the theme's, blue or a spectrum on a dark ground, or one colour), its
  shape, where the playhead stands, the beat grid and the zoom (`DetailLook` in
  `waveform-draw.ts`). The grid is drawn in a light ink over a dark ground.
- **Songs**: the rows' height, the columns added to the list's own (`COLUMNS` in `browser.tsx`),
  and the songs that suit the one the room hears, marked or with the rest dimmed. A song suits in
  key when it is a neighbour on the Camelot wheel, and in tempo when it is within 6%, at half or
  double too (`matchOf`); the song the room hears is `heardSong` in `perform.ts`.

A turntable (`turntable.tsx`, its arithmetic in `src/lib/turntable.ts`) turns its record as far as
the song has moved, at 33⅓ rpm, so it follows the tempo, a scratch and a seek. The platter has a
motor's weight: it takes a moment to get to speed and to run down, and what it loses starting it
gains stopping, so a stopped record is where its song is and each hot cue's sticker is at the top
when the song is at that cue. A load lifts the old record off and drops the new one on with the
tonearm out of the way; the arm then crosses the record as the song plays. Under Reduce Motion the
record is only ever where the song is.

## The MIDI numbers

From Mixxx's mappings (`res/controllers/Pioneer-DDJ-400.midi.xml`,
`Pioneer-DDJ-400-script.js` and the DDJ-FLX4's). Pioneer's own "DDJ-400 MIDI message list" could
not be fetched. These are inferred, not read from a primary source:

- The tempo slider sends 0 at its top end, marked "−", so 1 is its "+" end and the fastest.
  This follows from Mixxx's script and Pioneer's layout.
- SHIFT with the browse knob sends control 0x64. Mixxx maps this only for the DDJ-FLX4.
- SHIFT with LOOP IN (0x4C) makes a 4-beat loop. Mixxx uses it to adjust the loop's start.
  The hardware's own 4-beat loop is a long press, which no message marks.
- SHIFT with BEAT SYNC (0x60) is key lock. Mixxx uses it to change the tempo range.

The DDJ-FLX4 shares the DDJ-400's numbers, with two differences. It needs a keep-alive SysEx
every 200 ms. Its effect channel switch sends on and off per deck. **It has never been tried on
the hardware.**

## Trying it without a controller

`src-tauri/examples/fake_ddj400.rs` is a made-up DDJ-400 on virtual MIDI ports (macOS and Linux).
It runs a short set against the running app and checks every light it gets back.

1. `bun run tauri dev`, then open Perform.
2. In another terminal: `cargo run --manifest-path src-tauri/Cargo.toml --example fake_ddj400`.
   Add `-- --hold` to keep both decks playing afterwards with the crossfader moving, or
   `-- --flx4` to act as a DDJ-FLX4.

Each step prints `ok` or `FAIL`. The hot cue it sets on deck two is cleared again before it ends.
It still goes through the cue log, so it shows in that song's History.

## Tests

- `cargo test --manifest-path src-tauri/Cargo.toml perform::` runs the following, with no
  devices:
  - every mapped message and every light, as tables;
  - a whole set played by the in-process fake through the mapping, the engine and back to its
    lights (`set_tests.rs`);
  - the sound card's thread;
  - hot cues kept in the library;
  - which output a choice comes to, as a table;
  - the state the page gets and the output choices and lists, in `session/perform-state.json` and
    `wire.json`, which `src/lib/perform-api.test.ts` reads too.
- `cargo test --manifest-path src-tauri/Cargo.toml perform::runtime -- --ignored --test-threads 1`
  uses real virtual MIDI ports and the sound card. Build the example first with
  `cargo build --example fake_ddj400`. These tests:
  - play a quiet tone for about a second;
  - unplug the fake and plug it back in;
  - run the example's whole script against a session;
  - move a playing deck to the computer's own output chosen by name, then to one that is not
    plugged in.

  The three that use the fake controller fail while a real DDJ-400 is plugged in: the session
  finds the real one's ports first.
