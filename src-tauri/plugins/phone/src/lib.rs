//! What dubpl8 needs from iOS that Rust cannot do itself: playing songs while the page sleeps,
//! the system's pickers for a USB drive, songs and a picture, and a little time to finish a sync
//! when the app is left. Swift does the work (`ios/Sources`); this crate is its types.

#![cfg(target_os = "ios")]

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use serde::{Deserialize, Serialize, de::DeserializeOwned};
use tauri::Wry;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};

tauri::ios_plugin_binding!(init_plugin_manplay_phone);

static PHONE: OnceLock<PluginHandle<Wry>> = OnceLock::new();
static MODEL: OnceLock<String> = OnceLock::new();

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("the phone's part of dubpl8 has not started")]
    NotStarted,
    #[error("{0}")]
    Refused(#[from] tauri::plugin::mobile::PluginInvokeError),
}

/// Seconds into a song.
pub type Seconds = f64;

/// Names a place in the queue, so a song that is in it twice is told apart.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct SongKey(pub u64);

/// A song for the system's player.
#[derive(Debug, Clone, Serialize)]
pub struct Song {
    pub key: SongKey,
    /// A file's path, or an `http` address on this device.
    pub url: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration: Option<Seconds>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PlayerEventKind {
    /// Play state, position or length changed.
    State,
    /// The next song started on its own.
    Advanced,
    /// The last song ended.
    Ended,
    Failed,
    /// Next was pressed on the lock screen or on headphones.
    Next,
    Previous,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PlayerEvent {
    pub kind: PlayerEventKind,
    pub key: Option<SongKey>,
    pub playing: bool,
    pub position: Seconds,
    pub duration: Seconds,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AppEventKind {
    /// The app was left. It may be stopped a few seconds from now; [`done_after_leaving`] gives
    /// the rest of that time back.
    Left,
    Opened,
}

#[derive(Debug, Clone, Copy, Deserialize)]
struct AppEvent {
    kind: AppEventKind,
}

/// A drive or folder the person picked.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Drive {
    pub id: String,
    pub name: String,
    pub mount: PathBuf,
    pub filesystem: String,
    pub total_bytes: u64,
    pub free_bytes: u64,
    pub writable: bool,
}

pub fn init() -> TauriPlugin<Wry> {
    Builder::new("manplay-phone")
        .setup(|_, api| {
            let handle = api.register_ios_plugin(init_plugin_manplay_phone)?;
            let _ = PHONE.set(handle);
            Ok(())
        })
        .build()
}

fn call<T: DeserializeOwned>(command: &str, payload: impl Serialize) -> Result<T, Error> {
    Ok(PHONE
        .get()
        .ok_or(Error::NotStarted)?
        .run_mobile_plugin(command, payload)?)
}

async fn ask<T: DeserializeOwned>(command: &str, payload: impl Serialize) -> Result<T, Error> {
    Ok(PHONE
        .get()
        .ok_or(Error::NotStarted)?
        .run_mobile_plugin_async(command, payload)
        .await?)
}

/// A channel that reads what Swift sends as `T`.
fn channel<T: DeserializeOwned>(heard: impl Fn(T) + Send + Sync + 'static) -> Channel {
    Channel::new(move |body| {
        if let InvokeResponseBody::Json(json) = body {
            match InvokeResponseBody::Json(json).deserialize::<T>() {
                Ok(event) => heard(event),
                Err(e) => log::warn!("the phone said something unreadable: {e}"),
            }
        }
        Ok(())
    })
}

/// Hears from the player and about the app being left and opened. The functions run on the main
/// thread, so they only pass on what they hear.
pub async fn listen(
    player: impl Fn(PlayerEvent) + Send + Sync + 'static,
    app: impl Fn(AppEventKind) + Send + Sync + 'static,
) -> Result<(), Error> {
    #[derive(Serialize)]
    struct Listen {
        player: Channel,
        app: Channel,
    }
    ask(
        "listen",
        Listen {
            player: channel(player),
            app: channel(move |event: AppEvent| app(event.kind)),
        },
    )
    .await
}

#[derive(Serialize)]
struct Nothing {}

/// Says the work after leaving the app is done, so iOS can stop it.
pub async fn done_after_leaving() -> Result<(), Error> {
    ask("doneAfterLeaving", Nothing {}).await
}

/// Plays `song` from `at` (or only loads it), with `next` ready behind it.
pub async fn load(song: &Song, next: Option<&Song>, at: Seconds, play: bool) -> Result<(), Error> {
    #[derive(Serialize)]
    struct Load<'a> {
        song: &'a Song,
        next: Option<&'a Song>,
        at: Seconds,
        play: bool,
    }
    ask(
        "load",
        Load {
            song,
            next,
            at,
            play,
        },
    )
    .await
}

pub async fn set_next(next: Option<&Song>) -> Result<(), Error> {
    #[derive(Serialize)]
    struct Next<'a> {
        next: Option<&'a Song>,
    }
    ask("setNext", Next { next }).await
}

