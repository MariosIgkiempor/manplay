//! When Backups run: at launch and [`SETTLE`] after the library stops changing, every [`EVERY`],
//! and when the user presses Back up now. One destination at a time. Reads of the destinations
//! and syncs the user starts go first: a run in progress gives way to them and goes on after. With
//! the songs that sync on their own it takes turns.

use std::collections::BTreeSet;
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use super::run::{GiveWay, Run, run};
use super::{BackupView, Progress};
use crate::AppState;
use crate::db;
use crate::error::Error;
use crate::events::Events;

/// How long the library must stay still after a change before the Backups run.
pub const SETTLE: Duration = Duration::from_secs(30);
/// How often every Backup runs when nothing else asks.
pub const EVERY: Duration = Duration::from_secs(10 * 60);
/// How often a run that waits for something else looks whether it may start.
const WAIT: Duration = Duration::from_secs(2);
/// How long a run copies before it lets songs waiting for the Remote Library go first: as long as
/// they go on at once before they let go of the destinations (`auto_files`), so the two take turns
/// and neither keeps the other waiting for hours.
const TURN: Duration = Duration::from_secs(60);

/// Database id of a destination.
type TargetId = i64;

/// A Backup's run began or ended (`backup-status`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct StatusChange {
    target_id: TargetId,
    #[serde(flatten)]
    phase: Phase,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "phase", rename_all = "camelCase")]
enum Phase {
    Started,
    Ended {
        /// The run put, moved or set aside a song.
        wrote: bool,
        /// It went through all there was to do, rather than giving way or being stopped.
        completed: bool,
    },
}

/// The Backups' schedule, kept in [`AppState`].
pub struct Worker {
    schedule: Mutex<Schedule>,
    wake: tokio::sync::Notify,
    /// How many wait in [`Worker::songs_wait`].
    songs_waiting: AtomicUsize,
    /// [`TURN`], or shorter in a test.
    turn: Duration,
}

impl Default for Worker {
    fn default() -> Self {
        Self::taking_turns_of(TURN)
    }
}

/// Songs that sync on their own wait for the destinations, until dropped.
pub struct SongsWaiting<'a>(&'a AtomicUsize);

impl Drop for SongsWaiting<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

#[derive(Default)]
struct Schedule {
    /// When the library last changed, until the round after it settled.
    changed: Option<Instant>,
    last_round: Option<Instant>,
    /// Destinations to back up as soon as they can be, e.g. Back up now was pressed.
    asked: BTreeSet<TargetId>,
    /// The ones of them the user asked for.
    pressed: BTreeSet<TargetId>,
    running: Option<Running>,
}

struct Running {
    target_id: TargetId,
    /// The destination was removed or its folder changed: the run writes nothing more.
    cancelled: bool,
}

impl Schedule {
    /// Whether every Backup is due: the first time, every [`EVERY`], and once a change to the
    /// library has been still for [`SETTLE`].
    fn round_is_due(&self, now: Instant) -> bool {
        self.until_round(now).is_zero()
    }

    fn until_round(&self, now: Instant) -> Duration {
        let round = self.last_round.map_or(Duration::ZERO, |at| {
            EVERY.saturating_sub(now.saturating_duration_since(at))
        });
        let settle = self
            .changed
            .map(|at| SETTLE.saturating_sub(now.saturating_duration_since(at)));
        match settle {
            Some(settle) if self.last_round.is_some() => settle.min(round),
            Some(settle) => settle,
            None => round,
        }
    }

    fn start_round(&mut self, now: Instant) {
        self.changed = None;
        self.last_round = Some(now);
    }
}

impl Worker {
    pub fn taking_turns_of(turn: Duration) -> Self {
        Self {
            schedule: Mutex::default(),
            wake: tokio::sync::Notify::new(),
            songs_waiting: AtomicUsize::new(0),
            turn,
        }
    }

