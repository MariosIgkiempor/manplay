//! One run of one Backup: what is there (a listing), what to do about it (`plan.rs`), and the
//! writes, under the destination's lock.

use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use rusqlite::Connection;

use super::plan::{Step, when_different};
use super::{
    BackupStatus, Holds, LastRun, Progress, REMOVAL_LIMIT, RelPath, UnixSeconds, claim, database,
    keep, manplay_path, plan, restore, store,
};
use crate::db::{self, SyncTarget};
use crate::error::Error;
use crate::libsync::membership::{IGNORE_FILE, LIBRARY_FILE};
use crate::libsync::prune::{self, SafeToPrune};
use crate::libsync::remote::DIR as MANPLAY_DIR;
use crate::sync::lock::Owner;
use crate::sync::{self, Backend, Clients, Item, Kind, Remote, RunFile, SignatureCache, patience};

/// After this many failures in a row the destination is taken as gone for this run.
const FAILURES_IN_A_ROW: usize = 5;
/// The folders below a Backup a listing goes into, as for a sync (`webdav::list_files`).
const MAX_DEPTH: usize = 12;

/// What one run works with.
pub struct Run<'a> {
    pub clients: Clients<'a>,
    pub db: &'a Mutex<Connection>,
    pub target: &'a SyncTarget,
    pub owner: &'a Owner,
    /// Where the database copy is made before it is uploaded.
    pub scratch: &'a Path,
    pub now: UnixSeconds,
    /// The user asked for this run: what rests after it failed is tried at once.
    pub pressed: bool,
    pub progress: &'a (dyn Fn(&Progress) + Sync),
    /// How long the run copies at least before it gives way as [`GiveWay::AfterThisTurn`] says.
    pub turn: Duration,
    /// Asked all along: whether something else needs the destination.
    pub give_way: &'a (dyn Fn() -> GiveWay + Sync),
}

/// Whether a run should stop for something else. It goes on from there the next time.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GiveWay {
    No,
    /// Once the run has been copying for [`Run::turn`], and as [`Self::AfterThisFile`] says.
    AfterThisTurn,
    /// Once the file being copied is there. A run copies at least one file before it gives way
    /// like this: cut off before that, it would read the whole folder again the next time and
    /// get no further.
    AfterThisFile,
    /// In the middle of whatever it is doing.
    Now,
}

impl Run<'_> {
    fn must_stop_now(&self) -> bool {
        (self.give_way)() == GiveWay::Now
    }

    /// Whether to stop before the next step, `done` steps and `copying` into this run.
    fn should_stop_after(&self, done: usize, copying: Duration) -> bool {
        match (self.give_way)() {
            GiveWay::No => false,
            GiveWay::AfterThisTurn => done > 0 && copying >= self.turn,
            GiveWay::AfterThisFile => done > 0,
            GiveWay::Now => true,
        }
    }
}

/// Why a run ended early.
enum Halt {
    /// It gave way; the next run takes up where it was.
    Stopped,
    /// What the window shows until a run gets further.
    Ended(BackupStatus),
}

impl Halt {
    fn unreachable(e: &Error) -> Self {
        Self::Ended(match e {
            Error::NoCredentials => BackupStatus::NeedsCredentials,
            e => BackupStatus::Unreachable {
                error: e.to_string(),
            },
        })
    }

    fn failed(e: &Error) -> Self {
        Self::Ended(BackupStatus::Failed {
            error: e.to_string(),
        })
    }
}

/// Where an upload went.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Placed {
    Copied,
    /// Another file came to the song's place since the folder was listed. It is left as it is.
    SomethingThere,
}

/// Why one step was not done.
enum Failure {
    Halt(Halt),
    /// The library's file could not be read. Says nothing about the destination.
    Here(Error),
    There(Error),
}

/// Runs one Backup and records how it went. `None` when it gave way: what it did so far is kept,
/// and the next run carries on.
pub async fn run(r: &Run<'_>) -> Option<LastRun> {
    let mut last = LastRun::new(r.now);
    last.outcome = match run_steps(r, &mut last).await {
        Ok(outcome) | Err(Halt::Ended(outcome)) => outcome,
        Err(Halt::Stopped) => return None,
    };
    last.finished_at = crate::unix_now();
    if let Ok(conn) = r.db.lock()
        && let Err(e) = store::set_last_run(&conn, r.target.id, &last)
    {
        log::warn!("could not record the backup run: {e}");
    }
    Some(last)
}

