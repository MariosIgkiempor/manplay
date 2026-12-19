//! Restore: the one way a Backup changes the library, and only when someone asks for it.
//!
//! One song comes back from `.manplay/replaced/` to its old place. A whole library comes back
//! from a chosen database copy: the current database is saved, the copy and every song the library
//! folder lacks are downloaded (`restore/choose.rs`, `restore/place.rs`), and at the next start the
//! songs take their places (`restore/waiting.rs`) and the copy that of the library database
//! (`restore/settle.rs`).
//!
//! Until then the library folder and the database are as they were: whatever a scan finds is the
//! user's own work, and giving the restore up has nothing to undo.
//!
//! A whole restore lives in `<data folder>/restore/`, outside the library database it replaces:
//!
//! ```text
//! restore.json     what is restored and how far it is (Marker)
//! <id>.db          the database copy, unpacked
//! placed.jsonl     the songs looked at so far, one a line
//! songs.json       the songs that wait to take their places, once all are there
//! placing.json     the songs are on their way there (Placing)
//! ```
//!
//! It is safe to stop anywhere: what a step finished is there for the next go, and once
//! `<id>.db` has left the folder the swap is done. While a restore is there, nothing else
//! reads or writes the destinations (`Session::is_active`, `claim_for_restore` in `lib.rs`).

mod choose;
mod place;
mod settle;
#[cfg(test)]
mod tests;
mod waiting;

use std::collections::HashMap;
use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::StreamExt;
use reqwest::Client;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use self::choose::{Fetch, Listing};
use self::place::{Failure, Placed, Trash};
use self::settle::Destination;
pub use self::settle::{devices_restored_from, former_devices};
use self::waiting::{Placing, TakeToTrash, Waiting};
use super::{ERRORS_KEPT, RelPath, UnixSeconds, claim, database, keep, manplay_path};
use crate::AppState;
use crate::db::{self, SyncTarget};
use crate::error::Error;
use crate::libsync::membership;
use crate::sync::lock::DeviceId;
use crate::sync::{self, Backend};

/// Database id of a destination.
type TargetId = i64;

/// Files brought in at the same time: a small one takes a round trip more than it takes data.
const AT_ONCE: usize = 4;
/// After this many downloads failed in a row the destination is taken as gone for now.
const FAILURES_IN_A_ROW: usize = 5;
/// How long a restore waits before it tries an unreachable destination again.
const TRY_AGAIN: Duration = Duration::from_secs(60);

/// A folder of `.manplay/replaced/` by its name: the UTC day, or the moment, it was made.
pub type AsideFolder = String;
/// A database copy by its file name on the Backup, `<UTC time>.db.gz`.
pub type CopyName = String;

/// What to restore.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Restore {
    /// One song the Backup replaced or removed, back to where it was.
    Song {
        target_id: TargetId,
        folder: AsideFolder,
        path: RelPath,
    },
    /// The songs, playlists, tags, cues and settings of a database copy.
    Library(LibraryRestore),
}

/// A whole library to restore.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryRestore {
    pub target_id: TargetId,
    pub copy: CopyName,
    /// The library folder the songs go to.
    pub root: PathBuf,
}

impl LibraryRestore {
    /// When the copy was made.
    fn copy_at(&self) -> Result<UnixSeconds, Error> {
        database::made_at(&self.copy)
            .filter(|_| sync::safe_rel(std::slice::from_ref(&self.copy)))
            .ok_or_else(|| Error::Msg(format!("{} is no copy of a library", self.copy)))
    }
}

/// What asking for a restore did.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Started {
    /// The song is in the library folder. `replaced`: the file that was there is in the Trash.
    SongBack { replaced: bool },
    /// The library already has exactly this file.
    SongAlreadyThere,
    /// The library is being restored; [`RestoreState`] says how far it is.
    Library,
}

/// How far a whole restore is, as the window shows it (`restoreStateSchema` in `api.ts`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum RestoreState {
    /// No restore is going on.
    #[default]
    None,
    /// The current database is saved, the copy fetched and the Backup listed.
    Listing,
    Downloading {
        done: usize,
        total: usize,
        failed: usize,
        /// Of `done`, how many an earlier go had brought in already.
        resumed: usize,
        /// The path of the song that came last.
        current: String,
    },
    /// Every song is there. The library changes when the app starts again.
    WaitingForRestart { counts: Counts },
    /// It goes on from there when the user says so, and by itself when `tries_again`.
    Failed {
        at: Step,
        error: String,
        tries_again: bool,
    },
}

/// Where a whole restore stopped.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Step {
    /// Saving the current database.
    SavingLibrary,
    /// Downloading the database copy and checking it.
    DatabaseCopy,
    /// Reading what the Backup holds.
    Listing,
    Songs,
    /// Putting the copy in the library database's place, at the start of the app.
    Swap,
}

