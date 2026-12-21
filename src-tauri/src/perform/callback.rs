//! What the sound card's thread does each time it asks for sound. It owns the engine: it takes
//! the controls and songs waiting for it, plays the engine into the card's buffer, and about
//! thirty times a second hands over how the decks stand. It never waits, takes a lock or makes
//! room in memory: everything it needs is made before it starts, and what it cannot hand over
//! now it keeps for the next time.

use std::sync::Arc;
use std::sync::mpsc::{Receiver, SyncSender, TrySendError, sync_channel};

use super::control::{Control, Deck};
use super::engine::{Engine, LoadedSong};
use super::song::{Frame, SampleRate, Song};
use super::state::Snapshot;

/// Which song went onto a deck, counted by the session; 0 is none yet.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct LoadNumber(pub u64);

/// What the session sends the engine.
// Boxing the song would have the sound card's thread free the box.
#[allow(clippy::large_enum_variant)]
pub enum ToEngine {
    Control(Control),
    Load {
        deck: Deck,
        song: LoadedSong,
        number: LoadNumber,
    },
}

/// How the engine stood, and which load each deck's state comes from.
#[derive(Debug, Clone, Copy)]
pub struct Published {
    pub snapshot: Snapshot,
    pub loads: [LoadNumber; 2],
}

/// A load that reached its deck, with the song it took off, for the session to let go of.
pub struct Released {
    pub deck: Deck,
    pub number: LoadNumber,
    pub replaced: Option<Arc<Song>>,
}

/// The session's ends of the lines to the sound card's thread.
pub struct Lines {
    pub to_engine: SyncSender<ToEngine>,
    pub published: Receiver<Published>,
    pub released: Receiver<Released>,
}

/// Controls a jog wheel can send in the moment between two calls, with room to spare.
const WAITING_CONTROLS: usize = 1024;
const WAITING_SNAPSHOTS: usize = 8;
const WAITING_RELEASES: usize = 4;
/// How often a snapshot is handed over, a second.
const SNAPSHOTS_PER_SECOND: u32 = 30;
/// The most frames played into the engine's own buffers at once; a card asking for more is
/// played in parts.
const MOST_FRAMES: usize = 4096;

pub struct AudioThread {
    engine: Engine,
    commands: Receiver<ToEngine>,
    published: SyncSender<Published>,
    released: SyncSender<Released>,
    /// A release the session's line had no room for, kept per deck until it has.
    held_back: [Option<Released>; 2],
    loads: [LoadNumber; 2],
    master: Vec<Frame>,
    headphones: Vec<Frame>,
    frames_since_snapshot: usize,
    frames_per_snapshot: usize,
}

/// The sound card's side and the session's side of a new engine.
pub fn wire(engine: Engine, output_rate: SampleRate) -> (AudioThread, Lines) {
    let (to_engine, commands) = sync_channel(WAITING_CONTROLS);
    let (published_sender, published) = sync_channel(WAITING_SNAPSHOTS);
    let (released_sender, released) = sync_channel(WAITING_RELEASES);
    let frames_per_snapshot = usize::try_from(output_rate / SNAPSHOTS_PER_SECOND)
        .unwrap_or(1)
        .max(1);
    let thread = AudioThread {
        engine,
        commands,
        published: published_sender,
        released: released_sender,
        held_back: [None, None],
        loads: [LoadNumber::default(); 2],
        master: vec![[0.0; 2]; MOST_FRAMES],
        headphones: vec![[0.0; 2]; MOST_FRAMES],
        frames_since_snapshot: frames_per_snapshot,
        frames_per_snapshot,
    };
    let lines = Lines {
        to_engine,
        published,
        released,
    };
    (thread, lines)
}