/// Something done in the database; a problem there ends the run.
fn in_db<T>(
    r: &Run<'_>,
    work: impl FnOnce(&mut Connection) -> Result<T, Error>,
) -> Result<T, Halt> {
    let mut conn = r.db.lock().map_err(|_| Halt::failed(&Error::Lock))?;
    work(&mut conn).map_err(|e| Halt::failed(&e))
}

/// What one run needs from the library, read in one go.
struct Local {
    listed: Vec<crate::ListedSong>,
    songs: HashMap<i64, plan::Standing>,
    kept: Vec<store::Kept>,
    state: store::State,
    synced_before: HashMap<i64, db::Exact>,
    signatures: SignatureCache,
    may_prune: bool,
}

impl Local {
    fn read(conn: &Connection, target_id: i64, now: UnixSeconds) -> Result<Self, Error> {
        let listed = crate::listed_songs(conn)?;
        let grace_began = now - crate::GRACE_SECS;
        let songs = db::all_track_rows(conn)?
            .into_iter()
            .map(|t| {
                let standing = match (t.missing_since, t.file_state) {
                    (_, db::FileState::Streamed) => plan::Standing::Streamed,
                    (Some(since), _) => plan::Standing::Missing {
                        in_grace: since > grace_began,
                    },
                    (None, db::FileState::Here) => plan::Standing::Here,
                };
                (t.id, standing)
            })
            .collect();
        Ok(Self {
            listed,
            songs,
            kept: store::kept_files(conn, target_id)?,
            state: store::state(conn, target_id)?,
            synced_before: db::synced_bases(conn, target_id)?
                .into_iter()
                .filter_map(|(id, base)| Some((id, base.exact?)))
                .collect(),
            signatures: db::remote_signatures(conn, target_id)?,
            may_prune: crate::libsync::skew::old_things_may_go(conn, now * 1000)?,
        })
    }
}

/// Everything below the backup folder, as one listing: the files outside `.manplay/`, and the
/// files directly in `.manplay/` by name. `.manplay/`'s own folders (database copies, what was
/// set aside) are not read: they are not songs, and a quiet run reads no more than it must.
struct Listing {
    files: Vec<Remote>,
    manplay: HashMap<String, Remote>,
}

impl Listing {
    async fn read(r: &Run<'_>, backend: &Backend<'_>, base: &[String]) -> Result<Self, Halt> {
        let there = backend.exists(base).await;
        if !there.map_err(|e| Halt::unreachable(&e))? {
            return Err(Halt::unreachable(&Error::Msg(
                "folder not found (is the machine online and the folder still shared?)".to_owned(),
            )));
        }
        let all = match backend {
            Backend::R2(..) => backend
                .list(base)
                .await
                .map_err(|e| Halt::unreachable(&e))?,
            Backend::Dav(_) => Self::walk(r, backend, base).await?,
        };
        let mut listing = Self {
            files: Vec::new(),
            manplay: HashMap::new(),
        };
        for file in all {
            match file.rel.as_slice() {
                [dir, name] if dir == MANPLAY_DIR => {
                    listing.manplay.insert(name.clone(), file);
                }
                [dir, ..] if dir == MANPLAY_DIR => {}
                _ => listing.files.push(file),
            }
        }
        Ok(listing)
    }

    async fn walk(
        r: &Run<'_>,
        backend: &Backend<'_>,
        base: &[String],
    ) -> Result<Vec<Remote>, Halt> {
        let mut out = Vec::new();
        let mut folders: Vec<RelPath> = vec![Vec::new()];
        while let Some(rel) = folders.pop() {
            if r.must_stop_now() {
                return Err(Halt::Stopped);
            }
            let entries = backend.list_dir(&sync::dest_of(base, &rel)).await;
            for entry in entries.map_err(|e| Halt::unreachable(&e))? {
                let mut child = rel.clone();
                child.push(entry.name);
                if !entry.is_dir {
                    out.push(Remote {
                        rel: child,
                        size: entry.size.unwrap_or(0),
                        version: entry.modified.map(|m| m.to_string()),
                    });
                } else if child.len() < MAX_DEPTH && (child.len() == 1 || child[0] != MANPLAY_DIR) {
                    folders.push(child);
                }
            }
        }
        Ok(out)
    }

    fn seen(&self) -> claim::Seen {
        claim::Seen {
            library: self.manplay.contains_key(LIBRARY_FILE),
            backup: self
                .manplay
                .get(claim::BACKUP_FILE)
                .map(|file| claim::Listed {
                    version: file.version.clone(),
                }),
        }
    }
}