/// What a whole restore does to the library folder.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Counts {
    pub downloaded: usize,
    /// Songs that were in the library folder already, the same file.
    pub already_here: usize,
    /// Of `downloaded`, how many take the place of another file, which goes to the Trash.
    pub replaced: usize,
    pub failed: usize,
    /// The first failures, said in words.
    pub errors: Vec<String>,
    /// Songs of the copy that the Backup has no file for.
    pub missing: usize,
}

impl Counts {
    fn placed(&mut self, placed: Placed) {
        match placed {
            Placed::Downloaded => self.downloaded += 1,
            Placed::Replaced => {
                self.downloaded += 1;
                self.replaced += 1;
            }
            Placed::AlreadyHere => self.already_here += 1,
        }
    }

    fn fail(&mut self, error: String) {
        self.failed += 1;
        if self.errors.len() < ERRORS_KEPT {
            self.errors.push(error);
        }
    }

    fn done(&self) -> usize {
        self.downloaded + self.already_here + self.failed
    }
}

// ---- what a Backup holds ------------------------------------------------------------------------

/// A song's file the Backup set aside, when it was replaced or left the library.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Aside {
    pub folder: AsideFolder,
    /// Where it was, below the library folder.
    pub path: RelPath,
    pub size: u64,
    /// When it was set aside; noon of that UTC day when only the day is known, which is the same
    /// date almost everywhere.
    pub at: UnixSeconds,
}

impl Aside {
    /// Reads a file at `<folder>/<path>` below `.manplay/replaced/`; `None` when it is no song.
    fn of(folder: &str, path: &[String], size: u64) -> Option<Self> {
        const NOON: UnixSeconds = 12 * 60 * 60;
        let at = keep::moment_of(folder).or_else(|| Some(keep::day_of(folder)? + NOON))?;
        (sync::is_audio_name(path) && sync::safe_rel(path)).then(|| Self {
            folder: folder.to_owned(),
            path: path.to_vec(),
            size,
            at,
        })
    }
}

/// A copy of the library database on a Backup.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseCopy {
    pub name: CopyName,
    pub at: UnixSeconds,
    /// Bytes to download.
    pub size: u64,
}

/// Who a Backup is of.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum BackupOwner {
    ThisDevice,
    AnotherDevice {
        device_name: String,
    },
    /// `backup.json` is not there, or cannot be read.
    Unknown,
}

/// What can be restored from a destination.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Contents {
    pub owner: BackupOwner,
    /// Newest first.
    pub copies: Vec<DatabaseCopy>,
    /// Newest first.
    pub aside: Vec<Aside>,
}

/// Reads what a destination's folder offers to restore. Only `.manplay/` is listed.
async fn contents(client: &Client, target: &SyncTarget, me: &DeviceId) -> Result<Contents, Error> {
    let backend = Backend::for_target(client, target)?;
    let base = sync::base_of(target);
    if !backend.exists(&base).await? {
        return Err(not_found());
    }
    let owner = match claim::owner(&backend, &base, target.id).await? {
        Some(file) if file.device_id == *me => BackupOwner::ThisDevice,
        Some(file) => BackupOwner::AnotherDevice {
            device_name: file.device_name,
        },
        None => BackupOwner::Unknown,
    };
    let mut copies: Vec<DatabaseCopy> = backend
        .list_dir(&manplay_path(&base, &[database::DATABASE_DIR]))
        .await?
        .into_iter()
        .filter_map(|entry| {
            Some(DatabaseCopy {
                at: database::made_at(&entry.name)?,
                size: entry.size.unwrap_or(0),
                name: entry.name,
            })
        })
        .collect();
    copies.sort_by_key(|copy| std::cmp::Reverse(copy.at));
    let mut aside: Vec<Aside> = backend
        .list(&manplay_path(&base, &[keep::REPLACED_DIR]))
        .await?
        .into_iter()
        .filter_map(|file| {
            let (folder, path) = file.rel.split_first()?;
            Aside::of(folder, path, file.size)
        })
        .collect();
    aside.sort_by(|a, b| b.at.cmp(&a.at).then_with(|| a.path.cmp(&b.path)));
    Ok(Contents {
        owner,
        copies,
        aside,
    })
}

fn not_found() -> Error {
    Error::Msg("folder not found (is the machine online and the folder still shared?)".to_owned())
}

/// Puts one song the Backup set aside back at its place below `root`.
async fn restore_song(
    client: &Client,
    target: &SyncTarget,
    root: &Path,
    trash: Trash,
    folder: &str,
    path: &RelPath,
) -> Result<Started, Error> {
    let from: RelPath = [crate::libsync::remote::DIR, keep::REPLACED_DIR, folder]
        .into_iter()
        .map(str::to_owned)
        .chain(path.iter().cloned())
        .collect();
    if Aside::of(folder, path, 0).is_none() || !sync::safe_rel(&from) {
        return Err(Error::Msg("that is no song of the Backup".to_owned()));
    }
    let backend = Backend::for_target(client, target)?;
    let base = sync::base_of(target);
    let size = backend
        .remote_size(&sync::dest_of(&base, &from))
        .await?
        .ok_or_else(|| Error::Msg("the Backup no longer has this file".to_owned()))?;
    let file = Fetch {
        from,
        to: path.clone(),
        size,
        version: None,
    };
    match place::place(&backend, &base, &file, root, &trash).await {
        Ok(Placed::AlreadyHere) => Ok(Started::SongAlreadyThere),
        Ok(placed) => Ok(Started::SongBack {
            replaced: placed == Placed::Replaced,
        }),
        Err(Failure::Here(e) | Failure::There(e)) => Err(e),
    }
}

