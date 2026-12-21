//! The queue of a device whose system plays the sound (`device::Player::Native`). An iPhone's
//! page sleeps while the phone is locked, so the queue cannot be the page's there: this module
//! holds it, gives the system's player the song to play and the one after it, and tells the page
//! how it stands (`player-state` events), and remembers it for the next launch (`session`). On a
//! computer the page plays songs itself and none of this is used.

#![cfg_attr(not(target_os = "ios"), allow(dead_code))] // compiled and tested everywhere

mod session;

use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::AtomicU64;

use percent_encoding::{NON_ALPHANUMERIC, utf8_percent_encode};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use crate::db::FileState;
use crate::device;
use crate::error::Error;

type Seconds = f64;

/// Going back this far into a song starts it again instead of going to the one before.
const RESTART_AFTER: Seconds = 3.0;

/// A song in the queue, with what playing it and the lock screen need.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueuedSong {
    pub id: i64,
    pub path: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_ms: Option<i64>,
    pub file_state: FileState,
}

/// Names a place in the queue, so a song that is in it twice is told apart.
pub type Key = u64;

/// What happens when a song ends: the queue goes on and stops after its last song, starts over
/// after it, or the song plays again (`Repeat` in `audio-engine.ts`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Repeat {
    #[default]
    Off,
    All,
    One,
}

/// Why the player leaves a song: it finished by itself, or someone pressed Next.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Step {
    Ended,
    Pressed,
}

/// The position played after `index` in a queue of `length`, or none when the queue stops
/// there. Repeat one plays the song again only when it ends by itself; Next still goes on. The
/// same rule as `nextIndex` in `audio-engine.ts`.
fn next_index(length: usize, index: usize, repeat: Repeat, step: Step) -> Option<usize> {
    if index >= length {
        return None;
    }
    if repeat == Repeat::One && step == Step::Ended {
        return Some(index);
    }
    if index + 1 < length {
        return Some(index + 1);
    }
    (repeat == Repeat::All).then_some(0)
}

#[derive(Debug, Clone, PartialEq)]
struct Entry {
    key: Key,
    song: QueuedSong,
}

/// The songs to play, which one is playing, and what happens when it ends.
#[derive(Debug, Default)]
struct Queue {
    entries: Vec<Entry>,
    index: usize,
    last_key: Key,
    repeat: Repeat,
}

impl Queue {
    fn entry(&mut self, song: QueuedSong) -> Entry {
        self.last_key += 1;
        Entry {
            key: self.last_key,
            song,
        }
    }

    /// Plays these songs from `index`. False when there is no song there.
    fn start(&mut self, songs: Vec<QueuedSong>, index: usize) -> bool {
        if index >= songs.len() {
            return false;
        }
        self.entries = songs.into_iter().map(|song| self.entry(song)).collect();
        self.index = index;
        true
    }

    /// Changes the songs around the playing one, which stays the same entry. False when the song
    /// at `index` is not the one playing (it moved on meanwhile): nothing changes then.
    fn rearrange(&mut self, songs: Vec<QueuedSong>, index: usize) -> bool {
        let Some(playing) = self.current().cloned() else {
            return false;
        };
        if songs.get(index).map(|song| song.id) != Some(playing.song.id) {
            return false;
        }
        self.entries = songs.into_iter().map(|song| self.entry(song)).collect();
        self.entries[index].key = playing.key;
        self.index = index;
        true
    }

    fn current(&self) -> Option<&Entry> {
        self.entries.get(self.index)
    }

    /// The entry that plays when the current one ends by itself, readied ahead so it starts with
    /// no gap. None when that is the same entry again: it is loaded again once it has ended.
    fn following(&self) -> Option<&Entry> {
        next_index(self.entries.len(), self.index, self.repeat, Step::Ended)
            .filter(|&index| index != self.index)
            .and_then(|index| self.entries.get(index))
    }

    /// Moves to the entry played after the current one. The same entry played again takes a new
    /// key, as every song loaded does. False when the queue stops here.
    fn step(&mut self, step: Step) -> bool {
        let Some(index) = next_index(self.entries.len(), self.index, self.repeat, step) else {
            return false;
        };
        if index == self.index {
            self.last_key += 1;
            let key = self.last_key;
            if let Some(entry) = self.entries.get_mut(index) {
                entry.key = key;
            }
        }
        self.go_to(index)
    }