    /// Says that songs wait for the destinations a run may hold for hours: it lets them go first
    /// once its turn is over.
    pub fn songs_wait(&self) -> SongsWaiting<'_> {
        self.songs_waiting.fetch_add(1, Ordering::SeqCst);
        SongsWaiting(&self.songs_waiting)
    }

    pub fn songs_are_waiting(&self) -> bool {
        self.songs_waiting.load(Ordering::SeqCst) > 0
    }

    fn with<T: Default>(&self, work: impl FnOnce(&mut Schedule) -> T) -> T {
        self.schedule
            .lock()
            .map(|mut schedule| work(&mut schedule))
            .unwrap_or_default()
    }

    /// The library changed: the Backups run once it has been still for [`SETTLE`].
    pub fn library_changed(&self) {
        self.with(|s| s.changed = Some(Instant::now()));
        self.wake.notify_one();
    }

    /// Backs up one destination as soon as it can be.
    pub fn ask(&self, target_id: TargetId) {
        self.with(|s| s.asked.insert(target_id));
        self.wake.notify_one();
    }

    /// The user pressed Back up now: [`Self::ask`], and nothing rests because it failed before.
    pub fn press(&self, target_id: TargetId) {
        self.with(|s| s.pressed.insert(target_id));
        self.ask(target_id);
    }

    /// The destination is removed, or is a Backup no more: a run of it stops where it is.
    pub fn forget(&self, target_id: TargetId) {
        self.with(|s| {
            s.asked.remove(&target_id);
            s.pressed.remove(&target_id);
            if let Some(running) = s.running.as_mut().filter(|r| r.target_id == target_id) {
                running.cancelled = true;
            }
        });
    }

    /// The destination is in another folder now: a run of it stops, and a new one starts there.
    pub fn restart(&self, target_id: TargetId) {
        self.forget(target_id);
        self.ask(target_id);
    }

    /// The destination is being backed up, or is next.
    pub fn is_running(&self, target_id: TargetId) -> bool {
        self.with(|s| {
            s.asked.contains(&target_id)
                || s.running.as_ref().is_some_and(|r| r.target_id == target_id)
        })
    }

    /// Returns whether the user asked for the run that starts.
    fn start(&self, target_id: TargetId) -> bool {
        self.with(|s| {
            s.asked.remove(&target_id);
            s.running = Some(Running {
                target_id,
                cancelled: false,
            });
            s.pressed.remove(&target_id)
        })
    }

    fn end(&self) {
        self.with(|s| s.running = None);
    }

    fn is_cancelled(&self) -> bool {
        self.with(|s| s.running.as_ref().is_some_and(|r| r.cancelled))
    }
}

/// The Backups there are, in id order.
fn backups(state: &AppState) -> Result<Vec<db::SyncTarget>, Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    let mut targets = db::get_targets(&conn, None)?;
    targets.retain(db::SyncTarget::is_backup);
    Ok(targets)
}

/// What a run gives way to: at once to a sync the user started or to a library being restored
/// (for as long as that waits for its restart), once the file it is copying is there to a
/// background read, and once its turn is over to songs that sync on their own. Reads come round
/// every ten minutes, so cutting a copy short for each would keep a big file on a slow connection
/// from ever arriving.
fn give_way(state: &AppState) -> GiveWay {
    if state.backups.is_cancelled() || crate::destinations_taken(state) {
        GiveWay::Now
    } else if state.scans.lock().is_ok_and(|scans| scans.is_busy()) {
        GiveWay::AfterThisFile
    } else if state.backups.songs_are_waiting() {
        GiveWay::AfterThisTurn
    } else {
        GiveWay::No
    }
}

