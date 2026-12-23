//! One deck's song and where it is in it: PLAY/PAUSE, CUE, the tempo slider, hot cues, loops,
//! beat jumps, the jog wheel and key lock.
//!
//! CUE works as on a CDJ. On a stopped deck away from the cue point it puts the cue point
//! there. On a stopped deck at the cue point it plays for as long as it is held, then goes
//! back; pressing PLAY while holding it lets the song go on. On a playing deck it goes back to
//! the cue point and stops. A set hot cue held on a stopped deck plays from its place the same
//! way; on a playing deck it jumps there and the song plays on.

use std::sync::Arc;

use super::control::{Beats, Button, JogSurface, Pad, Position, Seconds};
use super::engine::{BeatGrid, LoadedSong};
use super::jog::{JogRates, Scratch};
use super::song::{Frame, FramePosition, SampleRate, Song};
use super::state::{BeatsPerMinute, LoopSnapshot, Speed};
use super::stretch::TimeStretch;

/// How far the tempo slider's ends are from the song's own speed.
const TEMPO_RANGE: Speed = 0.08;

/// A stopped deck this close to its cue point counts as standing on it.
const ON_CUE_POINT: FramePosition = 1.0;

/// Beats are counted at this tempo in a song without a beat grid.
pub(super) const TEMPO_WITHOUT_GRID: BeatsPerMinute = 120.0;

/// Halving stops at a loop this short.
const SHORTEST_LOOP: Seconds = 0.01;

/// What is held down that plays a stopped deck, and goes back when let go.
#[derive(Clone, Copy, PartialEq)]
enum Held {
    Cue,
    HotCue(Pad),
}

/// A part of the song gone round and round while `active`.
#[derive(Clone, Copy)]
struct Loop {
    start: FramePosition,
    end: FramePosition,
    active: bool,
}

impl Loop {
    fn length(self) -> FramePosition {
        self.end - self.start
    }

    fn contains(self, place: FramePosition) -> bool {
        (self.start..self.end).contains(&place)
    }

    /// The place inside the loop as far from its start, counted round it, as `place` is.
    fn wrap(self, place: FramePosition) -> FramePosition {
        self.start + (place - self.start).rem_euclid(self.length())
    }
}

/// What moves the song.
enum Motion {
    /// The deck itself, at its speed and `bend` more from a nudge.
    Rolling { bend: Speed },
    /// A hand on the jog wheel, or the song coming back after one.
    Scratching(Scratch),
}

pub(super) struct Transport {
    output_rate: SampleRate,
    song: Option<Arc<Song>>,
    grid: Option<BeatGrid>,
    jog: JogRates,
    position: FramePosition,
    cue_point: FramePosition,
    playing: bool,
    held: Option<Held>,
    hot_cues: [Option<FramePosition>; Pad::COUNT],
    looping: Option<Loop>,
    /// LOOP IN pressed, waiting for LOOP OUT.
    loop_in: Option<FramePosition>,
    slider: Position,
    speed: Speed,
    key_lock: bool,
    motion: Motion,
    stretch: TimeStretch,
}

impl Transport {
    pub(super) fn new(output_rate: SampleRate) -> Self {
        Self {
            output_rate,
            song: None,
            grid: None,
            jog: JogRates::new(output_rate, output_rate),
            position: 0.0,
            cue_point: 0.0,
            playing: false,
            held: None,
            hot_cues: [None; Pad::COUNT],
            looping: None,
            loop_in: None,
            slider: Position::CENTER,
            speed: 1.0,
            key_lock: false,
            motion: Motion::Rolling { bend: 0.0 },
            stretch: TimeStretch::new(output_rate),
        }
    }

