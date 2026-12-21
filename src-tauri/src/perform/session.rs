//! A performance as the app keeps it beside the engine: which library song is on each deck,
//! which of their hot cues the library has, and enough to put everything back on a new engine
//! when the sound card changes. It opens no device, so its tests run anywhere.

use std::sync::Arc;
use std::sync::mpsc::SyncSender;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use super::callback::{LoadNumber, Published, ToEngine};
use super::control::{Band, Control, Deck, Pad, Seconds};
use super::engine::{BeatGrid, LoadedSong, Resumed};
use super::library::{AudioPrint, DeckSongFacts, TrackId};
use super::song::Song;
use super::state::Snapshot;
use crate::error::Error;
use crate::libsync::cues::PadCue;

/// The sound card the decks play through, as the page shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputInfo {
    pub name: String,
    /// Whether it has outputs 3 and 4 for the headphones.
    pub headphones: bool,
    /// The output the DJ chose when it is not plugged in, so the decks play on this one instead.
    pub unplugged: Option<String>,
}

/// Where the DJ asked the decks to play. The page remembers it on this computer and sends it with
/// `perform_start` and `perform_set_output`.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum OutputChoice {
    /// The controller's sound card when it is plugged in, else the computer's.
    #[default]
    Automatic,
    /// The sound output with this name.
    Named { name: String },
}

/// A sound output plugged in now, as the page lists it to choose from (`perform_outputs`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputDevice {
    pub name: String,
    /// The one the computer plays its own sound on.
    pub system_default: bool,
    /// Whether it has outputs 3 and 4 for the headphones.
    pub headphones: bool,
}

/// What the page is told about thirty times a second (`perform-state`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerformState {
    #[serde(flatten)]
    pub snapshot: Snapshot,
    pub tracks: [Option<TrackId>; 2],
    /// The name of the controller plugged in.
    pub controller: Option<String>,
    pub output: Option<OutputInfo>,
    /// How many times the library took hot cues set on a deck, so the page reads the songs'
    /// cues again.
    pub hot_cues_kept: u64,
    /// Why the library last refused hot cues set on a deck, until it takes some.
    pub hot_cues_not_kept: Option<String>,
}

/// How long hot cues the library refused wait before they are offered again.
const RETRY_WRITE: Duration = Duration::from_secs(2);

/// Two times closer than this are the same hot cue (`libsync::cues` keeps times to this).
const SAME_SECONDS: Seconds = 0.000_5;

fn same_time(a: Option<Seconds>, b: Option<Seconds>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(a), Some(b)) => (a - b).abs() < SAME_SECONDS,
        _ => false,
    }
}

/// A library song on a deck.
struct DeckSong {
    number: LoadNumber,
    track_id: TrackId,
    audio_print: Option<AudioPrint>,
    song: Arc<Song>,
    start: Seconds,
    grid: Option<BeatGrid>,
    /// The hot cues as the library has them: as loaded, then as last kept.
    written: [Option<PadCue>; Pad::COUNT],
    /// Set once a snapshot of this load showed the hot cues it was loaded with. Until then the
    /// deck's hot cues say nothing about the library's, and nothing is written.
    in_step: bool,
    /// Changes sent to the library and not answered yet; nothing more is sent until they are.
    writing: bool,
    /// After the library refused changes, when to offer them again.
    retry_at: Option<Instant>,
}

impl DeckSong {
    fn written_times(&self) -> [Option<Seconds>; Pad::COUNT] {
        self.written
            .each_ref()
            .map(|cue| cue.as_ref().map(|cue| cue.start))
    }
}

/// Hot cues that changed on a deck, for the library.
#[derive(Debug, Clone, PartialEq)]
pub struct HotCueChanges {
    pub deck: Deck,
    pub audio_print: AudioPrint,
    pub changes: Vec<(Pad, Option<PadCue>)>,
}

#[derive(Default)]
pub struct Session {
    decks: [Option<DeckSong>; 2],
    loads_made: u64,
    last: Option<Published>,
    hot_cues_kept: u64,
    hot_cues_not_kept: Option<String>,
}

impl Session {
    fn next_number(&mut self) -> LoadNumber {
        self.loads_made += 1;
        LoadNumber(self.loads_made)
    }

