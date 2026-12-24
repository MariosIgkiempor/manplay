//! Song files of the Remote Library, synced on their own. After each read of it the app carries
//! out every planned action that leaves nothing to decide ([`handling`]); the rest waits for a
//! person. It goes through [`apply_target`](super::apply_target) like a sync someone started, with
//! the same lock, checks and saved copies, and it never deletes a file.
//!
//! The shared library's data syncs first ([`pass`]), so a song's log entry is on the destination
//! before its file. Another device that sees the entry without the file looks for it again after
//! its next sync. A file without an entry is one nobody has in their library: it is offered, not
//! fetched.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant, SystemTime};

use rusqlite::{Connection, params};
use serde::Serialize;

use super::trash::heard_everything;
use super::{
    Action, Kind, LibraryOutcome, Run, Since, TargetPlan, folded, is_audio_name,
    is_unfinished_upload,
};
use crate::AppState;
use crate::db;
use crate::error::Error;
use crate::events::Events;
use crate::libsync;
use crate::libsync::auto::Pace;
use crate::sync_ignore::IgnoreList;
use crate::sync_scans::{LibraryDigest, ReadDepth, StoredPlan, TargetId, TargetScan};

/// What becomes of a planned action when nobody presses Sync.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(tag = "how", content = "why", rename_all = "camelCase")]
pub enum Handling {
    Automatic,
    NeedsYou(NeedsYou),
    /// Nothing to decide and nothing to do: it is on its way here, or nobody wants it. The manual
    /// review still shows it.
    LeftAlone,
}

/// Why an action waits for a person.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum NeedsYou {
    /// Both copies changed in a way that cannot be combined.
    ChangedOnBoth,
    /// Both copies have another value for the same tag.
    SameTagChanged,
    /// The copies differ and no earlier sync says which one is newer.
    NoEarlierSync,
    /// The shared library keeps this song at another path, and it could not be moved there.
    OtherPlace,
    /// A second copy of a song the library has.
    Duplicate,
    /// A device removed the song from the shared library, or it left the library here.
    RemovedFromLibrary,
    /// A song on the Remote Library that nobody has in their library.
    BringIn,
    /// A `._` file of macOS.
    SystemFile,
    /// None of the songs synced here before are there any more: most likely another disk is
    /// mounted there.
    Emptied,
}

/// What the shared library says about the song at a path.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LogWord {
    Silent,
    /// It belongs there.
    Here,
    /// It belongs at another path.
    Elsewhere,
    /// Its removal is carried out apart from this, or asked about as a removal.
    Leaving,
    /// It was removed, and nobody sees to this file.
    Removed,
}

/// Whether `action` is carried out without anyone asking.
pub fn handling(action: &Action, log: LogWord, ignored: bool) -> Handling {
    use Handling::{Automatic, LeftAlone};
    let needs = Handling::NeedsYou;
    if ignored || log == LogWord::Leaving {
        return LeftAlone;
    }
    if action.kind == Kind::Sidecar {
        return needs(NeedsYou::SystemFile);
    }
    if log == LogWord::Removed {
        return needs(NeedsYou::RemovedFromLibrary);
    }
    let duplicate = action.duplicate_of.is_some();
    match action.kind {
        // Another device may keep the song elsewhere and rename it back: only one path wins.
        Kind::Upload | Kind::Move => match log {
            _ if action.optional || duplicate => needs(NeedsYou::Duplicate),
            LogWord::Elsewhere => needs(NeedsYou::OtherPlace),
            LogWord::Silent | LogWord::Here | LogWord::Leaving | LogWord::Removed => Automatic,
        },
        Kind::Replace | Kind::Update => match action.since {
            Since::OneChanged if !action.optional => Automatic,
            // The same edit on both sides: an update that only settles which bytes stay.
            Since::BothChanged if action.kind == Kind::Update && !action.optional => Automatic,
            Since::OneChanged | Since::Unknown => needs(NeedsYou::NoEarlierSync),
            Since::BothChanged => needs(NeedsYou::ChangedOnBoth),
        },
        Kind::Merge => {
            let settled = action
                .merge
                .as_ref()
                .is_some_and(|fields| fields.iter().all(|f| f.side.is_some()));
            if settled && !action.optional {
                Automatic
            } else {
                needs(NeedsYou::SameTagChanged)
            }
        }
        Kind::Conflict => needs(NeedsYou::ChangedOnBoth),
        Kind::Delete => only_there(action, log),
        Kind::Sidecar => needs(NeedsYou::SystemFile),
    }
}

