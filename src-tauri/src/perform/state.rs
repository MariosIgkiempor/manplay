//! How the decks and the mixer stand, as the engine tells the page and the controller's lights
//! about thirty times a second. Small and without pointers, so the sound card's thread can
//! hand one over without waiting.

use serde::Serialize;

use super::control::{Beats, EffectChannel, Pad, Position, Seconds};

/// How fast a song plays, 1 being its own speed.
pub type Speed = f64;
/// The loudest sample of the last moment: 1 is as loud as a file can be, more is clipping.
pub type Level = f32;
pub type BeatsPerMinute = f64;

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[cfg_attr(test, derive(serde::Deserialize))]
#[serde(rename_all = "camelCase")]
pub struct LoopSnapshot {
    pub start: Seconds,
    pub end: Seconds,
    /// Whether the song goes round it now; a loop that was left is kept to go back into.
    pub active: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[cfg_attr(test, derive(serde::Deserialize))]
#[serde(rename_all = "camelCase")]
pub struct EqualiserSnapshot {
    pub low: Position,
    pub mid: Position,
    pub high: Position,
}

#[allow(clippy::struct_excessive_bools)] // one per light on the deck, each on or off by itself
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[cfg_attr(test, derive(serde::Deserialize))]
#[serde(rename_all = "camelCase")]
pub struct DeckSnapshot {
    pub loaded: bool,
    pub playing: bool,
    pub position: Seconds,
    pub length: Seconds,
    pub cue_point: Seconds,
    /// The speed the tempo slider and SYNC ask for; not the hand on the jog wheel.
    pub speed: Speed,
    /// How fast the song moves now, by itself, under a hand or with a nudge: 0 while it stands
    /// still, below 0 backwards.
    pub moving: Speed,
    /// A hand on the jog wheel moves the song, or it is still coming back from one.
    pub scratching: bool,
    pub tempo: Position,
    /// The song's tempo at that speed; none for a song without a beat grid.
    pub bpm: Option<BeatsPerMinute>,
    pub hot_cues: [Option<Seconds>; Pad::COUNT],
    pub loop_region: Option<LoopSnapshot>,
    pub sync: bool,
    pub key_lock: bool,
    pub headphone_cue: bool,
    /// The channel's level before its fader.
    pub level: Level,
    pub trim: Position,
    pub fader: Position,
    pub filter: Position,
    pub equaliser: EqualiserSnapshot,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[cfg_attr(test, derive(serde::Deserialize))]
#[serde(rename_all = "camelCase")]
pub struct EffectSnapshot {
    pub on: bool,
    pub depth: Position,
    pub beats: Beats,
    pub channel: EffectChannel,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[cfg_attr(test, derive(serde::Deserialize))]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub decks: [DeckSnapshot; 2],
    pub crossfader: Position,
    /// The master's left and right level.
    pub master_level: [Level; 2],
    pub effect: EffectSnapshot,
}