impl AudioThread {
    /// Fills the card's buffer, `channels` samples a frame: the master on the first two, the
    /// headphones on the third and fourth when there are four, silence on any more. A card of
    /// one channel gets the master's two sides together.
    pub fn fill(&mut self, out: &mut [f32], channels: usize) {
        self.hand_back_held();
        while let Ok(command) = self.commands.try_recv() {
            match command {
                ToEngine::Control(control) => self.engine.apply(control),
                ToEngine::Load { deck, song, number } => {
                    let replaced = self.engine.load(deck, song);
                    self.loads[deck.index()] = number;
                    self.hand_back(Released {
                        deck,
                        number,
                        replaced,
                    });
                }
            }
        }
        if channels == 0 {
            return;
        }
        for part in out.chunks_mut(MOST_FRAMES * channels) {
            let frames = part.len() / channels;
            let master = &mut self.master[..frames];
            let headphones = &mut self.headphones[..frames];
            self.engine.render(master, headphones);
            for ((out, master), headphones) in part
                .chunks_exact_mut(channels)
                .zip(master.iter())
                .zip(headphones.iter())
            {
                interleave(out, *master, *headphones);
            }
            self.frames_since_snapshot += frames;
        }
        if self.frames_since_snapshot >= self.frames_per_snapshot {
            self.frames_since_snapshot = 0;
            // A full line means the session is behind: it gets the next one.
            let _ = self.published.try_send(Published {
                snapshot: self.engine.snapshot(),
                loads: self.loads,
            });
        }
    }

    fn hand_back(&mut self, released: Released) {
        let deck = released.deck.index();
        if let Some(older) = self.held_back[deck].take() {
            // The session never sends a deck a second song before the first one is back, so
            // this is only reached when it stopped listening.
            self.held_back[deck] = self.try_hand_back(older);
        }
        if self.held_back[deck].is_none() {
            self.held_back[deck] = self.try_hand_back(released);
        }
    }

    fn hand_back_held(&mut self) {
        for deck in Deck::BOTH {
            if let Some(released) = self.held_back[deck.index()].take() {
                self.held_back[deck.index()] = self.try_hand_back(released);
            }
        }
    }

    /// Gives back what the line had no room for.
    fn try_hand_back(&self, released: Released) -> Option<Released> {
        match self.released.try_send(released) {
            Ok(()) | Err(TrySendError::Disconnected(_)) => None,
            Err(TrySendError::Full(released)) => Some(released),
        }
    }
}

fn interleave(out: &mut [f32], master: Frame, headphones: Frame) {
    match out {
        [] => {}
        [mono] => *mono = f32::midpoint(master[0], master[1]),
        [left, right, rest @ ..] => {
            *left = master[0];
            *right = master[1];
            rest.fill(0.0);
            if let [headphones_left, headphones_right, ..] = rest {
                *headphones_left = headphones[0];
                *headphones_right = headphones[1];
            }
        }
    }
}

#[cfg(test)]
#[allow(clippy::expect_used)] // test fixtures: panicking is the failure mode
mod tests {
    use super::super::control::Position;
    use super::*;

    const RATE: SampleRate = 3000;

    /// A song that is 0.5 on the left and -0.5 on the right throughout.
    fn steady(seconds: u32) -> Arc<Song> {
        Arc::new(Song::new(
            RATE,
            vec![[0.5, -0.5]; (RATE * seconds) as usize],
        ))
    }

    fn engine_with_deck_one_alone() -> (AudioThread, Lines) {
        let (thread, lines) = wire(Engine::new(RATE), RATE);
        lines
            .to_engine
            .try_send(ToEngine::Control(Control::Crossfader {
                position: Position::MIN,
            }))
            .expect("room");
        (thread, lines)
    }

    #[test]
    fn a_load_reaches_its_deck_and_the_song_it_replaced_comes_back() {
        let (mut thread, lines) = engine_with_deck_one_alone();
        for number in [1, 2] {
            lines
                .to_engine
                .try_send(ToEngine::Load {
                    deck: Deck::Two,
                    song: LoadedSong::new(steady(1)),
                    number: LoadNumber(number),
                })
                .expect("room");
            thread.fill(&mut [0.0; 512], 2);
            let released = lines.released.try_recv().expect("handed back");
            assert_eq!(released.number, LoadNumber(number));
            assert_eq!(released.deck, Deck::Two);
            assert_eq!(released.replaced.is_some(), number == 2, "{number}");
        }
    }