// ---- a whole restore, on disk -------------------------------------------------------------------

/// `restore.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Marker {
    /// Tells this restore from any other.
    id: String,
    restore: LibraryRestore,
    target: Destination,
    /// The device `backup.json` named.
    owner: Vec<DeviceId>,
    /// The database that was there is saved under `backups/`.
    saved: bool,
    /// Set once every song is there: the next start swaps the databases.
    ready: Option<Counts>,
    /// The user gave it up: what is left of it goes, at the next start if not before.
    #[serde(default)]
    given_up: bool,
}

const MARKER: &str = "restore.json";
const PLACING: &str = "placing.json";

/// What a file of the restore's own says; `None` when it is not there.
fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Result<Option<T>, Error> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.into()),
    };
    serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(|e| Error::Msg(format!("{} cannot be read: {e}", path.display())))
}

/// `<data folder>/restore/`.
#[derive(Debug, Clone)]
struct Files {
    dir: PathBuf,
}

impl Files {
    fn new(data_dir: &Path) -> Self {
        Self {
            dir: data_dir.join("restore"),
        }
    }

    fn marker(&self) -> PathBuf {
        self.dir.join(MARKER)
    }

    /// Named by the restore, so an unpacking that was given up never ends in another's.
    fn staged(&self, marker: &Marker) -> PathBuf {
        self.dir.join(format!("{}.db", marker.id))
    }

    /// Where the copy is downloaded and unpacked.
    fn unpacking(&self, marker: &Marker) -> PathBuf {
        self.dir.join(format!("{}.unpacking", marker.id))
    }

    fn placed(&self) -> PathBuf {
        self.dir.join("placed.jsonl")
    }

    /// The songs that wait, by their places.
    fn songs(&self) -> Result<Vec<RelPath>, Error> {
        read_json(&self.dir.join("songs.json"))?
            .ok_or_else(|| Error::Msg("the restore's list of songs is gone".to_owned()))
    }

    fn write_songs(&self, songs: &[RelPath]) -> Result<(), Error> {
        self.write_json("songs.json", &songs)
    }

    /// Whether the library folder is between the library that was there and the restored one.
    fn is_placing(&self) -> bool {
        self.dir.join(PLACING).exists()
    }

    fn placing(&self) -> Result<Option<Placing>, Error> {
        read_json(&self.dir.join(PLACING))
    }

    fn write_placing(&self, placing: &Placing) -> Result<(), Error> {
        self.write_json(PLACING, placing)
    }

    fn end_placing(&self) -> Result<(), Error> {
        match std::fs::remove_file(self.dir.join(PLACING)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
            _ => Ok(()),
        }
    }

    /// The restore that is there, if any. One that cannot be read never got to its end.
    fn read(&self) -> Option<Marker> {
        let bytes = std::fs::read(self.marker()).ok()?;
        serde_json::from_slice(&bytes)
            .map_err(|e| log::warn!("restore.json cannot be read: {e}"))
            .ok()
    }

    fn write(&self, marker: &Marker) -> Result<(), Error> {
        self.write_json(MARKER, marker)
    }

    /// Whole or not at all, also when the power goes.
    fn write_json<T: Serialize>(&self, name: &str, value: &T) -> Result<(), Error> {
        std::fs::create_dir_all(&self.dir)?;
        let part = self.dir.join(format!("{name}.part"));
        let bytes = serde_json::to_vec_pretty(value).map_err(|e| Error::Msg(e.to_string()))?;
        let mut file = std::fs::File::create(&part)?;
        file.write_all(&bytes)?;
        file.sync_all()?;
        std::fs::rename(&part, self.dir.join(name))?;
        Ok(())
    }

    /// Ends the restore. The marker goes first: without it the rest is nothing.
    fn clear(&self) -> Result<(), Error> {
        match std::fs::remove_file(self.marker()) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
            _ => {}
        }
        match std::fs::remove_dir_all(&self.dir) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
            _ => Ok(()),
        }
    }
}

/// A line of `placed.jsonl`: a song this restore has, or found at its place.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct PlacedFile {
    from: RelPath,
    to: RelPath,
    size: u64,
    version: Option<String>,
    placed: Placed,
}

/// The songs earlier goes looked at, by their places. A line cut off by a crash is left out.
fn read_placed(path: &Path) -> HashMap<RelPath, PlacedFile> {
    let Ok(file) = std::fs::File::open(path) else {
        return HashMap::new();
    };
    std::io::BufReader::new(file)
        .lines()
        .map_while(Result::ok)
        .filter_map(|line| serde_json::from_str::<PlacedFile>(&line).ok())
        .map(|placed| (placed.to.clone(), placed))
        .collect()
}