/// What a run puts right in `.manplay/` before any song.
struct Chores {
    /// Nobody claimed the folder yet: `backup.json` is written.
    claim: bool,
    /// `.ignore` is missing, from a run stopped right after it claimed the folder.
    ignore: bool,
    /// The lock of a run that was cut off is there: taking the lock and giving it back clears it.
    stale_lock: bool,
    /// Uploads to `.manplay/` that a run cut off, by name. Only this device writes there.
    unfinished: Vec<String>,
}

impl Chores {
    fn of(listing: &Listing, claim: &claim::Claim) -> Self {
        let free = *claim == claim::Claim::Free;
        Self {
            claim: free,
            ignore: !free && !listing.manplay.contains_key(IGNORE_FILE),
            stale_lock: listing.manplay.contains_key(sync::lock::LOCK_FILE),
            unfinished: listing
                .manplay
                .keys()
                .filter(|name| name.ends_with(sync::PART_SUFFIX))
                .cloned()
                .collect(),
        }
    }

    fn any(&self) -> bool {
        self.claim || self.ignore || self.stale_lock || !self.unfinished.is_empty()
    }
}

/// What a run removes for good.
#[derive(Default)]
struct Old {
    /// Uploads of a database copy that were cut off.
    unfinished: Vec<Vec<String>>,
    /// `None` unless something is that old and the clock can be believed.
    aged: Option<Aged>,
}

/// Days of `replaced/` and database copies older than 30 days.
struct Aged {
    safe: SafeToPrune,
    days: Vec<Vec<String>>,
    copies: Vec<Vec<String>>,
}

impl Old {
    async fn find(
        r: &Run<'_>,
        backend: &Backend<'_>,
        base: &[String],
        may_prune: bool,
    ) -> Result<Self, Error> {
        let mut copies = database::Copies::read(backend, base).await?;
        let unfinished = std::mem::take(&mut copies.unfinished);
        let claim = manplay_path(base, &[claim::BACKUP_FILE]);
        let safe = if may_prune {
            SafeToPrune::check(r.db, r.now * 1000, backend.time_there(&claim)).await?
        } else {
            None
        };
        let aged = match safe {
            Some(safe) => Some(Aged {
                days: keep::old(backend, base, &safe).await?,
                copies: copies.old(&safe),
                safe,
            }),
            None => None,
        };
        Ok(Self {
            unfinished,
            aged: aged.filter(|aged| !(aged.days.is_empty() && aged.copies.is_empty())),
        })
    }

    fn any(&self) -> bool {
        self.aged.is_some() || !self.unfinished.is_empty()
    }
}

