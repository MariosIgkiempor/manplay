//! The sound card the decks play through: the one the DJ chose, or by default the controller's
//! own card when it is plugged in (the DDJ-400 has four outputs: the master on 1-2, the
//! headphones on 3-4), else the computer's.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{BufferSize, Device, ErrorKind, SampleFormat, StreamConfig, SupportedStreamConfig};

use super::callback::{self, Lines};
use super::engine::Engine;
use super::midi::Model;
use super::session::{OutputChoice, OutputDevice, OutputInfo};
use super::state::Snapshot;
use crate::error::Error;

/// What the card is asked to take at a time: about 5 ms at 48 kHz, short enough for a jog
/// wheel to feel like a record.
const WANTED_FRAMES: u32 = 256;
/// The master's two outputs and the headphones' two.
const WITH_HEADPHONES: u16 = 4;
const MASTER_ONLY: u16 = 2;

/// The output a choice comes to with what is plugged in now.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Target {
    /// The output listed with this name.
    Named(String),
    /// The computer's own default output.
    ComputerDefault,
}

/// A controller's sound card carries its name, as its MIDI ports do.
fn is_a_controllers(name: &str) -> bool {
    Model::of_port(name).is_some()
}

impl OutputChoice {
    /// The chosen output when it is plugged in; otherwise, as Automatic, the first controller's
    /// card, else the computer's own.
    pub fn target(&self, plugged_in: &[String]) -> Target {
        if let OutputChoice::Named { name } = self
            && plugged_in.contains(name)
        {
            return Target::Named(name.clone());
        }
        plugged_in
            .iter()
            .find(|name| is_a_controllers(name))
            .map_or(Target::ComputerDefault, |name| Target::Named(name.clone()))
    }

    /// The chosen output's name when it is not plugged in.
    pub fn unplugged(&self, plugged_in: &[String]) -> Option<String> {
        match self {
            OutputChoice::Named { name } if !plugged_in.contains(name) => Some(name.clone()),
            _ => None,
        }
    }

    /// Whether nothing plugged in could do better than `target`: the chosen output itself, or
    /// for Automatic a controller's card.
    pub fn settled_on(&self, target: &Target) -> bool {
        match (self, target) {
            (OutputChoice::Named { name }, Target::Named(open)) => name == open,
            (OutputChoice::Automatic, Target::Named(open)) => is_a_controllers(open),
            (_, Target::ComputerDefault) => false,
        }
    }
}

/// A sound card playing an engine of its own.
pub struct Output {
    _stream: cpal::Stream,
    pub info: OutputInfo,
    /// What it was opened for. When that output would not open, the computer's own plays
    /// instead, and this still says what was asked, so it is not tried again and again.
    pub target: Target,
    /// Set by the card's error callback when the card went away.
    gone: Arc<AtomicBool>,
}

impl Output {
    pub fn is_gone(&self) -> bool {
        self.gone.load(Ordering::Relaxed)
    }
}

fn name_of(device: &Device) -> String {
    device
        .description()
        .map_or_else(|_| "Sound output".to_owned(), |d| d.name().to_string())
}

fn listed() -> Vec<(String, Device)> {
    cpal::default_host()
        .output_devices()
        .map(|devices| devices.map(|device| (name_of(&device), device)).collect())
        .unwrap_or_default()
}

/// The names of the sound outputs plugged in now.
pub fn plugged_in() -> Vec<String> {
    listed().into_iter().map(|(name, _)| name).collect()
}

/// The sound outputs plugged in now, once each by name, for the page to choose from.
pub fn devices() -> Vec<OutputDevice> {
    let system_default = cpal::default_host()
        .default_output_device()
        .map(|device| name_of(&device));
    let mut devices: Vec<OutputDevice> = Vec::new();
    for (name, device) in listed() {
        if devices.iter().any(|listed| listed.name == name) {
            continue;
        }
        let headphones =
            pick_config(&device).is_ok_and(|config| config.channels() >= WITH_HEADPHONES);
        devices.push(OutputDevice {
            system_default: system_default.as_ref() == Some(&name),
            name,
            headphones,
        });
    }
    devices
}

fn computer_default() -> Result<Device, Error> {
    cpal::default_host()
        .default_output_device()
        .ok_or_else(|| Error::Msg("This computer has no sound output.".to_owned()))
}

fn device_for(target: &Target) -> Result<Device, Error> {
    match target {
        Target::Named(wanted) => listed()
            .into_iter()
            .find(|(name, _)| name == wanted)
            .map(|(_, device)| device)
            .ok_or_else(|| Error::Msg(format!("{wanted} is not plugged in."))),
        Target::ComputerDefault => computer_default(),
    }
}

/// Four channels of 32-bit float at the card's own rate when it has them, else two, else what
/// it plays by default.
fn pick_config(device: &Device) -> Result<SupportedStreamConfig, Error> {
    let refused = |e: cpal::Error| Error::Msg(format!("The sound output cannot be used: {e}"));
    let default = device.default_output_config().map_err(refused)?;
    let rate = default.sample_rate();
    let supported: Vec<_> = device
        .supported_output_configs()
        .map_err(refused)?
        .filter(|config| {
            config.sample_format() == SampleFormat::F32
                && config.min_sample_rate() <= rate
                && rate <= config.max_sample_rate()
        })
        .collect();
    for channels in [WITH_HEADPHONES, MASTER_ONLY] {
        if let Some(config) = supported.iter().find(|c| c.channels() == channels) {
            return Ok(config.with_sample_rate(rate));
        }
    }
    if default.sample_format() == SampleFormat::F32 {
        return Ok(default);
    }
    Err(Error::Msg(
        "The sound output does not take 32-bit sound.".to_owned(),
    ))
}