// ---- a whole restore, its run -------------------------------------------------------------------

/// What one go at a whole restore works with.
struct Job<'a> {
    client: &'a Client,
    db: &'a Mutex<Connection>,
    data_dir: &'a Path,
    now: UnixSeconds,
    tell: &'a (dyn Fn(RestoreState) + Sync),
}

/// Why a go ended before the end.
#[derive(Debug)]
struct Halt {
    at: Step,
    error: Error,
    /// The destination did not answer: it may the next time.
    unreachable: bool,
}

impl Halt {
    fn here(at: Step) -> impl Fn(Error) -> Self {
        move |error| Self {
            at,
            error,
            unreachable: false,
        }
    }

    fn there(at: Step) -> impl Fn(Error) -> Self {
        move |error| Self {
            at,
            // A key that is not saved is entered by the user, and a full disk emptied.
            unreachable: !matches!(error, Error::NoCredentials | Error::Io(_)),
            error,
        }
    }

    fn state(&self) -> RestoreState {
        RestoreState::Failed {
            at: self.at,
            error: self.error.to_string(),
            tries_again: self.unreachable,
        }
    }
}

impl Job<'_> {
    /// Does what is left of the restore up to the restart. Safe to stop at any point and to run
    /// again.
    async fn run(&self, marker: &mut Marker) -> Result<Counts, Halt> {
        (self.tell)(RestoreState::Listing);
        let files = Files::new(self.data_dir);
        // After a start that could neither place the songs nor put the folder back.
        Waiting::of(marker)
            .put_back(&files)
            .map_err(Halt::here(Step::Swap))?;
        if !marker.saved {
            let saving = Halt::here(Step::SavingLibrary);
            let conn = self.db.lock().map_err(|_| saving(Error::Lock))?;
            db::safety_backup(&conn, &self.data_dir.join("backups"), self.now).map_err(&saving)?;
            marker.saved = true;
            files.write(marker).map_err(&saving)?;
        }
        let target = marker.target.target();
        let backend =
            Backend::for_target(self.client, &target).map_err(Halt::there(Step::DatabaseCopy))?;
        let base = sync::base_of(&target);
        if !files.staged(marker).exists() {
            fetch_copy(&backend, &base, marker, &files).await?;
        }
        let listing = self.list(&backend, &base, marker, &files).await?;
        let wanted = {
            let reading = Halt::here(Step::DatabaseCopy);
            let copy = db::open(&files.staged(marker)).map_err(|e| reading(refused(e)))?;
            let songs = settle::songs_of(&copy).map_err(&reading)?;
            let copy_at = marker.restore.copy_at().map_err(&reading)?;
            let newest = listing.copies.iter().all(|at| *at <= copy_at);
            choose::choose(&listing, &songs, copy_at, newest)
        };
        let counts = self
            .bring_in(&backend, &base, &wanted.files, marker, &files)
            .await?;
        let counts = Counts {
            missing: wanted.missing,
            ..counts
        };
        marker.ready = Some(counts.clone());
        files.write(marker).map_err(Halt::here(Step::Songs))?;
        Ok(counts)
    }

    async fn list(
        &self,
        backend: &Backend<'_>,
        base: &[String],
        marker: &mut Marker,
        files: &Files,
    ) -> Result<Listing, Halt> {
        let there = Halt::there(Step::Listing);
        if !backend.exists(base).await.map_err(&there)? {
            return Err(there(not_found()));
        }
        if marker.owner.is_empty()
            && let Some(file) = claim::owner(backend, base, marker.target.target().id)
                .await
                .map_err(&there)?
        {
            marker.owner.push(file.device_id);
            files.write(marker).map_err(Halt::here(Step::Listing))?;
        }
        Ok(Listing::of(backend.list(base).await.map_err(&there)?))
    }

    async fn bring_in(
        &self,
        backend: &Backend<'_>,
        base: &[String],
        wanted: &[Fetch],
        marker: &Marker,
        files: &Files,
    ) -> Result<Counts, Halt> {
        let here = Halt::here(Step::Songs);
        if !marker.restore.root.is_dir() {
            return Err(here(waiting::unreachable(&marker.restore.root)));
        }
        let songs = Waiting::of(marker);
        let mut wait: Vec<RelPath> = Vec::new();
        let mut counts = Counts::default();
        let mut left: Vec<Fetch> = Vec::with_capacity(wanted.len());
        let earlier = read_placed(&files.placed());
        for file in wanted {
            match earlier.get(&file.to).filter(|placed| {
                (&placed.from, placed.size, &placed.version)
                    == (&file.from, file.size, &file.version)
                    && songs.has(file, placed.placed)
            }) {
                Some(placed) => {
                    if placed.placed != Placed::AlreadyHere {
                        wait.push(file.to.clone());
                    }
                    counts.placed(placed.placed);
                }
                None => left.push(file.clone()),
            }
        }
        let resumed = counts.done();
        let tell = |counts: &Counts, current: String| {
            (self.tell)(RestoreState::Downloading {
                done: counts.done(),
                total: wanted.len(),
                failed: counts.failed,
                resumed,
                current,
            });
        };
        tell(&counts, String::new());
        let mut record = std::fs::File::options()
            .create(true)
            .append(true)
            .open(files.placed())
            .map_err(|e| here(e.into()))?;
        let mut failed_in_a_row = 0;
        let songs = &songs;
        let each: Vec<_> = left
            .into_iter()
            .map(|file| async move {
                let placed = songs.bring(backend, base, &file).await;
                (file, placed)
            })
            .collect();
        let mut coming = futures_util::stream::iter(each).buffer_unordered(AT_ONCE);
        while let Some((file, placed)) = coming.next().await {
            match placed {
                Ok(placed) => {
                    failed_in_a_row = 0;
                    write_placed(&mut record, &file, placed).map_err(&here)?;
                    if placed != Placed::AlreadyHere {
                        wait.push(file.to.clone());
                    }
                    counts.placed(placed);
                }
                Err(failure) => {
                    if failure.is_disk_full() {
                        let (Failure::Here(e) | Failure::There(e)) = failure;
                        return Err(here(e));
                    }
                    counts.fail(format!("{}: {}", file.to.join("/"), failure.error()));
                    if let Failure::There(e) = failure {
                        failed_in_a_row += 1;
                        if failed_in_a_row >= FAILURES_IN_A_ROW.min(wanted.len()) {
                            return Err(Halt::there(Step::Songs)(e));
                        }
                    }
                }
            }
            tell(&counts, file.to.join("/"));
        }
        files.write_songs(&wait).map_err(&here)?;
        Ok(counts)
    }
}