/// A file on the destination that the library here does not have.
fn only_there(action: &Action, log: LogWord) -> Handling {
    let needs = Handling::NeedsYou;
    // A part file is most likely another device's upload that is still going.
    if is_unfinished_upload(&action.rel) || !is_audio_name(&action.rel) {
        return Handling::LeftAlone;
    }
    match log {
        // It is on its way here, or to the trash.
        LogWord::Here | LogWord::Leaving => Handling::LeftAlone,
        LogWord::Removed => needs(NeedsYou::RemovedFromLibrary),
        LogWord::Silent | LogWord::Elsewhere => needs(if action.duplicate_of.is_some() {
            NeedsYou::Duplicate
        } else if action.optional {
            NeedsYou::BringIn
        } else {
            NeedsYou::RemovedFromLibrary
        }),
    }
}

/// What the shared library says about every song's file, and how to tell which song a planned
/// action is about.
#[derive(Debug, Default)]
pub struct SharedSongs {
    files: HashMap<String, SharedPlace>,
    /// The songs that belong at each path, or did until they were removed and are [`leaving`](Self::leaving).
    at: HashMap<Vec<String>, String>,
    /// The audio of each track here, and how many copies of it there are.
    tracks: HashMap<i64, String>,
    copies: HashMap<String, usize>,
    /// The audio of files read on the destination, by path and size.
    prints: HashMap<(String, u64), String>,
    /// The tracks here that were on the destination when it was last read or synced.
    synced: HashSet<i64>,
    /// The songs that were removed and are still somewhere (`removals::spoken_for`).
    leaving: BTreeSet<String>,
}

#[derive(Debug)]
struct SharedPlace {
    /// [`folded`], as destinations compare paths.
    path: Option<Vec<String>>,
    present: bool,
}