    /// Sends a library song to a deck's engine, and once the engine has room for it, takes it as
    /// the deck's song: gives the number its arrival will carry. Refused when the engine is too
    /// far behind, the deck keeping the song it had.
    pub fn load(
        &mut self,
        deck: Deck,
        song: Arc<Song>,
        facts: DeckSongFacts,
        to_engine: &SyncSender<ToEngine>,
    ) -> Result<LoadNumber, Error> {
        let number = LoadNumber(self.loads_made + 1);
        let loaded = LoadedSong {
            song: Arc::clone(&song),
            start: facts.start,
            hot_cues: facts
                .hot_cues
                .each_ref()
                .map(|cue| cue.as_ref().map(|cue| cue.start)),
            grid: facts.grid,
            resumed: None,
        };
        let command = ToEngine::Load {
            deck,
            song: loaded,
            number,
        };
        if to_engine.try_send(command).is_err() {
            return Err(Error::Msg("The decks are busy; try again.".to_owned()));
        }
        self.loads_made = number.0;
        self.decks[deck.index()] = Some(DeckSong {
            number,
            track_id: facts.track_id,
            audio_print: facts.audio_print,
            song,
            start: facts.start,
            grid: facts.grid,
            written: facts.hot_cues,
            in_step: false,
            writing: false,
            retry_at: None,
        });
        Ok(number)
    }

    /// Takes how the engine stands, and gives the hot cues that changed since the library last
    /// took them, for the library; answer each with `kept`. A deck whose changes are not
    /// answered yet, or were refused less than `RETRY_WRITE` before `now`, gives none.
    pub fn published(&mut self, published: &Published, now: Instant) -> Vec<HotCueChanges> {
        self.last = Some(*published);
        let mut writes = Vec::new();
        for deck in Deck::BOTH {
            let Some(on_deck) = self.decks[deck.index()].as_mut() else {
                continue;
            };
            if published.loads[deck.index()] != on_deck.number {
                continue;
            }
            let on_the_deck = published.snapshot.decks[deck.index()].hot_cues;
            let written = on_deck.written_times();
            let unchanged = |pad: usize| same_time(on_the_deck[pad], written[pad]);
            if !on_deck.in_step {
                on_deck.in_step = (0..Pad::COUNT).all(unchanged);
                continue;
            }
            let Some(audio_print) = on_deck.audio_print.clone() else {
                continue;
            };
            if on_deck.writing || on_deck.retry_at.is_some_and(|at| now < at) {
                continue;
            }
            let mut changes = Vec::new();
            for index in (0..Pad::COUNT).filter(|index| !unchanged(*index)) {
                let Some(pad) = u8::try_from(index).ok().and_then(Pad::new) else {
                    continue;
                };
                // A hot cue that moved keeps its name and colour.
                let cue = on_the_deck[index].map(|start| {
                    let had = on_deck.written[index].as_ref();
                    PadCue {
                        start,
                        name: had.map(|cue| cue.name.clone()).unwrap_or_default(),
                        color: had.map(|cue| cue.color.clone()).unwrap_or_default(),
                    }
                });
                changes.push((pad, cue));
            }
            if !changes.is_empty() {
                on_deck.writing = true;
                writes.push(HotCueChanges {
                    deck,
                    audio_print,
                    changes,
                });
            }
        }
        writes
    }

    /// The library's answer to changes `published` gave: taken, they are what the library has;
    /// refused, they are offered again `RETRY_WRITE` after `now`, and the page is told why.
    pub fn kept(&mut self, write: &HotCueChanges, answer: Result<(), Error>, now: Instant) {
        let on_deck = self.decks[write.deck.index()]
            .as_mut()
            .filter(|on_deck| on_deck.audio_print.as_ref() == Some(&write.audio_print));
        match answer {
            Ok(()) => {
                self.hot_cues_kept += 1;
                self.hot_cues_not_kept = None;
                if let Some(on_deck) = on_deck {
                    on_deck.writing = false;
                    on_deck.retry_at = None;
                    for (pad, cue) in &write.changes {
                        on_deck.written[pad.index()].clone_from(cue);
                    }
                }
            }
            Err(refused) => {
                log::warn!("hot cues set on a deck were not kept: {refused}");
                self.hot_cues_not_kept = Some(format!(
                    "Hot cues set on a deck are not saved: {refused}. Trying again."
                ));
                if let Some(on_deck) = on_deck {
                    on_deck.writing = false;
                    on_deck.retry_at = Some(now + RETRY_WRITE);
                }
            }
        }
    }

    /// The last snapshot the engine handed over.
    pub fn last_snapshot(&self) -> Option<Snapshot> {
        self.last.map(|published| published.snapshot)
    }

