//! A song held whole in memory, so a deck can read it at any place, speed and direction.

use std::fs::File;
use std::path::Path;

use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{CODEC_TYPE_NULL, DecoderOptions};
use symphonia::core::errors::Error as SymError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::{MediaSourceStream, MediaSourceStreamOptions};
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

use crate::error::Error;

pub type SampleRate = u32;
/// A place in a song counted in frames (one left and one right sample), with the part between
/// two frames.
pub type FramePosition = f64;

/// The left and right sample of one moment.
pub type Frame = [f32; 2];

pub struct Song {
    sample_rate: SampleRate,
    frames: Vec<Frame>,
}

impl Song {
    pub fn new(sample_rate: SampleRate, frames: Vec<Frame>) -> Self {
        Self {
            sample_rate,
            frames,
        }
    }

    /// Reads the whole file. A song with one channel plays on both sides; of more than two,
    /// the first two are kept. A file that cannot be read to its end, or has no sound, is
    /// refused.
    pub fn decode(path: &Path) -> Result<Self, Error> {
        let unreadable = |e: SymError| Error::Msg(format!("cannot read the song: {e}"));
        let stream = MediaSourceStream::new(
            Box::new(File::open(path)?),
            MediaSourceStreamOptions::default(),
        );
        let mut hint = Hint::new();
        if let Some(extension) = path.extension().and_then(|e| e.to_str()) {
            hint.with_extension(extension);
        }
        let mut format = symphonia::default::get_probe()
            .format(
                &hint,
                stream,
                &FormatOptions::default(),
                &MetadataOptions::default(),
            )
            .map_err(unreadable)?
            .format;
        let track = format
            .tracks()
            .iter()
            .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
            .ok_or_else(|| Error::Msg("the file has no audio".to_owned()))?;
        let track_id = track.id;
        let sample_rate = track
            .codec_params
            .sample_rate
            .filter(|rate| *rate > 0)
            .ok_or_else(|| Error::Msg("the song has no sample rate".to_owned()))?;
        let mut decoder = symphonia::default::get_codecs()
            .make(&track.codec_params, &DecoderOptions::default())
            .map_err(unreadable)?;

        let mut frames = Vec::new();
        loop {
            let packet = match format.next_packet() {
                Ok(packet) => packet,
                // How symphonia says the file has ended.
                Err(SymError::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
                Err(e) => return Err(unreadable(e)),
            };
            if packet.track_id() != track_id {
                continue;
            }
            // A damaged packet is skipped, as players do, instead of refusing the song.
            let Ok(audio) = decoder.decode(&packet) else {
                continue;
            };
            let spec = *audio.spec();
            let channels = spec.channels.count();
            if channels == 0 {
                continue;
            }
            let mut samples = SampleBuffer::<f32>::new(audio.capacity() as u64, spec);
            samples.copy_interleaved_ref(audio);
            frames.extend(
                samples
                    .samples()
                    .chunks_exact(channels)
                    .map(|c| [c[0], c[usize::from(channels > 1)]]),
            );
        }
        if frames.is_empty() {
            return Err(Error::Msg(
                "cannot read the song: it has no sound".to_owned(),
            ));
        }
        Ok(Self::new(sample_rate, frames))
    }

    pub fn sample_rate(&self) -> SampleRate {
        self.sample_rate
    }

    pub fn length(&self) -> FramePosition {
        #[allow(clippy::cast_precision_loss)] // a song is far shorter than 2^52 frames
        let length = self.frames.len() as FramePosition;
        length
    }

    /// The sound at a place between two frames, on the straight line from one to the other;
    /// silence outside the song.
    pub fn at(&self, position: FramePosition) -> Frame {
        if position < 0.0 {
            return [0.0; 2];
        }
        let before = position.floor();
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // checked above
        let index = before as usize;
        let (Some(a), Some(b)) = (self.frames.get(index), self.frames.get(index + 1)) else {
            return self.frames.get(index).copied().unwrap_or([0.0; 2]);
        };
        #[allow(clippy::cast_possible_truncation)] // a fraction between 0 and 1
        let part = (position - before) as f32;
        [a[0] + (b[0] - a[0]) * part, a[1] + (b[1] - a[1]) * part]
    }
}

#[cfg(test)]
#[allow(clippy::expect_used)] // test fixtures: panicking is the failure mode
mod tests {
    use super::*;

    #[test]
    fn reads_between_two_frames_and_is_silent_outside() {
        let song = Song::new(44_100, vec![[0.0, 1.0], [1.0, 0.0]]);
        let cases = [
            (-1.0, [0.0, 0.0]),
            (0.0, [0.0, 1.0]),
            (0.25, [0.25, 0.75]),
            (1.0, [1.0, 0.0]),
            (2.0, [0.0, 0.0]),
        ];
        for (position, heard) in cases {
            assert_eq!(song.at(position), heard, "{position}");
        }
    }

    #[test]
    fn decodes_a_file_with_one_channel_onto_both_sides() {
        let dir = std::env::temp_dir().join(format!("manplay-perform-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("dir");
        let path = dir.join("mono.wav");
        let samples = [0.0_f32, 0.5, -0.5, 0.25];
        let mut wav = crate::playback::wav_header(48_000, 1, samples.len() as u64 * 4);
        wav.extend(samples.iter().flat_map(|s| s.to_le_bytes()));
        std::fs::write(&path, wav).expect("write");

        let song = Song::decode(&path).expect("decodes");
        let _ = std::fs::remove_dir_all(&dir);

        assert_eq!(song.sample_rate(), 48_000);
        assert_eq!(song.frames, samples.map(|s| [s, s]));
    }

    #[test]
    fn refuses_a_song_with_no_sound() {
        let dir = std::env::temp_dir().join(format!("manplay-perform-0-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("dir");
        let path = dir.join("silent.wav");
        std::fs::write(&path, crate::playback::wav_header(48_000, 2, 0)).expect("write");

        let refused = Song::decode(&path);
        let _ = std::fs::remove_dir_all(&dir);

        assert!(refused.is_err());
    }

    #[test]
    fn refuses_a_file_that_is_no_song() {
        let dir = std::env::temp_dir().join(format!("manplay-perform-no-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("dir");
        let path = dir.join("notes.wav");
        std::fs::write(&path, b"not a song").expect("write");

        let refused = Song::decode(&path);
        let _ = std::fs::remove_dir_all(&dir);

        assert!(refused.is_err());
    }
}