async fn run_steps(r: &Run<'_>, last: &mut LastRun) -> Result<BackupStatus, Halt> {
    if r.must_stop_now() {
        return Err(Halt::Stopped);
    }
    let id = r.target.id;
    let local = in_db(r, |c| Local::read(c, id, r.now))?;
    // With the database free again. A song whose file goes meanwhile is held, not removed.
    let items = crate::songs_with_files(local.listed);
    let backend =
        Backend::for_target(r.clients.requests, r.target).map_err(|e| Halt::unreachable(&e))?;
    let base = sync::base_of(r.target);
    let listing = Listing::read(r, &backend, &base).await?;
    let claim = read_claim(r, &backend, &base, &listing, local.state.claim.as_deref()).await?;

    let mut plan = plan::plan(&plan::Inputs {
        items: &items,
        songs: &local.songs,
        kept: &local.kept,
        listed: &listing.files,
        synced_before: &local.synced_before,
        grace_began: r.now - crate::GRACE_SECS,
    });
    last.foreign = plan.foreign.len();
    last.foreign_songs = plan
        .foreign
        .iter()
        .filter(|rel| sync::is_audio_name(rel))
        .count();
    last.held = plan.held;
    let removals = plan.removals();
    let held_removals = removals > REMOVAL_LIMIT.max(local.state.removals_allowed);
    if held_removals {
        plan.steps.retain(|s| !matches!(s, Step::Remove { .. }));
    }
    // More may turn up as files are compared: the writer decides once it knows them all.
    let differing = plan.differing();
    let mut held_differing = differing.len();
    let replacing = held_differing > 0 && held_differing <= local.state.replacing_allowed;
    in_db(r, |c| {
        record_what_is_known(c, id, r.now, &plan, &items, &listing.files)
    })?;

    // Once a day: the database copy, and what is older than 30 days. A run between takes no
    // request for either.
    let checked = local.state.copy_checked_at;
    let due = checked.is_none_or(|at| r.now - at >= database::COPY_EVERY || at > r.now);
    let resting = local.state.copy_failed.as_ref();
    let resting = resting.filter(|failed| due && !r.pressed && failed.rests(r.now));
    if let Some(failed) = resting {
        last.fail(format!("database copy: {}", failed.error));
    }
    let daily = due && resting.is_none();
    let copy = if daily {
        changed_copy(r, last, local.state.copy_hash.as_deref()).await?
    } else {
        None
    };
    let old = if daily {
        Old::find(r, &backend, &base, local.may_prune)
            .await
            .map_err(|e| Halt::unreachable(&e))?
    } else {
        Old::default()
    };
    let chores = Chores::of(&listing, &claim);

    let written = if plan.writes() || replacing || copy.is_some() || old.any() || chores.any() {
        let held = sync::lock::acquire(r.clients.requests, r.target, r.owner)
            .await
            .map_err(|e| Halt::unreachable(&e))?;
        let uploads =
            Backend::for_target(r.clients.uploads, r.target).map_err(|e| Halt::unreachable(&e))?;
        let mut writer = Writer {
            r,
            backend: &backend,
            uploads: &uploads,
            base: &base,
            items: &items,
            signatures: &local.signatures,
            listed: listing.files.iter().map(|f| (&f.rel[..], f)).collect(),
            made: HashSet::new(),
            last,
            files: Vec::new(),
            filed_at: None,
            differing,
            replacing_allowed: local.state.replacing_allowed,
        };
        let written = writer
            .write(&chores, copy.as_ref(), &plan.steps, &old)
            .await;
        held_differing = writer.differing.len();
        let history = writer.record_history();
        held.release().await;
        written.and(history)
    } else {
        Ok(())
    };
    in_db(r, |c| store::match_synced_files(c, id, r.now))?;
    written?;
    let holds = Holds {
        removals: if held_removals { removals } else { 0 },
        differing: held_differing,
    };
    in_db(r, |c| holds.use_up_allowed(c, id, &local.state))?;
    Ok(holds.outcome(last.failed))
}

/// Whether the folder is this device's, or nobody's yet; anything else ends the run before it
/// writes.
async fn read_claim(
    r: &Run<'_>,
    backend: &Backend<'_>,
    base: &[String],
    listing: &Listing,
    known: Option<&str>,
) -> Result<claim::Claim, Halt> {
    let me = &r.owner.device;
    let (claim, version) = claim::read(backend, base, r.target.id, &listing.seen(), known, me)
        .await
        .map_err(|e| Halt::unreachable(&e))?;
    if claim == claim::Claim::Ours && version.as_deref() != known {
        in_db(r, |c| store::set_claim(c, r.target.id, version.as_deref()))?;
    }
    if matches!(claim, claim::Claim::Theirs { .. }) {
        // This device under the id it had before its library was restored.
        let former = in_db(r, |c| restore::former_devices(c))?;
        if !former.is_empty()
            && claim::hand_over(r.clients.requests, r.target, &former, r.owner)
                .await
                .map_err(|e| Halt::unreachable(&e))?
        {
            return Ok(claim::Claim::Ours);
        }
    }
    allowed_to_write(claim)
}

fn allowed_to_write(claim: claim::Claim) -> Result<claim::Claim, Halt> {
    match claim {
        claim::Claim::Ours | claim::Claim::Free => Ok(claim),
        claim::Claim::SharedLibrary => Err(Halt::Ended(BackupStatus::HoldsSharedLibrary)),
        claim::Claim::Theirs { device_name } => {
            Err(Halt::Ended(BackupStatus::ClaimedByAnotherDevice {
                device_name,
            }))
        }
    }
}

/// A copy of the database, when it holds something the last one did not. Not making one (a full
/// disk) is a failure of the run but does not keep the songs back.
async fn changed_copy(
    r: &Run<'_>,
    last: &mut LastRun,
    before: Option<&str>,
) -> Result<Option<database::Copy>, Halt> {
    let source = in_db(r, |c| {
        Ok(std::path::PathBuf::from(c.path().unwrap_or_default()))
    })?;
    match database::make(source, r.scratch.to_path_buf()).await {
        Ok(copy) if before == Some(copy.hash.as_str()) => {
            in_db(r, |c| store::set_copy_checked(c, r.target.id, r.now))?;
            Ok(None)
        }
        Ok(copy) => Ok(Some(copy)),
        Err(e) => {
            copy_failed(r, last, &e)?;
            Ok(None)
        }
    }
}

