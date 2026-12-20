//! The echo: what goes in comes back a number of beats later, quieter each time.

use super::control::{Beats, EffectChannel, Position, Seconds};
use super::song::{Frame, SampleRate};
use super::state::{BeatsPerMinute, EffectSnapshot};

/// The lengths the echo steps through.
const LENGTHS: [Beats; 6] = [0.125, 0.25, 0.5, 1.0, 2.0, 4.0];
/// One beat, where the echo starts.
const FIRST_LENGTH: usize = 3;
/// The longest echo held: four beats at 40 BPM. A longer one is cut to it.
const LONGEST: Seconds = 6.0;
/// How much of each repeat goes round again with the depth knob at its right end.
const FEEDBACK_AT_FULL_DEPTH: f32 = 0.6;
/// How long a new length or the echo going on or off takes to be heard in full, so neither
/// clicks.
const GLIDE: Seconds = 0.05;

/// Frames of delay, with the part between two frames.
type DelayFrames = f64;

pub(super) struct Echo {
    rate: SampleRate,
    /// What went in, round and round: `write` is where the next frame goes.
    line: Vec<Frame>,
    write: usize,
    on: bool,
    depth: Position,
    length: usize,
    channel: EffectChannel,
    /// How much of what comes in goes into the echo, on the way to 1 when on and 0 when off.
    input: f32,
    delay: DelayFrames,
    wanted_delay: DelayFrames,
    /// Set when the echo goes on, so it starts at its length instead of gliding there.
    jump_to_wanted_delay: bool,
    glide: f64,
}

impl Echo {
    pub(super) fn new(rate: SampleRate) -> Self {
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // a few seconds
        let frames = (LONGEST * f64::from(rate)).ceil() as usize + 2;
        Self {
            rate,
            line: vec![[0.0; 2]; frames],
            write: 0,
            on: false,
            depth: Position::CENTER,
            length: FIRST_LENGTH,
            channel: EffectChannel::Master,
            input: 0.0,
            delay: 1.0,
            wanted_delay: 1.0,
            jump_to_wanted_delay: true,
            glide: 1.0 - (-1.0 / (GLIDE * f64::from(rate))).exp(),
        }
    }

    pub(super) fn toggle(&mut self) {
        self.on = !self.on;
        if self.on && self.input < 1e-3 {
            self.jump_to_wanted_delay = true;
        }
    }

    pub(super) fn set_depth(&mut self, depth: Position) {
        self.depth = depth;
    }

    pub(super) fn step_length(&mut self, steps: i32) {
        let moved = i64::try_from(self.length).unwrap_or(0) + i64::from(steps);
        let last = i64::try_from(LENGTHS.len() - 1).unwrap_or(0);
        self.length = usize::try_from(moved.clamp(0, last)).unwrap_or(FIRST_LENGTH);
    }

    pub(super) fn set_channel(&mut self, channel: EffectChannel) {
        self.channel = channel;
    }

    pub(super) fn channel(&self) -> EffectChannel {
        self.channel
    }

    /// The tempo the echo's beats are counted in.
    pub(super) fn set_tempo(&mut self, bpm: BeatsPerMinute) {
        let longest = DelayFrames::from(u32::try_from(self.line.len() - 2).unwrap_or(1));
        let seconds = LENGTHS[self.length] * 60.0 / bpm;
        self.wanted_delay = (seconds * f64::from(self.rate)).clamp(1.0, longest);
        if self.jump_to_wanted_delay {
            self.delay = self.wanted_delay;
            self.jump_to_wanted_delay = false;
        }
    }

    pub(super) fn snapshot(&self) -> EffectSnapshot {
        EffectSnapshot {
            on: self.on,
            depth: self.depth,
            beats: LENGTHS[self.length],
            channel: self.channel,
        }
    }

    fn delayed(&self) -> Frame {
        #[allow(clippy::cast_precision_loss)] // the line is a few seconds long
        let length = self.line.len() as DelayFrames;
        #[allow(clippy::cast_precision_loss)]
        let read = (self.write as DelayFrames - self.delay).rem_euclid(length);
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // in the line
        let before = read.floor() as usize % self.line.len();
        let after = (before + 1) % self.line.len();
        #[allow(clippy::cast_possible_truncation)] // a fraction between 0 and 1
        let part = (read - read.floor()) as f32;
        let (a, b) = (self.line[before], self.line[after]);
        [a[0] + (b[0] - a[0]) * part, a[1] + (b[1] - a[1]) * part]
    }

