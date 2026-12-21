//! The performance page's commands and events.
//!
//! - `perform_start { output }` opens the sound card the choice comes to and looks for a
//!   controller; `perform_stop` closes them. `perform_outputs` lists the sound outputs plugged
//!   in, and `perform_set_output { output }` moves the decks to another while they play.
//! - `perform_control` is the page's own knobs and buttons; `perform_load` puts a library song
//!   on a deck and answers when the deck has it.
//! - `perform-state` tells the page how the decks stand about thirty times a second, and
//!   `perform-browse` passes on the controller's browse knob and LOAD buttons.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager};

use super::control::{Browse, Control, Deck};
use super::library::{self, TrackId};
use super::output;
use super::runtime::{Performance, Surroundings};
use super::session::{HotCueChanges, OutputChoice, OutputDevice, PerformState};
use super::song::Song;
use crate::error::Error;

const STATE_EVENT: &str = "perform-state";
const BROWSE_EVENT: &str = "perform-browse";

/// How long a load waits for a streamed song another part of the app is downloading.
const DOWNLOAD_WAIT: Duration = Duration::from_secs(120);
const DOWNLOAD_LOOK_EVERY: Duration = Duration::from_millis(500);

struct App(AppHandle);

impl Surroundings for App {
    fn show(&self, state: &PerformState) {
        if let Err(e) = self.0.emit(STATE_EVENT, state) {
            log::debug!("the page did not take the decks' state: {e}");
        }
    }

    fn browse(&self, browse: Browse) {
        if let Err(e) = self.0.emit(BROWSE_EVENT, browse) {
            log::debug!("the page did not take the browse knob: {e}");
        }
    }

    fn keep_hot_cues(&self, changes: &HotCueChanges) {
        let state = self.0.state::<crate::AppState>();
        let kept = state
            .db
            .lock()
            .map_err(|_| Error::Lock)
            .and_then(|mut conn| {
                library::write_hot_cues(&mut conn, &changes.audio_print, &changes.changes)
            });
        if let Err(e) = kept {
            log::warn!("hot cues set on a deck were not kept: {e}");
        }
    }
}

fn performance(app: &AppHandle) -> tauri::State<'_, Performance> {
    if app.try_state::<Performance>().is_none() {
        app.manage(Performance::default());
    }
    app.state::<Performance>()
}

/// Starts the decks on the output `output` comes to. The choice comes with the start so the
/// first card opened is the chosen one; again while running, it only moves the decks there.
#[tauri::command]
pub async fn perform_start(app: AppHandle, output: OutputChoice) -> Result<PerformState, Error> {
    tauri::async_runtime::spawn_blocking(move || {
        performance(&app).start(Arc::new(App(app.clone())), output)
    })
    .await
    .map_err(|e| Error::Msg(format!("performance mode did not start: {e}")))?
}

#[tauri::command]
pub async fn perform_outputs() -> Result<Vec<OutputDevice>, Error> {
    tauri::async_runtime::spawn_blocking(output::devices)
        .await
        .map_err(|e| Error::Msg(format!("the sound outputs were not listed: {e}")))
}

#[tauri::command]
pub async fn perform_set_output(
    app: AppHandle,
    output: OutputChoice,
) -> Result<PerformState, Error> {
    tauri::async_runtime::spawn_blocking(move || performance(&app).set_output(output))
        .await
        .map_err(|e| Error::Msg(format!("the sound output did not change: {e}")))?
}

#[tauri::command]
pub async fn perform_stop(app: AppHandle) -> Result<(), Error> {
    tauri::async_runtime::spawn_blocking(move || performance(&app).stop())
        .await
        .map_err(|e| Error::Msg(format!("performance mode did not stop: {e}")))?
}

#[tauri::command]
pub fn perform_control(app: AppHandle, control: Control) -> Result<(), Error> {
    performance(&app).control(control)
}

#[tauri::command]
pub async fn perform_load(app: AppHandle, deck: Deck, track_id: TrackId) -> Result<(), Error> {
    let path = song_file(&app, track_id).await?;
    let facts = {
        let state = app.state::<crate::AppState>();
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        library::deck_song_facts(&conn, track_id)?
    };
    let song = tauri::async_runtime::spawn_blocking(move || Song::decode(&path))
        .await
        .map_err(|e| Error::Msg(format!("the song was not read: {e}")))??;
    let answer = performance(&app).load(deck, Arc::new(song), facts)?;
    answer
        .await
        .map_err(|_| Error::Msg("Performance mode was turned off.".to_owned()))?
}

/// The song's file on this device: in the library folder, or in the stream cache, downloaded
/// now when it is not there yet.
async fn song_file(app: &AppHandle, track_id: TrackId) -> Result<PathBuf, Error> {
    let not_here = || Error::Msg("This song is not on this device".to_owned());
    let source = {
        let state = app.state::<crate::AppState>();
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        crate::source_of(&conn, track_id)?
    };
    let streamed = match source {
        crate::Source::File(path) => {
            let path = PathBuf::from(path);
            return if path.is_file() {
                Ok(path)
            } else {
                Err(Error::Msg("This song's file is missing.".to_owned()))
            };
        }
        crate::Source::Streamed(streamed) => streamed,
    };
    let cache = crate::stream_cache_of(app)?;
    let started = std::time::Instant::now();
    loop {
        if let Some(file) = cache.cached(&streamed.audio_fp, streamed.extension()) {
            return Ok(file);
        }
        if let Some(file) = crate::fill_stream_cache(app, &streamed).await? {
            return Ok(file);
        }
        // Nothing came down: either the player is downloading it right now, or it is not on
        // the Remote Library either.
        let coming = crate::FILLING
            .lock()
            .map_err(|_| Error::Lock)?
            .contains(&streamed.audio_fp);
        if !coming || started.elapsed() > DOWNLOAD_WAIT {
            return Err(not_here());
        }
        tokio::time::sleep(DOWNLOAD_LOOK_EVERY).await;
    }
}
