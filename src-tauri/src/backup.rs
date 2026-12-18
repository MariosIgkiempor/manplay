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
mod store;
#[cfg(test)]
mod tests;
pub mod worker;

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Mutex;

use reqwest::Client;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::db::{self, SyncTarget};
use crate::error::Error;
use crate::sync::lock::Owner;
use crate::sync::{self, Backend, Item, Kind, Remote, RunFile};

/// Seconds since the Unix epoch, UTC.
pub type UnixSeconds = i64;
/// A path below the backup folder, one segment each.
pub type RelPath = Vec<String>;

/// Removals one run makes without asking: more are held until the user lets them through. The
/// same limit as the shared library's (`libsync::brake::LIMIT`).
pub const REMOVAL_LIMIT: usize = crate::libsync::brake::LIMIT;
/// After this many failures in a row the destination is taken as gone for this run.
const FAILURES_IN_A_ROW: usize = 5;
/// Failures a run's record names; the rest are only counted.
const ERRORS_KEPT: usize = 20;

/// How a Backup stands, as the window shows it (`backupStatusSchema` in `api.ts`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum BackupStatus {
    /// It has not run on this destination yet.
    NotYet,
    /// A run is going now.
    Running,
    /// Every song this device has as a file is on the Backup, as it is in the library.
    UpToDate,
    /// The run went through, but some files could not be copied; the next run tries again.
    Incomplete { failed: usize },
    /// The destination could not be reached, read or written.
    Unreachable { error: String },
    /// The run could not start here, e.g. the library folder is unknown.
    Failed { error: String },
    /// More than [`REMOVAL_LIMIT`] songs would leave the Backup at once: the run did everything
    /// else, and the removals wait until the user lets them through.
    HeldForRemovals { count: usize },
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
    pub foreign_bytes: u64,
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
            foreign_bytes: 0,
            held: 0,
        }
    }

    fn fail(&mut self, error: String) {
        self.failed += 1;
        if self.errors.len() < ERRORS_KEPT {
            self.errors.push(error);
        }
    }

    /// Whether the run changed any file on the Backup.
    pub fn touched(&self) -> bool {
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
}

/// How far a run is, for the status bar (`backup-progress`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub target_id: i64,
    pub done: usize,
    pub total: usize,
    pub failed: usize,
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
    Ok(BackupView {
        target_id,
        status,
        last_run: state.last_run,
        songs_held,
        bytes_held,
        streamed_not_included: store::streamed(conn)?,
        database_checked_at: state.copy_checked_at,
    })
}

/// Lets the removals the last run held go through at the next run, up to how many there were.
pub fn allow_removals(conn: &Connection, target_id: i64) -> Result<usize, Error> {
    let state = store::state(conn, target_id)?;
    let Some(BackupStatus::HeldForRemovals { count }) = state.last_run.map(|r| r.outcome) else {
        return Err(Error::Msg(
            "No removals are waiting on this Backup.".to_owned(),
        ));
    };
    store::allow_removals(conn, target_id, count)?;
    Ok(count)
}