/// The database copy could not be made or uploaded: the run says so and goes on to the songs, and
/// the copy rests before it is tried again. Written down at once, as the run may yet give way.
fn copy_failed(r: &Run<'_>, last: &mut LastRun, error: &Error) -> Result<(), Halt> {
    last.fail(format!("database copy: {error}"));
    in_db(r, |c| {
        store::copy_failed(c, r.target.id, r.now, &error.to_string())
    })
}

/// Records what the listing says of files this device knows, which needs no write on the Backup:
/// versions it now has, files gone, songs whose ids changed, files taken as this device's own, and
/// files it found there that it no longer looks after.
fn record_what_is_known(
    conn: &mut Connection,
    target_id: i64,
    now: UnixSeconds,
    plan: &plan::Plan,
    items: &[Item],
    listed: &[Remote],
) -> Result<(), Error> {
    let versions: HashMap<&[String], Option<&String>> = listed
        .iter()
        .map(|f| (f.rel.as_slice(), f.version.as_ref()))
        .collect();
    let tx = conn.transaction()?;
    for (rel, version) in &plan.versions {
        store::set_version(&tx, target_id, rel, version)?;
    }
    for rel in plan.gone.iter().chain(&plan.released) {
        store::forget(&tx, target_id, rel)?;
    }
    for rel in &plan.newly_without_song {
        store::gone_from(&tx, target_id, rel, now)?;
    }
    let adopted = plan.steps.iter().filter_map(|step| match step {
        Step::Adopt { item, file } => Some((*item, file, store::Origin::Found)),
        _ => None,
    });
    for (item, rel, origin) in plan
        .reassigned
        .iter()
        .map(|(item, rel, origin)| (*item, rel, *origin))
        .chain(adopted)
    {
        let version = versions.get(rel.as_slice()).copied().flatten().cloned();
        store::keep(&tx, target_id, &kept_of(&items[item], rel, version, origin))?;
    }
    Ok(tx.commit()?)
}

fn kept_of(
    item: &Item,
    rel: &[String],
    version: Option<String>,
    origin: store::Origin,
) -> store::Kept {
    store::Kept {
        rel: rel.to_vec(),
        track_id: Some(item.track_id),
        identity: item.identity.clone(),
        size: item.size,
        local_modified: item.modified,
        version,
        gone_since: None,
        origin,
    }
}

/// How History names a step.
fn kind_of(step: &Step) -> Kind {
    match step {
        Step::Upload { .. } | Step::Adopt { .. } => Kind::Upload,
        Step::Replace { .. } | Step::Compare { .. } | Step::Differs { .. } => Kind::Replace,
        Step::Move { .. } => Kind::Move,
        Step::Retire { .. } | Step::Remove { .. } => Kind::Delete,
    }
}

