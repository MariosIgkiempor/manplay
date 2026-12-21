//! Backups: private, one-way copies of this device's library in a Tailscale folder or an R2
//! bucket, never shared with other devices. A run copies the songs this device has as files,
//! follows moves and edits, sets aside what it replaces or removes, and copies the database once
//! a day when it changed. It never reads anything back into the library; only Restore does, when
//! someone asks for it.
//!
//! On the destination:
//!
//! ```text
//! <backup folder>/
//!   Artist/Album/01 Song.flac            the songs, plain files at their library paths
//!   .manplay/
//!     .ignore                            tells Jellyfin to skip .manplay
//!     backup.json                        the device that writes here (claim.rs)
//!     database/<UTC time>.db.gz          the database, one a day when it changed (database.rs)
//!     replaced/<UTC date>/<old path>     songs replaced or removed, kept 30 days (keep.rs)
//! ```
//!
//! A run is safe to stop at any step and to run again: each file is recorded as it is done, and
//! the next run takes up whatever the last one left.

mod claim;
mod database;
mod keep;
mod plan;
pub mod restore;
mod run;
mod store;
#[cfg(test)]
mod tests;
pub mod worker;

use reqwest::Client;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::db::SyncTarget;
use crate::error::Error;
use crate::sync::{self, Backend};

/// Seconds since the Unix epoch, UTC.
pub type UnixSeconds = i64;
/// A path below the backup folder, one segment each.
pub type RelPath = Vec<String>;

/// Removals one run makes without asking: more are held until the user lets them through. The
/// same limit as the shared library's (`libsync::brake::LIMIT`).
pub const REMOVAL_LIMIT: usize = crate::libsync::brake::LIMIT;
/// Failures a run's record names; the rest are only counted.
const ERRORS_KEPT: usize = 20;

/// How a Backup stands, as the window shows it (`backupStatusSchema` in `api.ts`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum BackupStatus {
    /// It has not run on this destination yet.
    NotYet,
    /// A run is going now, or is the next thing to start.
    Running,
    /// Every song this device has as a file is on the Backup, as it is in the library.
    UpToDate,
    /// The run went through, but some files could not be copied; the next run tries again.
    Incomplete { failed: usize },
    /// The destination could not be reached, read or written.
    Unreachable { error: String },
    /// No access key for the bucket is saved on this device, e.g. the destination came with a
    /// restored library.
    NeedsCredentials,
    /// Something on this device stopped the run, e.g. no library folder was chosen yet.
    Failed { error: String },
    /// The run did everything else, and holds back what waits for the user to let it through:
    /// `removals` when more than [`REMOVAL_LIMIT`] songs would leave the Backup at once (0 when
    /// they went), and `differing` files this Backup did not upload that sit at a song's path and
    /// differ from it. Such a file may be the only copy of an edit made elsewhere: it stays as it
    /// is, and its song is not backed up, until the user lets the Backup replace it.
    Held { removals: usize, differing: usize },
    /// `.manplay/backup.json` names another device: only that device writes here.
    ClaimedByAnotherDevice {
        #[serde(rename = "deviceName")]
        device_name: String,
    },
    /// The folder holds a shared library (`.manplay/library.json`): nothing is written there.
    HoldsSharedLibrary,
}

/// What the last run did, kept in `backup_state.last_run`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LastRun {
    pub started_at: UnixSeconds,
    pub finished_at: UnixSeconds,
    pub outcome: BackupStatus,
    pub uploaded: usize,
    pub moved: usize,
    /// Files set aside under `.manplay/replaced/` because the library's file replaced them.
    pub replaced: usize,
    /// Files of songs that left the library, set aside under `.manplay/replaced/`.
    pub removed: usize,
    pub failed: usize,
    /// The first failures, said in words.
    pub errors: Vec<String>,
    /// Files this device did not put there and that are no song's file: left alone.
    pub foreign: usize,
    /// How many of those are audio files, which the user can bring into the library.
    pub foreign_songs: usize,
    /// Files of songs missing from the library for less than 7 days, or streamed now: kept.
    pub held: usize,
}

impl LastRun {
    fn new(started_at: UnixSeconds) -> Self {
        Self {
            started_at,
            finished_at: started_at,
            outcome: BackupStatus::UpToDate,
            uploaded: 0,
            moved: 0,
            replaced: 0,
            removed: 0,
            failed: 0,
            errors: Vec::new(),
            foreign: 0,
            foreign_songs: 0,
            held: 0,
        }
    }

    fn fail(&mut self, error: String) {
        self.failed += 1;
        if self.errors.len() < ERRORS_KEPT {
            self.errors.push(error);
        }
    }

    /// Whether the run got through everything, files it could not copy aside.
    pub fn completed(&self) -> bool {
        matches!(
            self.outcome,
            BackupStatus::UpToDate | BackupStatus::Incomplete { .. } | BackupStatus::Held { .. }
        )
    }

    /// Whether the run changed any song's file on the Backup.
    pub fn wrote_songs(&self) -> bool {
        self.uploaded + self.moved + self.replaced + self.removed > 0
    }
}