    /// The sound with its echo. The echo of what came in before it was turned off rings on.
    pub(super) fn process(&mut self, frame: Frame) -> Frame {
        #[allow(clippy::cast_possible_truncation)] // a fraction between 0 and 1
        let glide = self.glide as f32;
        self.input += (f32::from(u8::from(self.on)) - self.input) * glide;
        self.delay += (self.wanted_delay - self.delay) * self.glide;
        let delayed = self.delayed();
        let depth = self.depth.get();
        let feedback = FEEDBACK_AT_FULL_DEPTH * depth;
        self.line[self.write] = [
            frame[0] * self.input + delayed[0] * feedback,
            frame[1] * self.input + delayed[1] * feedback,
        ];
        self.write = (self.write + 1) % self.line.len();
        [frame[0] + delayed[0] * depth, frame[1] + delayed[1] * depth]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: SampleRate = 1000;

    #[test]
    fn the_length_steps_between_an_eighth_and_four_beats() {
        let cases = [
            (0, 1.0),
            (1, 2.0),
            (2, 4.0),
            (9, 4.0),
            (-1, 0.5),
            (-3, 0.125),
            (-30, 0.125),
        ];
        for (steps, beats) in cases {
            let mut echo = Echo::new(RATE);
            echo.step_length(steps);
            assert!((echo.snapshot().beats - beats).abs() < 1e-9, "{steps}");
        }
    }

    /// The frames after a click of 1 at frame 0, with the echo on at `depth`.
    fn after_a_click(beats_step: i32, bpm: BeatsPerMinute, depth: f32) -> Vec<f32> {
        let mut echo = Echo::new(RATE);
        echo.set_depth(Position::new(depth));
        echo.step_length(beats_step);
        echo.toggle();
        // The input glides in; give it time before the click.
        for _ in 0..RATE {
            echo.set_tempo(bpm);
            echo.process([0.0; 2]);
        }
        (0..3 * RATE)
            .map(|n| echo.process([f32::from(u8::from(n == 0)); 2])[0])
            .collect()
    }

    #[test]
    fn a_click_comes_back_a_beat_later_and_again_quieter() {
        // (step from one beat, tempo, frames between repeats)
        let cases = [
            (0, 120.0, 500),
            (-1, 120.0, 250),
            (0, 100.0, 600),
            (1, 150.0, 800),
        ];
        for (step, bpm, every) in cases {
            let heard = after_a_click(step, bpm, 1.0);
            assert!(
                (heard[every] - 1.0).abs() < 1e-3,
                "{bpm} {step}: {}",
                heard[every]
            );
            assert!(
                (heard[2 * every] - FEEDBACK_AT_FULL_DEPTH).abs() < 1e-3,
                "{bpm} {step}: {}",
                heard[2 * every]
            );
            let elsewhere = heard
                .iter()
                .enumerate()
                .filter(|(n, _)| *n != 0 && n % every != 0)
                .map(|(_, sample)| sample.abs())
                .fold(0.0, f32::max);
            assert!(elsewhere < 1e-3, "{bpm} {step}: {elsewhere}");
        }
    }

    #[test]
    fn no_depth_is_no_echo() {
        let heard = after_a_click(0, 120.0, 0.0);
        assert!(heard[1..].iter().all(|sample| sample.abs() < 1e-6));
    }

    #[test]
    fn turned_off_it_lets_what_it_holds_ring_out_and_takes_nothing_new() {
        let mut echo = Echo::new(RATE);
        echo.set_depth(Position::MAX);
        echo.toggle();
        echo.set_tempo(120.0);
        echo.process([1.0; 2]);
        echo.toggle();
        let heard: Vec<f32> = (1..2000).map(|_| echo.process([0.0; 2])[0]).collect();
        assert!(heard.iter().any(|sample| *sample > 0.0));

        let mut echo = Echo::new(RATE);
        echo.set_depth(Position::MAX);
        echo.set_tempo(120.0);
        let heard: Vec<f32> = (0..2000)
            .map(|n| echo.process([f32::from(u8::from(n == 0)); 2])[0])
            .collect();
        assert!(heard[1..].iter().all(|sample| sample.abs() < 1e-6));
    }
}