    fn go_to(&mut self, index: usize) -> bool {
        let there = index < self.entries.len();
        if there {
            self.index = index;
        }
        there
    }

    /// The player moved on to the entry `key`.
    fn advanced_to(&mut self, key: Key) -> bool {
        self.entries
            .iter()
            .position(|entry| entry.key == key)
            .is_some_and(|index| self.go_to(index))
    }

    /// Lets go of the songs; the repeat setting stays, it is not the queue's.
    fn clear(&mut self) {
        self.entries.clear();
        self.index = 0;
    }
}

/// How the player stands, for the page.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerState {
    /// The songs in the queue, by track id.
    queue: Vec<i64>,
    index: usize,
    playing: bool,
    position: Seconds,
    duration: Seconds,
    error: Option<String>,
    /// Changes each time another song (or the same one again) is loaded.
    key: Option<Key>,
    repeat: Repeat,
}

#[derive(Default)]
pub struct Player {
    queue: Mutex<Queue>,
    state: Mutex<PlayerState>,
    /// Counts loads, so one that was overtaken while its song was looked up gives way.
    loads: AtomicU64,
    /// What is remembered for the next launch; taken after `state`, never before it.
    session: Mutex<session::Saver>,
}

/// Where the queue is remembered on this device.
fn session_dir(app: &AppHandle) -> Result<PathBuf, Error> {
    Ok(device::data_dir(app)?.join("player"))
}

impl Player {
    fn with_queue<T>(&self, work: impl FnOnce(&mut Queue) -> T) -> Result<T, Error> {
        Ok(work(&mut *self.queue.lock().map_err(|_| Error::Lock)?))
    }

    /// Changes the state, tells the page and remembers it. The session is decided while the state
    /// is held, so what is written follows the order of the changes, and written after it is let
    /// go, so the system's player is not kept waiting on the disk. A write that fails is logged:
    /// the player goes on.
    fn change(&self, app: &AppHandle, work: impl FnOnce(&mut PlayerState)) -> Result<(), Error> {
        let (state, kept) = {
            let mut state = self.state.lock().map_err(|_| Error::Lock)?;
            work(&mut state);
            {
                let queue = self.queue.lock().map_err(|_| Error::Lock)?;
                state.queue = queue.entries.iter().map(|e| e.song.id).collect();
                state.index = queue.index;
                state.key = queue.current().map(|e| e.key);
                state.repeat = queue.repeat;
            }
            let kept = self.session.lock().ok().map(|mut saver| {
                let writes = saver.saw(&state);
                (saver, writes)
            });
            (state.clone(), kept)
        };
        let _ = app.emit("player-state", state);
        if let Some((_saver, writes)) = kept.filter(|(_, writes)| !writes.is_empty()) {
            let written = session_dir(app).and_then(|dir| {
                writes
                    .iter()
                    .try_for_each(|write| session::apply(&dir, write))
                    .map_err(Error::from)
            });
            if let Err(e) = written {
                log::warn!("the queue could not be remembered: {e}");
            }
        }
        Ok(())
    }

    fn position(&self) -> Seconds {
        self.state.lock().map_or(0.0, |state| state.position)
    }
}

/// The address the system's player loads `source` from: `source` is what `stream_source` says, a
/// file or `remote:<destination id>/<path>`, which the server on this device answers for.
fn address(source: &str, server: Option<&str>) -> Result<String, Error> {
    let Some(remote) = source.strip_prefix("remote:") else {
        return Ok(source.to_owned());
    };
    let server = server
        .ok_or_else(|| Error::Msg("songs cannot stream: the local server is down".to_owned()))?;
    let path: Vec<String> = remote
        .split('/')
        .map(|part| utf8_percent_encode(part, NON_ALPHANUMERIC).to_string())
        .collect();
    Ok(format!("{server}/remote/{}", path.join("/")))
}

#[cfg(target_os = "ios")]
mod native {
    use std::path::Path;
    use std::sync::atomic::Ordering;

    use manplay_phone as phone;
    use tauri::Manager;

    use super::{
        AppHandle, Entry, Error, FileState, Key, Player, RESTART_AFTER, Seconds, Step, address,
    };
    use crate::{AppState, device};

    impl From<phone::Error> for Error {
        fn from(e: phone::Error) -> Self {
            Self::Msg(e.to_string())
        }
    }