    /// Puts a song on the deck, stopped at its start, which is also its cue point, with its hot
    /// cues and beat grid; a song moved from another engine keeps its cue point, loop and speed
    /// there. The tempo slider and key lock stay as they are. Gives back the song
    /// that was there, for the caller to let go of away from the sound card's thread.
    pub(super) fn load(&mut self, loaded: LoadedSong) -> Option<Arc<Song>> {
        let song = loaded.song;
        let rate = f64::from(song.sample_rate());
        let length = song.length();
        let place = |seconds: Seconds| (seconds * rate).clamp(0.0, length);
        let start = if loaded.start.is_finite() {
            place(loaded.start)
        } else {
            0.0
        };
        self.position = start;
        self.cue_point = start;
        self.hot_cues = loaded
            .hot_cues
            .map(|cue| cue.filter(|seconds| seconds.is_finite()).map(place));
        self.grid = loaded
            .grid
            .filter(|grid| grid.bpm.is_finite() && grid.bpm > 0.0 && grid.first_beat.is_finite());
        self.jog = JogRates::new(self.output_rate, song.sample_rate());
        self.playing = false;
        self.held = None;
        self.looping = None;
        self.loop_in = None;
        if let Some(resumed) = loaded.resumed {
            if resumed.cue_point.is_finite() {
                self.cue_point = place(resumed.cue_point);
            }
            self.looping = resumed
                .loop_region
                .filter(|region| region.start.is_finite() && region.end.is_finite())
                .map(|region| Loop {
                    start: place(region.start),
                    end: place(region.end),
                    active: region.active,
                })
                .filter(|looping| looping.length() >= 1.0);
            self.set_speed(resumed.speed);
        }
        self.motion = Motion::Rolling { bend: 0.0 };
        self.stretch.stop();
        self.song.replace(song)
    }

    fn length_frames(&self) -> FramePosition {
        self.song.as_ref().map_or(0.0, |song| song.length())
    }

    fn song_rate(&self) -> f64 {
        self.song
            .as_ref()
            .map_or(1.0, |song| f64::from(song.sample_rate()))
    }

    /// Goes to `place`, leaving a loop it lands outside of; a hand on the jog wheel holds the
    /// song at its new place.
    fn jump_to(&mut self, place: FramePosition) {
        let place = place.clamp(0.0, self.length_frames());
        if let Some(looping) = &mut self.looping
            && looping.active
            && !looping.contains(place)
        {
            looping.active = false;
        }
        self.position = place;
        self.motion = match &self.motion {
            Motion::Scratching(scratch) if scratch.is_held() => {
                Motion::Scratching(Scratch::touch(place, 0.0, &self.jog))
            }
            _ => Motion::Rolling { bend: 0.0 },
        };
    }

