//! Key lock: a song played faster or slower at its own pitch.
//!
//! The sound is made of short grains read at the song's own speed, each faded in while the one
//! before fades out (overlap-add). Each grain starts where the deck is, so the song moves at
//! the tempo, but moved a little either way to where it sounds most like the grain before it
//! goes on (WSOLA, Verhelst and Roelands 1993), so the two do not cancel where they overlap.
//! The whole song is in memory, so a grain is read straight from it at any place.

use super::control::Seconds;
use super::song::{Frame, FramePosition, SampleRate, Song};
use super::state::Speed;

/// Half a grain: how often a new grain starts. 20 ms holds a period of anything above 50 Hz.
const HOP: Seconds = 0.02;
/// How far either way of the deck's place a grain may start to fit the one before.
const SEARCH: Seconds = 0.008;
/// The search first looks at every `COARSE`-th place and sample, then closer around the best.
const COARSE: usize = 4;

/// Song frames per output frame.
type FramesPerFrame = f64;

/// A stretch of the song read from `start`, `rate` song frames an output frame.
#[derive(Clone, Copy)]
struct Grain {
    start: FramePosition,
    rate: FramesPerFrame,
}

impl Grain {
    fn at(self, song: &Song, frame: usize) -> Frame {
        #[allow(clippy::cast_precision_loss)] // a grain is a few thousand frames
        let offset = frame as f64 * self.rate;
        song.at(self.start + offset)
    }
}

fn mono(frame: Frame) -> f32 {
    f32::midpoint(frame[0], frame[1])
}

#[derive(Clone, Copy, PartialEq)]
enum State {
    /// The song is read straight, pitch and all.
    Off,
    Stretching,
    /// Fading from the last grain to the song read straight, then off.
    Leaving,
}

pub(super) struct TimeStretch {
    hop: usize,
    search: usize,
    /// A rising half then a falling half, each the length of a hop; the two halves add up to 1
    /// at every frame.
    window: Vec<f32>,
    /// The fading grain read for the hop to come, to compare the candidates with.
    reference: Vec<f32>,
    previous: Grain,
    current: Grain,
    frame_in_hop: usize,
    state: State,
}

impl TimeStretch {
    pub(super) fn new(output_rate: SampleRate) -> Self {
        let frames = |seconds: Seconds| {
            #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // a few ms
            let frames = (seconds * f64::from(output_rate)).round().max(1.0) as usize;
            frames
        };
        let hop = frames(HOP);
        #[allow(clippy::cast_precision_loss)] // a few thousand frames
        let window = (0..2 * hop)
            .map(|n| {
                let angle = std::f64::consts::PI * n as f64 / hop as f64;
                #[allow(clippy::cast_possible_truncation)] // between 0 and 1
                let weight = (0.5 - 0.5 * angle.cos()) as f32;
                weight
            })
            .collect();
        let still = Grain {
            start: 0.0,
            rate: 0.0,
        };
        Self {
            hop,
            search: frames(SEARCH),
            window,
            reference: vec![0.0; hop],
            previous: still,
            current: still,
            frame_in_hop: 0,
            state: State::Off,
        }
    }

    /// Forgets the grains, for when the song is read some other way (stopped, scratched).
    pub(super) fn stop(&mut self) {
        self.state = State::Off;
    }

    /// The sound at `place` of a song moving `speed` times its own speed, `own_speed` song
    /// frames a frame. With `keep_pitch` the sound keeps the song's own pitch.
    pub(super) fn next(
        &mut self,
        song: &Song,
        place: FramePosition,
        speed: Speed,
        own_speed: FramesPerFrame,
        keep_pitch: bool,
    ) -> Frame {
        let straight = speed * own_speed;
        if self.state == State::Off {
            if !keep_pitch {
                return song.at(place);
            }
            // As if a grain read straight had just been faded in, so the first fade starts
            // from the sound as it was.
            #[allow(clippy::cast_precision_loss)]
            let hop = self.hop as f64;
            self.current = Grain {
                start: place - hop * straight,
                rate: straight,
            };
            self.frame_in_hop = self.hop;
            self.state = State::Stretching;
        }
        if self.frame_in_hop == self.hop {
            if self.state == State::Leaving {
                self.state = State::Off;
                return self.next(song, place, speed, own_speed, keep_pitch);
            }
            self.previous = self.current;
            self.current = if keep_pitch {
                Grain {
                    start: self.best_start(song, place, own_speed),
                    rate: own_speed,
                }
            } else {
                self.state = State::Leaving;
                Grain {
                    start: place,
                    rate: straight,
                }
            };
            self.frame_in_hop = 0;
        }
        let frame = self.frame_in_hop;
        let fading_out = self.previous.at(song, frame + self.hop);
        let fading_in = self.current.at(song, frame);
        let (out_weight, in_weight) = (self.window[frame + self.hop], self.window[frame]);
        self.frame_in_hop += 1;
        [
            fading_out[0] * out_weight + fading_in[0] * in_weight,
            fading_out[1] * out_weight + fading_in[1] * in_weight,
        ]
    }