fn write_placed(record: &mut std::fs::File, file: &Fetch, placed: Placed) -> Result<(), Error> {
    let mut line = serde_json::to_vec(&PlacedFile {
        from: file.from.clone(),
        to: file.to.clone(),
        size: file.size,
        version: file.version.clone(),
        placed,
    })
    .map_err(|e| Error::Msg(e.to_string()))?;
    line.push(b'\n');
    Ok(record.write_all(&line)?)
}

/// A copy this build cannot read, said in words that name what to do.
fn refused(e: Error) -> Error {
    match e {
        Error::NewerLibrary(_) => Error::Msg(
            "This copy was made by a newer version of dubpl8. Update dubpl8, then restore it."
                .to_owned(),
        ),
        e => e,
    }
}

/// Downloads the database copy and unpacks it to [`Files::staged`], once it proved to be a whole
/// library this build can bring up to date.
async fn fetch_copy(
    backend: &Backend<'_>,
    base: &[String],
    marker: &Marker,
    files: &Files,
) -> Result<(), Halt> {
    let here = Halt::here(Step::DatabaseCopy);
    let there = Halt::there(Step::DatabaseCopy);
    marker.restore.copy_at().map_err(&here)?;
    let src = manplay_path(base, &[database::DATABASE_DIR, &marker.restore.copy]);
    if backend.remote_size(&src).await.map_err(&there)?.is_none() {
        return Err(here(Error::Msg(
            "the Backup no longer has this copy: choose another one".to_owned(),
        )));
    }
    let (staged, folder) = (files.staged(marker), files.unpacking(marker));
    let _ = std::fs::remove_dir_all(&folder);
    std::fs::create_dir_all(&folder).map_err(|e| here(e.into()))?;
    let packed = folder.join("copy.db.gz");
    backend.get(&src, &packed, None).await.map_err(&there)?;
    tokio::task::spawn_blocking(move || -> Result<(), Error> {
        let unpacked = folder.join("library.db");
        let checked = unpack(&packed, &unpacked);
        if checked.is_ok() {
            std::fs::rename(&unpacked, &staged)?;
        }
        let _ = std::fs::remove_dir_all(&folder);
        checked
    })
    .await
    .map_err(|e| here(Error::Msg(e.to_string())))?
    .map_err(&here)
}

fn unpack(packed: &Path, unpacked: &Path) -> Result<(), Error> {
    let damaged = |e: String| Error::Msg(format!("this copy is damaged: choose another one ({e})"));
    let mut plain = std::fs::File::create(unpacked)?;
    std::io::copy(
        &mut flate2::read::GzDecoder::new(std::fs::File::open(packed)?),
        &mut plain,
    )
    .map_err(|e| damaged(e.to_string()))?;
    plain.sync_all()?;
    drop(plain);
    let conn = Connection::open(unpacked)?;
    let check: String = conn
        .query_row("PRAGMA quick_check(1)", [], |r| r.get(0))
        .map_err(|e| damaged(e.to_string()))?;
    if check != "ok" {
        return Err(damaged(check));
    }
    drop(conn);
    // The migrations run on the copy: one that fails says so before any song comes down.
    let conn = db::open(unpacked).map_err(refused)?;
    conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE;")?;
    Ok(())
}