pub async fn resume() -> Result<(), Error> {
    ask("resume", Nothing {}).await
}

pub async fn pause() -> Result<(), Error> {
    ask("pause", Nothing {}).await
}

pub async fn stop() -> Result<(), Error> {
    ask("stop", Nothing {}).await
}

pub async fn seek(to: Seconds) -> Result<(), Error> {
    #[derive(Serialize)]
    struct Seek {
        to: Seconds,
    }
    ask("seek", Seek { to }).await
}

/// `volume` from 0 to 1, below the phone's own.
pub async fn set_volume(volume: f32) -> Result<(), Error> {
    #[derive(Serialize)]
    struct Volume {
        volume: f32,
    }
    ask("setVolume", Volume { volume }).await
}

/// The cover the lock screen shows for the song at `key`: a picture file.
pub async fn set_artwork(key: SongKey, path: &Path) -> Result<(), Error> {
    #[derive(Serialize)]
    struct Artwork<'a> {
        key: SongKey,
        path: &'a Path,
    }
    ask("setArtwork", Artwork { key, path }).await
}

/// Asks the person for a drive; `None` when they cancel.
pub async fn pick_drive() -> Result<Option<Drive>, Error> {
    #[derive(Deserialize)]
    struct Picked {
        drive: Option<Drive>,
    }
    Ok(ask::<Picked>("pickDrive", Nothing {}).await?.drive)
}

/// The drives picked before that are there now. Waits for the main thread: never call it there.
pub fn drives() -> Result<Vec<Drive>, Error> {
    #[derive(Deserialize)]
    struct Drives {
        drives: Vec<Drive>,
    }
    Ok(call::<Drives>("listDrives", Nothing {})?.drives)
}

/// Stops listing a picked drive.
pub async fn forget_drive(mount: &Path) -> Result<(), Error> {
    #[derive(Serialize)]
    struct Mount<'a> {
        mount: &'a Path,
    }
    ask("forgetDrive", Mount { mount }).await
}

#[derive(Deserialize)]
struct PickedFiles {
    paths: Vec<PathBuf>,
}

/// Asks the person for songs; they are copied to a temporary folder. Empty when they cancel.
pub async fn pick_songs() -> Result<Vec<PathBuf>, Error> {
    Ok(ask::<PickedFiles>("pickSongs", Nothing {}).await?.paths)
}

/// Asks the person for a picture from the photo library, as a JPEG in a temporary folder.
pub async fn pick_picture() -> Result<Option<PathBuf>, Error> {
    Ok(ask::<PickedFiles>("pickPicture", Nothing {})
        .await?
        .paths
        .into_iter()
        .next())
}

/// Says the page has something to show, so the launch screen goes.
pub async fn page_shown() -> Result<(), Error> {
    ask("pageShown", Nothing {}).await
}

/// What a tap under the finger means.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Feel {
    /// Something opened under a long press.
    Press,
    /// A drag went far enough that letting go acts, or a choice moved on by one.
    Tick,
    Done,
    Failed,
}

pub async fn haptic(feel: Feel) -> Result<(), Error> {
    #[derive(Serialize)]
    struct Haptic {
        feel: Feel,
    }
    ask("haptic", Haptic { feel }).await
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Theme {
    System,
    Light,
    Dark,
}

/// Puts what iOS draws itself (the status bar's text, the keyboard) on the app's theme.
pub async fn set_appearance(theme: Theme) -> Result<(), Error> {
    #[derive(Serialize)]
    struct Appearance {
        theme: Theme,
    }
    ask("setAppearance", Appearance { theme }).await
}

/// Leaves a folder out of the iCloud backup.
pub async fn leave_out_of_backup(path: &Path) -> Result<(), Error> {
    #[derive(Serialize)]
    struct Out<'a> {
        path: &'a Path,
    }
    ask("leaveOutOfBackup", Out { path }).await
}

/// Opens an address in the app it belongs to; `false` when no app takes it.
pub async fn open_url(url: &str) -> Result<bool, Error> {
    #[derive(Serialize)]
    struct Url<'a> {
        url: &'a str,
    }
    #[derive(Deserialize)]
    struct Opened {
        opened: bool,
    }
    Ok(ask::<Opened>("openUrl", Url { url }).await?.opened)
}

/// Asks the phone what it is, for [`model`].
pub async fn learn_model() -> Result<(), Error> {
    #[derive(Deserialize)]
    struct Model {
        model: String,
    }
    let _ = MODEL.set(ask::<Model>("model", Nothing {}).await?.model);
    Ok(())
}

/// `iPhone` or `iPad`. Never waits for the phone: it is asked for inside a sync and on the main
/// thread, where waiting would panic or hang.
pub fn model() -> &'static str {
    MODEL.get().map_or("iPhone", String::as_str)
}