    pub(super) fn play_pause(&mut self) {
        if self.song.is_none() {
            return;
        }
        if self.held.is_some() {
            self.held = None;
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
                self.jump_to(self.cue_point);
                self.playing = false;
                self.held = None;
            }
            Button::Pressed if (self.position - self.cue_point).abs() < ON_CUE_POINT => {
                self.playing = true;
                self.held = Some(Held::Cue);
            }
            Button::Pressed => self.cue_point = self.position,
            Button::Released if self.held == Some(Held::Cue) => {
                self.jump_to(self.cue_point);
                self.playing = false;
                self.held = None;
            }
            Button::Released => {}
        }
    }

    pub(super) fn hot_cue(&mut self, pad: Pad, button: Button) {
        if self.song.is_none() {
            return;
        }
        let place = self.hot_cues[pad.index()];
        match (button, place) {
            (Button::Pressed, None) => self.hot_cues[pad.index()] = Some(self.position),
            (Button::Pressed, Some(place)) => {
                self.jump_to(place);
                if !self.playing {
                    self.playing = true;
                    self.held = Some(Held::HotCue(pad));
                }
            }
            (Button::Released, place) if self.held == Some(Held::HotCue(pad)) => {
                if let Some(place) = place {
                    self.jump_to(place);
                }
                self.playing = false;
                self.held = None;
            }
            (Button::Released, _) => {}
        }
    }

    pub(super) fn clear_hot_cue(&mut self, pad: Pad) {
        self.hot_cues[pad.index()] = None;
    }

    pub(super) fn tempo(&mut self, slider: Position) {
        self.slider = slider;
        self.speed = 1.0 + (f64::from(slider.get()) * 2.0 - 1.0) * TEMPO_RANGE;
    }

    /// A speed SYNC asks for, leaving the slider where it is.
    pub(super) fn set_speed(&mut self, speed: Speed) {
        if speed.is_finite() && speed > 0.0 {
            self.speed = speed;
        }
    }

    pub(super) fn seek(&mut self, seconds: Seconds) {
        if self.song.is_some() && seconds.is_finite() {
            self.jump_to(seconds * self.song_rate());
        }
    }

    pub(super) fn toggle_key_lock(&mut self) {
        self.key_lock = !self.key_lock;
    }

    /// Frames of the song in a beat of its grid, or of 120 BPM without one.
    fn beat_frames(&self) -> FramePosition {
        let bpm = self.grid.map_or(TEMPO_WITHOUT_GRID, |grid| grid.bpm);
        60.0 / bpm * self.song_rate()
    }

    pub(super) fn loop_in(&mut self) {
        if self.song.is_some() {
            self.loop_in = Some(self.position);
        }
    }

    /// Closes the loop from LOOP IN to here and goes back to its start.
    pub(super) fn loop_out(&mut self) {
        let Some(start) = self.loop_in else {
            return;
        };
        if self.position - start < 1.0 {
            return;
        }
        self.looping = Some(Loop {
            start,
            end: self.position,
            active: true,
        });
        self.loop_in = None;
        self.jump_to(start);
    }

    /// Leaves the loop, or goes back to the start of the last one and into it again.
    pub(super) fn loop_toggle(&mut self) {
        match self.looping {
            Some(Loop { active: true, .. }) => {
                if let Some(looping) = &mut self.looping {
                    looping.active = false;
                }
            }
            Some(Loop { start, .. }) => {
                self.jump_to(start);
                if let Some(looping) = &mut self.looping {
                    looping.active = true;
                }
            }
            None => {}
        }
    }

    pub(super) fn beat_loop(&mut self, beats: Beats) {
        if self.song.is_none() || !beats.is_finite() || beats <= 0.0 {
            return;
        }
        let end = (self.position + beats * self.beat_frames()).min(self.length_frames());
        if end - self.position < 1.0 {
            return;
        }
        self.looping = Some(Loop {
            start: self.position,
            end,
            active: true,
        });
        self.loop_in = None;
    }

    /// Makes the loop `factor` times as long from its start, keeping the song inside it.
    pub(super) fn resize_loop(&mut self, factor: f64) {
        let Some(looping) = self.looping else {
            return;
        };
        let length = looping.length() * factor;
        if length < SHORTEST_LOOP * self.song_rate() {
            return;
        }
        let resized = Loop {
            end: (looping.start + length).min(self.length_frames()),
            ..looping
        };
        if resized.length() < 1.0 {
            return;
        }
        self.looping = Some(resized);
        if resized.active && !resized.contains(self.position) && self.position >= resized.start {
            self.position = resized.wrap(self.position);
        }
    }

    /// Jumps `beats` of the grid; inside a loop it goes round the loop instead of leaving it.
    pub(super) fn beat_jump(&mut self, beats: Beats) {
        if self.song.is_none() || !beats.is_finite() {
            return;
        }
        let place = self.position + beats * self.beat_frames();
        match self.looping {
            Some(looping) if looping.active => self.jump_to(looping.wrap(place)),
            _ => self.jump_to(place),
        }
    }

    pub(super) fn jog_touch(&mut self, button: Button) {
        if self.song.is_none() {
            return;
        }
        let rolling_at = if self.playing { self.speed } else { 0.0 };
        match (&mut self.motion, button) {
            (Motion::Rolling { bend }, Button::Pressed) => {
                let moving = if self.playing {
                    self.speed + *bend
                } else {
                    0.0
                };
                self.stretch.stop();
                self.motion = Motion::Scratching(Scratch::touch(self.position, moving, &self.jog));
            }
            (Motion::Scratching(scratch), Button::Pressed) => scratch.touch_again(self.position),
            (Motion::Scratching(scratch), Button::Released) => {
                scratch.release(rolling_at, &self.jog);
            }
            (Motion::Rolling { .. }, Button::Released) => {}
        }
    }

    pub(super) fn jog_turn(&mut self, surface: JogSurface, ticks: i32) {
        if self.song.is_none() {
            return;
        }
        match &mut self.motion {
            Motion::Scratching(scratch) if surface == JogSurface::Top => {
                scratch.turn(ticks, &self.jog);
            }
            Motion::Scratching(_) => {}
            Motion::Rolling { bend } if self.playing => *bend = self.jog.bent(*bend, ticks),
            Motion::Rolling { .. } => {
                let place = self.position + self.jog.stopped_nudge(ticks);
                self.position = place.clamp(0.0, self.length_frames());
            }
        }
    }

    /// The sound of this moment, and one step on. A song that reaches its end stops there.
    pub(super) fn next_frame(&mut self) -> Frame {
        let Some(song) = &self.song else {
            return [0.0; 2];
        };
        if let Motion::Scratching(scratch) = &mut self.motion {
            if let Some(next) = scratch.next(self.position, song.length(), &self.jog) {
                let frame = song.at(self.position);
                self.position = next.place;
                return [frame[0] * next.loudness, frame[1] * next.loudness];
            }
            self.motion = Motion::Rolling { bend: 0.0 };
        }
        let Motion::Rolling { bend } = &mut self.motion else {
            return [0.0; 2];
        };
        if !self.playing {
            self.stretch.stop();
            return [0.0; 2];
        }
        let speed = self.speed + *bend;
        let keep_pitch = self.key_lock && (speed - 1.0).abs() > f64::EPSILON;
        let own_speed = self.jog.own_speed();
        let frame = self
            .stretch
            .next(song, self.position, speed, own_speed, keep_pitch);
        let before = self.position;
        self.position += speed * own_speed;
        *bend = self.jog.faded(*bend);
        if let Some(looping) = self.looping
            && looping.active
            && before < looping.end
            && self.position >= looping.end
        {
            self.position = looping.wrap(self.position);
        }
        if self.position >= song.length() {
            self.position = song.length();
            self.playing = false;
            self.held = None;
        }
        self.position = self.position.max(0.0);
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

    /// How fast the song moves now, whatever moves it.
    pub(super) fn moving(&self) -> Speed {
        match &self.motion {
            Motion::Scratching(scratch) => scratch.speed(&self.jog),
            Motion::Rolling { bend } if self.playing => self.speed + *bend,
            Motion::Rolling { .. } => 0.0,
        }
    }

    pub(super) fn is_scratching(&self) -> bool {
        matches!(self.motion, Motion::Scratching(_))
    }

    pub(super) fn key_lock(&self) -> bool {
        self.key_lock
    }

    pub(super) fn grid(&self) -> Option<BeatGrid> {
        self.grid
    }

    /// The song's tempo at the deck's speed; none without a beat grid.
    pub(super) fn bpm(&self) -> Option<BeatsPerMinute> {
        self.grid.map(|grid| grid.bpm * self.speed)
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
        self.seconds(self.length_frames())
    }

    pub(super) fn hot_cues(&self) -> [Option<Seconds>; Pad::COUNT] {
        self.hot_cues
            .map(|cue| cue.map(|frames| self.seconds(frames)))
    }

    pub(super) fn loop_region(&self) -> Option<LoopSnapshot> {
        self.looping.map(|looping| LoopSnapshot {
            start: self.seconds(looping.start),
            end: self.seconds(looping.end),
            active: looping.active,
        })
    }
}
