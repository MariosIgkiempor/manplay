//! The sound card the decks play through. The controller's own card when it is plugged in (the
//! DDJ-400 has four outputs: the master on 1-2, the headphones on 3-4), else the computer's.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{BufferSize, Device, ErrorKind, SampleFormat, StreamConfig, SupportedStreamConfig};

use super::callback::{self, Lines};
use super::engine::Engine;
use super::session::OutputInfo;
use super::state::Snapshot;
use crate::error::Error;

/// What the card is asked to take at a time: about 5 ms at 48 kHz, short enough for a jog
/// wheel to feel like a record.
const WANTED_FRAMES: u32 = 256;
/// The master's two outputs and the headphones' two.
const WITH_HEADPHONES: u16 = 4;
const MASTER_ONLY: u16 = 2;

/// A sound card playing an engine of its own.
pub struct Output {
    _stream: cpal::Stream,
    pub info: OutputInfo,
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

fn named_like(device: &Device, wanted: &str) -> bool {
    name_of(device)
        .to_ascii_uppercase()
        .contains(&wanted.to_ascii_uppercase())
}

/// Whether a sound output with this in its name is plugged in.
pub fn has_device_named(wanted: &str) -> bool {
    cpal::default_host()
        .output_devices()
        .is_ok_and(|mut devices| devices.any(|device| named_like(&device, wanted)))
}

/// The output named like `preferred` when there is one, else the computer's own.
fn pick_device(preferred: Option<&str>) -> Result<Device, Error> {
    let host = cpal::default_host();
    if let Some(wanted) = preferred
        && let Ok(mut devices) = host.output_devices()
        && let Some(device) = devices.find(|device| named_like(device, wanted))
    {
        return Ok(device);
    }
    host.default_output_device()
        .ok_or_else(|| Error::Msg("This computer has no sound output.".to_owned()))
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

/// Opens an output (`preferred` by name when it is there) with a new engine of its own. Gives
/// the session's lines to the engine and how the engine stands before it hears anything.
pub fn open(preferred: Option<&str>) -> Result<(Output, Lines, Snapshot), Error> {
    let device = pick_device(preferred)?;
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
        },
        gone,
    };
    Ok((output, lines, fresh))
}