impl SharedSongs {
    pub fn load(conn: &Connection, target: TargetId) -> Result<Self, Error> {
        let files: HashMap<String, SharedPlace> = libsync::files::shared_files(conn)?
            .into_iter()
            .map(|(fp, file)| {
                let place = SharedPlace {
                    path: file.path.map(|path| folded(path.parts())),
                    present: file.present,
                };
                (fp, place)
            })
            .collect();
        let leaving = match crate::root_setting(conn)? {
            Some(root) => libsync::removals::spoken_for(conn, Path::new(&root))?,
            None => BTreeSet::new(),
        };
        let places = |of: &dyn Fn(&String, &SharedPlace) -> bool| -> Vec<_> {
            files
                .iter()
                .filter(|(fp, place)| of(fp, place))
                .filter_map(|(fp, place)| Some((place.path.clone()?, fp.clone())))
                .collect()
        };
        // A song that is in the library now goes before one that was at its place.
        let at = places(&|fp, _| leaving.contains(fp))
            .into_iter()
            .chain(places(&|_, place| place.present))
            .collect();
        let mut stmt = conn.prepare(
            "SELECT id, audio_fp, missing_since IS NULL AND file_state = 'here' FROM tracks
             WHERE audio_fp IS NOT NULL AND audio_fp <> ''",
        )?;
        let rows = stmt.query_map(params![], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, bool>(2)?,
            ))
        })?;
        let mut tracks = HashMap::new();
        let mut copies: HashMap<String, usize> = HashMap::new();
        for row in rows {
            let (id, fp, here) = row?;
            if here {
                *copies.entry(fp.clone()).or_default() += 1;
            }
            tracks.insert(id, fp);
        }
        Ok(Self {
            files,
            at,
            tracks,
            copies,
            prints: db::remote_prints(conn, target)?,
            synced: db::synced_tracks_here(conn, target)?,
            leaving,
        })
    }

    /// The audio an action is about: the library song's, or for a file only the destination has,
    /// the one read from it or else the one that belongs at its path.
    fn audio_of(&self, action: &Action) -> Option<&String> {
        match action.kind {
            Kind::Delete => self
                .prints
                .get(&(action.rel.join("/"), action.size))
                .or_else(|| self.at.get(&folded(&action.rel))),
            Kind::Upload
            | Kind::Replace
            | Kind::Move
            | Kind::Update
            | Kind::Merge
            | Kind::Conflict
            | Kind::Sidecar => self.tracks.get(&action.track_id?),
        }
    }

    fn word(&self, action: &Action) -> LogWord {
        let Some((fp, place)) = self
            .audio_of(action)
            .and_then(|fp| Some((fp, self.files.get(fp)?)))
        else {
            return LogWord::Silent;
        };
        match &place.path {
            _ if self.leaving.contains(fp) => LogWord::Leaving,
            _ if !place.present => LogWord::Removed,
            None => LogWord::Silent,
            Some(path) if *path == folded(&action.rel) => LogWord::Here,
            Some(_) => LogWord::Elsewhere,
        }
    }

    /// What becomes of every action of `plan`, in its order.
    pub fn handlings(&self, plan: &TargetPlan, ignored: &IgnoreList) -> Vec<Handling> {
        let emptied = self.emptied(plan);
        plan.actions
            .iter()
            .map(|action| match self.handling(action, ignored) {
                Handling::Automatic if emptied => Handling::NeedsYou(NeedsYou::Emptied),
                handling => handling,
            })
            .collect()
    }

    /// Whether every song that was on the destination would have to be sent again, and none of
    /// them is there under its old path either.
    fn emptied(&self, plan: &TargetPlan) -> bool {
        let about = |kind: Kind| {
            let of_kind = plan.actions.iter().filter(move |a| a.kind == kind);
            of_kind.filter_map(|a| a.track_id).collect::<HashSet<i64>>()
        };
        !self.synced.is_empty()
            && self.synced.is_subset(&about(Kind::Upload))
            && self.synced.is_disjoint(&about(Kind::Delete))
    }

    fn handling(&self, action: &Action, ignored: &IgnoreList) -> Handling {
        let word = self.word(action);
        let found = handling(action, word, ignored.covers(&action.rel));
        // A copy the shared library does not name, beside the one it does.
        let second_copy = found == Handling::NeedsYou(NeedsYou::OtherPlace)
            && self
                .audio_of(action)
                .and_then(|fp| self.copies.get(fp))
                .is_some_and(|copies| *copies > 1);
        if second_copy {
            Handling::NeedsYou(NeedsYou::Duplicate)
        } else {
            found
        }
    }
}

/// Says on every action and every song the library lacks what becomes of it.
pub fn mark(scan: &mut TargetScan, said: &SharedSongs, ignored: &IgnoreList) {
    let mut only_there: HashMap<&[String], Handling> = HashMap::new();
    let handlings = said.handlings(&scan.plan, ignored);
    for (action, handling) in scan.plan.actions.iter_mut().zip(handlings) {
        action.handling = Some(handling);
        if action.kind == Kind::Delete {
            only_there.insert(&action.rel, handling);
        }
    }
    for missing in &mut scan.pull.missing {
        // One that is not planned about is held: its song here is only missing for now.
        let handling = only_there.get(missing.file.rel.as_slice()).copied();
        missing.handling = Some(handling.unwrap_or(Handling::LeftAlone));
    }
}

/// How many files of a read wait for a person.
pub fn waiting(plan: &TargetPlan, said: &SharedSongs, ignored: &IgnoreList) -> usize {
    said.handlings(plan, ignored)
        .iter()
        .filter(|handling| matches!(handling, Handling::NeedsYou(_)))
        .count()
}

// ---- running them ------------------------------------------------------------------------------

/// A file written to this recently may still be being written.
const SETTLED: Duration = Duration::from_secs(30);
/// How long one part of a run may hold the destination, plus the file it is on.
const PART: Duration = Duration::from_secs(60);
/// The pause after each part, so other devices and the library's data get their turn.
const PAUSE: Duration = Duration::from_secs(8);
/// How soon to look again when another sync was running.
const BUSY: Duration = Duration::from_secs(10);

/// Set by [`ask`] until the next pass.
static ASKED: AtomicBool = AtomicBool::new(false);

/// Has the next pass run even while syncing is paused on this device, and try again what failed.
pub fn ask() {
    ASKED.store(true, Ordering::SeqCst);
}

