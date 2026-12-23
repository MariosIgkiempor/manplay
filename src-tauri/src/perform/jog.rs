//! The jog wheel. A hand on its top holds the song like a record: it moves with the hand,
//! forwards and backwards, and when the hand lets go the song comes back up to speed. The side,
//! or the top turned without a hand resting on it, nudges: it bends the speed of a playing song
//! for a moment, and moves a stopped one slowly.

use super::control::{JOG_TICKS_PER_TURN, Seconds};
use super::song::{FramePosition, SampleRate};
use super::state::Speed;

/// One turn of a record at 33⅓ turns a minute.
const SECONDS_PER_TURN: Seconds = 60.0 / (100.0 / 3.0);

/// How often the hand's place is read into the filter that smooths it.
const FILTER_STEP: Seconds = 0.001;
/// The alpha-beta filter Mixxx uses for the DDJ-400's jog wheels: alpha ⅛, beta alpha/32. It
/// is critically damped, settling in about 50 ms, so single ticks do not click.
const ALPHA: f64 = 1.0 / 8.0;
const BETA: f64 = ALPHA / 32.0;

/// After the hand lets go, the speed counts as back once this close to where it is going (as a
/// part of the song's own speed), and is put there at the latest after `LONGEST_RELEASE`.
const RELEASED_CLOSE_ENOUGH: Speed = 0.002;
const LONGEST_RELEASE: Seconds = 0.5;

/// A song under the hand moved slower than `FULLY_HEARD` (as a part of its own speed) is
/// quieter, and slower than `SLOWEST_HEARD` silent, so a hand holding the record still is
/// silence instead of one sample held.
const SLOWEST_HEARD: Speed = 0.01;
const FULLY_HEARD: Speed = 0.05;

/// How much further a playing song goes for each tick of a nudge, and over how long the extra
/// speed fades.
const NUDGE_SECONDS_PER_TICK: Seconds = 0.25 / 720.0;
const NUDGE_FADE: Seconds = 0.1;
/// The most a nudge adds to or takes from the speed.
const MOST_BEND: Speed = 0.9;
/// How far a stopped song moves for each tick of a nudge: a quarter of a turn of the record.
const STOPPED_SECONDS_PER_TICK: Seconds = SECONDS_PER_TURN / 4.0 / 720.0;

/// Song frames per output frame.
type FramesPerFrame = f64;

/// Where the song is under the hand and how fast it moves, smoothed from the ticks.
#[derive(Clone, Copy)]
struct AlphaBeta {
    place: FramePosition,
    velocity: FramesPerFrame,
}

impl AlphaBeta {
    /// One step of `step` output frames towards where the hand is.
    fn observe(&mut self, hand: FramePosition, step: f64) {
        let predicted = self.place + self.velocity * step;
        let residual = hand - predicted;
        self.place = predicted + ALPHA * residual;
        self.velocity += BETA * residual / step;
    }
}

/// What the hand is doing to the song.
#[derive(Clone, Copy)]
enum Hand {
    /// On the top of the wheel.
    On,
    /// Let go: the song is brought back to `target` frames a frame, which it had before the
    /// hand came, for at most `left` more frames.
    Releasing { target: FramesPerFrame, left: usize },
}

/// A song under the hand, or coming back from it.
#[derive(Clone, Copy)]
pub(super) struct Scratch {
    hand: Hand,
    /// Where the hand has put the song.
    hand_place: FramePosition,
    filter: AlphaBeta,
    /// Output frames until the filter takes its next step, and how far the song moves each
    /// frame until then.
    frames_to_step: usize,
    frames_per_frame: FramesPerFrame,
}

/// What a frame of the jog wheel does: where the song is read now, and how loud.
pub(super) struct ScratchFrame {
    pub(super) place: FramePosition,
    pub(super) loudness: f32,
}

/// The parts of the jog wheel's sums that come from the sample rates, worked out once a song.
#[derive(Clone, Copy)]
pub(super) struct JogRates {
    step: usize,
    /// Song frames a tick moves under the hand.
    frames_per_tick: f64,
    /// Song frames a frame at the song's own speed.
    own_speed: FramesPerFrame,
    longest_release: usize,
    /// What one tick of a nudge adds to a playing song's speed, and what that bend keeps of
    /// itself from one frame to the next, so that all of it together moves the song
    /// `NUDGE_SECONDS_PER_TICK` further.
    bend_per_tick: Speed,
    nudge_fade: Speed,
    stopped_frames_per_tick: f64,
}

impl JogRates {
    pub(super) fn new(output_rate: SampleRate, song_rate: SampleRate) -> Self {
        let output = f64::from(output_rate);
        let song = f64::from(song_rate);
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // a few frames
        let step = (FILTER_STEP * output).round().max(1.0) as usize;
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        let longest_release = (LONGEST_RELEASE * output).round() as usize;
        let nudge_fade = (-1.0 / (NUDGE_FADE * output)).exp();
        Self {
            step,
            frames_per_tick: SECONDS_PER_TURN / f64::from(JOG_TICKS_PER_TURN) * song,
            own_speed: song / output,
            longest_release,
            bend_per_tick: NUDGE_SECONDS_PER_TICK * output * (1.0 - nudge_fade),
            nudge_fade,
            stopped_frames_per_tick: STOPPED_SECONDS_PER_TICK * song,
        }
    }

    /// Song frames a frame at the song's own speed.
    pub(super) fn own_speed(&self) -> FramesPerFrame {
        self.own_speed
    }