/// Runs the Backups for as long as the app runs.
pub async fn work(app: AppHandle) {
    // A device that streams every song has no files to copy.
    if crate::device::this().streams_everything() {
        return;
    }
    let state = app.state::<AppState>();
    // Launch counts as a change, so the app starts up before its Backups do.
    state.backups.library_changed();
    loop {
        let now = Instant::now();
        let (round, asked, wait) = state.backups.with(|s| {
            let round = s.round_is_due(now);
            if round {
                s.start_round(now);
            }
            (round, s.asked.clone(), s.until_round(now))
        });
        let due: BTreeSet<TargetId> = if round {
            let all = backups(&state).unwrap_or_else(|e| {
                log::warn!("could not read the Backups: {e}");
                Vec::new()
            });
            asked.into_iter().chain(all.iter().map(|t| t.id)).collect()
        } else {
            asked
        };
        if due.is_empty() {
            let _ = tokio::time::timeout(wait, state.backups.wake.notified()).await;
        }
        for id in due {
            if run_one(&app, &state, id).await {
                tauri::async_runtime::spawn(crate::jellyfin_after_sync(app.clone(), vec![id]));
            }
        }
    }
}

/// One run of one Backup, when it still is one. Returns whether it put, moved or set aside a song.
pub async fn run_one(app: &impl Events, state: &AppState, target_id: TargetId) -> bool {
    while give_way(state) != GiveWay::No {
        tokio::time::sleep(WAIT).await;
    }
    let _io = state.destination_io.lock().await;
    let target = backups(state)
        .ok()
        .and_then(|all| all.into_iter().find(|t| t.id == target_id));
    let owner = crate::lock_owner(state);
    let (target, owner) = match (target, owner) {
        (Some(target), Ok(owner)) => (target, owner),
        (target, owner) => {
            if let (Some(_), Err(e)) = (target, owner) {
                log::warn!("backup {target_id}: {e}");
            }
            state.backups.forget(target_id);
            return false;
        }
    };
    let pressed = state.backups.start(target_id);
    let tell = |phase: Phase| {
        let _ = app.emit("backup-status", StatusChange { target_id, phase });
    };
    tell(Phase::Started);
    let progress = |p: &Progress| {
        let _ = app.emit("backup-progress", p);
    };
    let last = run(&Run {
        clients: state.clients(),
        db: &state.db,
        target: &target,
        owner: &owner,
        scratch: &state.data_dir.join("backup-scratch"),
        now: crate::unix_now(),
        pressed,
        progress: &progress,
        turn: state.backups.turn,
        give_way: &|| give_way(state),
    })
    .await;
    let cancelled = state.backups.is_cancelled();
    state.backups.end();
    let wrote = last.as_ref().is_some_and(super::LastRun::wrote_songs);
    if last.is_none() && !cancelled {
        state.backups.ask(target_id);
    }
    tell(Phase::Ended {
        wrote,
        completed: last.as_ref().is_some_and(super::LastRun::completed),
    });
    wrote
}

fn db_of<'a>(
    state: &'a State<'_, AppState>,
) -> Result<std::sync::MutexGuard<'a, rusqlite::Connection>, Error> {
    state.db.lock().map_err(|_| Error::Lock)
}

/// How every Backup stands, in id order.
#[tauri::command]
pub fn backup_views(state: State<'_, AppState>) -> Result<Vec<BackupView>, Error> {
    let targets = backups(&state)?;
    let conn = db_of(&state)?;
    targets
        .iter()
        .map(|t| super::view(&conn, t.id, state.backups.is_running(t.id)))
        .collect()
}

/// Backs up one destination as soon as it can.
#[tauri::command]
pub fn backup_now(state: State<'_, AppState>, target_id: TargetId) {
    state.backups.press(target_id);
}

/// Lets the removals the last run held go through, and runs again.
#[tauri::command]
pub fn backup_allow_removals(
    state: State<'_, AppState>,
    target_id: TargetId,
) -> Result<usize, Error> {
    let count = super::allow_removals(&*db_of(&state)?, target_id)?;
    state.backups.ask(target_id);
    Ok(count)
}