// ---- the start of the app -----------------------------------------------------------------------

/// Finishes a restore that waits for a restart, before anything opens the library database.
/// Returns how the restore stands then. Whatever goes wrong, the library that was there works on.
pub fn at_launch(data_dir: &Path, now: UnixSeconds, take_to_trash: TakeToTrash<'_>) -> Session {
    let files = Files::new(data_dir);
    let Some(marker) = files.read() else {
        let _ = files.clear();
        return Session::default();
    };
    if marker.given_up {
        return match give_up(&files) {
            Ok(()) => Session::default(),
            Err(e) => Session::of(marker, swap_failed(&e)),
        };
    }
    let Some(counts) = marker.ready.clone() else {
        return Session::of(marker, RestoreState::Listing);
    };
    let songs = Waiting::of(&marker);
    // The copy leaves the folder with the last step of the swap.
    if files.staged(&marker).exists() {
        let swapped = songs.place_all(&files).and_then(|()| {
            settle::swap(
                &data_dir.join("library.db"),
                &files.staged(&marker),
                &data_dir.join("backups"),
                &marker,
                &counts,
                now,
            )
        });
        if let Err(e) = swapped {
            log::warn!("the restored library could not be put in place: {e}");
            let e = match songs.put_back(&files) {
                Ok(()) => e,
                Err(stuck) => {
                    log::error!("the library folder could not be put back: {stuck}");
                    Error::Msg(format!("{e}. {stuck}"))
                }
            };
            return Session::of(marker, swap_failed(&e));
        }
    }
    songs.finish(&files, take_to_trash);
    if let Err(e) = files.clear() {
        log::warn!("the files of a restore that is done stay: {e}");
    }
    Session::default()
}

fn swap_failed(e: &Error) -> RestoreState {
    RestoreState::Failed {
        at: Step::Swap,
        error: e.to_string(),
        tries_again: false,
    }
}

/// Ends a restore the user does not want any more, with the library folder as it was before.
/// On an error the folder is not, and the restore stays to be given up again.
fn give_up(files: &Files) -> Result<(), Error> {
    let Some(mut marker) = files.read() else {
        return files.clear();
    };
    marker.given_up = true;
    // For a start after this is cut off. A full disk is a reason to give up, so it goes on without.
    let written = files.write(&marker);
    let songs = Waiting::of(&marker);
    songs.put_back(files)?;
    if !marker.restore.root.is_dir() && written.is_ok() {
        // Its drive is unplugged: the downloads on it go at a start that finds it.
        return Ok(());
    }
    songs.clear();
    files.clear()
}

/// Fails while a restore that could not be finished or undone has the library folder half
/// changed: what a look at the files found would pass for edits made here.
pub fn refuse_half_placed(data_dir: &Path) -> Result<(), Error> {
    if Files::new(data_dir).is_placing() {
        return Err(Error::Msg(
            "your library folder is half restored: start dubpl8 again to finish, or stop the \
             restore"
                .to_owned(),
        ));
    }
    Ok(())
}

/// Whether a folder of the library folder is a restore's own, with no songs of the library.
pub fn is_hidden_folder(name: &std::ffi::OsStr) -> bool {
    name == place::DOWNLOADS || name == waiting::REPLACED
}

// ---- in the running app -------------------------------------------------------------------------

/// The whole restore this run of the app has, kept in [`AppState`].
#[derive(Default)]
pub struct Session {
    now: Mutex<Now>,
    wake: tokio::sync::Notify,
}

#[derive(Default)]
struct Now {
    state: RestoreState,
    restore: Option<LibraryRestore>,
    /// The user gave it up.
    stop: bool,
}

impl Session {
    fn of(marker: Marker, state: RestoreState) -> Self {
        Self {
            now: Mutex::new(Now {
                state,
                restore: Some(marker.restore),
                stop: marker.given_up,
            }),
            wake: tokio::sync::Notify::new(),
        }
    }

    fn with<T: Default>(&self, work: impl FnOnce(&mut Now) -> T) -> T {
        self.now
            .lock()
            .map(|mut now| work(&mut now))
            .unwrap_or_default()
    }

    fn state(&self) -> RestoreState {
        self.with(|now| now.state.clone())
    }

    fn set(&self, state: RestoreState) {
        self.with(|now| now.state = state);
    }

    /// A whole library is being restored, or waits for the user or a restart: no other work may
    /// touch the destinations, as what it would write down is about to be replaced.
    pub fn is_active(&self) -> bool {
        self.with(|now| now.restore.is_some())
    }

    /// Takes the one place there is for a restore. `false` when another has it.
    pub(crate) fn begin(&self, restore: LibraryRestore) -> bool {
        self.with(|now| {
            if now.restore.is_some() {
                return false;
            }
            *now = Now {
                state: RestoreState::Listing,
                restore: Some(restore),
                stop: false,
            };
            true
        })
    }