/// What one pass leaves for the next.
#[derive(Debug, Default)]
pub struct Runs {
    /// Passes that got nowhere in a row.
    pace: Pace,
    failed_at: Option<Instant>,
    /// Every file tried since a read last planned nothing for it. Success counts too: an action
    /// that is planned again right after it was carried out did not have its effect.
    tries: HashMap<Vec<String>, Try>,
    look_again: Option<Instant>,
}

#[derive(Debug, Clone, Copy)]
struct Try {
    kind: Kind,
    at: Instant,
    pace: Pace,
}

/// What can be carried out now, and how long until more can.
#[derive(Debug, Default, PartialEq, Eq)]
struct Ready {
    actions: HashSet<u32>,
    wait: Option<Duration>,
}

impl Runs {
    /// When to look at the destination again before its usual round.
    pub fn look_again(&self) -> Option<Instant> {
        self.look_again
    }

    /// Whether [`look_again`](Self::look_again) has come; it is then forgotten.
    pub fn time_to_look(&mut self, now: Instant) -> bool {
        let come = self.look_again.is_some_and(|at| at <= now);
        if come {
            self.look_again = None;
        }
        come
    }

    fn look_in(&mut self, wait: Duration, now: Instant) {
        let at = now + wait;
        self.look_again = Some(self.look_again.map_or(at, |earlier| earlier.min(at)));
    }

    fn pass_failed(&mut self, now: Instant) {
        self.pace.failed();
        self.failed_at = Some(now);
        self.look_in(self.pace.interval(), now);
    }

    /// How long the passes that failed keep the next one back.
    fn held_back(&self, now: Instant) -> Option<Duration> {
        let since = now.saturating_duration_since(self.failed_at?);
        self.pace
            .interval()
            .checked_sub(since)
            .filter(|left| !left.is_zero())
    }

    fn tried(&mut self, action: &Action, now: Instant) {
        let entry = self.tries.entry(action.rel.clone()).or_insert(Try {
            kind: action.kind,
            at: now,
            pace: Pace::default(),
        });
        entry.kind = action.kind;
        entry.at = now;
        entry.pace.failed();
    }

    /// Forgets the files `plan` has nothing more to do for.
    fn forget_settled(&mut self, plan: &TargetPlan) {
        if plan.error.is_some() {
            return;
        }
        let planned: HashSet<&[String]> = plan.actions.iter().map(|a| a.rel.as_slice()).collect();
        self.tries.retain(|rel, _| planned.contains(rel.as_slice()));
    }

    /// How long a file that was tried waits before it is tried again.
    fn rest(&self, action: &Action, now: Instant) -> Option<Duration> {
        let tried = self.tries.get(&action.rel)?;
        // A song that was moved and edited takes two steps: its edit goes right after its move.
        if tried.kind == Kind::Move && action.kind != Kind::Move {
            return None;
        }
        let since = now.saturating_duration_since(tried.at);
        tried
            .pace
            .interval()
            .checked_sub(since)
            .filter(|left| !left.is_zero())
    }

    /// The actions of `plan` to carry out now: automatic, about a song that is as the plan saw it
    /// (`changed` are the ones that are not), not written to a moment ago, and not resting.
    fn ready(
        &self,
        plan: &TargetPlan,
        said: &SharedSongs,
        ignored: &IgnoreList,
        changed: &HashSet<i64>,
        now: Instant,
    ) -> Ready {
        let mut out = Ready::default();
        for (a, handling) in plan.actions.iter().zip(said.handlings(plan, ignored)) {
            let about_now = a.track_id.is_some_and(|id| !changed.contains(&id));
            if !about_now || handling != Handling::Automatic {
                continue;
            }
            let wait = self
                .rest(a, now)
                .max(a.local.as_deref().and_then(still_written));
            match wait {
                Some(wait) => out.wait = Some(out.wait.map_or(wait, |w| w.min(wait))),
                None => {
                    out.actions.insert(a.id);
                }
            }
        }
        out
    }
}

/// How long until a file counts as written. A time in the future is a clock that was wrong.
fn still_written(file: &Path) -> Option<Duration> {
    let modified = std::fs::metadata(file).ok()?.modified().ok()?;
    let age = SystemTime::now().duration_since(modified).ok()?;
    SETTLED.checked_sub(age).filter(|left| !left.is_zero())
}