/// Opens the output `target` names with a new engine of its own. Gives the session's lines to
/// the engine and how the engine stands before it hears anything.
pub fn open(target: &Target) -> Result<(Output, Lines, Snapshot), Error> {
    let device = device_for(target)?;
    let config = pick_config(&device)?;
    let rate = config.sample_rate();
    let channels = config.channels();
    let engine = Engine::new(rate);
    let fresh = engine.snapshot();
    let (mut thread, lines) = callback::wire(engine, rate);
    let gone = Arc::new(AtomicBool::new(false));
    let marks_gone = Arc::clone(&gone);
    let on_error = move |error: cpal::Error| match error.kind() {
        ErrorKind::DeviceNotAvailable | ErrorKind::StreamInvalidated => {
            marks_gone.store(true, Ordering::Relaxed);
        }
        _ => log::warn!("sound output: {error}"),
    };
    let samples_per_frame = usize::from(channels);
    let play = move |out: &mut [f32], _: &cpal::OutputCallbackInfo| {
        thread.fill(out, samples_per_frame);
    };
    let wanted = StreamConfig {
        channels,
        sample_rate: rate,
        buffer_size: BufferSize::Fixed(WANTED_FRAMES),
    };
    // The callback is moved into the first try; a card that refuses the size gets the default
    // with a callback made again from a new engine.
    let stream = match device.build_output_stream(wanted, play, on_error.clone(), None) {
        Ok(stream) => (stream, lines, fresh),
        Err(refused) => {
            log::info!("the sound output refused {WANTED_FRAMES} frames at a time: {refused}");
            let engine = Engine::new(rate);
            let fresh = engine.snapshot();
            let (mut thread, lines) = callback::wire(engine, rate);
            let play = move |out: &mut [f32], _: &cpal::OutputCallbackInfo| {
                thread.fill(out, samples_per_frame);
            };
            let config = StreamConfig {
                buffer_size: BufferSize::Default,
                ..wanted
            };
            let stream = device
                .build_output_stream(config, play, on_error, None)
                .map_err(|e| Error::Msg(format!("The sound output cannot be used: {e}")))?;
            (stream, lines, fresh)
        }
    };
    let (stream, lines, fresh) = stream;
    stream
        .play()
        .map_err(|e| Error::Msg(format!("The sound output cannot play: {e}")))?;
    let output = Output {
        _stream: stream,
        info: OutputInfo {
            name: name_of(&device),
            headphones: channels >= WITH_HEADPHONES,
            unplugged: None,
        },
        target: target.clone(),
        gone,
    };
    Ok((output, lines, fresh))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn named(name: &str) -> OutputChoice {
        OutputChoice::Named { name: name.into() }
    }

    fn plugged(names: &[&str]) -> Vec<String> {
        names.iter().map(|name| (*name).to_owned()).collect()
    }

    #[test]
    fn a_choice_comes_to_the_output_plugged_in_now() {
        let speakers = "MacBook Pro Speakers";
        let cases = [
            (
                "automatic with the controller's card",
                OutputChoice::Automatic,
                plugged(&[speakers, "DDJ-400"]),
                Target::Named("DDJ-400".into()),
                None,
            ),
            (
                "automatic with a card a system names longer",
                OutputChoice::Automatic,
                plugged(&[speakers, "Pioneer DDJ-FLX4 Audio"]),
                Target::Named("Pioneer DDJ-FLX4 Audio".into()),
                None,
            ),
            (
                "automatic without a controller",
                OutputChoice::Automatic,
                plugged(&[speakers, "Studio Monitors"]),
                Target::ComputerDefault,
                None,
            ),
            (
                "the computer chosen with the controller plugged in",
                named(speakers),
                plugged(&[speakers, "DDJ-400"]),
                Target::Named(speakers.into()),
                None,
            ),
            (
                "a chosen output unplugged, with the controller's card",
                named("Studio Monitors"),
                plugged(&[speakers, "DDJ-400"]),
                Target::Named("DDJ-400".into()),
                Some("Studio Monitors".to_owned()),
            ),
            (
                "a chosen output unplugged, without a controller",
                named("Studio Monitors"),
                plugged(&[speakers]),
                Target::ComputerDefault,
                Some("Studio Monitors".to_owned()),
            ),
            (
                "a chosen name only part of a listed one",
                named("DDJ"),
                plugged(&[speakers]),
                Target::ComputerDefault,
                Some("DDJ".to_owned()),
            ),
            (
                "nothing listed",
                OutputChoice::Automatic,
                plugged(&[]),
                Target::ComputerDefault,
                None,
            ),
        ];
        for (case, choice, plugged_in, target, unplugged) in cases {
            assert_eq!(choice.target(&plugged_in), target, "{case}");
            assert_eq!(choice.unplugged(&plugged_in), unplugged, "{case}");
        }
    }

    #[test]
    fn only_a_choice_waiting_for_a_better_output_is_looked_at_again() {
        let ddj = Target::Named("DDJ-400".into());
        let speakers = Target::Named("MacBook Pro Speakers".into());
        let cases = [
            (OutputChoice::Automatic, ddj.clone(), true),
            (OutputChoice::Automatic, speakers.clone(), false),
            (OutputChoice::Automatic, Target::ComputerDefault, false),
            (named("MacBook Pro Speakers"), speakers.clone(), true),
            (named("MacBook Pro Speakers"), ddj, false),
            (named("Studio Monitors"), Target::ComputerDefault, false),
        ];
        for (choice, target, settled) in cases {
            assert_eq!(
                choice.settled_on(&target),
                settled,
                "{choice:?} on {target:?}"
            );
        }
    }
}