/// The user deleted these songs in the app: each Backup sets their files aside at its next run,
/// as a removal, rather than keeping them for the grace period a missing file gets.
pub fn deleted_here(conn: &Connection, track_ids: &[i64]) -> Result<(), Error> {
    store::songs_left(conn, track_ids)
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

/// Why a run ended early.
enum Halt {
    Unreachable(String),
    Failed(String),
    /// It gave way to a sync the user started; the next run takes up where it was.
    Stopped,
}

impl Halt {
    fn unreachable(e: &Error) -> Self {
        Self::Unreachable(e.to_string())
    }
}

/// Everything below the backup folder, as one listing: the files outside `.manplay/`, and the
/// files directly in `.manplay/` by name. `.manplay/`'s own folders (database copies, what was
/// set aside) are not read: they are not songs, and a quiet run reads no more than it must.
struct Listing {
    files: Vec<Remote>,
    manplay: HashMap<String, Remote>,
}

const MAX_DEPTH: usize = 12;

async fn list(
    backend: &Backend<'_>,
    base: &[String],
    stop: &(dyn Fn() -> bool + Sync),
) -> Result<Listing, Halt> {
    if !backend
        .exists(base)
        .await
        .map_err(|e| Halt::unreachable(&e))?
    {
        return Err(Halt::Unreachable(
            "folder not found (is the machine online and the folder still shared?)".to_owned(),
        ));
    }
    let all: Vec<Remote> = match backend {
        Backend::R2(..) => backend
            .list(base)
            .await
            .map_err(|e| Halt::unreachable(&e))?,
        Backend::Dav(_) => {
            let mut out = Vec::new();
            let mut stack: Vec<RelPath> = vec![Vec::new()];
            while let Some(rel) = stack.pop() {
                if stop() {
                    return Err(Halt::Stopped);
                }
                let dir: Vec<String> = base.iter().chain(&rel).cloned().collect();
                for e in backend
                    .list_dir(&dir)
                    .await
                    .map_err(|e| Halt::unreachable(&e))?
                {
                    let mut child = rel.clone();
                    child.push(e.name);
                    let inside_manplay =
                        child.first().map(String::as_str) == Some(crate::libsync::remote::DIR);
                    if e.is_dir {
                        // `.manplay/` itself is read, none of its folders.
                        if child.len() < MAX_DEPTH && (!inside_manplay || child.len() == 1) {
                            stack.push(child);
                        }
                    } else {
                        out.push(Remote {
                            rel: child,
                            size: e.size.unwrap_or(0),
                            version: e.modified.map(|m| m.to_string()),
                        });
                    }
                }
            }
            out
        }
    };
    let mut listing = Listing {
        files: Vec::new(),
        manplay: HashMap::new(),
    };
    for file in all {
        match file.rel.as_slice() {
            [dir, name] if dir == crate::libsync::remote::DIR => {
                listing.manplay.insert(name.clone(), file);
            }
            [dir, ..] if dir == crate::libsync::remote::DIR => {}
            _ => listing.files.push(file),
        }
    }
    Ok(listing)
}

/// What one run needs from the library, read in one go.
struct Local {
    items: Vec<Item>,
    songs: HashMap<i64, plan::Standing>,
    kept: Vec<store::Kept>,
    state: store::State,
    synced_before: HashMap<i64, (u64, UnixSeconds)>,
    may_prune: bool,
}

fn local(conn: &Connection, target_id: i64, now: UnixSeconds) -> Result<Local, Error> {
    let items = crate::collect_items(conn)?;
    let cutoff = now - crate::GRACE_SECS;
    let songs = db::all_track_rows(conn)?
        .into_iter()
        .map(|t| {
            let standing = match (t.missing_since, t.file_state) {
                (_, db::FileState::Streamed) => plan::Standing::Streamed,
                (Some(since), _) => plan::Standing::Missing {
                    in_grace: since > cutoff,
                },
                (None, db::FileState::Here) => plan::Standing::Here,
            };
            (t.id, standing)
        })
        .collect();
    Ok(Local {
        items,
        songs,
        kept: store::kept_files(conn, target_id)?,
        state: store::state(conn, target_id)?,
        synced_before: store::synced_before(conn, target_id)?,
        may_prune: crate::libsync::skew::old_things_may_go(conn, now * 1000)?,
    })
}

/// One run of one Backup.
pub struct Run<'a> {
    pub client: &'a Client,
    pub db: &'a Mutex<Connection>,
    pub target: &'a SyncTarget,
    pub owner: &'a Owner,
    /// Where the database copy is made before it is uploaded.
    pub scratch: &'a Path,
    pub now: UnixSeconds,
    pub progress: &'a (dyn Fn(&Progress) + Sync),
    /// True once the run should give way (a sync the user started): it stops at the next step.
    pub stop: &'a (dyn Fn() -> bool + Sync),
}

fn lock(db: &Mutex<Connection>) -> Result<std::sync::MutexGuard<'_, Connection>, Halt> {
    db.lock().map_err(|_| Halt::Failed(Error::Lock.to_string()))
}

fn failed(e: Error) -> Halt {
    Halt::Failed(e.to_string())
}

/// Runs one Backup and records how it went. `None` when it stopped to give way to a sync the user
/// started: what it did so far is kept, and the next run carries on.
pub async fn run(r: &Run<'_>) -> Option<LastRun> {
    let mut last = LastRun::new(r.now);
    let outcome = match run_steps(r, &mut last).await {
        Ok(outcome) => outcome,
        Err(Halt::Unreachable(error)) => BackupStatus::Unreachable { error },
        Err(Halt::Failed(error)) => BackupStatus::Failed { error },
        Err(Halt::Stopped) => return None,
    };
    last.outcome = outcome;
    last.finished_at = crate::unix_now();
    if let Ok(conn) = r.db.lock()
        && let Err(e) = store::set_last_run(&conn, r.target.id, &last)
    {
        log::warn!("could not record the backup run: {e}");
    }
    Some(last)
}

