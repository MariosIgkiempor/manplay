//! What a person does on a controller or on the performance page, said one way for both.
//!
//! The page sends a `Control` as JSON (`{"kind": "play", "deck": "one"}`); a controller's
//! mapping makes the same values from MIDI.

use serde::{Deserialize, Serialize};

pub type Seconds = f64;
/// A length or a distance in a song counted in beats of its grid; a part of a beat for short
/// loops.
pub type Beats = f64;

/// One of the two players.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Deck {
    One,
    Two,
}

impl Deck {
    pub const BOTH: [Deck; 2] = [Deck::One, Deck::Two];

    pub fn index(self) -> usize {
        match self {
            Deck::One => 0,
            Deck::Two => 1,
        }
    }

    pub fn other(self) -> Deck {
        match self {
            Deck::One => Deck::Two,
            Deck::Two => Deck::One,
        }
    }
}

/// A band of a channel's equaliser.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Band {
    Low,
    Mid,
    High,
}

/// Where a knob, fader or slider stands: 0 at its left or bottom end, 1 at its right or top.
#[derive(Debug, Clone, Copy, PartialEq, PartialOrd, Serialize, Deserialize)]
#[serde(from = "f32", into = "f32")]
pub struct Position(f32);

impl Position {
    pub const MIN: Position = Position(0.0);
    pub const CENTER: Position = Position(0.5);
    pub const MAX: Position = Position(1.0);

    /// A value outside 0 to 1 becomes the nearer end; one that is no number becomes 0, the
    /// quiet end of every control.
    pub fn new(value: f32) -> Self {
        if value.is_nan() {
            Self::MIN
        } else {
            Self(value.clamp(0.0, 1.0))
        }
    }

    pub fn get(self) -> f32 {
        self.0
    }
}

impl From<f32> for Position {
    fn from(value: f32) -> Self {
        Self::new(value)
    }
}

impl From<Position> for f32 {
    fn from(position: Position) -> Self {
        position.0
    }
}

/// The two halves of pressing a button.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Button {
    Pressed,
    Released,
}

/// One of a deck's eight performance pads, counted from 0.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "u8", into = "u8")]
pub struct Pad(u8);

impl Pad {
    pub const COUNT: usize = 8;

    pub fn new(number: u8) -> Option<Self> {
        (usize::from(number) < Self::COUNT).then_some(Self(number))
    }

    pub fn index(self) -> usize {
        usize::from(self.0)
    }
}

impl TryFrom<u8> for Pad {
    type Error = String;

    fn try_from(number: u8) -> Result<Self, Self::Error> {
        Self::new(number).ok_or_else(|| format!("a deck has pads 0 to 7, not {number}"))
    }
}

impl From<Pad> for u8 {
    fn from(pad: Pad) -> Self {
        pad.0
    }
}

/// The part of a jog wheel a hand is on: the top moves the song like a record, the side nudges
/// it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum JogSurface {
    Top,
    Side,
}

/// What the effect is heard on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EffectChannel {
    One,
    Two,
    Master,
}

/// One thing done to the decks or the mixer.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Control {
    /// PLAY/PAUSE pressed: starts a stopped deck, stops a playing one.
    Play {
        deck: Deck,
    },
    Cue {
        deck: Deck,
        button: Button,
    },
    /// The tempo slider: the centre is the song's own speed, 1 the fastest.
    Tempo {
        deck: Deck,
        position: Position,
    },
    Trim {
        deck: Deck,
        position: Position,
    },
    Equaliser {
        deck: Deck,
        band: Band,
        position: Position,
    },
    ChannelFader {
        deck: Deck,
        position: Position,
    },
    /// 0 is deck one alone, 1 deck two alone.
    Crossfader {
        position: Position,
    },
    /// One knob for two filters: left of the centre takes the treble away, right of it the
    /// bass; the centre is no filter.
    Filter {
        deck: Deck,
        position: Position,
    },
    /// The headphone CUE button of a channel pressed: the deck joins or leaves the headphones.
    HeadphoneCue {
        deck: Deck,
    },
    /// A hand on or off the top of the jog wheel.
    JogTouch {
        deck: Deck,
        button: Button,
    },
    /// The jog wheel turned by `ticks` of `JOG_TICKS_PER_TURN`, forwards when positive.
    JogTurn {
        deck: Deck,
        surface: JogSurface,
        ticks: i32,
    },
    /// Goes straight to a place in the song (a press on the page's waveform).
    Seek {
        deck: Deck,
        position: Seconds,
    },
    /// A hot cue pad: an empty one takes the place the song is at, a set one goes to its place
    /// (and plays while held, as CUE does, on a stopped deck).
    HotCue {
        deck: Deck,
        pad: Pad,
        button: Button,
    },
    ClearHotCue {
        deck: Deck,
        pad: Pad,
    },
    LoopIn {
        deck: Deck,
    },
    LoopOut {
        deck: Deck,
    },
    /// Leaves the loop the deck is in, or goes back into the last one.
    LoopToggle {
        deck: Deck,
    },
    /// A loop of this many beats from where the song is.
    BeatLoop {
        deck: Deck,
        beats: Beats,
    },
    LoopHalve {
        deck: Deck,
    },
    LoopDouble {
        deck: Deck,
    },
    /// Jumps this many beats, backwards when negative.
    BeatJump {
        deck: Deck,
        beats: Beats,
    },
    /// SYNC pressed: the deck takes the other deck's tempo and beat, or stops following it.
    Sync {
        deck: Deck,
    },
    /// Key lock on or off: with it the tempo slider leaves the pitch alone.
    KeyLock {
        deck: Deck,
    },
    /// The echo on or off.
    EffectToggle,
    EffectDepth {
        position: Position,
    },
    /// The echo's length, one step longer per positive step: ⅛, ¼, ½, 1, 2, 4 beats.
    EffectBeats {
        steps: i32,
    },
    EffectChannel {
        channel: EffectChannel,
    },
}