    #[test]
    fn snapshots_come_about_thirty_times_a_second_with_their_loads() {
        let (mut thread, lines) = engine_with_deck_one_alone();
        lines
            .to_engine
            .try_send(ToEngine::Load {
                deck: Deck::One,
                song: LoadedSong::new(steady(2)),
                number: LoadNumber(7),
            })
            .expect("room");
        let mut handed = 0;
        // A second in calls of 100 frames.
        for _ in 0..30 {
            thread.fill(&mut [0.0; 200], 2);
            while let Ok(published) = lines.published.try_recv() {
                handed += 1;
                assert_eq!(published.loads, [LoadNumber(7), LoadNumber(0)]);
                assert!(published.snapshot.decks[0].loaded);
            }
        }
        assert!(
            (29..=31).contains(&handed),
            "{handed} in a second of 100-frame calls"
        );
    }

    #[test]
    fn a_full_line_keeps_the_release_for_later() {
        let (mut thread, lines) = engine_with_deck_one_alone();
        for number in 1..=6 {
            let deck = if number % 2 == 0 {
                Deck::Two
            } else {
                Deck::One
            };
            lines
                .to_engine
                .try_send(ToEngine::Load {
                    deck,
                    song: LoadedSong::new(steady(1)),
                    number: LoadNumber(number),
                })
                .expect("room");
        }
        thread.fill(&mut [0.0; 64], 2);
        let mut back: Vec<u64> = lines.released.try_iter().map(|r| r.number.0).collect();
        thread.fill(&mut [0.0; 64], 2);
        back.extend(lines.released.try_iter().map(|r| r.number.0));
        assert!(back.len() >= WAITING_RELEASES, "{back:?}");
        assert!(
            back.contains(&5) && back.contains(&6),
            "the last of each deck: {back:?}"
        );
    }

    #[test]
    fn the_master_and_headphones_go_to_their_outputs() {
        let cases: [(usize, &[f32]); 5] = [
            (1, &[0.0]),
            (2, &[0.5, -0.5]),
            (3, &[0.5, -0.5, 0.0]),
            (4, &[0.5, -0.5, 0.0, 0.0]),
            (6, &[0.5, -0.5, 0.0, 0.0, 0.0, 0.0]),
        ];
        for (channels, wanted) in cases {
            let (mut thread, lines) = engine_with_deck_one_alone();
            lines
                .to_engine
                .try_send(ToEngine::Load {
                    deck: Deck::One,
                    song: LoadedSong::new(steady(10)),
                    number: LoadNumber(1),
                })
                .expect("room");
            lines
                .to_engine
                .try_send(ToEngine::Control(Control::Play { deck: Deck::One }))
                .expect("room");
            // Long enough for faders to settle, and longer than one part.
            let mut out = vec![9.0; RATE as usize * channels * 2];
            thread.fill(&mut out, channels);
            let last = &out[out.len() - channels..];
            for (heard, wanted) in last.iter().zip(wanted) {
                assert!((heard - wanted).abs() < 0.02, "{channels}: {last:?}");
            }
        }
    }

    #[test]
    fn headphones_reach_the_third_and_fourth_outputs() {
        let mut out = [0.0_f32; 4];
        interleave(&mut out, [0.1, 0.2], [0.3, 0.4]);
        assert_eq!(out, [0.1, 0.2, 0.3, 0.4]);
        let mut out = [0.0_f32; 3];
        interleave(&mut out, [0.1, 0.2], [0.3, 0.4]);
        assert_eq!(out, [0.1, 0.2, 0.0]);
    }
}