/// The library file's size and time now, if it can be read. `None` when it is gone since the run
/// began: the next run sees to it.
async fn still_readable(item: &Item) -> Result<Option<std::fs::Metadata>, Failure> {
    let opened = match tokio::fs::File::open(&item.local).await {
        Ok(file) => file.metadata().await,
        Err(e) => Err(e),
    };
    match opened {
        Ok(meta) => Ok(Some(meta)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(Failure::Here(e.into())),
    }
}

/// The part of a run that writes, while it holds the destination's lock.
struct Writer<'a, 'r> {
    r: &'a Run<'r>,
    backend: &'a Backend<'a>,
    uploads: &'a Backend<'a>,
    base: &'a [String],
    items: &'a [Item],
    /// What was read of the destination's files before it was a Backup, so the first run over a
    /// "Files only" destination need not read them again.
    signatures: &'a SignatureCache,
    listed: HashMap<&'a [String], &'a Remote>,
    /// Folders made or found so far.
    made: HashSet<Vec<String>>,
    last: &'a mut LastRun,
    files: Vec<RunFile>,
    /// When what this run sets aside or copies is filed under, once asked.
    filed_at: Option<UnixSeconds>,
    /// Files this Backup did not upload that differ from the song at their path, as
    /// `(item, file)`: from the plan, and from the files compared. Left as they are unless the user
    /// let as many be replaced.
    differing: Vec<(usize, RelPath)>,
    /// How many such files the user let this Backup replace ([`store::State::replacing_allowed`]).
    replacing_allowed: usize,
}

impl Writer<'_, '_> {
    /// The database copy goes before the songs: it is small, and a first run can take hours.
    async fn write(
        &mut self,
        chores: &Chores,
        copy: Option<&database::Copy>,
        steps: &[Step],
        old: &Old,
    ) -> Result<(), Halt> {
        self.do_chores(chores).await?;
        if let Some(copy) = copy {
            self.upload_copy(copy).await?;
        }
        self.take_steps(steps).await?;
        self.replace_differing().await?;
        self.remove_old(old).await;
        Ok(())
    }

    /// Sets aside and replaces the files that differ from their songs when the user let this many
    /// through, all of them at once; more than that, and they all stay as they are.
    async fn replace_differing(&mut self) -> Result<(), Halt> {
        if self.differing.is_empty() || self.differing.len() > self.replacing_allowed {
            return Ok(());
        }
        let replacements: Vec<Step> = std::mem::take(&mut self.differing)
            .into_iter()
            .map(|(item, old)| Step::Replace { item, old })
            .collect();
        self.take_steps(&replacements).await
    }

    async fn do_chores(&mut self, chores: &Chores) -> Result<(), Halt> {
        let (r, id) = (self.r, self.r.target.id);
        if chores.claim {
            let claimed = claim::take(self.backend, self.base, id, r.owner, r.now)
                .await
                .map_err(|e| Halt::unreachable(&e))?;
            if allowed_to_write(claimed)? == claim::Claim::Free {
                return Err(Halt::unreachable(&Error::Msg(
                    "could not claim the folder".to_owned(),
                )));
            }
        } else {
            // Since the folder was listed a library could have been started here, or another
            // device have taken the Backup over.
            let claimed = claim::read_again(self.backend, self.base, id, &r.owner.device)
                .await
                .map_err(|e| Halt::unreachable(&e))?;
            if allowed_to_write(claimed)? == claim::Claim::Free {
                return Err(Halt::unreachable(&Error::Msg(
                    "the folder was emptied while it was being read".to_owned(),
                )));
            }
        }
        for name in &chores.unfinished {
            if let Err(e) = self.backend.delete(&manplay_path(self.base, &[name])).await {
                log::warn!("could not remove {name}, left by a run that was cut off: {e}");
            }
        }
        if chores.ignore {
            claim::put_ignore(self.backend, self.base, id)
                .await
                .map_err(|e| Halt::unreachable(&e))?;
        }
        Ok(())
    }

    async fn upload_copy(&mut self, copy: &database::Copy) -> Result<(), Halt> {
        let at = match self.filed_at().await {
            Ok(at) => at,
            Err(e) => return copy_failed(self.r, self.last, &e),
        };
        let upload = async {
            database::make_folder(self.backend, self.base).await?;
            database::upload(self.uploads, self.base, copy, at).await
        };
        match self.unless_stopped(upload).await {
            Ok(()) => in_db(self.r, |c| {
                store::set_copy(c, self.r.target.id, self.r.now, &copy.hash)
            }),
            Err(Failure::Halt(halt)) => Err(halt),
            Err(Failure::Here(e) | Failure::There(e)) => copy_failed(self.r, self.last, &e),
        }
    }

    async fn take_steps(&mut self, steps: &[Step]) -> Result<(), Halt> {
        let steps: Vec<&Step> = steps.iter().filter(|s| s.writes()).collect();
        let total = steps.len();
        let mut in_a_row = 0;
        let began = Instant::now();
        for (done, step) in steps.into_iter().enumerate() {
            if self.r.should_stop_after(done, began.elapsed()) {
                return Err(Halt::Stopped);
            }
            let label = self.label(step);
            (self.r.progress)(&Progress {
                target_id: self.r.target.id,
                done,
                total,
                failed: self.last.failed,
                current: label.clone(),
            });
            let error = match self.take_step(step).await {
                Ok(()) => {
                    in_a_row = 0;
                    continue;
                }
                Err(Failure::Halt(halt)) => return Err(halt),
                Err(Failure::Here(e)) => e,
                Err(Failure::There(e)) => {
                    in_a_row += 1;
                    e
                }
            };
            self.last.fail(format!("{label}: {error}"));
            self.files.push(RunFile {
                kind: kind_of(step),
                path: label,
                from: None,
                size: None,
                error: Some(error.to_string()),
            });
            if in_a_row >= FAILURES_IN_A_ROW {
                return Err(Halt::unreachable(&error));
            }
        }
        Ok(())
    }

    /// The path a step is about, as the status bar and History show it.
    fn label(&self, step: &Step) -> String {
        match step {
            Step::Upload { item }
            | Step::Replace { item, .. }
            | Step::Move { item, .. }
            | Step::Compare { item, .. }
            | Step::Differs { item, .. }
            | Step::Adopt { item, .. } => self.items[*item].rel.join("/"),
            Step::Retire { file } | Step::Remove { file } => file.join("/"),
        }
    }

    async fn take_step(&mut self, step: &Step) -> Result<(), Failure> {
        let items = self.items;
        match step {
            Step::Move { item, from, origin } => {
                let item = &items[*item];
                let to = sync::dest_of(self.base, &item.rel);
                self.make_folders(&to).await?;
                let moved = self
                    .backend
                    .rename(&sync::dest_of(self.base, from), &to)
                    .await;
                moved.map_err(Failure::There)?;
                self.record(|c, id| {
                    store::forget(c, id, from)?;
                    store::keep(c, id, &kept_of(item, &item.rel, None, *origin))
                })?;
                self.last.moved += 1;
                self.note(Kind::Move, &item.rel, Some(from), item.size);
            }
            Step::Retire { file } => {
                self.set_aside(file).await?;
                self.last.replaced += 1;
                self.note(Kind::Delete, file, None, self.listed_size(file));
            }
            Step::Remove { file } => {
                self.set_aside(file).await?;
                self.last.removed += 1;
                self.note(Kind::Delete, file, None, self.listed_size(file));
            }
            Step::Replace { item, old } => self.replace(*item, old).await?,
            Step::Compare {
                item: at,
                file,
                origin,
            } => {
                let item = &items[*at];
                if self.is_same(item, file).await? {
                    let version = self.listed.get(file.as_slice());
                    let version = version.and_then(|f| f.version.clone());
                    let kept = kept_of(item, file, version, *origin);
                    self.record(|c, id| store::keep(c, id, &kept))?;
                } else {
                    match when_different(*origin, *at, file.clone()) {
                        Step::Differs { item, file } => self.differing.push((item, file)),
                        _ => self.replace(*at, file).await?,
                    }
                }
            }
            Step::Upload { item: at } => {
                let item = &items[*at];
                if let Some(meta) = still_readable(item).await?
                    && self.upload(*at, &meta).await? == Placed::Copied
                {
                    self.last.uploaded += 1;
                    self.note(Kind::Upload, &item.rel, None, item.size);
                }
            }
            Step::Adopt { .. } | Step::Differs { .. } => {}
        }
        Ok(())
    }

    /// Sets the Backup's file aside and copies the library's in its place. Only once the
    /// library's file can be read: a drive unplugged meanwhile takes nothing off the Backup.
    async fn replace(&mut self, at: usize, old: &[String]) -> Result<(), Failure> {
        let items = self.items;
        let item = &items[at];
        let Some(meta) = still_readable(item).await? else {
            return Ok(());
        };
        self.set_aside(old).await?;
        self.last.replaced += 1;
        match self.upload(at, &meta).await? {
            Placed::Copied => self.note(Kind::Replace, &item.rel, None, item.size),
            Placed::SomethingThere => self.note(Kind::Delete, old, None, self.listed_size(old)),
        }
        Ok(())
    }

    /// Whether the Backup's file is the library's, from a little of both. A library file that is
    /// gone (its drive was unplugged) says nothing about the Backup's: that is a failure here.
    async fn is_same(&self, item: &Item, file: &[String]) -> Result<bool, Failure> {
        if still_readable(item).await?.is_none() {
            return Err(Failure::Here(Error::Msg(
                "could not be compared: its file in the library cannot be read".to_owned(),
            )));
        }
        let listed = self.listed.get(file).and_then(|f| f.version.as_deref());
        let read_before = self
            .signatures
            .get(&file.join("/"))
            .filter(|s| s.size == item.size && listed.is_some_and(|version| version == s.version));
        let theirs = if let Some(known) = read_before {
            known.signature.clone()
        } else {
            let there = sync::dest_of(self.base, file);
            sync::remote_signature(self.backend, &there, item.size)
                .await
                .map_err(Failure::There)?
        };
        let mine = sync::local_signature(&item.local, item.size)
            .await
            .map_err(Failure::Here)?;
        Ok(theirs == mine)
    }

    /// The time to file what is kept for 30 days under ([`prune::filed_at`]).
    async fn filed_at(&mut self) -> Result<UnixSeconds, Error> {
        if let Some(at) = self.filed_at {
            return Ok(at);
        }
        let claim = manplay_path(self.base, &[claim::BACKUP_FILE]);
        let time_there = self.backend.time_there(&claim);
        let at = prune::filed_at(self.r.db, self.r.now * 1000, time_there).await? / 1000;
        self.filed_at = Some(at);
        Ok(at)
    }

    async fn set_aside(&mut self, file: &[String]) -> Result<(), Failure> {
        let at = self.filed_at().await.map_err(Failure::There)?;
        keep::set_aside(self.backend, self.base, file, at, &mut self.made)
            .await
            .map_err(Failure::There)?;
        self.record(|c, id| store::forget(c, id, file))
    }

    /// Copies a library file to its path on the Backup and records it, unless another file came
    /// there since the folder was listed: that one differs from the song and waits like the others
    /// ([`Step::Differs`]). `meta` is the file before it is copied: should it change meanwhile, the
    /// next run copies it again.
    async fn upload(&mut self, at: usize, meta: &std::fs::Metadata) -> Result<Placed, Failure> {
        let items = self.items;
        let item = &items[at];
        let dest = sync::dest_of(self.base, &item.rel);
        self.make_folders(&dest).await?;
        let put = self.uploads.put_whole(&dest, &item.local, false);
        match self.unless_stopped(put).await {
            Err(Failure::There(Error::AlreadyThere)) => {
                self.differing.push((at, item.rel.clone()));
                return Ok(Placed::SomethingThere);
            }
            other => other?,
        }
        let copied = store::Kept {
            size: meta.len(),
            local_modified: sync::modified_secs(meta),
            ..kept_of(item, &item.rel, None, store::Origin::Uploaded)
        };
        self.record(|c, id| store::keep(c, id, &copied))?;
        Ok(Placed::Copied)
    }

    async fn make_folders(&mut self, dest: &[String]) -> Result<(), Failure> {
        sync::ensure_dirs(self.backend, self.base, dest, &mut self.made)
            .await
            .map_err(Failure::There)
    }

    /// Waits for an upload unless the run should give way at once.
    async fn unless_stopped(
        &self,
        upload: impl Future<Output = Result<(), Error>>,
    ) -> Result<(), Failure> {
        match patience::unless(|| self.r.must_stop_now(), upload).await {
            Some(done) => done.map_err(Failure::There),
            None => Err(Failure::Halt(Halt::Stopped)),
        }
    }

    /// Keeps what a step did, in one go.
    fn record(
        &self,
        work: impl FnOnce(&Connection, i64) -> Result<(), Error>,
    ) -> Result<(), Failure> {
        in_db(self.r, |c| {
            let tx = c.transaction()?;
            work(&tx, self.r.target.id)?;
            Ok(tx.commit()?)
        })
        .map_err(Failure::Halt)
    }

    fn listed_size(&self, file: &[String]) -> u64 {
        self.listed.get(file).map_or(0, |f| f.size)
    }

    /// Adds a file to what History lists of the run.
    fn note(&mut self, kind: Kind, rel: &[String], from: Option<&[String]>, size: u64) {
        self.files.push(RunFile {
            kind,
            path: rel.join("/"),
            from: from.map(|f| f.join("/")),
            size: Some(size),
            error: None,
        });
    }

    async fn remove_old(&mut self, old: &Old) {
        for path in &old.unfinished {
            if let Err(e) = self.backend.delete(path).await {
                self.last
                    .fail(format!("removing an unfinished database copy: {e}"));
            }
        }
        let Some(Aged { safe, days, copies }) = &old.aged else {
            return;
        };
        for day in days {
            if let Err(e) = self.backend.prune_folder(day, safe).await {
                self.last
                    .fail(format!("removing what was set aside 30 days ago: {e}"));
            }
        }
        for path in copies {
            if let Err(e) = self.backend.prune_file(path, safe).await {
                self.last
                    .fail(format!("removing an old database copy: {e}"));
            }
        }
    }

    /// Keeps the run among the destination's sync runs, so History lists what it did.
    fn record_history(&mut self) -> Result<(), Halt> {
        if self.files.is_empty() {
            return Ok(());
        }
        let last = &*self.last;
        let record = db::RunRecord {
            target_id: self.r.target.id,
            started_at: last.started_at,
            finished_at: crate::unix_now(),
            uploaded: last.uploaded + last.moved + last.replaced,
            skipped: 0,
            failed: last.failed,
            deleted: last.removed,
            first_error: last.errors.first().cloned(),
            errors: last.errors.clone(),
            batch: last.started_at,
            files: std::mem::take(&mut self.files),
        };
        in_db(self.r, |c| db::record_run(c, &record, &[], &[]))
    }
}