/// A Backup as the window shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupView {
    pub target_id: i64,
    pub status: BackupStatus,
    pub last_run: Option<LastRun>,
    /// Songs of the library whose file is on the Backup.
    pub songs_held: usize,
    pub bytes_held: u64,
    /// Songs this device streams: it has no file for them, so they are not on the Backup.
    pub streamed_not_included: usize,
    /// When the database copy was last made or found unchanged.
    pub database_checked_at: Option<UnixSeconds>,
    /// The Backup is another device's, and this device's library was restored from that device:
    /// it may go on in its place once the user says so ([`restore::take_over_backup`]).
    pub can_take_over: bool,
}

/// How far a run that writes something is, for the status bar (`backup-progress`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub target_id: i64,
    pub done: usize,
    pub total: usize,
    pub failed: usize,
    /// The path of the song being copied.
    pub current: String,
}

/// What a Backup shows, from the database and whether it runs now.
pub fn view(conn: &Connection, target_id: i64, running: bool) -> Result<BackupView, Error> {
    let state = store::state(conn, target_id)?;
    let (songs_held, bytes_held) = store::held(conn, target_id)?;
    let status = if running {
        BackupStatus::Running
    } else {
        state
            .last_run
            .as_ref()
            .map_or(BackupStatus::NotYet, |r| r.outcome.clone())
    };
    let can_take_over = matches!(status, BackupStatus::ClaimedByAnotherDevice { .. })
        && !restore::devices_restored_from(conn)?.is_empty();
    Ok(BackupView {
        target_id,
        status,
        last_run: state.last_run,
        songs_held,
        bytes_held,
        streamed_not_included: store::streamed(conn)?,
        database_checked_at: state.copy_checked_at,
        can_take_over,
    })
}

/// Lets the removals the last run held go through at the next run, up to how many there were.
pub fn allow_removals(conn: &Connection, target_id: i64) -> Result<usize, Error> {
    let count = held(conn, target_id)?.removals;
    if count == 0 {
        return Err(Error::Msg(
            "No removals are waiting on this Backup.".to_owned(),
        ));
    }
    store::allow_removals(conn, target_id, count)?;
    Ok(count)
}

/// Lets the next run set aside and replace the files that differ from their songs, which the last
/// run left as they were. Should it find more of them than there were, it holds them all again.
pub fn allow_replacing(conn: &Connection, target_id: i64) -> Result<usize, Error> {
    let count = held(conn, target_id)?.differing;
    if count == 0 {
        return Err(Error::Msg(
            "No files are waiting to be replaced on this Backup.".to_owned(),
        ));
    }
    store::allow_replacing(conn, target_id, count)?;
    Ok(count)
}

/// What a run that went through held back for the user ([`BackupStatus::Held`]).
struct Holds {
    /// Removals, when more than [`REMOVAL_LIMIT`] (and more than the user allowed) were due.
    removals: usize,
    /// Files this Backup did not upload that differ from their songs.
    differing: usize,
}

impl Holds {
    /// What the user let through counts for one run that let it through, or found none of it.
    fn use_up_allowed(
        &self,
        conn: &Connection,
        target_id: i64,
        state: &store::State,
    ) -> Result<(), Error> {
        if self.removals == 0 && state.removals_allowed > 0 {
            store::allow_removals(conn, target_id, 0)?;
        }
        if self.differing == 0 && state.replacing_allowed > 0 {
            store::allow_replacing(conn, target_id, 0)?;
        }
        Ok(())
    }

    fn outcome(&self, failed: usize) -> BackupStatus {
        if self.removals > 0 || self.differing > 0 {
            BackupStatus::Held {
                removals: self.removals,
                differing: self.differing,
            }
        } else if failed > 0 {
            BackupStatus::Incomplete { failed }
        } else {
            BackupStatus::UpToDate
        }
    }
}

/// What the last run held back for the user.
fn held(conn: &Connection, target_id: i64) -> Result<Holds, Error> {
    let outcome = store::state(conn, target_id)?.last_run.map(|r| r.outcome);
    Ok(match outcome {
        Some(BackupStatus::Held {
            removals,
            differing,
        }) => Holds {
            removals,
            differing,
        },
        _ => Holds {
            removals: 0,
            differing: 0,
        },
    })
}

/// The user deleted these songs in the app: each Backup sets their files aside at its next run,
/// as a removal, rather than keeping them for the grace period a missing file gets.
pub fn deleted_here(conn: &Connection, track_ids: &[i64]) -> Result<(), Error> {
    store::songs_deleted(conn, track_ids)
}

/// Whether the destination's folder holds a Backup (`.manplay/backup.json`).
pub async fn folder_holds_backup(client: &Client, target: &SyncTarget) -> Result<bool, Error> {
    let backend = Backend::for_target(client, target)?;
    claim::holds_backup(&backend, &sync::base_of(target)).await
}

/// `.manplay/<rest>` below the backup folder `base`.
fn manplay_path(base: &[String], rest: &[&str]) -> Vec<String> {
    base.iter()
        .cloned()
        .chain(std::iter::once(crate::libsync::remote::DIR.to_owned()))
        .chain(rest.iter().map(|s| (*s).to_owned()))
        .collect()
}
