//! A channel's filter knob: a resonant low-pass that sweeps down as the knob goes left of the
//! centre, a resonant high-pass that sweeps up as it goes right, and nothing at the centre.

use std::f64::consts::TAU;

use super::control::Position;
use super::equaliser::{Biquad, Coefficients};
use super::song::{Frame, SampleRate};

type Hertz = f64;

/// How far from the centre the knob may stand and still be no filter, as a knob read from a
/// controller rarely lands on the centre exactly.
const CENTRE_DEAD_ZONE: f32 = 0.01;

/// Where the low-pass starts just left of the centre and where it ends at the left end.
const LOW_PASS_OPEN: Hertz = 20_000.0;
const LOW_PASS_CLOSED: Hertz = 60.0;
/// Where the high-pass starts just right of the centre and where it ends at the right end.
const HIGH_PASS_OPEN: Hertz = 20.0;
const HIGH_PASS_CLOSED: Hertz = 8_000.0;
/// How much the filters ring at their cutoff: a little above a flat 0.707, as DJ filters do.
const RESONANCE: f64 = 1.2;
/// The highest cutoff a sample rate can hold, as a part of the rate.
const HIGHEST_CUTOFF: f64 = 0.45;

#[derive(Clone, Copy, PartialEq)]
enum Pass {
    Low,
    High,
}

/// What the knob asks for: no filter, or one kind at a cutoff.
#[derive(Clone, Copy, PartialEq)]
enum Setting {
    Off,
    On(Pass),
}

/// From `open` to `closed` as `amount` goes from 0 to 1, evenly to the ear.
fn sweep(open: Hertz, closed: Hertz, amount: f64) -> Hertz {
    open * (closed / open).powf(amount)
}

fn coefficients(pass: Pass, cutoff: Hertz, rate: SampleRate) -> Coefficients {
    let cutoff = cutoff.min(f64::from(rate) * HIGHEST_CUTOFF);
    let angle = TAU * cutoff / f64::from(rate);
    let cos = angle.cos();
    let alpha = angle.sin() / (2.0 * RESONANCE);
    let a = [1.0 + alpha, -2.0 * cos, 1.0 - alpha];
    let b = match pass {
        Pass::Low => [(1.0 - cos) / 2.0, 1.0 - cos, (1.0 - cos) / 2.0],
        Pass::High => [
            f64::midpoint(1.0, cos),
            -(1.0 + cos),
            f64::midpoint(1.0, cos),
        ],
    };
    Coefficients { b, a }
}

pub(super) struct ChannelFilter {
    rate: SampleRate,
    knob: Position,
    setting: Setting,
    /// Both run all the time, the one not in use at its most open, so either can take over
    /// without a click.
    low_pass: Biquad,
    high_pass: Biquad,
}

impl ChannelFilter {
    pub(super) fn new(rate: SampleRate) -> Self {
        Self {
            rate,
            knob: Position::CENTER,
            setting: Setting::Off,
            low_pass: Biquad::new(&coefficients(Pass::Low, LOW_PASS_OPEN, rate)),
            high_pass: Biquad::new(&coefficients(Pass::High, HIGH_PASS_OPEN, rate)),
        }
    }

    pub(super) fn turn(&mut self, knob: Position) {
        self.knob = knob;
        let from_centre = knob.get() - Position::CENTER.get();
        let amount = f64::from((from_centre.abs() - CENTRE_DEAD_ZONE) / (0.5 - CENTRE_DEAD_ZONE));
        let (low_cutoff, high_cutoff) = if from_centre.abs() <= CENTRE_DEAD_ZONE {
            self.setting = Setting::Off;
            (LOW_PASS_OPEN, HIGH_PASS_OPEN)
        } else if from_centre < 0.0 {
            self.setting = Setting::On(Pass::Low);
            (
                sweep(LOW_PASS_OPEN, LOW_PASS_CLOSED, amount),
                HIGH_PASS_OPEN,
            )
        } else {
            self.setting = Setting::On(Pass::High);
            (
                LOW_PASS_OPEN,
                sweep(HIGH_PASS_OPEN, HIGH_PASS_CLOSED, amount),
            )
        };
        self.low_pass
            .set(&coefficients(Pass::Low, low_cutoff, self.rate));
        self.high_pass
            .set(&coefficients(Pass::High, high_cutoff, self.rate));
    }

    pub(super) fn knob(&self) -> Position {
        self.knob
    }

    pub(super) fn process(&mut self, frame: Frame) -> Frame {
        let low = self.low_pass.process(frame);
        let high = self.high_pass.process(frame);
        match self.setting {
            Setting::Off => frame,
            Setting::On(Pass::Low) => low,
            Setting::On(Pass::High) => high,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: SampleRate = 44_100;

    type Decibels = f64;

    /// How much louder a steady tone comes out than it went in.
    fn gain_at(filter: &mut ChannelFilter, tone: Hertz) -> Decibels {
        let mut loudest = 0.0_f32;
        for n in 0..RATE {
            #[allow(clippy::cast_possible_truncation)] // a sine is between −1 and 1
            let input = (TAU * tone * f64::from(n) / f64::from(RATE)).sin() as f32;
            let output = filter.process([input, input])[0];
            if n > RATE / 2 {
                loudest = loudest.max(output.abs());
            }
        }
        20.0 * f64::from(loudest).log10()
    }

    #[test]
    fn left_takes_the_treble_away_and_right_the_bass() {
        let (bass, middle, treble) = (40.0, 1000.0, 15_000.0);
        let left = Position::MIN;
        let quarter_left = Position::new(0.25);
        let right = Position::MAX;
        // (knob, tone, lowest and highest gain in dB)
        let cases = [
            (left, bass, -1.0, 3.0),
            (left, middle, -100.0, -40.0),
            (left, treble, -200.0, -80.0),
            (quarter_left, bass, -1.0, 1.0),
            (quarter_left, treble, -100.0, -20.0),
            (right, bass, -200.0, -80.0),
            (right, middle, -100.0, -30.0),
            (right, treble, -1.0, 3.0),
        ];
        for (knob, tone, lowest, highest) in cases {
            let mut filter = ChannelFilter::new(RATE);
            filter.turn(knob);
            let gain = gain_at(&mut filter, tone);
            assert!(
                (lowest..=highest).contains(&gain),
                "knob {knob:?} at {tone} Hz: {gain:.1} dB"
            );
        }
    }

    #[test]
    fn at_the_centre_the_sound_passes_untouched() {
        for knob in [0.5, 0.495, 0.505] {
            let mut filter = ChannelFilter::new(RATE);
            filter.turn(Position::MIN);
            filter.turn(Position::new(knob));
            for sample in [0.3_f32, -0.7, 0.123_456] {
                assert_eq!(
                    filter.process([sample, -sample]),
                    [sample, -sample],
                    "{knob}"
                );
            }
        }
    }
}