/// Lets the next run replace the files that differ from their songs, which the last run left as
/// they were, and runs again.
#[tauri::command]
pub fn backup_allow_replacing(
    state: State<'_, AppState>,
    target_id: TargetId,
) -> Result<usize, Error> {
    let count = super::allow_replacing(&*db_of(&state)?, target_id)?;
    state.backups.ask(target_id);
    Ok(count)
}

/// Makes a destination that has no role yet a Backup of this device, and backs it up.
#[tauri::command]
pub fn choose_backup(state: State<'_, AppState>, target_id: TargetId) -> Result<(), Error> {
    crate::needs_library_folder()?;
    db::choose_backup(&*db_of(&state)?, target_id)?;
    state.backups.ask(target_id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_round_is_due_at_launch_once_settled_then_every_ten_minutes() {
        let start = Instant::now();
        let after = |secs: u64| start + Duration::from_secs(secs);
        // (changed, last round, asked at, due in), all in seconds since the start.
        let cases = [
            ("just launched", Some(0), None, 0, 30),
            ("launched half a minute ago", Some(0), None, 30, 0),
            ("a round just ended", None, Some(0), 0, 600),
            ("ten minutes after a round", None, Some(0), 600, 0),
            ("a change settling", Some(100), Some(0), 110, 20),
            ("changes that go on", Some(590), Some(0), 600, 0),
        ];
        for (case, changed, last_round, now, due_in) in cases {
            let schedule = Schedule {
                changed: changed.map(after),
                last_round: last_round.map(after),
                ..Schedule::default()
            };
            assert_eq!(
                schedule.until_round(after(now)),
                Duration::from_secs(due_in),
                "{case}"
            );
        }
    }

    /// What a Backup would write down of the library is about to be replaced: nothing runs while
    /// a restore downloads, failed, or waits for its restart.
    #[tokio::test]
    async fn no_backup_runs_while_a_library_is_being_restored() {
        let state = crate::libsync_worker_tests::install(std::path::Path::new("/nowhere"));
        assert!(matches!(give_way(&state), GiveWay::No));
        let restore = crate::backup::restore::LibraryRestore {
            target_id: 1,
            copy: "2026-12-17T101500Z.db.gz".to_owned(),
            root: "/nowhere".into(),
        };
        assert!(state.restore.begin(restore.clone()));
        assert!(matches!(give_way(&state), GiveWay::Now));
        assert!(crate::claim_sync(&state).await.is_err(), "nor any sync");
        assert!(crate::library_sync_slot(&state).is_none());
        assert!(!state.restore.begin(restore), "nor another restore");
        state.restore.end();
        assert!(matches!(give_way(&state), GiveWay::No));
        assert!(crate::claim_sync(&state).await.is_ok());
    }

    #[test]
    fn a_run_tells_of_itself_as_the_window_reads_it() {
        let cases = [
            (
                Phase::Started,
                serde_json::json!({ "targetId": 3, "phase": "started" }),
            ),
            (
                Phase::Ended {
                    wrote: true,
                    completed: false,
                },
                serde_json::json!({
                    "targetId": 3, "phase": "ended", "wrote": true, "completed": false
                }),
            ),
        ];
        for (phase, want) in cases {
            let change = StatusChange {
                target_id: 3,
                phase,
            };
            assert_eq!(serde_json::to_value(&change).ok(), Some(want));
        }
    }

    #[test]
    fn a_removed_destination_stops_its_run_and_is_not_asked_again() {
        let worker = Worker::default();
        worker.ask(1);
        assert!(!worker.start(2), "nobody pressed Back up now");
        assert!(worker.is_running(1) && worker.is_running(2) && !worker.is_running(3));
        worker.forget(1);
        assert!(!worker.is_running(1));
        assert!(!worker.is_cancelled(), "another destination's run goes on");
        worker.restart(2);
        assert!(worker.is_cancelled());
        worker.end();
        assert!(worker.is_running(2), "asked to run again in its new folder");
        worker.press(2);
        assert!(worker.start(2), "pressed");
        worker.end();
        worker.ask(2);
        assert!(!worker.start(2), "once");
    }
}
