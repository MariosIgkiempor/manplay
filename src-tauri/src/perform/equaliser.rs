//! A channel's three-band equaliser: a low shelf, a bell in the middle and a high shelf, each
//! from −26 dB with its knob at the left to +6 dB at the right, and out of the way at the centre.

use std::f64::consts::{FRAC_1_SQRT_2, TAU};

use super::control::{Band, Position};
use super::song::{Frame, SampleRate};

type Decibels = f64;
type Hertz = f64;

const CUT_AT_LEFT: Decibels = -26.0;
const BOOST_AT_RIGHT: Decibels = 6.0;
const LOW_SHELF: Hertz = 250.0;
const MID_BELL: Hertz = 1000.0;
const HIGH_SHELF: Hertz = 2500.0;

fn decibels(knob: Position) -> Decibels {
    let from_center = f64::from(knob.get()) * 2.0 - 1.0;
    if from_center < 0.0 {
        -from_center * CUT_AT_LEFT
    } else {
        from_center * BOOST_AT_RIGHT
    }
}

/// One second-order filter for both sides, in the form that takes a turned knob without a bang
/// (transposed direct form II).
#[derive(Clone, Copy)]
pub(super) struct Biquad {
    b: [f32; 3],
    a: [f32; 2],
    state: [[f32; 2]; 2],
}

/// A biquad's feed-forward and feedback coefficients as the Audio EQ Cookbook gives them, before
/// they are divided by `a0`.
pub(super) struct Coefficients {
    pub(super) b: [f64; 3],
    pub(super) a: [f64; 3],
}

impl Coefficients {
    #[allow(clippy::cast_possible_truncation)] // coefficients are small numbers
    fn normalised(&self) -> ([f32; 3], [f32; 2]) {
        let narrow = |value: f64| (value / self.a[0]) as f32;
        (
            [narrow(self.b[0]), narrow(self.b[1]), narrow(self.b[2])],
            [narrow(self.a[1]), narrow(self.a[2])],
        )
    }
}

impl Biquad {
    pub(super) fn new(coefficients: &Coefficients) -> Self {
        let (b, a) = coefficients.normalised();
        Self {
            b,
            a,
            state: [[0.0; 2]; 2],
        }
    }

    /// New coefficients, keeping what the filter holds so the sound goes on.
    pub(super) fn set(&mut self, coefficients: &Coefficients) {
        (self.b, self.a) = coefficients.normalised();
    }

    /// The filter of a band at a gain, after the Audio EQ Cookbook (Bristow-Johnson).
    fn band(band: Band, gain: Decibels, rate: SampleRate) -> Coefficients {
        let amplitude = 10.0_f64.powf(gain / 40.0);
        let center = match band {
            Band::Low => LOW_SHELF,
            Band::Mid => MID_BELL,
            Band::High => HIGH_SHELF,
        };
        let angle = TAU * center / f64::from(rate);
        let cos = angle.cos();
        let alpha = angle.sin() / (2.0 * FRAC_1_SQRT_2);
        let slope = 2.0 * amplitude.sqrt() * alpha;
        let (more, less) = (amplitude + 1.0, amplitude - 1.0);
        let (b, a) = match band {
            Band::Low => (
                [
                    amplitude * (more - less * cos + slope),
                    2.0 * amplitude * (less - more * cos),
                    amplitude * (more - less * cos - slope),
                ],
                [
                    more + less * cos + slope,
                    -2.0 * (less + more * cos),
                    more + less * cos - slope,
                ],
            ),
            Band::Mid => (
                [1.0 + alpha * amplitude, -2.0 * cos, 1.0 - alpha * amplitude],
                [1.0 + alpha / amplitude, -2.0 * cos, 1.0 - alpha / amplitude],
            ),
            Band::High => (
                [
                    amplitude * (more + less * cos + slope),
                    -2.0 * amplitude * (less + more * cos),
                    amplitude * (more + less * cos - slope),
                ],
                [
                    more - less * cos + slope,
                    2.0 * (less - more * cos),
                    more - less * cos - slope,
                ],
            ),
        };
        Coefficients { b, a }
    }

    pub(super) fn process(&mut self, frame: Frame) -> Frame {
        let mut out = frame;
        for (side, state) in self.state.iter_mut().enumerate() {
            let input = frame[side];
            let output = self.b[0] * input + state[0];
            state[0] = self.b[1] * input - self.a[0] * output + state[1];
            state[1] = self.b[2] * input - self.a[1] * output;
            out[side] = output;
        }
        out
    }
}

pub(super) struct Equaliser {
    rate: SampleRate,
    low: Biquad,
    mid: Biquad,
    high: Biquad,
}

impl Equaliser {
    pub(super) fn new(rate: SampleRate) -> Self {
        let centered = |band| Biquad::new(&Biquad::band(band, decibels(Position::CENTER), rate));
        Self {
            rate,
            low: centered(Band::Low),
            mid: centered(Band::Mid),
            high: centered(Band::High),
        }
    }

    pub(super) fn turn(&mut self, band: Band, knob: Position) {
        let filter = match band {
            Band::Low => &mut self.low,
            Band::Mid => &mut self.mid,
            Band::High => &mut self.high,
        };
        filter.set(&Biquad::band(band, decibels(knob), self.rate));
    }

    pub(super) fn process(&mut self, frame: Frame) -> Frame {
        self.high.process(self.mid.process(self.low.process(frame)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: SampleRate = 44_100;

    /// How much louder a steady tone comes out than it went in.
    fn gain_at(equaliser: &mut Equaliser, tone: Hertz) -> Decibels {
        let mut loudest = 0.0_f32;
        for n in 0..RATE {
            #[allow(clippy::cast_possible_truncation)] // a sine is between −1 and 1
            let input = (TAU * tone * f64::from(n) / f64::from(RATE)).sin() as f32;
            let output = equaliser.process([input, input])[0];
            // The first half second is the filter settling.
            if n > RATE / 2 {
                loudest = loudest.max(output.abs());
            }
        }
        20.0 * f64::from(loudest).log10()
    }

    #[test]
    fn each_knob_changes_its_own_band_and_leaves_the_far_one() {
        let (bass, middle, treble) = (40.0, 1000.0, 12_000.0);
        let cases = [
            ("all centred", None, bass, 0.0),
            ("all centred", None, middle, 0.0),
            ("all centred", None, treble, 0.0),
            ("low cut", Some((Band::Low, Position::MIN)), bass, -26.0),
            ("low cut", Some((Band::Low, Position::MIN)), treble, 0.0),
            ("low boost", Some((Band::Low, Position::MAX)), bass, 6.0),
            ("mid cut", Some((Band::Mid, Position::MIN)), middle, -26.0),
            ("mid cut", Some((Band::Mid, Position::MIN)), bass, 0.0),
            ("high cut", Some((Band::High, Position::MIN)), treble, -26.0),
            ("high cut", Some((Band::High, Position::MIN)), bass, 0.0),
            ("high boost", Some((Band::High, Position::MAX)), treble, 6.0),
        ];
        for (name, turned, tone, wanted) in cases {
            let mut equaliser = Equaliser::new(RATE);
            if let Some((band, knob)) = turned {
                equaliser.turn(band, knob);
            }
            let gain = gain_at(&mut equaliser, tone);
            assert!(
                (gain - wanted).abs() < 1.0,
                "{name} at {tone} Hz: {gain:.1} dB"
            );
        }
    }
}