    async fn song_of(app: &AppHandle, entry: &Entry) -> Result<phone::Song, Error> {
        let song = &entry.song;
        let source = match song.file_state {
            FileState::Streamed => {
                crate::stream_source(app.clone(), app.state::<AppState>(), song.id).await?
            }
            FileState::Here => song.path.clone(),
        };
        #[allow(clippy::cast_precision_loss)] // a song's length is far below 2^52 ms
        let duration = song.duration_ms.map(|ms| ms as Seconds / 1000.0);
        Ok(phone::Song {
            key: phone::SongKey(entry.key),
            url: address(&source, crate::local_audio_server(app).as_deref())?,
            title: song.title.clone(),
            artist: song.artist.clone(),
            album: song.album.clone(),
            duration,
        })
    }

    /// Loads the queue's current song into the system's player, then the one after it.
    pub async fn load(app: &AppHandle, at: Seconds, play: bool) -> Result<(), Error> {
        let player = app.state::<Player>();
        let load = player.loads.fetch_add(1, Ordering::SeqCst) + 1;
        let Some(entry) = player.with_queue(|q| q.current().cloned())? else {
            return Ok(());
        };
        #[allow(clippy::cast_precision_loss)]
        let duration = entry.song.duration_ms.unwrap_or(0) as Seconds / 1000.0;
        player.change(app, |state| {
            state.error = None;
            state.position = at;
            state.duration = duration;
        })?;
        let loaded = async {
            let song = song_of(app, &entry).await?;
            if player.loads.load(Ordering::SeqCst) != load {
                return Ok(());
            }
            Ok::<_, Error>(phone::load(&song, None, at, play).await?)
        }
        .await;
        if player.loads.load(Ordering::SeqCst) != load {
            return Ok(());
        }
        if let Err(e) = loaded {
            let _ = phone::stop().await;
            return fail(app, &e.to_string());
        }
        ready_next(app);
        show_cover(app, &entry);
        Ok(())
    }

    fn fail(app: &AppHandle, why: &str) -> Result<(), Error> {
        log::warn!("a song could not be played: {why}");
        app.state::<Player>().change(app, |state| {
            state.playing = false;
            state.error = Some(why.to_owned());
        })
    }