    pub fn tracks(&self) -> [Option<TrackId>; 2] {
        self.decks
            .each_ref()
            .map(|deck| deck.as_ref().map(|deck| deck.track_id))
    }

    pub fn state(
        &self,
        snapshot: &Snapshot,
        controller: Option<String>,
        output: Option<OutputInfo>,
    ) -> PerformState {
        PerformState {
            snapshot: *snapshot,
            tracks: self.tracks(),
            controller,
            output,
            hot_cues_kept: self.hot_cues_kept,
            hot_cues_not_kept: self.hot_cues_not_kept.clone(),
        }
    }

    /// What a new engine is sent to stand as the old one last did: the songs where they were,
    /// with their hot cues, cue points, loops and speeds, and every knob, fader and switch.
    /// `fresh` is how the new engine stands before it hears anything, so switches are only
    /// pressed where they differ.
    pub fn restore(&mut self, fresh: &Snapshot) -> Vec<ToEngine> {
        let Some(last) = self.last_snapshot() else {
            return self.reload_as_loaded();
        };
        let mut commands = Vec::new();
        for deck in Deck::BOTH {
            let then = last.decks[deck.index()];
            let before = fresh.decks[deck.index()];
            // The knobs and switches before the song, so SYNC finds no song to move and the
            // song comes back where it was, at the speed it played.
            let mut control = |control| commands.push(ToEngine::Control(control));
            control(Control::Tempo {
                deck,
                position: then.tempo,
            });
            control(Control::Trim {
                deck,
                position: then.trim,
            });
            for (band, position) in [
                (Band::Low, then.equaliser.low),
                (Band::Mid, then.equaliser.mid),
                (Band::High, then.equaliser.high),
            ] {
                control(Control::Equaliser {
                    deck,
                    band,
                    position,
                });
            }
            control(Control::ChannelFader {
                deck,
                position: then.fader,
            });
            control(Control::Filter {
                deck,
                position: then.filter,
            });
            if then.headphone_cue != before.headphone_cue {
                control(Control::HeadphoneCue { deck });
            }
            if then.key_lock != before.key_lock {
                control(Control::KeyLock { deck });
            }
            if then.sync != before.sync {
                control(Control::Sync { deck });
            }
            let number = self.next_number();
            let Some(on_deck) = self.decks[deck.index()].as_mut() else {
                continue;
            };
            on_deck.number = number;
            on_deck.in_step = false;
            commands.push(ToEngine::Load {
                deck,
                song: LoadedSong {
                    song: Arc::clone(&on_deck.song),
                    start: then.position,
                    hot_cues: then.hot_cues,
                    grid: on_deck.grid,
                    resumed: Some(Resumed {
                        cue_point: then.cue_point,
                        loop_region: then.loop_region,
                        speed: then.speed,
                    }),
                },
                number,
            });
            if then.playing {
                commands.push(ToEngine::Control(Control::Play { deck }));
            }
        }
        let mut control = |control| commands.push(ToEngine::Control(control));
        control(Control::Crossfader {
            position: last.crossfader,
        });
        control(Control::EffectDepth {
            position: last.effect.depth,
        });
        control(Control::EffectChannel {
            channel: last.effect.channel,
        });
        if last.effect.beats > 0.0 && fresh.effect.beats > 0.0 {
            #[allow(clippy::cast_possible_truncation)] // a handful of steps
            let steps = (last.effect.beats / fresh.effect.beats).log2().round() as i32;
            if steps != 0 {
                control(Control::EffectBeats { steps });
            }
        }
        if last.effect.on != fresh.effect.on {
            control(Control::EffectToggle);
        }
        commands
    }

    /// Before the engine said anything: the songs again as they were loaded.
    fn reload_as_loaded(&mut self) -> Vec<ToEngine> {
        let mut commands = Vec::new();
        for deck in Deck::BOTH {
            let number = self.next_number();
            if let Some(on_deck) = self.decks[deck.index()].as_mut() {
                on_deck.number = number;
                on_deck.in_step = false;
                commands.push(ToEngine::Load {
                    deck,
                    song: LoadedSong {
                        song: Arc::clone(&on_deck.song),
                        start: on_deck.start,
                        hot_cues: on_deck.written_times(),
                        grid: on_deck.grid,
                        resumed: None,
                    },
                    number,
                });
            }
        }
        commands
    }
}

#[cfg(test)]
#[allow(clippy::expect_used)] // test fixtures: panicking is the failure mode
mod tests;
