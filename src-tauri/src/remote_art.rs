//! The cover inside a song on a destination, read without downloading the song: only the parts
//! of the file that hold its tags are fetched.

use std::collections::HashMap;
use std::io::{Error as IoError, Read, Seek, SeekFrom};

use lofty::config::ParseOptions;
use lofty::file::TaggedFileExt;
use lofty::probe::Probe;

/// How much is fetched at a time: most embedded covers fit in one or two.
const BLOCK: u64 = 256 * 1024;
/// Reading stops after this much, so a file with broken tags is not downloaded whole.
const MOST: u64 = 16 * 1024 * 1024;

/// A file read by ranges, as if it were here.
struct RangedFile<F> {
    /// Gives `len` bytes from `start`.
    fetch: F,
    size: u64,
    at: u64,
    blocks: HashMap<u64, Vec<u8>>,
}

impl<F: FnMut(u64, u64) -> Option<Vec<u8>>> RangedFile<F> {
    fn block(&mut self, index: u64) -> std::io::Result<&[u8]> {
        if !self.blocks.contains_key(&index) {
            if self.blocks.len() as u64 * BLOCK >= MOST {
                return Err(IoError::other("the tags are too far into the file"));
            }
            let start = index * BLOCK;
            let bytes = (self.fetch)(start, BLOCK.min(self.size - start))
                .ok_or_else(|| IoError::other("the folder's server did not answer"))?;
            self.blocks.insert(index, bytes);
        }
        self.blocks
            .get(&index)
            .map(Vec::as_slice)
            .ok_or_else(|| IoError::other("no block"))
    }
}

impl<F: FnMut(u64, u64) -> Option<Vec<u8>>> Read for RangedFile<F> {
    fn read(&mut self, out: &mut [u8]) -> std::io::Result<usize> {
        if self.at >= self.size || out.is_empty() {
            return Ok(0);
        }
        let (index, offset) = (self.at / BLOCK, self.at % BLOCK);
        let offset = usize::try_from(offset).map_err(IoError::other)?;
        let held = self.block(index)?.get(offset..).unwrap_or_default();
        let len = held.len().min(out.len());
        out[..len].copy_from_slice(&held[..len]);
        self.at += len as u64;
        Ok(len)
    }
}

impl<F> Seek for RangedFile<F> {
    fn seek(&mut self, to: SeekFrom) -> std::io::Result<u64> {
        let at = match to {
            SeekFrom::Start(at) => Some(at),
            SeekFrom::End(by) => self.size.checked_add_signed(by),
            SeekFrom::Current(by) => self.at.checked_add_signed(by),
        };
        self.at = at.ok_or_else(|| IoError::other("before the start of the file"))?;
        Ok(self.at)
    }
}

/// What looking for the cover inside a file on a destination found.
#[derive(Debug, PartialEq, Eq)]
pub enum Embedded {
    Found(Vec<u8>),
    /// The file was read and has none.
    Absent,
    /// The file could not be read: ask again another time.
    Unreadable,
}

/// The first picture in the tags of a file of `size` bytes that `fetch` reads parts of.
pub fn embedded(size: u64, fetch: impl FnMut(u64, u64) -> Option<Vec<u8>>) -> Embedded {
    let file = RangedFile {
        fetch,
        size,
        at: 0,
        blocks: HashMap::new(),
    };
    let tagged = Probe::new(file)
        .options(ParseOptions::new().read_properties(false))
        .guess_file_type()
        .map_err(Into::into)
        .and_then(Probe::read);
    match tagged {
        Ok(tagged) => tagged
            .tags()
            .iter()
            .find_map(|tag| tag.pictures().first())
            .map_or(Embedded::Absent, |p| Embedded::Found(p.data().to_vec())),
        Err(_) => Embedded::Unreadable,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An ID3v2.3 tag holding one picture of `picture` bytes, then MP3 frames.
    fn mp3_with_cover(picture: &[u8], audio: usize) -> Vec<u8> {
        let mut frame = vec![0u8];
        frame.extend_from_slice(b"image/jpeg\0\x03\0");
        frame.extend_from_slice(picture);
        let mut tag = b"APIC".to_vec();
        tag.extend_from_slice(&u32::try_from(frame.len()).unwrap_or(0).to_be_bytes());
        tag.extend_from_slice(&[0, 0]);
        tag.extend_from_slice(&frame);
        let size = u32::try_from(tag.len()).unwrap_or(0);
        let mut out = b"ID3\x03\0\0".to_vec();
        for shift in [21, 14, 7, 0] {
            out.push(u8::try_from((size >> shift) & 0x7f).unwrap_or(0));
        }
        out.extend_from_slice(&tag);
        // MPEG-1 layer III, 128 kbit/s, 44.1 kHz: 417 bytes a frame.
        while out.len() < tag.len() + 10 + audio {
            out.extend_from_slice(&[0xFF, 0xFB, 0x90, 0x00]);
            out.extend_from_slice(&[0u8; 413]);
        }
        out
    }

    #[test]
    fn the_cover_comes_without_the_rest_of_the_song() {
        let picture = [&[0xFF, 0xD8, 0xFF][..], &vec![7u8; 300_000]].concat();
        let file = mp3_with_cover(&picture, 8_000_000);
        let mut fetched = 0;
        let found = embedded(file.len() as u64, |start, len| {
            fetched += len;
            let start = usize::try_from(start).ok()?;
            file.get(start..start + usize::try_from(len).ok()?)
                .map(<[u8]>::to_vec)
        });
        assert_eq!(found, Embedded::Found(picture));
        assert!(fetched < 2_000_000, "fetched {fetched} bytes");
    }

    #[test]
    fn a_song_without_a_cover_and_one_out_of_reach_are_told_apart() {
        let file = mp3_with_cover(&[], 100_000);
        let without = &file[file.len() - 90_000 + (90_000 % 417)..];
        let start = without.windows(2).position(|w| w == [0xFF, 0xFB]);
        let bare = &without[start.unwrap_or(0)..];
        assert_eq!(
            embedded(bare.len() as u64, |start, len| {
                let start = usize::try_from(start).ok()?;
                bare.get(start..start + usize::try_from(len).ok()?)
                    .map(<[u8]>::to_vec)
            }),
            Embedded::Absent
        );
        assert_eq!(embedded(1_000_000, |_, _| None), Embedded::Unreadable);
    }
}