/// How the sync of the library's data that goes before the files went.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LibraryFirst {
    Synced,
    /// Another sync was running.
    Busy,
    /// Part of what other devices wrote is kept back or could not be read
    /// ([`LibraryOutcome::kept_back`]): a song that looks as if it has to go there may be one they
    /// removed.
    Incomplete,
    Failed,
}

impl LibraryFirst {
    pub fn after(outcome: &LibraryOutcome) -> Self {
        if outcome.error.is_some() {
            Self::Failed
        } else if heard_everything(outcome) && outcome.held == 0 {
            Self::Synced
        } else {
            Self::Incomplete
        }
    }
}

/// What the library and its settings are at this moment, and the latest plan to go by.
struct Look {
    stored: StoredPlan,
    said: SharedSongs,
    ignored: IgnoreList,
    changed: HashSet<i64>,
}

impl Look {
    fn at(state: &AppState, target: TargetId) -> Result<Option<Self>, Error> {
        let stored = {
            let scans = state.scans.lock().map_err(|_| Error::Lock)?;
            scans.latest_plan(target, crate::unix_now()).cloned()
        };
        let Some(stored) = stored.filter(|s| s.plan.error.is_none()) else {
            return Ok(None);
        };
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        let listed = crate::listed_songs(&conn)?;
        let known = crate::collect_known(&conn)?;
        let said = SharedSongs::load(&conn, target)?;
        let ignored = libsync::settings::ignores(&conn)?
            .remove(&target)
            .unwrap_or_default();
        drop(conn);
        let now = LibraryDigest::of(&crate::songs_with_files(listed), &known);
        Ok(Some(Self {
            said,
            ignored,
            changed: stored.library.changed(&now),
            stored,
        }))
    }

    fn ready(&self, runs: &Runs) -> Ready {
        runs.ready(
            &self.stored.plan,
            &self.said,
            &self.ignored,
            &self.changed,
            Instant::now(),
        )
    }
}

/// Whether song files sync on their own with `target`: it is the Remote Library this device is in
/// and syncing is not paused here.
fn runs_with(state: &AppState, target: TargetId, asked: bool) -> Result<bool, Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    let home = libsync::membership::home(&conn)?;
    Ok(home == Some(libsync::membership::Home::Target(target))
        && (asked || libsync::auto::enabled(&conn)?))
}

/// Carries out what the latest read of `target` leaves nobody to decide, in parts with a pause
/// between them. `library_first` syncs the shared library's data, and no file goes unless it
/// did and left nothing out. Ends early when the user starts a sync, pauses syncing, or asks for a destination to be
/// read. Returns whether any file was changed.
pub async fn pass(
    app: &impl Events,
    state: &AppState,
    runs: &mut Runs,
    target: TargetId,
    library_first: impl AsyncFnOnce() -> LibraryFirst,
) -> Result<bool, Error> {
    let home = runs_with(state, target, true)?;
    let asked = home && ASKED.swap(false, Ordering::SeqCst);
    if !runs_with(state, target, asked)? {
        return Ok(false);
    }
    if asked {
        *runs = Runs::default();
    }
    if runs.held_back(Instant::now()).is_some() {
        return Ok(false);
    }
    let Some(look) = Look::at(state, target)? else {
        return Ok(false);
    };
    runs.forget_settled(&look.stored.plan);
    let ready = look.ready(runs);
    if let Some(wait) = ready.wait {
        runs.look_in(wait, Instant::now());
    }
    if ready.actions.is_empty() {
        return Ok(false);
    }
    match library_first().await {
        LibraryFirst::Synced => {}
        LibraryFirst::Busy => {
            runs.look_in(BUSY, Instant::now());
            return Ok(false);
        }
        LibraryFirst::Incomplete | LibraryFirst::Failed => {
            runs.pass_failed(Instant::now());
            return Ok(false);
        }
    }
    // Tags other devices changed go into the files before the files go out.
    if let Err(e) = crate::keep_song_tags(state).await {
        log::warn!("could not keep the files' tags and the shared library the same: {e}");
    }
    let went = send(app, state, runs, target, asked).await?;
    if went.tried > 0 {
        // What the destination holds now: the next pass goes by it, and so does the review.
        state
            .scans
            .lock()
            .map_err(|_| Error::Lock)?
            .enqueue(&[target], false, ReadDepth::Full);
        let _ = app.emit("sync-scan", ());
    }
    if went.done > 0 {
        runs.pace.succeeded();
        runs.failed_at = None;
    } else if went.tried > 0 || went.ended == Ended::Refused {
        runs.pass_failed(Instant::now());
    } else if went.ended == Ended::GaveWay {
        runs.look_in(BUSY, Instant::now());
    }
    Ok(went.done > 0)
}