#[allow(clippy::too_many_lines)]
async fn run_steps(r: &Run<'_>, last: &mut LastRun) -> Result<BackupStatus, Halt> {
    let target_id = r.target.id;
    let local = local(&*lock(r.db)?, target_id, r.now).map_err(failed)?;
    let backend = Backend::for_target(r.client, r.target).map_err(|e| Halt::unreachable(&e))?;
    let base = sync::base_of(r.target);
    let listing = list(&backend, &base, r.stop).await?;

    let seen = claim::Seen {
        library: listing
            .manplay
            .contains_key(crate::libsync::membership::LIBRARY_FILE),
        backup: listing
            .manplay
            .get(claim::BACKUP_FILE)
            .map(|f| claim::Listed {
                version: f.version.clone(),
            }),
    };
    let (claim, claim_version) = claim::read(
        &backend,
        &base,
        target_id,
        &seen,
        local.state.claim.as_deref(),
        &r.owner.device,
    )
    .await
    .map_err(|e| Halt::unreachable(&e))?;
    match &claim {
        claim::Claim::SharedLibrary => return Ok(BackupStatus::HoldsSharedLibrary),
        claim::Claim::Theirs { device_name } => {
            return Ok(BackupStatus::ClaimedByAnotherDevice {
                device_name: device_name.clone(),
            });
        }
        claim::Claim::Ours if claim_version != local.state.claim => {
            store::set_claim(&*lock(r.db)?, target_id, claim_version.as_deref()).map_err(failed)?;
        }
        claim::Claim::Ours | claim::Claim::Free => {}
    }

    let mut plan = plan::plan(&plan::Inputs {
        items: &local.items,
        songs: &local.songs,
        kept: &local.kept,
        listed: &listing.files,
        synced_before: &local.synced_before,
    });
    last.foreign = plan.foreign.len();
    last.foreign_bytes = plan.foreign_bytes;
    last.held = plan.held;
    let removals = plan.removals();
    let allowed = REMOVAL_LIMIT.max(local.state.removals_allowed);
    let held_removals = removals > allowed;
    if held_removals {
        plan.steps
            .retain(|s| !matches!(s, plan::Step::Remove { .. }));
    }
    record_what_is_known(r, &plan, &local.items, &listing.files)?;

    let copy_due = local
        .state
        .copy_checked_at
        .is_none_or(|at| r.now - at >= database::COPY_EVERY || at > r.now);
    let copy = if copy_due {
        let copy = database::make(r.db, r.scratch).map_err(failed)?;
        if local.state.copy_hash.as_deref() == Some(copy.hash.as_str()) {
            store::set_copy_checked(&*lock(r.db)?, target_id, r.now).map_err(failed)?;
            None
        } else {
            Some(copy)
        }
    } else {
        None
    };
    // What is older than 30 days, looked for once a day, so a run with nothing to remove takes
    // no lock for it.
    let old = if copy_due && local.may_prune {
        Old::find(&backend, &base, r.now)
            .await
            .map_err(|e| Halt::unreachable(&e))?
    } else {
        Old::default()
    };
    let groundwork = Groundwork::of(&listing, &claim);
    if !(plan.writes() || copy.is_some() || !old.is_empty() || groundwork.is_needed()) {
        store::match_synced_files(&*lock(r.db)?, target_id, r.now).map_err(failed)?;
        return Ok(if held_removals {
            BackupStatus::HeldForRemovals { count: removals }
        } else {
            BackupStatus::UpToDate
        });
    }

    let held = sync::lock::acquire(r.client, r.target, r.owner)
        .await
        .map_err(|e| Halt::unreachable(&e))?;
    let written = write(r, &backend, &base, &plan, &local.items, &groundwork, last).await;
    if matches!(written, Ok(None)) {
        finish_copies(r, &backend, &base, copy.as_ref(), copy_due, &old, last).await?;
    }
    held.release().await;
    {
        let conn = lock(r.db)?;
        store::match_synced_files(&conn, target_id, r.now).map_err(failed)?;
        if last.removed > 0 && local.state.removals_allowed > 0 {
            store::allow_removals(&conn, target_id, 0).map_err(failed)?;
        }
    }
    if let Some(status) = written? {
        return Ok(status);
    }
    Ok(if held_removals {
        BackupStatus::HeldForRemovals { count: removals }
    } else if last.failed > 0 {
        BackupStatus::Incomplete {
            failed: last.failed,
        }
    } else {
        BackupStatus::UpToDate
    })
}

