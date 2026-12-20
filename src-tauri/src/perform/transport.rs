//! One deck's song and where it is in it: PLAY/PAUSE, CUE and the tempo slider.
//!
//! CUE works as on a CDJ. On a stopped deck away from the cue point it puts the cue point
//! there. On a stopped deck at the cue point it plays for as long as it is held, then goes
//! back; pressing PLAY while holding it lets the song go on. On a playing deck it goes back to
//! the cue point and stops.

use std::sync::Arc;

use super::control::{Button, Position, Seconds};
use super::song::{Frame, FramePosition, SampleRate, Song};
use super::state::Speed;

/// How far the tempo slider's ends are from the song's own speed.
const TEMPO_RANGE: Speed = 0.08;

/// A stopped deck this close to its cue point counts as standing on it.
const ON_CUE_POINT: FramePosition = 1.0;

pub(super) struct Transport {
    song: Option<Arc<Song>>,
    position: FramePosition,
    cue_point: FramePosition,
    playing: bool,
    /// Playing only because CUE is held.
    held_by_cue: bool,
    slider: Position,
    speed: Speed,
}

impl Transport {
    pub(super) fn new() -> Self {
        Self {
            song: None,
            position: 0.0,
            cue_point: 0.0,
            playing: false,
            held_by_cue: false,
            slider: Position::CENTER,
            speed: 1.0,
        }
    }

    /// Puts a song on the deck, stopped at `start`, which is also its cue point. Gives back the
    /// song that was there, for the caller to let go of away from the sound card's thread.
    pub(super) fn load(&mut self, song: Arc<Song>, start: Seconds) -> Option<Arc<Song>> {
        let start = (start * f64::from(song.sample_rate())).clamp(0.0, song.length());
        self.position = start;
        self.cue_point = start;
        self.playing = false;
        self.held_by_cue = false;
        self.song.replace(song)
    }

    pub(super) fn play_pause(&mut self) {
        if self.song.is_none() {
            return;
        }
        if self.held_by_cue {
            self.held_by_cue = false;
        } else {
            self.playing = !self.playing;
        }
    }

    pub(super) fn cue(&mut self, button: Button) {
        if self.song.is_none() {
            return;
        }
        match button {
            Button::Pressed if self.playing => {
                self.position = self.cue_point;
                self.playing = false;
                self.held_by_cue = false;
            }
            Button::Pressed if (self.position - self.cue_point).abs() < ON_CUE_POINT => {
                self.playing = true;
                self.held_by_cue = true;
            }
            Button::Pressed => self.cue_point = self.position,
            Button::Released if self.held_by_cue => {
                self.position = self.cue_point;
                self.playing = false;
                self.held_by_cue = false;
            }
            Button::Released => {}
        }
    }

    pub(super) fn tempo(&mut self, slider: Position) {
        self.slider = slider;
        self.speed = 1.0 + (f64::from(slider.get()) * 2.0 - 1.0) * TEMPO_RANGE;
    }

    /// The sound of this moment, and one step on. A song that reaches its end stops there.
    pub(super) fn next_frame(&mut self, output_rate: SampleRate) -> Frame {
        let Some(song) = self.song.as_ref().filter(|_| self.playing) else {
            return [0.0; 2];
        };
        let frame = song.at(self.position);
        self.position += self.speed * f64::from(song.sample_rate()) / f64::from(output_rate);
        if self.position >= song.length() {
            self.position = song.length();
            self.playing = false;
            self.held_by_cue = false;
        }
        frame
    }

    pub(super) fn is_loaded(&self) -> bool {
        self.song.is_some()
    }

    pub(super) fn is_playing(&self) -> bool {
        self.playing
    }

    pub(super) fn tempo_slider(&self) -> Position {
        self.slider
    }

    pub(super) fn speed(&self) -> Speed {
        self.speed
    }

    fn seconds(&self, frames: FramePosition) -> Seconds {
        self.song
            .as_ref()
            .map_or(0.0, |song| frames / f64::from(song.sample_rate()))
    }

    pub(super) fn position(&self) -> Seconds {
        self.seconds(self.position)
    }

    pub(super) fn cue_point(&self) -> Seconds {
        self.seconds(self.cue_point)
    }

    pub(super) fn length(&self) -> Seconds {
        self.seconds(self.song.as_ref().map_or(0.0, |song| song.length()))
    }
}