/// How far a pass got.
#[derive(Debug)]
struct Went {
    tried: usize,
    done: usize,
    ended: Ended,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Ended {
    /// Nothing is left to carry out now.
    Finished,
    /// Something else goes first.
    GaveWay,
    /// The destination could not be written to, e.g. another device kept it.
    Refused,
}

/// The parts of one pass.
async fn send(
    app: &impl Events,
    state: &AppState,
    runs: &mut Runs,
    target: TargetId,
    asked: bool,
) -> Result<Went, Error> {
    let batch = crate::unix_now();
    let mut went = Went {
        tried: 0,
        done: 0,
        ended: Ended::GaveWay,
    };
    let give_way = || {
        state.syncing.load(Ordering::SeqCst)
            || state.scans.lock().is_ok_and(|scans| scans.has_queued())
            || !runs_with(state, target, asked).unwrap_or(false)
    };
    while !give_way() {
        let waiting = state.backups.songs_wait();
        let io = state.destination_io.lock().await;
        let libsync = state.libsync_io.lock().await;
        drop(waiting);
        if give_way() {
            break;
        }
        // Every part looks at the library again, and only now: the last part may be a minute ago,
        // and the wait for a Backup or a sync of the library's data can be longer.
        let look = Look::at(state, target)?;
        let ready = look.as_ref().map(|look| look.ready(runs).actions);
        let (Some(look), Some(ready)) = (look, ready.filter(|ready| !ready.is_empty())) else {
            went.ended = Ended::Finished;
            break;
        };
        let started = Instant::now();
        let stop = || started.elapsed() >= PART || give_way();
        let stop_now = || crate::destinations_taken(state);
        let run = Run::App {
            stop: &stop,
            stop_now: &stop_now,
            before: went.tried,
            total: went.tried + ready.len(),
        };
        let confirmed = crate::Confirmed {
            selected: &ready,
            resolutions: &HashMap::new(),
        };
        let plans = std::slice::from_ref(&look.stored);
        let applied = crate::apply_plans(app, state, plans, &confirmed, run, batch).await;
        drop((io, libsync));
        let summaries = match applied {
            Ok(summaries) => summaries,
            Err(e) => {
                log::warn!("songs were not synced: {e}");
                went.ended = Ended::Refused;
                break;
            }
        };
        let stalled = summaries.iter().any(|s| s.stalled);
        let tried: HashMap<u32, bool> = summaries
            .into_iter()
            .flat_map(|s| s.tried)
            .map(|t| (t.action, t.done))
            .collect();
        let done: HashSet<u32> = tried
            .iter()
            .filter(|(_, done)| **done)
            .map(|(id, _)| *id)
            .collect();
        for a in &look.stored.plan.actions {
            if tried.contains_key(&a.id) {
                runs.tried(a, Instant::now());
            }
        }
        state
            .scans
            .lock()
            .map_err(|_| Error::Lock)?
            .settle(&look.stored.id, &done);
        let _ = app.emit("sync-scan", ());
        went.tried += tried.len();
        went.done += done.len();
        if give_way() {
            break;
        }
        if tried.is_empty() || stalled {
            went.ended = Ended::Refused;
            break;
        }
        if tried.len() == ready.len() {
            went.ended = Ended::Finished;
            break;
        }
        // Songs that came in meanwhile are not in this plan: the next read has them.
        if crate::library_settling(state) {
            break;
        }
        tokio::time::sleep(PAUSE).await;
    }
    tell_it_ended(app, target, &went);
    Ok(went)
}

fn tell_it_ended(app: &impl Events, target: TargetId, went: &Went) {
    if went.tried > 0 {
        let _ = app.emit(
            "sync-progress",
            super::Progress {
                target_id: target,
                done: went.tried,
                total: went.tried,
                failed: went.tried - went.done,
                current: "",
                automatic: true,
            },
        );
    }
}

#[cfg(test)]
pub mod tests;