/// What is older than 30 days on the Backup: days of `replaced/` and database copies.
#[derive(Default)]
struct Old {
    days: Vec<Vec<String>>,
    copies: Vec<Vec<String>>,
}

impl Old {
    async fn find(backend: &Backend<'_>, base: &[String], now: UnixSeconds) -> Result<Self, Error> {
        Ok(Self {
            days: keep::old(backend, base, now).await?,
            copies: database::old(backend, base, now).await?,
        })
    }

    fn is_empty(&self) -> bool {
        self.days.is_empty() && self.copies.is_empty()
    }
}

/// Uploads the database copy when it changed, and removes what is older than 30 days.
async fn finish_copies(
    r: &Run<'_>,
    backend: &Backend<'_>,
    base: &[String],
    copy: Option<&database::Copy>,
    copy_due: bool,
    old: &Old,
    last: &mut LastRun,
) -> Result<(), Halt> {
    let id = r.target.id;
    match copy {
        Some(copy) => match database::upload(backend, base, copy, r.now).await {
            Ok(()) => {
                store::set_copy(&*lock(r.db)?, id, r.now, &copy.hash).map_err(failed)?;
                if let Err(e) = database::tidy(backend, base).await {
                    log::warn!("could not tidy the database copies: {e}");
                }
            }
            Err(e) => last.fail(format!("database copy: {e}")),
        },
        None if copy_due => store::set_copy_checked(&*lock(r.db)?, id, r.now).map_err(failed)?,
        None => {}
    }
    for day in &old.days {
        if let Err(e) = keep::delete_tree(backend, day).await {
            last.fail(format!("removing what was set aside 30 days ago: {e}"));
        }
    }
    for path in &old.copies {
        if let Err(e) = backend.delete(path).await {
            last.fail(format!("removing a database copy older than 30 days: {e}"));
        }
    }
    Ok(())
}

/// Records what the listing says of files this device knows, which needs no write on the Backup:
/// versions it now has, files gone, songs whose ids changed, files taken as this device's own.
fn record_what_is_known(
    r: &Run<'_>,
    plan: &plan::Plan,
    items: &[Item],
    listed: &[Remote],
) -> Result<(), Halt> {
    let conn = lock(r.db)?;
    let id = r.target.id;
    let version_of = |rel: &[String]| {
        listed
            .iter()
            .find(|f| f.rel == rel)
            .and_then(|f| f.version.clone())
    };
    for (rel, version) in &plan.versions {
        store::set_version(&conn, id, rel, version).map_err(failed)?;
    }
    for rel in &plan.gone {
        store::forget(&conn, id, rel).map_err(failed)?;
    }
    for (item, rel) in &plan.renamed_songs {
        store::keep(&conn, id, &kept_of(&items[*item], rel, version_of(rel))).map_err(failed)?;
    }
    for step in &plan.steps {
        if let plan::Step::Adopt { item, file } = step {
            store::keep(&conn, id, &kept_of(&items[*item], file, version_of(file)))
                .map_err(failed)?;
        }
    }
    Ok(())
}

fn kept_of(item: &Item, rel: &[String], version: Option<String>) -> store::Kept {
    store::Kept {
        rel: rel.to_vec(),
        track_id: Some(item.track_id),
        identity: item.identity.clone(),
        size: item.size,
        local_modified: item.modified,
        version,
    }
}

/// How History names a step.
fn kind_of(step: &plan::Step) -> Kind {
    match step {
        plan::Step::Upload { .. } | plan::Step::Adopt { .. } => Kind::Upload,
        plan::Step::Replace { .. } | plan::Step::Compare { .. } => Kind::Replace,
        plan::Step::Move { .. } => Kind::Move,
        plan::Step::Retire { .. } | plan::Step::Remove { .. } => Kind::Delete,
    }
}

/// The file history keeps of one step.
fn run_file(kind: Kind, rel: &[String], from: Option<&[String]>, size: u64) -> RunFile {
    RunFile {
        kind,
        path: rel.join("/"),
        from: from.map(|f| f.join("/")),
        size: Some(size),
        error: None,
    }
}

/// What a run puts right in `.manplay/` before any song.
struct Groundwork {
    /// Nobody claimed the folder yet: `backup.json` is written.
    claim: bool,
    /// `.ignore` is missing, from a run stopped right after it claimed the folder.
    ignore: bool,
    /// The lock of a run that was cut off is there: taking the lock and giving it back clears it.
    stale_lock: bool,
    /// Uploads to `.manplay/` that a run cut off, by name. Only this device writes there.
    unfinished: Vec<String>,
}