    /// Where near `place` a grain read at the song's own speed sounds most like the previous
    /// grain goes on over the next hop.
    fn best_start(&mut self, song: &Song, place: FramePosition, own_speed: FramesPerFrame) -> f64 {
        for (frame, sample) in self.reference.iter_mut().enumerate() {
            *sample = mono(self.previous.at(song, frame + self.hop));
        }
        let start_at = |offset: isize| {
            #[allow(clippy::cast_precision_loss)] // a few hundred frames
            let offset = offset as f64;
            place + offset * own_speed
        };
        let likeness = |offset: isize, every: usize| {
            let candidate = Grain {
                start: start_at(offset),
                rate: own_speed,
            };
            let (mut together, mut energy) = (0.0_f64, 0.0_f64);
            for frame in (0..self.reference.len()).step_by(every) {
                let sample = f64::from(mono(candidate.at(song, frame)));
                together += f64::from(self.reference[frame]) * sample;
                energy += sample * sample;
            }
            together / (energy + 1e-9).sqrt()
        };
        let search = isize::try_from(self.search).unwrap_or(0);
        let coarse = isize::try_from(COARSE).unwrap_or(1);
        // The deck's own place wins a tie, so silence stays where it is.
        let mut best = (0, likeness(0, COARSE));
        for offset in (-search..=search).step_by(COARSE) {
            let score = likeness(offset, COARSE);
            if score > best.1 {
                best = (offset, score);
            }
        }
        let around = best.0;
        let mut best = (around, likeness(around, 2));
        for offset in (around - coarse + 1)..coarse + around {
            let score = likeness(offset, 2);
            if score > best.1 && offset.abs() <= search {
                best = (offset, score);
            }
        }
        start_at(best.0)
    }
}

#[cfg(test)]
mod tests {
    use std::f64::consts::TAU;

    use super::*;

    const RATE: SampleRate = 8000;

    fn sine(hertz: f64, seconds: u32) -> Song {
        let frames = (0..RATE * seconds)
            .map(|n| {
                #[allow(clippy::cast_possible_truncation)] // between −1 and 1
                let sample = (TAU * hertz * f64::from(n) / f64::from(RATE)).sin() as f32;
                [sample, sample]
            })
            .collect();
        Song::new(RATE, frames)
    }

    #[test]
    fn the_window_halves_add_up_to_one() {
        let stretch = TimeStretch::new(RATE);
        for frame in 0..stretch.hop {
            let sum = stretch.window[frame] + stretch.window[frame + stretch.hop];
            assert!((sum - 1.0).abs() < 1e-6, "{frame}: {sum}");
        }
    }

    #[test]
    fn without_key_lock_the_song_is_read_straight() {
        let song = sine(440.0, 1);
        let mut stretch = TimeStretch::new(RATE);
        for place in [0.0, 10.5, 1234.25] {
            assert_eq!(stretch.next(&song, place, 1.08, 1.0, false), song.at(place));
        }
    }

    /// The pitch and the peak level of a stretched 440 Hz sine at `speed`, after the first
    /// tenth of a second.
    fn stretched(speed: Speed) -> (f64, f32) {
        let song = sine(440.0, 3);
        let mut stretch = TimeStretch::new(RATE);
        let mut place = 0.0;
        let heard: Vec<f32> = (0..2 * RATE)
            .map(|_| {
                let frame = stretch.next(&song, place, speed, 1.0, true);
                place += speed;
                frame[0]
            })
            .skip(800)
            .collect();
        let crossings = heard
            .windows(2)
            .filter(|pair| (pair[0] < 0.0) != (pair[1] < 0.0))
            .count();
        #[allow(clippy::cast_precision_loss)]
        let pitch = crossings as f64 / 2.0 / (heard.len() as f64 / f64::from(RATE));
        let quietest_peak = heard
            .chunks(160)
            .map(|block| block.iter().map(|sample| sample.abs()).fold(0.0, f32::max))
            .fold(f32::MAX, f32::min);
        (pitch, quietest_peak)
    }

    #[test]
    fn a_sine_keeps_its_pitch_and_level_from_sixteen_percent_slower_to_faster() {
        for speed in [0.84, 0.92, 0.99, 1.01, 1.08, 1.16] {
            let (pitch, quietest_peak) = stretched(speed);
            assert!((pitch / 440.0 - 1.0).abs() < 0.01, "{speed}: {pitch} Hz");
            assert!(quietest_peak > 0.9, "{speed}: {quietest_peak}");
        }
    }

    #[test]
    fn turning_key_lock_off_fades_back_to_the_song_read_straight() {
        let song = sine(440.0, 2);
        let mut stretch = TimeStretch::new(RATE);
        let mut place = 0.0;
        for _ in 0..RATE / 2 {
            stretch.next(&song, place, 1.08, 1.0, true);
            place += 1.08;
        }
        for _ in 0..2 * stretch.hop {
            stretch.next(&song, place, 1.08, 1.0, false);
            place += 1.08;
        }
        assert_eq!(stretch.next(&song, place, 1.08, 1.0, false), song.at(place));
    }
}
