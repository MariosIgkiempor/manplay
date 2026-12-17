//! What this device can do. The one place that knows whether manplay runs on a phone: everything
//! else asks [`this`] about the one thing it needs.
//!
//! `MANPLAY_DEVICE=phone` makes a computer's build behave as a phone, with its own data folder
//! and its own keychain entries, so it never opens the real library.

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};

use crate::error::Error;

/// Where this device's songs are.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Songs {
    /// In a library folder on this device.
    Folder,
    /// On the shared library's destination: every song is streamed, and there is no library folder.
    Streamed,
}

/// How USB drives are reached.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Drives {
    /// The system lists them.
    Listed,
    /// The person picks the drive in the system's picker, and it cannot be ejected from here.
    Picked,
}

/// What plays the sound.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Player {
    /// The page's own `<audio>`.
    Page,
    /// The system's player (`player.rs`), which goes on while the page sleeps.
    Native,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(clippy::struct_excessive_bools)] // four separate abilities, not states of one thing
pub struct Device {
    pub songs: Songs,
    pub drives: Drives,
    pub player: Player,
    /// Whether ffmpeg is there to convert songs.
    pub converts: bool,
    /// Whether the app updates itself (`TestFlight` does it on a phone).
    pub updates_itself: bool,
}

const COMPUTER: Device = Device {
    songs: Songs::Folder,
    drives: Drives::Listed,
    player: Player::Page,
    converts: true,
    updates_itself: true,
};

const PHONE: Device = Device {
    songs: Songs::Streamed,
    drives: Drives::Picked,
    player: Player::Native,
    converts: false,
    updates_itself: false,
};

/// A computer's build told to behave as a phone, to try it without one: the page plays the
/// sound and drives are listed, as the system's player and picker are not there.
const REHEARSAL: Device = Device {
    drives: Drives::Listed,
    player: Player::Page,
    ..PHONE
};

fn rehearsing() -> bool {
    !cfg!(mobile) && std::env::var_os("MANPLAY_DEVICE").is_some_and(|v| v == "phone")
}

pub fn this() -> Device {
    if cfg!(mobile) {
        PHONE
    } else if rehearsing() {
        REHEARSAL
    } else {
        COMPUTER
    }
}

impl Device {
    /// Whether every song is streamed, with no library folder.
    pub fn streams_everything(self) -> bool {
        self.songs == Songs::Streamed
    }
}

/// The made-up library folder of a device without one. It never exists on disk: `tracks.path` is
/// a name below it, so an iPhone moving the app's folder in an update changes nothing.
pub const NO_FOLDER: &str = "/manplay";

/// The app's data folder; a rehearsal's is its own.
pub fn data_dir(app: &AppHandle) -> Result<PathBuf, Error> {
    Ok(apart(app.path().app_data_dir()?))
}

/// The app's cache folder; a rehearsal's is its own.
pub fn cache_dir(app: &AppHandle) -> Result<PathBuf, Error> {
    Ok(apart(app.path().app_cache_dir()?))
}

fn apart(dir: PathBuf) -> PathBuf {
    if rehearsing() { beside(&dir) } else { dir }
}

/// `dir` with `-phone` after its name.
fn beside(dir: &Path) -> PathBuf {
    let mut name = dir.file_name().unwrap_or_default().to_os_string();
    name.push("-phone");
    dir.with_file_name(name)
}

/// The keychain service a secret is saved under; a rehearsal's is its own, because both would
/// otherwise call their first destination `target-1`.
pub fn keychain_service(service: &str) -> String {
    if rehearsing() {
        format!("{service}-phone")
    } else {
        service.to_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_rehearsal_keeps_its_data_beside_the_real_library() {
        assert_eq!(
            beside(Path::new("/Users/me/Library/dev.manplay.app")),
            Path::new("/Users/me/Library/dev.manplay.app-phone")
        );
    }

    #[test]
    fn only_a_phone_has_no_library_folder() {
        for (device, streams) in [(COMPUTER, false), (PHONE, true), (REHEARSAL, true)] {
            assert_eq!(device.streams_everything(), streams, "{device:?}");
        }
    }
}