    /// How far a stopped song moves for a nudge of `ticks`.
    pub(super) fn stopped_nudge(&self, ticks: i32) -> FramePosition {
        f64::from(ticks) * self.stopped_frames_per_tick
    }

    /// A bend after a nudge of `ticks` on top of the bend there was, kept within its limits.
    pub(super) fn bent(&self, bend: Speed, ticks: i32) -> Speed {
        (bend + f64::from(ticks) * self.bend_per_tick).clamp(-MOST_BEND, MOST_BEND)
    }

    /// A bend one frame later: fading, and gone once too small to hear.
    pub(super) fn faded(&self, bend: Speed) -> Speed {
        let bend = bend * self.nudge_fade;
        if bend.abs() < 1e-6 { 0.0 } else { bend }
    }
}

impl Scratch {
    /// A hand comes onto a song at `place` that moves `speed` times its own speed.
    pub(super) fn touch(place: FramePosition, speed: Speed, rates: &JogRates) -> Self {
        Self {
            hand: Hand::On,
            hand_place: place,
            filter: AlphaBeta {
                place,
                velocity: speed * rates.own_speed,
            },
            frames_to_step: 0,
            frames_per_frame: speed * rates.own_speed,
        }
    }

    /// A hand comes back onto a song that is still coming back from it.
    pub(super) fn touch_again(&mut self, place: FramePosition) {
        self.hand = Hand::On;
        self.hand_place = place;
    }

    pub(super) fn turn(&mut self, ticks: i32, rates: &JogRates) {
        if matches!(self.hand, Hand::On) {
            self.hand_place += f64::from(ticks) * rates.frames_per_tick;
        }
    }

    /// The hand lets go; the song comes back to `speed` times its own speed.
    pub(super) fn release(&mut self, speed: Speed, rates: &JogRates) {
        self.hand = Hand::Releasing {
            target: speed * rates.own_speed,
            left: rates.longest_release,
        };
    }

    /// How fast the song moves now, below 0 backwards.
    pub(super) fn speed(&self, rates: &JogRates) -> Speed {
        self.frames_per_frame / rates.own_speed
    }

    pub(super) fn is_held(&self) -> bool {
        matches!(self.hand, Hand::On)
    }

    /// Where the song is read this frame, one frame on from `place`; none once the song is back
    /// at its speed after the hand let go, for the deck to play on by itself from `place`.
    pub(super) fn next(
        &mut self,
        place: FramePosition,
        length: FramePosition,
        rates: &JogRates,
    ) -> Option<ScratchFrame> {
        if let Hand::Releasing { target, left } = &mut self.hand {
            let close = (self.filter.velocity - *target).abs()
                <= RELEASED_CLOSE_ENOUGH * rates.own_speed
                && (self.hand_place - self.filter.place).abs() < 1.0;
            if *left == 0 || close {
                return None;
            }
            *left -= 1;
        }
        if self.frames_to_step == 0 {
            #[allow(clippy::cast_precision_loss)] // a few frames
            let step = rates.step as f64;
            if let Hand::Releasing { target, .. } = self.hand {
                self.hand_place += target * step;
            }
            self.hand_place = self.hand_place.clamp(0.0, length);
            self.filter.observe(self.hand_place, step);
            self.filter.place = self.filter.place.clamp(0.0, length);
            self.frames_per_frame = (self.filter.place - place) / step;
            self.frames_to_step = rates.step;
        }
        self.frames_to_step -= 1;
        let speed = self.speed(rates).abs();
        #[allow(clippy::cast_possible_truncation)] // a fraction between 0 and 1
        let loudness =
            ((speed - SLOWEST_HEARD) / (FULLY_HEARD - SLOWEST_HEARD)).clamp(0.0, 1.0) as f32;
        Some(ScratchFrame {
            place: (place + self.frames_per_frame).clamp(0.0, length),
            loudness,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: SampleRate = 1000;

    /// Where the song is after `frames` frames under a hand that turned `ticks` at the start.
    fn after(ticks: i32, frames: usize) -> FramePosition {
        let rates = JogRates::new(RATE, RATE);
        let mut scratch = Scratch::touch(5000.0, 0.0, &rates);
        scratch.turn(ticks, &rates);
        let mut place = 5000.0;
        for _ in 0..frames {
            place = scratch
                .next(place, 10_000.0, &rates)
                .map_or(place, |f| f.place);
        }
        place
    }

    #[test]
    fn a_turn_moves_the_song_as_far_as_a_record_and_settles_there() {
        let cases = [(720, 1800.0), (360, 900.0), (-180, -450.0), (1, 2.5)];
        for (ticks, frames) in cases {
            let moved = after(ticks, 1000) - 5000.0;
            assert!((moved - frames).abs() < 0.01, "{ticks}: {moved}");
        }
    }

    #[test]
    fn a_single_tick_is_spread_over_many_frames() {
        let rates = JogRates::new(RATE, RATE);
        let mut scratch = Scratch::touch(5000.0, 0.0, &rates);
        scratch.turn(1, &rates);
        let mut place = 5000.0;
        let mut biggest_step: f64 = 0.0;
        for _ in 0..200 {
            let next = scratch
                .next(place, 10_000.0, &rates)
                .map_or(place, |f| f.place);
            biggest_step = biggest_step.max((next - place).abs());
            place = next;
        }
        assert!(biggest_step < 0.5, "{biggest_step}");
    }
}