/// Ticks a DDJ-400's jog wheel sends in one turn; other controllers' mappings scale to it.
pub const JOG_TICKS_PER_TURN: i32 = 720;

/// What the browse knob and the LOAD buttons do. The page owns the list they move in, so these
/// go to the page and not to the engine.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Browse {
    /// The knob turned, down the list when positive; `fast` with SHIFT held, a screenful a step.
    Turn { steps: i32, fast: bool },
    /// The knob pressed: between the sidebar's lists and the songs of the open one.
    Press,
    /// LOAD pressed: the highlighted song goes on this deck.
    Load { deck: Deck },
}

/// What a controller's mapping makes of a MIDI message.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Action {
    Control(Control),
    Browse(Browse),
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use super::*;

    #[test]
    fn a_position_stays_between_its_ends() {
        let cases: [(f32, f32); 8] = [
            (0.0, 0.0),
            (0.5, 0.5),
            (1.0, 1.0),
            (-0.1, 0.0),
            (1.1, 1.0),
            (f32::NEG_INFINITY, 0.0),
            (f32::INFINITY, 1.0),
            (f32::NAN, 0.0),
        ];
        for (given, kept) in cases {
            assert_eq!(
                Position::new(given).get().to_bits(),
                kept.to_bits(),
                "{given}"
            );
        }
    }

    #[test]
    fn a_control_from_the_page_is_read_or_refused() {
        let read = [
            (
                r#"{"kind":"play","deck":"one"}"#,
                Control::Play { deck: Deck::One },
            ),
            (
                r#"{"kind":"equaliser","deck":"two","band":"low","position":2.0}"#,
                Control::Equaliser {
                    deck: Deck::Two,
                    band: Band::Low,
                    position: Position::MAX,
                },
            ),
            (
                r#"{"kind":"jogTurn","deck":"one","surface":"top","ticks":-3}"#,
                Control::JogTurn {
                    deck: Deck::One,
                    surface: JogSurface::Top,
                    ticks: -3,
                },
            ),
            (r#"{"kind":"effectToggle"}"#, Control::EffectToggle),
        ];
        for (json, control) in read {
            assert_eq!(
                serde_json::from_str::<Control>(json).ok(),
                Some(control),
                "{json}"
            );
        }
        let refused = [
            r#"{"kind":"play"}"#,
            r#"{"kind":"play","deck":"three"}"#,
            r#"{"kind":"hotCue","deck":"one","pad":8,"button":"pressed"}"#,
            r#"{"kind":"fly","deck":"one"}"#,
        ];
        for json in refused {
            assert!(serde_json::from_str::<Control>(json).is_err(), "{json}");
        }
    }

    /// One of every control and browse message, read by the page's schema tests too
    /// (`src/lib/perform-api.test.ts`), so the two sides cannot drift apart unseen.
    #[test]
    fn every_message_in_the_shared_file_is_read() {
        #[derive(Deserialize)]
        struct Wire {
            controls: Vec<Control>,
            browse: Vec<serde_json::Value>,
        }
        let wire: Wire = serde_json::from_str(include_str!("wire.json")).expect("reads");
        let mut kinds: Vec<_> = wire.controls.iter().map(std::mem::discriminant).collect();
        kinds.dedup();
        assert_eq!(kinds.len(), 27, "one of each kind of control");
        for sent in wire.browse {
            let browse: Browse = serde_json::from_value(sent.clone()).expect("reads");
            assert_eq!(serde_json::to_value(browse).ok(), Some(sent));
        }
    }
}