    /// Gives the player the song after the current one, once it is downloaded: it then starts
    /// with no gap, and without the network, while the phone is locked.
    pub fn ready_next(app: &AppHandle) {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let player = app.state::<Player>();
            // The playing song comes down whole first: a second download at the same time would
            // take half the link from the song the player is waiting on.
            let current = player
                .with_queue(|q| q.current().cloned())
                .unwrap_or_default();
            if let Some(current) = current.filter(|e| e.song.file_state == FileState::Streamed) {
                if let Err(e) = crate::download_to_play(&app, current.song.id).await {
                    log::info!("could not fetch the playing song: {e}");
                }
                // Another song started meanwhile, and readies its own next one.
                if player
                    .with_queue(|q| q.current().map(|e| e.key))
                    .ok()
                    .flatten()
                    != Some(current.key)
                {
                    return;
                }
            }
            let following = |player: &Player| {
                player
                    .with_queue(|q| q.following().cloned())
                    .unwrap_or_default()
            };
            let Some(entry) = following(&player) else {
                let _ = phone::set_next(None).await;
                return;
            };
            if entry.song.file_state == FileState::Streamed
                && let Err(e) = crate::download_to_play(&app, entry.song.id).await
            {
                log::info!("could not fetch the next song ahead: {e}");
            }
            // The queue may have changed while it came down.
            if following(&player).map(|e| e.key) != Some(entry.key) {
                return;
            }
            let readied = async {
                Ok::<_, Error>(phone::set_next(Some(&song_of(&app, &entry).await?)).await?)
            };
            if let Err(e) = readied.await {
                log::info!("the next song is not ready: {e}");
            }
        });
    }

    /// Puts the song's cover on the lock screen.
    fn show_cover(app: &AppHandle, entry: &Entry) {
        let (app, id, key): (_, _, Key) = (app.clone(), entry.song.id, entry.key);
        std::thread::spawn(move || {
            let shown = || -> Option<std::path::PathBuf> {
                let bytes = crate::cover_of_track(&app, id)?;
                let file = device::cache_dir(&app).ok()?.join("now-playing.jpg");
                std::fs::write(&file, bytes).ok()?;
                Some(file)
            };
            if let Some(file) = shown() {
                let file: &Path = &file;
                let _ =
                    tauri::async_runtime::block_on(phone::set_artwork(phone::SongKey(key), file));
            }
        });
    }

    pub async fn next(app: &AppHandle) -> Result<(), Error> {
        advance(app, Step::Pressed).await.map(|_| ())
    }

    /// Plays the song after the current one. False when the queue stops here.
    async fn advance(app: &AppHandle, step: Step) -> Result<bool, Error> {
        let player = app.state::<Player>();
        let moved = player.with_queue(|q| q.step(step))?;
        if moved {
            load(app, 0.0, true).await?;
        }
        Ok(moved)
    }

    pub async fn previous(app: &AppHandle) -> Result<(), Error> {
        let player = app.state::<Player>();
        let restart = player.position() > RESTART_AFTER;
        if !restart && player.with_queue(|q| q.index > 0 && q.go_to(q.index - 1))? {
            return load(app, 0.0, true).await;
        }
        Ok(phone::seek(0.0).await?)
    }

    pub async fn clear(app: &AppHandle) -> Result<(), Error> {
        let player = app.state::<Player>();
        player.loads.fetch_add(1, Ordering::SeqCst);
        player.with_queue(super::Queue::clear)?;
        phone::stop().await?;
        player.change(app, |state| *state = super::PlayerState::default())
    }

    /// What the system's player said.
    pub async fn heard(app: &AppHandle, event: phone::PlayerEvent) -> Result<(), Error> {
        use phone::PlayerEventKind as Kind;
        let player = app.state::<Player>();
        let playing_key = player.with_queue(|q| q.current().map(|e| e.key))?;
        let about_current = event.key.map(|key| key.0) == playing_key;
        match event.kind {
            Kind::State if about_current => player.change(app, |state| {
                state.playing = event.playing;
                state.position = event.position;
                state.duration = event.duration;
                if event.playing {
                    state.error = None;
                }
            }),
            Kind::Advanced => {
                let moved = event.key.is_some_and(|key| {
                    player.with_queue(|q| q.advanced_to(key.0)).unwrap_or(false)
                });
                if moved {
                    player.change(app, |state| {
                        state.playing = event.playing;
                        state.position = event.position;
                        state.duration = event.duration;
                        state.error = None;
                    })?;
                    ready_next(app);
                    if let Some(entry) = player.with_queue(|q| q.current().cloned())? {
                        show_cover(app, &entry);
                    }
                }
                Ok(())
            }
            // The next song was not ready in time, or it is this one again: it is loaded now.
            Kind::Ended if about_current => {
                if advance(app, Step::Ended).await? {
                    Ok(())
                } else {
                    clear(app).await
                }
            }
            Kind::Failed if about_current => {
                fail(app, &event.message.unwrap_or_else(|| "unknown".to_owned()))
            }
            Kind::Next => next(app).await,
            Kind::Previous => previous(app).await,
            // About a song that was replaced meanwhile.
            Kind::State | Kind::Ended | Kind::Failed => Ok(()),
        }
    }

    pub async fn resume() -> Result<(), Error> {
        Ok(phone::resume().await?)
    }

    pub async fn pause() -> Result<(), Error> {
        Ok(phone::pause().await?)
    }

    pub async fn seek(to: Seconds) -> Result<(), Error> {
        Ok(phone::seek(to).await?)
    }
}

/// A computer's page plays songs itself and never asks for these.
#[cfg(not(target_os = "ios"))]
#[allow(clippy::unused_async)] // the same shape as the phone's
mod native {
    use super::{AppHandle, Error, Seconds};

    fn not_here<T>() -> Result<T, Error> {
        Err(Error::Msg("this device plays songs in the page".to_owned()))
    }
    pub async fn load(_: &AppHandle, _: Seconds, _: bool) -> Result<(), Error> {
        not_here()
    }
    pub fn ready_next(_: &AppHandle) {}
    pub async fn next(_: &AppHandle) -> Result<(), Error> {
        not_here()
    }
    pub async fn previous(_: &AppHandle) -> Result<(), Error> {
        not_here()
    }
    pub async fn resume() -> Result<(), Error> {
        not_here()
    }
    pub async fn pause() -> Result<(), Error> {
        not_here()
    }
    pub async fn seek(_: Seconds) -> Result<(), Error> {
        not_here()
    }
}