    pub(crate) fn end(&self) {
        self.with(|now| *now = Now::default());
    }

    fn ask_to_stop(&self) {
        self.with(|now| now.stop = true);
        self.wake.notify_one();
    }

    fn is_stopped(&self) -> bool {
        self.with(|now| now.stop)
    }

    /// Until the user wants it to stop, however often it is woken to try again.
    async fn stopped(&self) {
        while !self.is_stopped() {
            self.wake.notified().await;
        }
    }
}

/// What other work says while a whole restore has the destinations.
pub fn refusal() -> Error {
    Error::Msg("your library is being restored: finish or stop that first".to_owned())
}

/// Goes on with the restore that was there when the app started, if any.
pub fn resume(app: &AppHandle) {
    if app.state::<AppState>().restore.is_active() {
        tauri::async_runtime::spawn(work(app.clone()));
    }
}

/// Carries a whole restore to the restart, with the destinations to itself until the app quits or
/// the user gives it up.
async fn work(app: AppHandle) {
    let state = app.state::<AppState>();
    let _claim = crate::claim_for_restore(&state).await;
    let session = &state.restore;
    let files = Files::new(&state.data_dir);
    let tell = |now: RestoreState| {
        session.set(now.clone());
        let _ = app.emit("restore-status", now);
    };
    // A swap that failed as the app started waits for the user to look at it.
    let mut go = !matches!(session.state(), RestoreState::Failed { .. });
    loop {
        if session.is_stopped() {
            match give_up(&files) {
                Ok(()) => break,
                Err(e) => {
                    log::error!("the restore could not be given up: {e}");
                    tell(swap_failed(&e));
                    session.wake.notified().await;
                    continue;
                }
            }
        }
        let mut tries_again = false;
        if go {
            let ended = tokio::select! {
                ended = one_go(&state, &files, &tell) => ended,
                () = session.stopped() => continue,
            };
            tries_again = matches!(
                ended,
                RestoreState::Failed {
                    tries_again: true,
                    ..
                }
            );
            tell(ended);
        }
        go = true;
        if tries_again {
            let _ = tokio::time::timeout(TRY_AGAIN, session.wake.notified()).await;
        } else {
            session.wake.notified().await;
        }
    }
    session.end();
    let _ = app.emit("restore-status", RestoreState::None);
}

async fn one_go(
    state: &AppState,
    files: &Files,
    tell: &(dyn Fn(RestoreState) + Sync),
) -> RestoreState {
    let Some(mut marker) = files.read() else {
        return Halt::here(Step::Listing)(Error::Msg(
            "the restore's own files are gone".to_owned(),
        ))
        .state();
    };
    let job = Job {
        client: &state.scan_http,
        db: &state.db,
        data_dir: &state.data_dir,
        now: crate::unix_now(),
        tell,
    };
    match job.run(&mut marker).await {
        Ok(counts) => RestoreState::WaitingForRestart { counts },
        Err(halt) => {
            log::warn!("restore stopped at {:?}: {}", halt.at, halt.error);
            // Looking again for songs that did not come: without them it can still end.
            marker.ready.map_or_else(
                || halt.state(),
                |counts| RestoreState::WaitingForRestart { counts },
            )
        }
    }
}

fn trash_of(root: PathBuf) -> Trash {
    Arc::new(move |path| crate::fsops::trash(&root, &[path.to_path_buf()]))
}

// ---- commands -----------------------------------------------------------------------------------

/// How a library that was restored came back, shown until the user has read it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Restored {
    target_id: TargetId,
    copy_at: UnixSeconds,
    #[serde(rename = "restoredAt")]
    at: UnixSeconds,
    counts: Counts,
}

/// The shared library the restored one was in: this device joins it again when the user says so.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Rejoin {
    name: Option<String>,
    /// Its destination; `None` when it is in the library folder itself.
    target_id: Option<TargetId>,
}

/// Everything the window knows of restoring (`restoreViewSchema` in `api.ts`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreView {
    state: RestoreState,
    /// What is being restored, while a restore goes on.
    restore: Option<LibraryRestore>,
    restored: Option<Restored>,
    rejoin: Option<Rejoin>,
}

/// The shared library this device was in when its library was copied, until it is in one again.
fn rejoin(conn: &Connection) -> Result<Option<Rejoin>, Error> {
    let Some(record) = settle::record(conn)? else {
        return Ok(None);
    };
    if membership::home(conn)?.is_some()
        || db::get_setting(conn, membership::SETTING_LIBRARY_ID)?.is_none()
    {
        return Ok(None);
    }
    let targets = db::list_targets(conn)?;
    Ok(Some(Rejoin {
        name: membership::library_name(conn)?,
        target_id: record
            .rejoin_target
            .filter(|id| targets.iter().any(|t| t.id == *id)),
    }))
}