impl Groundwork {
    fn of(listing: &Listing, claim: &claim::Claim) -> Self {
        let free = *claim == claim::Claim::Free;
        Self {
            claim: free,
            ignore: !free
                && !listing
                    .manplay
                    .contains_key(crate::libsync::membership::IGNORE_FILE),
            stale_lock: listing.manplay.contains_key(sync::lock::LOCK_FILE),
            unfinished: listing
                .manplay
                .keys()
                .filter(|name| name.ends_with(sync::PART_SUFFIX))
                .cloned()
                .collect(),
        }
    }

    fn is_needed(&self) -> bool {
        self.claim || self.ignore || self.stale_lock || !self.unfinished.is_empty()
    }
}

/// Carries out the steps that write, under the destination's lock. `Ok(Some(status))` when the
/// run stopped for a reason the window shows (the claim was lost, or the destination went away).
#[allow(clippy::too_many_lines)]
async fn write(
    r: &Run<'_>,
    backend: &Backend<'_>,
    base: &[String],
    plan: &plan::Plan,
    items: &[Item],
    groundwork: &Groundwork,
    last: &mut LastRun,
) -> Result<Option<BackupStatus>, Halt> {
    let id = r.target.id;
    for name in &groundwork.unfinished {
        if let Err(e) = backend.delete(&manplay_path(base, &[name])).await {
            log::warn!("could not remove {name}, left by a run that was cut off: {e}");
        }
    }
    if groundwork.ignore {
        claim::put_ignore(backend, base, id)
            .await
            .map_err(|e| Halt::unreachable(&e))?;
    }
    if groundwork.claim {
        match claim::take(backend, base, id, r.owner, r.now).await {
            Ok(claim::Claim::Ours) => {
                store::set_claim(&*lock(r.db)?, id, None).map_err(failed)?;
            }
            Ok(claim::Claim::SharedLibrary) => return Ok(Some(BackupStatus::HoldsSharedLibrary)),
            Ok(claim::Claim::Theirs { device_name }) => {
                return Ok(Some(BackupStatus::ClaimedByAnotherDevice { device_name }));
            }
            Ok(claim::Claim::Free) => {
                return Err(Halt::Unreachable("could not claim the folder".to_owned()));
            }
            Err(e) => return Err(Halt::unreachable(&e)),
        }
    }
    let steps: Vec<&plan::Step> = plan.steps.iter().filter(|s| s.writes()).collect();
    let total = steps.len();
    let mut made: HashSet<Vec<String>> = HashSet::new();
    let mut files: Vec<RunFile> = Vec::new();
    let mut in_a_row = 0;
    let mut stopped = false;
    for (done, step) in steps.into_iter().enumerate() {
        if (r.stop)() {
            stopped = true;
            break;
        }
        let (label, item) = match step {
            plan::Step::Upload { item }
            | plan::Step::Replace { item, .. }
            | plan::Step::Move { item, .. }
            | plan::Step::Compare { item, .. }
            | plan::Step::Adopt { item, .. } => (items[*item].rel.join("/"), Some(&items[*item])),
            plan::Step::Retire { file } | plan::Step::Remove { file, .. } => (file.join("/"), None),
        };
        (r.progress)(&Progress {
            target_id: id,
            done,
            total,
            failed: last.failed,
            current: label.clone(),
        });
        let result = one_step(r, backend, base, step, item, &mut made, last, &mut files).await;
        match result {
            Ok(()) => in_a_row = 0,
            Err(e) => {
                last.fail(format!("{label}: {e}"));
                files.push(RunFile {
                    kind: kind_of(step),
                    path: label,
                    from: None,
                    size: None,
                    error: Some(e.to_string()),
                });
                in_a_row += 1;
                if in_a_row >= FAILURES_IN_A_ROW {
                    record_history(r, last, files)?;
                    return Ok(Some(BackupStatus::Unreachable {
                        error: e.to_string(),
                    }));
                }
            }
        }
    }
    (r.progress)(&Progress {
        target_id: id,
        done: total,
        total,
        failed: last.failed,
        current: String::new(),
    });
    record_history(r, last, files)?;
    if stopped {
        return Err(Halt::Stopped);
    }
    Ok(None)
}

