//! How loud the channels and the master are, and the limiter that keeps the master from going
//! past what a sound card can play.

use super::control::Seconds;
use super::song::{Frame, SampleRate};
use super::state::Level;

/// How long a peak takes to fall back to a tenth of itself, so that a reader that looks about
/// thirty times a second still sees every peak.
const METER_FALL_TO_A_TENTH: Seconds = 0.3;

/// How long the limiter takes to give back most of what it took after a loud moment.
const LIMITER_RELEASE: Seconds = 0.25;

/// The loudest a sound card plays; the limiter keeps the master at or under it.
pub(super) const CEILING: Level = 1.0;

/// What a level keeps of itself from one frame to the next to fall by `fall` in `time`.
fn decay_per_frame(fall: f64, time: Seconds, rate: SampleRate) -> f32 {
    #[allow(clippy::cast_possible_truncation)] // a fraction between 0 and 1
    let decay = fall.powf(1.0 / (time * f64::from(rate))) as f32;
    decay
}

/// The loudest sample of the last moment, falling back slowly after a peak.
pub(super) struct PeakMeter {
    decay: f32,
    level: Level,
}

impl PeakMeter {
    pub(super) fn new(rate: SampleRate) -> Self {
        Self {
            decay: decay_per_frame(0.1, METER_FALL_TO_A_TENTH, rate),
            level: 0.0,
        }
    }

    pub(super) fn take(&mut self, sample: f32) {
        self.level = sample.abs().max(self.level * self.decay);
    }

    pub(super) fn level(&self) -> Level {
        self.level
    }
}

/// Turns the master down at once when it would go past the ceiling, then back up slowly. Sound
/// that stays at or under the ceiling passes as it is.
pub(super) struct Limiter {
    release: f32,
    /// How much the gain is under 1. Kept rather than the gain, which a float near 1 cannot
    /// bring all the way back.
    reduction: f32,
}

impl Limiter {
    pub(super) fn new(rate: SampleRate) -> Self {
        Self {
            release: decay_per_frame(0.1, LIMITER_RELEASE, rate),
            reduction: 0.0,
        }
    }

    pub(super) fn process(&mut self, frame: Frame) -> Frame {
        // A sample that is no number would make every later gain no number too.
        if !frame[0].is_finite() || !frame[1].is_finite() {
            return [0.0; 2];
        }
        self.reduction *= self.release;
        if self.reduction < 1e-7 {
            self.reduction = 0.0;
        }
        let peak = frame[0].abs().max(frame[1].abs());
        if peak > CEILING {
            self.reduction = self.reduction.max(1.0 - CEILING / peak);
        }
        let gain = 1.0 - self.reduction;
        // The gain kept as a reduction can round a hair over the ceiling.
        let held = |sample: f32| (sample * gain).clamp(-CEILING, CEILING);
        [held(frame[0]), held(frame[1])]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: SampleRate = 1000;

    #[test]
    fn a_meter_shows_a_peak_at_once_and_lets_it_fall_slowly() {
        let mut meter = PeakMeter::new(RATE);
        meter.take(-0.8);
        assert!((meter.level() - 0.8).abs() < 1e-6);

        let cases = [(33, 0.6, 0.65), (300, 0.079, 0.081)];
        for (frames, lowest, highest) in cases {
            let mut meter = PeakMeter::new(RATE);
            meter.take(0.8);
            for _ in 0..frames {
                meter.take(0.0);
            }
            let level = meter.level();
            assert!(
                (lowest..=highest).contains(&level),
                "{frames} ms after the peak: {level}"
            );
        }
    }

    #[test]
    fn the_limiter_passes_sound_up_to_the_ceiling_and_holds_louder_sound_under_it() {
        let mut limiter = Limiter::new(RATE);
        for sample in [0.25, -0.5, 1.0, -1.0] {
            assert_eq!(limiter.process([sample, sample]), [sample, sample]);
        }
        for sample in [1.5_f32, -3.0, 40.0] {
            let out = limiter.process([sample, sample * 0.5]);
            assert!(out[0].abs() <= CEILING, "{sample}: {out:?}");
            assert_eq!(out[0].signum(), sample.signum(), "{sample}: {out:?}");
        }
    }

    #[test]
    fn the_limiter_gives_the_level_back_after_a_loud_moment() {
        let mut limiter = Limiter::new(RATE);
        limiter.process([4.0, 4.0]);
        let just_after = limiter.process([0.5, 0.5])[0];
        assert!(just_after < 0.2, "{just_after}");
        for _ in 0..2 * RATE {
            limiter.process([0.5, 0.5]);
        }
        assert_eq!(limiter.process([0.5, 0.5]), [0.5, 0.5]);
    }

    #[test]
    fn the_limiter_silences_a_sample_that_is_no_number() {
        let mut limiter = Limiter::new(RATE);
        assert_eq!(limiter.process([f32::NAN, 0.5]), [0.0, 0.0]);
        assert_eq!(limiter.process([0.5, 0.5]), [0.5, 0.5]);
    }
}