#[tauri::command]
pub fn restore_view(state: State<'_, AppState>) -> Result<RestoreView, Error> {
    let (now, restore) = state
        .restore
        .with(|now| (now.state.clone(), now.restore.clone()));
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    Ok(RestoreView {
        state: now,
        restore,
        restored: settle::record(&conn)?
            .filter(|record| !record.dismissed)
            .map(|record| Restored {
                target_id: record.target_id,
                copy_at: record.copy_at,
                at: record.restored_at,
                counts: record.counts,
            }),
        rejoin: rejoin(&conn)?,
    })
}

fn target_of(conn: &Connection, id: TargetId) -> Result<SyncTarget, Error> {
    db::get_targets(conn, Some(&[id]))?
        .into_iter()
        .next()
        .ok_or_else(|| Error::Msg("That folder is no longer in dubpl8.".to_owned()))
}

/// What a destination's folder offers to restore.
#[tauri::command]
pub async fn restore_contents(
    state: State<'_, AppState>,
    target_id: TargetId,
) -> Result<Contents, Error> {
    crate::needs_library_folder()?;
    let target = target_of(&*state.db.lock().map_err(|_| Error::Lock)?, target_id)?;
    let me = crate::lock_owner(&state)?.device;
    contents(&state.scan_http, &target, &me).await
}

/// Restores one song at once, or starts restoring a whole library.
#[tauri::command]
pub async fn start_restore(
    app: AppHandle,
    state: State<'_, AppState>,
    what: Restore,
) -> Result<Started, Error> {
    crate::needs_library_folder()?;
    match what {
        Restore::Song {
            target_id,
            folder,
            path,
        } => {
            let _claim = crate::claim_sync(&state).await?;
            let (target, root) = crate::find_target(&state, target_id)?;
            let started = restore_song(
                &state.scan_http,
                &target,
                &root,
                trash_of(root.clone()),
                &folder,
                &path,
            )
            .await?;
            crate::refresh_after_fs_change(&state, root).await;
            Ok(started)
        }
        Restore::Library(restore) => {
            start_library(&app, &state, restore)?;
            Ok(Started::Library)
        }
    }
}

fn start_library(app: &AppHandle, state: &AppState, restore: LibraryRestore) -> Result<(), Error> {
    restore.copy_at()?;
    if !restore.root.is_dir() {
        return Err(waiting::unreachable(&restore.root));
    }
    let target = target_of(
        &*state.db.lock().map_err(|_| Error::Lock)?,
        restore.target_id,
    )?;
    let files = Files::new(&state.data_dir);
    if !state.restore.begin(restore.clone()) {
        return Err(refusal());
    }
    if let Some(given_up) = files.read() {
        Waiting::of(&given_up).clear();
    }
    let begun = files.clear().and_then(|()| {
        files.write(&Marker {
            id: crate::libsync::write::new_uid(),
            restore,
            target: Destination::of(&target),
            owner: Vec::new(),
            saved: false,
            ready: None,
            given_up: false,
        })
    });
    if let Err(e) = begun {
        state.restore.end();
        return Err(e);
    }
    let _ = app.emit("restore-status", RestoreState::Listing);
    tauri::async_runtime::spawn(work(app.clone()));
    Ok(())
}

/// Goes on with a restore that failed, or looks again for the songs that did not come.
#[tauri::command]
pub fn retry_restore(state: State<'_, AppState>) {
    state.restore.wake.notify_one();
}

/// Gives a whole restore up. The library and its folder stay as they are, and the songs that came
/// down already go.
#[tauri::command]
pub fn stop_restore(state: State<'_, AppState>) {
    state.restore.ask_to_stop();
}

/// The user has read how the restore went.
#[tauri::command]
pub fn dismiss_restored(state: State<'_, AppState>) -> Result<(), Error> {
    settle::dismiss(&*state.db.lock().map_err(|_| Error::Lock)?)
}

/// Backs up to this destination in place of the device this library was restored from, which then
/// finds the Backup taken and stops.
#[tauri::command]
pub async fn take_over_backup(
    state: State<'_, AppState>,
    target_id: TargetId,
) -> Result<(), Error> {
    crate::needs_library_folder()?;
    {
        let _claim = crate::claim_sync(&state).await?;
        let (target, from) = {
            let conn = state.db.lock().map_err(|_| Error::Lock)?;
            (target_of(&conn, target_id)?, devices_restored_from(&conn)?)
        };
        take_over(
            &state.scan_http,
            &target,
            &from,
            &crate::lock_owner(&state)?,
        )
        .await?;
    }
    state.backups.ask(target_id);
    Ok(())
}

/// Names `owner` in `backup.json` in place of one of `from`.
async fn take_over(
    client: &Client,
    target: &SyncTarget,
    from: &[DeviceId],
    owner: &sync::lock::Owner,
) -> Result<(), Error> {
    if claim::hand_over(client, target, from, owner).await? {
        return Ok(());
    }
    Err(Error::Msg(
        "This Backup is of a device your library did not come from. Choose another folder."
            .to_owned(),
    ))
}