/// Keeps the run among the destination's sync runs, so History lists what it did.
fn record_history(r: &Run<'_>, last: &LastRun, files: Vec<RunFile>) -> Result<(), Halt> {
    if files.is_empty() {
        return Ok(());
    }
    let record = db::RunRecord {
        target_id: r.target.id,
        started_at: last.started_at,
        finished_at: crate::unix_now(),
        uploaded: last.uploaded + last.moved,
        skipped: 0,
        failed: last.failed,
        deleted: last.removed,
        first_error: last.errors.first().cloned(),
        errors: last.errors.clone(),
        batch: last.started_at,
        files,
    };
    db::record_run(&mut *lock(r.db)?, &record, &[], &[]).map_err(failed)
}

#[allow(clippy::too_many_arguments)]
async fn one_step(
    r: &Run<'_>,
    backend: &Backend<'_>,
    base: &[String],
    step: &plan::Step,
    item: Option<&Item>,
    made: &mut HashSet<Vec<String>>,
    last: &mut LastRun,
    files: &mut Vec<RunFile>,
) -> Result<(), Error> {
    let id = r.target.id;
    let at = |rel: &[String]| -> Vec<String> { base.iter().chain(rel).cloned().collect() };
    match (step, item) {
        (plan::Step::Move { from, .. }, Some(item)) => {
            let to = at(&item.rel);
            sync::ensure_dirs(backend, base, &to, made).await?;
            backend.rename(&at(from), &to).await?;
            let conn = r.db.lock().map_err(|_| Error::Lock)?;
            store::forget(&conn, id, from)?;
            store::keep(&conn, id, &kept_of(item, &item.rel, None))?;
            last.moved += 1;
            files.push(run_file(Kind::Move, &item.rel, Some(from), item.size));
        }
        (plan::Step::Retire { file } | plan::Step::Remove { file, .. }, None) => {
            keep::set_aside(backend, base, file, r.now, made).await?;
            store::forget(&*r.db.lock().map_err(|_| Error::Lock)?, id, file)?;
            if matches!(step, plan::Step::Remove { .. }) {
                last.removed += 1;
            } else {
                last.replaced += 1;
            }
            files.push(run_file(Kind::Delete, file, None, 0));
        }
        (plan::Step::Replace { old, .. }, Some(item)) => {
            keep::set_aside(backend, base, old, r.now, made).await?;
            store::forget(&*r.db.lock().map_err(|_| Error::Lock)?, id, old)?;
            last.replaced += 1;
            upload(r, backend, base, item, made).await?;
            files.push(run_file(Kind::Replace, &item.rel, None, item.size));
        }
        (plan::Step::Compare { file, .. }, Some(item)) => {
            let theirs = sync::remote_signature(backend, &at(file), item.size).await?;
            let mine = sync::local_signature(&item.local, item.size).await?;
            if theirs == mine {
                store::keep(
                    &*r.db.lock().map_err(|_| Error::Lock)?,
                    id,
                    &kept_of(item, file, None),
                )?;
            } else {
                keep::set_aside(backend, base, file, r.now, made).await?;
                last.replaced += 1;
                upload(r, backend, base, item, made).await?;
                files.push(run_file(Kind::Replace, &item.rel, None, item.size));
            }
        }
        (plan::Step::Upload { .. }, Some(item)) => {
            upload(r, backend, base, item, made).await?;
            last.uploaded += 1;
            files.push(run_file(Kind::Upload, &item.rel, None, item.size));
        }
        _ => {}
    }
    Ok(())
}

/// Copies a library file to its path on the Backup, which must be free, and records it. A file
/// that changed since it was listed is copied as it is now, and recorded so.
async fn upload(
    r: &Run<'_>,
    backend: &Backend<'_>,
    base: &[String],
    item: &Item,
    made: &mut HashSet<Vec<String>>,
) -> Result<(), Error> {
    let dest: Vec<String> = base.iter().chain(&item.rel).cloned().collect();
    sync::ensure_dirs(backend, base, &dest, made).await?;
    // As the file is before it is copied: should it change meanwhile, the next run copies it again.
    let meta = tokio::fs::metadata(&item.local).await?;
    backend.put_whole(&dest, &item.local, false).await?;
    let copied = store::Kept {
        size: meta.len(),
        local_modified: sync::modified_secs(&meta),
        ..kept_of(item, &item.rel, None)
    };
    store::keep(
        &*r.db.lock().map_err(|_| Error::Lock)?,
        r.target.id,
        &copied,
    )
}