#[cfg(target_os = "ios")]
pub use native::heard;

/// Plays `queue` from `index`, `at` seconds in; with `play` off the song is only loaded.
#[tauri::command]
pub async fn player_play(
    app: AppHandle,
    player: State<'_, Player>,
    queue: Vec<QueuedSong>,
    index: usize,
    at: Seconds,
    play: bool,
) -> Result<(), Error> {
    if player.with_queue(|q| q.start(queue, index))? {
        native::load(&app, at, play).await?;
    }
    Ok(())
}

/// Changes the songs around the playing one, which is at `index` of `queue`.
#[tauri::command]
pub async fn player_set_queue(
    app: AppHandle,
    player: State<'_, Player>,
    queue: Vec<QueuedSong>,
    index: usize,
) -> Result<(), Error> {
    if player.with_queue(|q| q.rearrange(queue, index))? {
        native::ready_next(&app);
    }
    // Told either way: a page that was behind hears how the queue really stands.
    player.change(&app, |_| {})
}

#[tauri::command]
pub async fn player_next(app: AppHandle) -> Result<(), Error> {
    native::next(&app).await
}

#[tauri::command]
pub async fn player_previous(app: AppHandle) -> Result<(), Error> {
    native::previous(&app).await
}

#[tauri::command]
pub async fn player_resume() -> Result<(), Error> {
    native::resume().await
}

#[tauri::command]
pub async fn player_pause() -> Result<(), Error> {
    native::pause().await
}

#[tauri::command]
pub async fn player_seek(to: Seconds) -> Result<(), Error> {
    native::seek(to).await
}

/// What happens when a song ends, from now on; the song readied ahead changes with it.
#[tauri::command]
pub async fn player_set_repeat(
    app: AppHandle,
    player: State<'_, Player>,
    repeat: Repeat,
) -> Result<(), Error> {
    player.with_queue(|q| q.repeat = repeat)?;
    native::ready_next(&app);
    player.change(&app, |_| {})
}

/// How the player stands, for a page that was just opened.
#[tauri::command]
pub async fn player_state(player: State<'_, Player>) -> Result<PlayerState, Error> {
    Ok(player.state.lock().map_err(|_| Error::Lock)?.clone())
}

/// The queue and position remembered at the last run, for the page to put back paused at launch;
/// none when nothing was playing.
#[tauri::command]
pub async fn player_session(app: AppHandle) -> Result<Option<session::Stored>, Error> {
    Ok(session::read(&session_dir(&app)?))
}

