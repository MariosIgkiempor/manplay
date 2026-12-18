//! When Backups run: at launch, [`SETTLE`] after the library stops changing, every [`EVERY`], and
//! when the user presses Back up now. One destination at a time, after any background read of the
//! destinations, and never while a sync the user started runs: a run in progress gives way to it.

use std::collections::BTreeSet;
use std::sync::Mutex;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager, State};

use super::{BackupView, Progress, Run};
use crate::AppState;
use crate::db;
use crate::error::Error;

/// How long the library must stay still after a change before the Backups run.
pub const SETTLE: Duration = Duration::from_secs(30);
/// How often every Backup runs when nothing else asks.
pub const EVERY: Duration = Duration::from_secs(10 * 60);

/// The Backups' schedule, kept in [`AppState`].
#[derive(Default)]
pub struct Worker {
    /// When the library last changed, until the run after it settled.
    changed: Mutex<Option<Instant>>,
    /// Destinations the user asked to back up now.
    asked: Mutex<BTreeSet<i64>>,
    /// The destination being backed up now.
    running: Mutex<Option<i64>>,
    wake: tokio::sync::Notify,
}

impl Worker {
    /// The library changed: the Backups run once it has been still for [`SETTLE`].
    pub fn library_changed(&self) {
        if let Ok(mut changed) = self.changed.lock() {
            *changed = Some(Instant::now());
        }
        self.wake.notify_one();
    }

    pub fn ask(&self, target_id: i64) {
        if let Ok(mut asked) = self.asked.lock() {
            asked.insert(target_id);
        }
        self.wake.notify_one();
    }

    pub fn running(&self) -> Option<i64> {
        self.running.lock().ok().and_then(|r| *r)
    }

    fn set_running(&self, target_id: Option<i64>) {
        if let Ok(mut running) = self.running.lock() {
            *running = target_id;
        }
    }

    /// Whether a change has been still for [`SETTLE`]; forgets it when it has.
    fn settled(&self) -> bool {
        let Ok(mut changed) = self.changed.lock() else {
            return false;
        };
        let settled = changed.is_some_and(|at| at.elapsed() >= SETTLE);
        if settled {
            *changed = None;
        }
        settled
    }

    fn take_asked(&self) -> BTreeSet<i64> {
        self.asked
            .lock()
            .map(|mut a| std::mem::take(&mut *a))
            .unwrap_or_default()
    }

    /// Until the next round, or until a change settles.
    fn next_wake(&self, last_round: Instant) -> Duration {
        let round = EVERY.saturating_sub(last_round.elapsed());
        let settle = self
            .changed
            .lock()
            .ok()
            .and_then(|c| *c)
            .map(|at| SETTLE.saturating_sub(at.elapsed()));
        settle.map_or(round, |s| s.min(round))
    }
}

/// The Backups to run now, in id order.
fn backups(state: &AppState) -> Vec<i64> {
    let Ok(conn) = state.db.lock() else {
        return Vec::new();
    };
    db::get_targets(&conn, None)
        .unwrap_or_default()
        .into_iter()
        .filter(db::SyncTarget::is_backup)
        .map(|t| t.id)
        .collect()
}

/// Runs the Backups for as long as the app runs.
pub async fn work(app: AppHandle) {
    let state = app.state::<AppState>();
    let mut last_round: Option<Instant> = None;
    loop {
        let mut due = state.backups.take_asked();
        let round_due = last_round.is_none_or(|at| at.elapsed() >= EVERY);
        if state.backups.settled() || round_due {
            last_round = Some(Instant::now());
            due.extend(backups(&state));
        }
        for id in due {
            run_one(&app, &state, id).await;
        }
        let wait = state
            .backups
            .next_wake(last_round.unwrap_or_else(Instant::now));
        let _ = tokio::time::timeout(wait, state.backups.wake.notified()).await;
    }
}

/// One run of one Backup, when it still is one and its service is on.
async fn run_one(app: &AppHandle, state: &AppState, target_id: i64) {
    while state.syncing.load(Ordering::SeqCst) {
        tokio::time::sleep(Duration::from_secs(2)).await;
    }
    let _io = state.destination_io.lock().await;
    let target = state.db.lock().ok().and_then(|conn| {
        db::get_targets(&conn, None)
            .ok()?
            .into_iter()
            .find(|t| t.id == target_id && t.is_backup())
    });
    let Some(target) = target else {
        return;
    };
    let owner = match crate::lock_owner(state) {
        Ok(owner) => owner,
        Err(e) => {
            log::warn!("backup {target_id}: {e}");
            return;
        }
    };
    state.backups.set_running(Some(target_id));
    let _ = app.emit("backup-status", target_id);
    let progress = |p: &Progress| {
        let _ = app.emit("backup-progress", p);
    };
    let stop = || state.syncing.load(Ordering::SeqCst);
    let run = Run {
        client: &state.scan_http,
        db: &state.db,
        target: &target,
        owner: &owner,
        scratch: &state.data_dir.join("backup-scratch"),
        now: crate::unix_now(),
        progress: &progress,
        stop: &stop,
    };
    let last = super::run(&run).await;
    state.backups.set_running(None);
    // The status bar's job ends however the run did.
    let _ = app.emit(
        "backup-progress",
        Progress {
            target_id,
            done: 1,
            total: 1,
            failed: last.as_ref().map_or(0, |l| l.failed),
            current: String::new(),
        },
    );
    let _ = app.emit("backup-status", target_id);
    match last {
        Some(last) if last.touched() => {
            tauri::async_runtime::spawn(crate::jellyfin_after_sync(app.clone(), vec![target_id]));
        }
        Some(_) => {}
        // Gave way to a sync: back up again once it is done.
        None => state.backups.ask(target_id),
    }
}

fn db_of<'a>(
    state: &'a State<'_, AppState>,
) -> Result<std::sync::MutexGuard<'a, rusqlite::Connection>, Error> {
    state.db.lock().map_err(|_| Error::Lock)
}

/// How a Backup stands, for its page.
#[tauri::command]
pub fn backup_view(state: State<'_, AppState>, target_id: i64) -> Result<BackupView, Error> {
    let running = state.backups.running() == Some(target_id);
    super::view(&*db_of(&state)?, target_id, running)
}

/// Backs up one destination as soon as it can.
#[tauri::command]
pub fn backup_now(state: State<'_, AppState>, target_id: i64) {
    state.backups.ask(target_id);
}

/// Lets the removals the last run held go through, and runs again.
#[tauri::command]
pub fn backup_allow_removals(state: State<'_, AppState>, target_id: i64) -> Result<usize, Error> {
    let count = super::allow_removals(&*db_of(&state)?, target_id)?;
    state.backups.ask(target_id);
    Ok(count)
}

/// Makes a destination that has no role yet a Backup of this device, and backs it up.
#[tauri::command]
pub fn choose_backup(
    app: AppHandle,
    state: State<'_, AppState>,
    target_id: i64,
) -> Result<(), Error> {
    db::choose_backup(&*db_of(&state)?, target_id)?;
    state.backups.ask(target_id);
    let _ = app.emit("sync-scan", ());
    Ok(())
}