/// Remembers the queue as it was before shuffle mixed it, to put it back after a relaunch; none
/// when it is not shuffled. The page knows it; the queue here is only ever the shuffled one.
#[tauri::command]
pub async fn player_set_source(
    app: AppHandle,
    player: State<'_, Player>,
    source: Option<Vec<i64>>,
) -> Result<(), Error> {
    // Held so a song that ends meanwhile, and forgets the session, does not cross this write.
    let _saver = player.session.lock().map_err(|_| Error::Lock)?;
    Ok(session::set_source(&session_dir(&app)?, source.as_deref())?)
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use super::*;

    fn song(id: i64) -> QueuedSong {
        QueuedSong {
            id,
            path: format!("/manplay/{id}.mp3"),
            title: format!("Song {id}"),
            artist: String::new(),
            album: String::new(),
            duration_ms: Some(1000),
            file_state: FileState::Streamed,
        }
    }

    fn playing(ids: &[i64], index: usize) -> Queue {
        let mut queue = Queue::default();
        assert!(queue.start(ids.iter().copied().map(song).collect(), index));
        queue
    }

    #[test]
    fn a_song_that_is_in_the_queue_twice_is_told_apart() {
        let mut queue = playing(&[1, 1, 2], 0);
        let second = queue.following().expect("next").key;
        assert!(queue.advanced_to(second));
        assert_eq!(queue.index, 1);
        assert_eq!(queue.following().map(|e| e.song.id), Some(2));
    }

    #[test]
    fn rearranging_keeps_the_playing_song_and_refuses_a_page_that_is_behind() {
        let mut queue = playing(&[1, 2], 0);
        let key = queue.current().expect("playing").key;
        assert!(queue.rearrange(vec![song(1), song(9), song(2)], 0));
        assert_eq!(queue.current().expect("playing").key, key);
        assert_eq!(queue.following().map(|e| e.song.id), Some(9));
        // The phone went on to the next song while the page still showed the first.
        assert!(queue.go_to(1));
        assert!(!queue.rearrange(vec![song(1), song(5)], 0));
        assert_eq!(queue.current().map(|e| e.song.id), Some(9));
    }

    #[test]
    fn the_queue_never_leaves_its_songs() {
        let mut queue = playing(&[1, 2], 1);
        assert!(queue.following().is_none());
        assert!(!queue.go_to(2));
        assert!(!queue.advanced_to(999));
        assert!(!queue.start(vec![song(1)], 1));
        assert_eq!(queue.index, 1);
        queue.clear();
        assert!(queue.current().is_none());
    }

    #[test]
    fn what_plays_after_a_song() {
        use Repeat::{All, Off, One};
        use Step::{Ended, Pressed};
        // (length, index, repeat, step, what plays next): the same table as `audio-engine.test.ts`.
        for (length, index, repeat, step, want) in [
            (3, 0, Off, Ended, Some(1)),
            (3, 2, Off, Ended, None),
            (3, 2, Off, Pressed, None),
            (3, 2, All, Ended, Some(0)),
            (3, 2, All, Pressed, Some(0)),
            (1, 0, All, Ended, Some(0)),
            (3, 1, One, Ended, Some(1)),
            (3, 1, One, Pressed, Some(2)),
            (3, 2, One, Pressed, None),
            (0, 0, All, Ended, None),
            (2, 5, All, Ended, None),
        ] {
            assert_eq!(
                next_index(length, index, repeat, step),
                want,
                "{length} songs, at {index}, {repeat:?}, {step:?}"
            );
        }
    }

    #[test]
    fn repeat_all_readies_the_first_song_after_the_last() {
        let mut queue = playing(&[1, 2], 1);
        assert!(queue.following().is_none());
        queue.repeat = Repeat::All;
        let first = queue.entries.first().expect("first").key;
        assert_eq!(queue.following().map(|e| e.key), Some(first));
        assert!(queue.advanced_to(first));
        assert_eq!(queue.index, 0);
    }

    #[test]
    fn a_song_played_again_is_loaded_again_with_a_new_key() {
        for (ids, repeat) in [(&[1, 2][..], Repeat::One), (&[1][..], Repeat::All)] {
            let mut queue = playing(ids, 0);
            queue.repeat = repeat;
            // Nothing is readied ahead: the player says the song ended, and it is loaded again.
            assert!(queue.following().is_none());
            let key = queue.current().expect("playing").key;
            assert!(queue.step(Step::Ended));
            assert_eq!(queue.index, 0);
            assert_ne!(queue.current().expect("playing").key, key);
        }
    }

    #[test]
    fn next_goes_on_under_repeat_one_and_the_queue_stops_without_repeat() {
        let mut queue = playing(&[1, 2], 0);
        queue.repeat = Repeat::One;
        assert!(queue.step(Step::Pressed));
        assert_eq!(queue.index, 1);
        queue.repeat = Repeat::Off;
        assert!(!queue.step(Step::Ended));
        assert_eq!(queue.index, 1);
        queue.clear();
        assert!(!queue.step(Step::Pressed));
    }

    #[test]
    fn repeat_is_told_to_the_page_by_name() {
        let state = PlayerState {
            repeat: Repeat::All,
            ..PlayerState::default()
        };
        let json = serde_json::to_value(&state).expect("json");
        assert_eq!(json["repeat"], "all");
        let one: Repeat = serde_json::from_str("\"one\"").expect("one");
        assert_eq!(one, Repeat::One);
    }

    #[test]
    fn a_streamed_song_is_asked_of_the_server_on_this_device() {
        let server = Some("http://127.0.0.1:5/t");
        for (source, want) in [
            ("/cache/a1_01.mp3", Some("/cache/a1_01.mp3")),
            (
                "remote:7/House & Co/a#1.mp3",
                Some("http://127.0.0.1:5/t/remote/7/House%20%26%20Co/a%231%2Emp3"),
            ),
        ] {
            assert_eq!(address(source, server).ok().as_deref(), want);
        }
        assert!(address("remote:7/a.mp3", None).is_err());
    }
}
