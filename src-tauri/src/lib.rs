#![allow(clippy::needless_pass_by_value)] // Tauri command args are taken by value

mod analysis;
mod anlz;
mod apple_art;
mod apple_double;
mod art;
mod audioprint;
mod audit;
mod backup;
mod convert;
mod db;
mod device;
mod duplicate_trash;
mod error;
mod events;
mod file_picker;
#[cfg(desktop)]
mod former_identifier;
mod fsops;
mod gemini;
mod import;
mod jellyfin;
mod labels;
mod libsync;
#[cfg(test)]
mod libsync_worker_tests;
mod local_audio;
mod lookup;
mod onelib;
mod pdb;
mod perform;
mod phone_feel;
mod playback;
mod player;
mod playlist_folders;
mod process;
mod r2;
mod recycle;
mod rekordbox;
mod remote_art;
#[cfg(test)]
mod rescan_tests;
mod scan;
mod serato;
mod smart;
mod smart_name;
mod smart_tree;
mod stream;
mod stream_cache;
mod sync;
mod sync_ignore;
mod sync_scans;
mod tag_region;
mod tags;
mod tailscale;
#[cfg(test)]
mod test_dav;
mod usb;
mod usb_browse;
mod usb_edit;
mod usb_export;
mod usb_files;
mod usb_library_cache;
mod virtualdj;
mod webdav;

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Mutex, MutexGuard};

use rusqlite::Connection;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::db::{NewTarget, Playlist, RunView, SyncTarget, Tag, Track};
use crate::error::Error;
use crate::libsync::settings::{AnalysisSettings, KeyFormat};
use crate::sync_scans::ReadDepth;

struct AppState {
    db: Mutex<Connection>,
    data_dir: PathBuf,
    http: reqwest::Client,
    /// For background reads: gives up on a destination that stops answering, so a stalled read
    /// cannot hold the destinations forever.
    scan_http: reqwest::Client,
    syncing: AtomicBool,
    fixing: AtomicBool,
    analyzing: AtomicBool,
    /// Held while songs are being copied onto a USB drive.
    usb_exporting: AtomicBool,
    /// The libraries of the plugged-in drives, for the preview of an export.
    usb_libraries: usb_library_cache::UsbLibraryCache,
    /// Set to stop the running analysis after the files in progress.
    cancel_analysis: AtomicBool,
    /// The tag lookup in progress, if any, and the pacing of its requests.
    lookup: lookup::Session,
    /// The background reads of the destinations and the plans they made, awaiting review.
    scans: Mutex<sync_scans::ScanStore>,
    /// Wakes the background reader when something was queued.
    scan_wake: tokio::sync::Notify,
    /// Wakes the background analysis when songs may have come into the library.
    analysis_wake: tokio::sync::Notify,
    /// Wakes the automatic import when an import folder was added or changed.
    import_wake: tokio::sync::Notify,
    /// Held while a destination is read or written, so they are handled one job at a time.
    destination_io: tokio::sync::Mutex<()>,
    /// Next id for a planned action, unique across every plan of this run of the app.
    next_action_id: AtomicU32,
    /// Whether what the page reads of the songs changed since it last read them, by a writer that
    /// does not tell it: the scan after other devices' tags were written into the files, a sync
    /// run recorded, the streamed songs brought up to the shared library.
    songs_unread: AtomicBool,
    /// When the library last changed on disk, until the destinations are checked against it.
    library_changed: Mutex<Option<std::time::Instant>>,
    /// Waveforms the sharing destination did not have since the last sync.
    wf_misses: libsync::waveforms::Misses,
    /// Held while waveforms are being downloaded in the background.
    wf_filling: AtomicBool,
    /// A sync asked for a waveform transfer while one was running: run again when it ends.
    wf_again: AtomicBool,
    /// The last Jellyfin push shown for review, per destination; Send carries out exactly this.
    jellyfin_plans: Mutex<HashMap<i64, Vec<jellyfin::push::Planned>>>,
    /// Held while playlists are sent to a Jellyfin server, so two pushes never interleave.
    jellyfin_pushing: tokio::sync::Mutex<()>,
    /// Held while the shared library is synced, by a sync the user started or by the one that
    /// runs on its own, so the two never overlap.
    libsync_io: tokio::sync::Mutex<()>,
    /// Wakes the shared library's own sync before its next look.
    libsync_wake: tokio::sync::Notify,
    /// The user asked for the shared library to sync now.
    libsync_asked: AtomicBool,
    /// The window came back to the front: a good moment to sync, when syncing on its own is on.
    libsync_focused: AtomicBool,
    /// How the shared library's last sync went, for the settings.
    libsync_last: Mutex<Option<LastLibrarySync>>,
    /// When the Backups run (`backup::worker`).
    backups: backup::worker::Worker,
    /// The whole library being restored from a Backup, if any.
    restore: backup::restore::Session,
}

impl AppState {
    fn clients(&self) -> sync::Clients<'_> {
        sync::Clients {
            requests: &self.scan_http,
            uploads: &self.http,
        }
    }
}

/// When the app started, for [`launch_mark`].
static LAUNCHED: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();

/// With `MANPLAY_TIMING` set, prints how long after the app started a step of the launch was
/// reached, to find what a slow start is waiting on. Says nothing otherwise.
fn launch_mark(step: &str) {
    let since = LAUNCHED.get_or_init(std::time::Instant::now).elapsed();
    if std::env::var_os("MANPLAY_TIMING").is_some() {
        eprintln!("launch {:>7.0} ms  {step}", since.as_secs_f64() * 1000.0);
    }
}

const SETTING_ROOT: &str = "library_root";

/// The library folder this device remembers; on a device that streams every song, the made-up
/// folder its songs are named below ([`device::NO_FOLDER`]). The only reader of [`SETTING_ROOT`].
fn root_setting(conn: &Connection) -> Result<Option<String>, Error> {
    if device::this().streams_everything() {
        return Ok(Some(device::NO_FOLDER.to_owned()));
    }
    db::get_setting(conn, SETTING_ROOT)
}

/// Fails where a command needs a library folder and this device has none.
fn needs_library_folder() -> Result<(), Error> {
    if device::this().streams_everything() {
        return Err(Error::Msg(
            "this device streams its songs and has no library folder".to_owned(),
        ));
    }
    Ok(())
}

#[tauri::command]
fn device() -> device::Device {
    device::this()
}

/// How long a track must stay missing before its record and remote copies are removed.
const GRACE_SECS: i64 = 7 * 24 * 60 * 60;
const GRACE_DAYS: i64 = 7;
/// How long the record of a song removed from the shared library stays here: as long as its file
/// can be put back, and a little more.
const REMOVED_KEEP_SECS: i64 = (libsync::removals::KEPT_DAYS + 2) * 24 * 60 * 60;
const BACKUPS_KEEP: usize = 5;
/// How long copies of files removed from destinations are kept.
const SYNC_BACKUP_KEEP_SECS: i64 = 30 * 24 * 60 * 60;

/// How much of the library a scan reads.
#[derive(Clone, Copy, PartialEq, Eq)]
enum ScanDepth {
    /// Only the files that are new, or whose size or modification time changed since they were
    /// last read. What every scan the app starts on its own does.
    Changed,
    /// Every file, whatever is remembered of it: for a rescan someone asked for, in case a file
    /// was rewritten without its size or time changing.
    Everything,
}

/// What a scan of the library folder came to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Scanned {
    songs: usize,
    /// Whether the scan wrote anything to the database. Counted by `SQLite` over all of it, so
    /// whatever a scan does later on counts too.
    changed: bool,
}

/// Scans `root` off the UI thread, stores the results, and remembers `root` as the library folder.
///
/// Refused on a device that streams every song: a scan is what makes rows kept, and an empty
/// folder must never be read as songs that were removed.
async fn scan_and_store(
    state: &AppState,
    root: PathBuf,
    depth: ScanDepth,
) -> Result<Scanned, Error> {
    needs_library_folder()?;
    backup::restore::refuse_half_placed(&state.data_dir)?;
    let known = match depth {
        ScanDepth::Changed => {
            let conn = state.db.lock().map_err(|_| Error::Lock)?;
            db::scanned_tracks(&conn)?
        }
        ScanDepth::Everything => HashMap::new(),
    };
    let scan_root = root.clone();
    let result = tauri::async_runtime::spawn_blocking(move || scan::scan(&scan_root, known))
        .await
        .map_err(|e| Error::Msg(e.to_string()))?;
    let mut conn = state.db.lock().map_err(|_| Error::Lock)?;
    let writes_before = conn.total_changes();
    let stored = store_scan(&mut conn, &state.data_dir, &root, &result);
    let changed = conn.total_changes() != writes_before;
    // Also when storing stopped half way: the next scan finds that half already there.
    if changed {
        state.songs_unread.store(true, Ordering::SeqCst);
    }
    drop(conn);
    stored?;
    library_changed(state);
    Ok(Scanned {
        songs: result.tracks.len(),
        changed,
    })
}

/// Brings the database in line with a scan of `root`. Writes only what differs, which is how
/// [`scan_and_store`] knows whether anything changed.
fn store_scan(
    conn: &mut Connection,
    data_dir: &Path,
    root: &Path,
    scan: &scan::ScanResult,
) -> Result<(), Error> {
    detect_moves(conn, data_dir, root, scan)?;
    db::upsert(conn, &scan.tracks)?;
    // Shared tags and playlists that were waiting for these songs.
    libsync::apply::materialize_pending(conn)?;
    db::rebuild_tag_values(conn)?;
    if root_setting(conn)?.as_deref() != root.to_str() {
        // The old folder's shared library stays there; this device keeps a copy of it.
        let tx = conn.transaction()?;
        libsync::membership::detach_folder(&tx)?;
        tx.commit()?;
        db::set_setting(conn, SETTING_ROOT, root.to_str())?;
    }
    reconcile_missing(conn, data_dir, scan)
}

/// Has the destinations checked against the library once it has stopped changing for
/// [`sync_scans::LIBRARY_SETTLE`], e.g. after a batch of tag edits.
fn library_changed(state: &AppState) {
    if let Ok(mut changed) = state.library_changed.lock() {
        *changed = Some(std::time::Instant::now());
    }
    state.scan_wake.notify_one();
    state.analysis_wake.notify_one();
    state.backups.library_changed();
}

/// After an update that changed the audio fingerprint algorithm (`audioprint::VERSION`): prints
/// every present song again, moves its analysis, cues and shared edits from the old print to the
/// new one (`libsync::remap`), and only then records the new version. A song that cannot be read
/// holds the whole move back until the next start, so a half-moved library never syncs.
async fn reprint_audio_fps(app: AppHandle) {
    let want = i64::from(audioprint::VERSION);
    let state = app.state::<AppState>();
    let todo = match state.db.lock().map_err(|_| Error::Lock) {
        Ok(conn) => match libsync::remap::local_version(&conn) {
            Ok(have) if have >= want => return,
            Ok(_) => db::tracks_with_audio_fp(&conn),
            Err(e) => Err(e),
        },
        Err(e) => Err(e),
    };
    let Ok(todo) = todo else { return };
    let printed = tauri::async_runtime::spawn_blocking(move || {
        todo.into_iter()
            .map(|(id, path, old)| {
                let fp = audioprint::audio_print_path(Path::new(&path)).unwrap_or_default();
                (id, old, fp)
            })
            .collect::<Vec<_>>()
    })
    .await;
    let Ok(printed) = printed else { return };
    if printed.iter().any(|(_, _, fp)| fp.is_empty()) {
        log::warn!("some songs could not be fingerprinted again; trying at the next start");
        return;
    }
    let Ok(mut conn) = state.db.lock() else {
        return;
    };
    let pairs: Vec<(String, String)> = printed
        .iter()
        .map(|(_, old, new)| (old.clone(), new.clone()))
        .collect();
    let stored = db::set_audio_fps(
        &mut conn,
        &printed
            .iter()
            .map(|(id, _, fp)| (*id, fp.clone()))
            .collect::<Vec<_>>(),
    )
    .and_then(|()| libsync::remap::remap_tracks(&mut conn, &pairs, want));
    if let Err(e) = stored {
        log::warn!("could not move the library to the new audio fingerprint: {e}");
    }
}

/// Path relative to the library root, as it appears on sync destinations.
fn rel_path(root: &Path, path: &str) -> Option<Vec<String>> {
    Path::new(path)
        .strip_prefix(root)
        .ok()?
        .iter()
        .map(|s| s.to_str().map(str::to_owned))
        .collect()
}

/// Recognises renamed or moved files: a file at a brand-new path whose fingerprint matches
/// exactly one known track that is no longer at its old path is that track, moved. The track
/// row is updated in place, so tags, playlists and its id survive. Ambiguous matches and
/// copies (the old path still exists) are treated as new tracks.
///
/// Returns the number of moves applied. Safe on untrusted scans: it only acts on a positive
/// fingerprint match, never on absence.
fn detect_moves(
    conn: &mut Connection,
    data_dir: &Path,
    root: &Path,
    scan: &scan::ScanResult,
) -> Result<usize, Error> {
    let known = db::all_known(conn)?;
    let known_paths: HashSet<&str> = known.iter().map(|k| k.path.as_str()).collect();
    let found: HashSet<&str> = scan.tracks.iter().map(|t| t.path.as_str()).collect();

    // fingerprint -> tracks that have vanished from disk
    let mut vanished: HashMap<&str, Vec<&db::Known>> = HashMap::new();
    for k in known.iter().filter(|k| k.can_vanish()) {
        if let Some(fp) = k
            .fingerprint
            .as_deref()
            .filter(|_| !found.contains(k.path.as_str()))
        {
            vanished.entry(fp).or_default().push(k);
        }
    }

    let mut moves: Vec<(&db::Known, &db::NewTrack)> = Vec::new();
    for t in &scan.tracks {
        let Some(fp) = t.fingerprint.as_deref() else {
            continue;
        };
        if known_paths.contains(t.path.as_str()) {
            continue;
        }
        // Take the candidate so a second identical new file cannot claim the same track.
        if let Some(list) = vanished.get_mut(fp).filter(|l| l.len() == 1)
            && let Some(old) = list.pop()
        {
            moves.push((old, t));
        }
    }
    let by_audio = audio_moves(&known, &found, &known_paths, scan, &moves);
    moves.extend(by_audio);
    if moves.is_empty() {
        return Ok(0);
    }

    db::backup(conn, &data_dir.join("backups"), unix_now(), BACKUPS_KEEP)?;
    for (old, new) in &moves {
        let old_rel = rel_path(root, &old.path);
        db::apply_move(conn, old.id, new, old_rel.as_deref())?;
    }
    Ok(moves.len())
}

/// Moves the whole-file fingerprint missed because the file also changed: retagged and moved
/// together (Fix issues, or another tagger). Matched by the audio's own fingerprint, and only
/// when exactly one vanished track and exactly one new file share it, so two copies of a song
/// are never merged.
fn audio_moves<'k, 's>(
    known: &'k [db::Known],
    found: &HashSet<&str>,
    known_paths: &HashSet<&str>,
    scan: &'s scan::ScanResult,
    already: &[(&db::Known, &db::NewTrack)],
) -> Vec<(&'k db::Known, &'s db::NewTrack)> {
    let claimed_old: HashSet<i64> = already.iter().map(|(old, _)| old.id).collect();
    let claimed_new: HashSet<&str> = already.iter().map(|(_, new)| new.path.as_str()).collect();
    let audio_of = |fp: Option<&'k str>| fp.filter(|fp| !fp.is_empty());

    let mut vanished: HashMap<&str, Vec<&db::Known>> = HashMap::new();
    for k in known.iter().filter(|k| {
        k.can_vanish() && !found.contains(k.path.as_str()) && !claimed_old.contains(&k.id)
    }) {
        if let Some(fp) = audio_of(k.audio_fp.as_deref()) {
            vanished.entry(fp).or_default().push(k);
        }
    }
    let mut arrived: HashMap<&str, Vec<&db::NewTrack>> = HashMap::new();
    for t in scan.tracks.iter().filter(|t| {
        !known_paths.contains(t.path.as_str()) && !claimed_new.contains(t.path.as_str())
    }) {
        if let Some(fp) = t.audio_fp.as_deref().filter(|fp| !fp.is_empty()) {
            arrived.entry(fp).or_default().push(t);
        }
    }
    arrived
        .into_iter()
        .filter_map(
            |(fp, new)| match (vanished.get(fp)?.as_slice(), new.as_slice()) {
                ([old], [new]) => Some((*old, *new)),
                _ => None,
            },
        )
        .collect()
}

/// Soft-deletes tracks the scan could not find, then purges ones that have been gone
/// past the grace period. The database is backed up before either step changes anything.
/// Songs outside the scanned library folder (left from a folder used before) count as not found:
/// they are no longer part of the library, and choosing that folder again brings them back.
fn reconcile_missing(
    conn: &mut Connection,
    data_dir: &Path,
    scan: &scan::ScanResult,
) -> Result<(), Error> {
    let now = unix_now();
    let backups = data_dir.join("backups");

    // Only a clean, non-empty scan may declare files missing. A scan with read errors, or an
    // empty one (unmounted drive, revoked permission), says nothing reliable about what is gone.
    if scan.errors == 0 && !scan.tracks.is_empty() {
        let found: HashSet<&str> = scan.tracks.iter().map(|t| t.path.as_str()).collect();
        let gone: Vec<i64> = db::present_tracks(conn)?
            .into_iter()
            .filter(|(_, p)| !found.contains(p.as_str()))
            .map(|(id, _)| id)
            .collect();
        if !gone.is_empty() {
            db::backup(conn, &backups, now, BACKUPS_KEEP)?;
            db::mark_missing(conn, &gone, now)?;
        }
    }

    purge_expired(conn, &backups, now)
}

/// Removes missing tracks past the grace period that have no remote copies left. The shared
/// library hears first where the songs are and which are gone for good, while their records
/// still say so.
fn purge_expired(conn: &Connection, backups: &Path, now: i64) -> Result<(), Error> {
    let expired = db::Expired {
        missing: now - GRACE_SECS,
        removed: now - REMOVED_KEEP_SECS,
    };
    record_files(conn, expired.missing)?;
    if db::purgeable_count(conn, expired)? > 0 {
        db::backup(conn, backups, now, BACKUPS_KEEP)?;
        db::purge_expired(conn, expired)?;
    }
    Ok(())
}

/// Writes where the library's songs are to the shared library (`libsync::files`).
fn record_files(conn: &Connection, expired_before: i64) -> Result<(), Error> {
    if let Some(root) = root_setting(conn)? {
        libsync::files::record(conn, Path::new(&root), expired_before)?;
    }
    Ok(())
}

/// Moves the library's files to where other devices moved or renamed them, then reads the
/// library again so the songs are found at their new places. A file never replaces another: a
/// song whose new place is taken stays where it is. Returns how many moved.
async fn follow_file_moves(state: &AppState) -> Result<usize, Error> {
    let Ok(root) = library_root(state) else {
        return Ok(0);
    };
    let wanted = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        record_files(&conn, unix_now() - GRACE_SECS)?;
        libsync::files::moves_wanted(&conn)?
    };
    if wanted.is_empty() {
        return Ok(0);
    }
    let folder = root.clone();
    let moved = tauri::async_runtime::spawn_blocking(move || {
        wanted
            .iter()
            .filter(|wanted| match wanted.carry_out(&folder) {
                Ok(()) => true,
                Err(why) => {
                    log::info!("a song another device moved stays where it is: {why:?}");
                    false
                }
            })
            .count()
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?;
    if moved > 0 {
        scan_and_store(state, root, ScanDepth::Changed).await?;
    }
    Ok(moved)
}

/// Set while songs are downloaded from the shared library's destination into the library folder
/// ([`fetch_shared_songs`], [`download_every_streamed_song`]): two downloads of one song would
/// write the same part file.
static FETCHING: AtomicBool = AtomicBool::new(false);

/// Waits for a download in the background to finish, then holds [`FETCHING`].
async fn claim_fetching() -> SyncGuard<'static> {
    while FETCHING.swap(true, Ordering::SeqCst) {
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    }
    SyncGuard(&FETCHING)
}

/// Downloads the songs other devices added to the shared library from the destination it is
/// kept on, in the background, then reads the library again; the status bar shows how far it
/// is. One run at a time; what a run
/// could not get (the destination does not have it yet) is tried after the next sync.
async fn fetch_shared_songs(app: AppHandle, target: db::SyncTarget) {
    if FETCHING.swap(true, Ordering::SeqCst) {
        return;
    }
    let _guard = SyncGuard(&FETCHING);
    if device::this().streams_everything() {
        if let Err(e) = settle_kept_songs(&app).await {
            log::warn!("could not bring the songs kept here up to date: {e}");
        }
        let _ = app.emit("song-fetch-progress", sync::FetchProgress::default());
        return;
    }
    if let Err(e) = fetch_added_songs(&app, &app.state::<AppState>(), &target).await {
        log::warn!("could not fetch songs other devices added: {e}");
    }
}

/// The downloads of [`fetch_shared_songs`] on a device with a library folder.
async fn fetch_added_songs(
    app: &impl events::Events,
    state: &AppState,
    target: &db::SyncTarget,
) -> Result<(), Error> {
    let root = library_root(state)?;
    let added = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        songs_to_fetch(&conn, &root)?
    };
    let wanted: Vec<sync::SongToFetch> = added
        .into_iter()
        .map(|song| sync::SongToFetch {
            rel: song.path.parts().to_vec(),
            audio_fp: song.audio_fp,
        })
        .collect();
    if wanted.is_empty() {
        return Ok(());
    }
    let report = |progress: sync::FetchProgress| {
        let _ = app.emit("song-fetch-progress", progress);
    };
    let fetched = async {
        let got = sync::fetch_songs(&state.http, target, &root, &wanted, report).await?;
        log::info!(
            "songs from other devices: {} fetched, {} not there yet, {} failed",
            got.downloaded,
            got.waiting,
            got.failed
        );
        if got.downloaded > 0 {
            scan_and_store(state, root.clone(), ScanDepth::Changed).await?;
        }
        Ok(())
    }
    .await;
    // After the library was read again, so the songs are in the lists when the bar goes.
    report(sync::FetchProgress::default());
    fetched
}

/// On a device that streams every song: makes the files it keeps the ones its keep rules want.
/// Files no rule keeps any more go back to the stream cache, and missing ones come down.
async fn settle_kept_songs(app: &AppHandle) -> Result<(), Error> {
    let state = app.state::<AppState>();
    let cache = stream_cache_of(app)?;
    let wanted: Vec<StreamedFile> = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        let Some(target) = library_destination(&conn)? else {
            return Ok(());
        };
        libsync::keep::to_download(&conn, Path::new(device::NO_FOLDER))?
            .into_iter()
            .map(|song| StreamedFile {
                target_id: target.id,
                rel: song.path,
                audio_fp: song.audio_fp,
            })
            .collect()
    };
    let names: HashSet<String> = wanted
        .iter()
        .filter_map(|song| stream_cache::file_name(&song.audio_fp, song.extension()))
        .collect();
    cache.release_all_but(&names)?;
    let kept = cache.kept_names();
    let missing: Vec<&StreamedFile> = wanted
        .iter()
        .filter(|song| {
            stream_cache::file_name(&song.audio_fp, song.extension())
                .is_some_and(|name| !kept.contains(&name))
        })
        .collect();
    let total = missing.len();
    let mut failed = 0;
    for (done, song) in missing.into_iter().enumerate() {
        let _ = app.emit(
            "song-fetch-progress",
            sync::FetchProgress {
                done,
                total,
                failed,
                current: Some(song.rel.parts().join("/")),
            },
        );
        let got = async {
            for _ in 0..FILL_WAITS {
                if fill_stream_cache(app, song).await?.is_some() {
                    return cache.keep(&song.audio_fp, song.extension());
                }
                // Being fetched to be played, or not on the destination: look again shortly.
                if !being_filled(&song.audio_fp) {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_secs(1)).await;
            }
            Err(Error::Msg("the Remote Library does not have it".to_owned()))
        }
        .await;
        if let Err(e) = got {
            log::warn!("could not keep {}: {e}", song.rel.parts().join("/"));
            failed += 1;
        }
    }
    Ok(())
}

/// How many seconds [`settle_kept_songs`] waits for another download of the same song.
const FILL_WAITS: usize = 120;

/// The songs to download from the shared library's destination: the streamed songs this device
/// keeps (`libsync::keep`), the songs that were removed here and are back, and, while new songs are
/// set to download, the songs other devices added, but for the ones at an ignored path. While new
/// songs stream, those are streamed rows instead (`libsync::streamed`).
fn songs_to_fetch(conn: &Connection, root: &Path) -> Result<Vec<libsync::keep::ToDownload>, Error> {
    let mut wanted = libsync::keep::to_download(conn, root)?;
    let all = libsync::streamed::NewSongs::get(conn)? == libsync::streamed::NewSongs::Download;
    let mut arrivals = libsync::files::arrivals_wanted(conn)?;
    arrivals.retain(|arrival| all || arrival.back);
    if !arrivals.is_empty() {
        let ignored = match library_destination(conn)? {
            Some(target) => libsync::settings::ignores(conn)?.remove(&target.id),
            None => None,
        }
        .unwrap_or_default();
        wanted.extend(
            arrivals
                .into_iter()
                .filter(|arrival| !ignored.covers(arrival.path.parts()))
                .map(|arrival| libsync::keep::ToDownload {
                    path: arrival.path,
                    audio_fp: arrival.audio_fp,
                }),
        );
    }
    wanted.sort_by(|a, b| a.path.cmp(&b.path));
    wanted.dedup_by(|a, b| a.path == b.path);
    Ok(wanted)
}

/// The shared library's destination, when the shared library is kept on one.
fn library_destination(conn: &Connection) -> Result<Option<db::SyncTarget>, Error> {
    let Some(libsync::membership::Home::Target(id)) = libsync::membership::home(conn)? else {
        return Ok(None);
    };
    Ok(db::get_targets(conn, Some(&[id]))?.into_iter().next())
}

/// Downloads the songs this device keeps now, without waiting for the next sync.
fn fetch_kept_songs(app: &AppHandle) -> Result<(), Error> {
    let state = app.state::<AppState>();
    let target = library_destination(&*state.db.lock().map_err(|_| Error::Lock)?)?;
    if let Some(target) = target {
        tauri::async_runtime::spawn(fetch_shared_songs(app.clone(), target));
    }
    Ok(())
}

/// Where cover pictures fetched from the shared library wait to be written into the files.
fn shared_covers(state: &AppState) -> PathBuf {
    state.data_dir.join("shared-covers")
}

/// Whether things kept for a while may be removed for being old at `now` (Unix seconds): not
/// when this device's clock may be wrong (see [`libsync::skew::old_things_may_go`]), and not
/// when that cannot be told.
fn old_things_may_go(state: &AppState, now: i64) -> bool {
    state
        .db
        .lock()
        .ok()
        .and_then(|conn| libsync::skew::old_things_may_go(&conn, now * 1000).ok())
        .unwrap_or(false)
}

/// Removes the copies under `sync-backups` that are older than 30 days.
fn prune_sync_backups(state: &AppState, now: i64) {
    if old_things_may_go(state, now) {
        sync::prune_backups(
            &state.data_dir.join("sync-backups"),
            now,
            SYNC_BACKUP_KEEP_SECS,
        );
    }
}

/// Sends the cover pictures other devices need and fetches the ones this device waits for,
/// after a sync, in the background. One run at a time; what is left goes after the next sync.
async fn transfer_covers(app: AppHandle, place: SharedPlace) {
    static MOVING: AtomicBool = AtomicBool::new(false);
    if MOVING.swap(true, Ordering::SeqCst) {
        return;
    }
    let _guard = SyncGuard(&MOVING);
    let state = app.state::<AppState>();
    let Ok(root) = library_root(&state) else {
        return;
    };
    let cache = shared_covers(&state);
    if old_things_may_go(&state, unix_now()) {
        // A picture not sent yet may be the only copy; if the log cannot be read, none goes.
        let unsent = state
            .db
            .lock()
            .ok()
            .and_then(|conn| libsync::covers::unsent_names(&conn).ok());
        if let Some(unsent) = unsent {
            tags::prune_cover_backups_except(&cache, &unsent);
        }
    }
    let moved = match &place {
        SharedPlace::Target(target) => {
            sync::transfer_covers(&state.http, target, &state.db, &root, &cache).await
        }
        SharedPlace::Folder(folder) => {
            libsync::covers::transfer(
                &state.db,
                &libsync::folder::FolderStore::new(folder),
                &root,
                &cache,
                sync::COVER_BATCH,
            )
            .await
        }
    };
    match moved {
        Ok(moved) => {
            if moved.sent + moved.fetched > 0 {
                log::info!("covers: {} sent, {} fetched", moved.sent, moved.fetched);
            }
            if moved.fetched > 0 {
                SONG_TAGS_TO_COMPARE.store(true, Ordering::SeqCst);
            }
        }
        Err(e) => log::warn!("could not move cover pictures: {e}"),
    }
}

/// How many song files have their tags read in one go for the shared library.
const TAGS_READ_AT_ONCE: usize = 2000;

/// Raised when the shared library may say something new about the files' tags (a sync, an
/// Undo), so [`keep_song_tags`] compares the two again. Up at launch.
static SONG_TAGS_TO_COMPARE: AtomicBool = AtomicBool::new(true);

/// Keeps the tags in the library's files and the shared library's word about them the same:
/// reads the tags of files that changed, writes what changed here to the shared library, and
/// writes what other devices changed into the files, after saving each file as it was under
/// `sync-backups`. A file that could not be written is not tried again until the app restarts.
/// Rests while a whole restore has the library, which is about to be another one.
async fn keep_song_tags(state: &AppState) -> Result<(), Error> {
    static REFUSED: Mutex<Vec<libsync::song_tags::TagWrite>> = Mutex::new(Vec::new());
    if state.restore.is_active() {
        return Ok(());
    }
    let Ok(root) = library_root(state) else {
        return Ok(());
    };
    let covers = shared_covers(state);
    let unread = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        libsync::song_tags::unread(&conn, TAGS_READ_AT_ONCE)?
    };
    if !unread.is_empty() {
        let read = tauri::async_runtime::spawn_blocking(move || {
            unread
                .into_iter()
                .map(|file| {
                    let fields = libsync::song_tags::read_file(Path::new(&file.path));
                    (file, fields)
                })
                .collect::<Vec<_>>()
        })
        .await
        .map_err(|e| Error::Msg(e.to_string()))?;
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        libsync::song_tags::store(&conn, &read)?;
    } else if !SONG_TAGS_TO_COMPARE.swap(false, Ordering::SeqCst) {
        return Ok(());
    }
    let wanted = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        libsync::song_tags::record(&conn, &root)?;
        let refused = REFUSED.lock().map_err(|_| Error::Lock)?;
        // A cover whose picture has not come from the destination yet waits for it.
        let wanted: Vec<_> = libsync::song_tags::wanted(&conn, &root)?
            .into_iter()
            .filter_map(|write| match write.cover() {
                Some(cover) if !covers.join(cover.as_str()).exists() => write.without_cover(),
                _ => Some(write),
            })
            .filter(|write| !refused.contains(write))
            .collect();
        wanted
    };
    // Not beside a tag edit of the user's: both write the same files.
    if wanted.is_empty() || state.fixing.swap(true, Ordering::SeqCst) {
        return Ok(());
    }
    let _guard = SyncGuard(&state.fixing);
    let backups = state.data_dir.join("sync-backups");
    let batch = unix_now();
    let folder = backups.join(format!("{batch:012}")).join("shared-tags");
    let written = tauri::async_runtime::spawn_blocking(move || {
        let mut written = 0_usize;
        for write in wanted {
            match write.carry_out(&folder, &covers) {
                Ok(()) => written += 1,
                Err(e) => {
                    log::warn!(
                        "could not write another device's tags to {}: {e}",
                        write.path.display()
                    );
                    if let Ok(mut refused) = REFUSED.lock() {
                        refused.push(write);
                    }
                }
            }
        }
        written
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?;
    prune_sync_backups(state, batch);
    if written > 0 {
        log::info!("tags from other devices: {written} files written");
        scan_and_store(state, root, ScanDepth::Changed).await?;
    }
    Ok(())
}

/// [`follow_file_moves`] after a sync of the shared library; a problem is only logged, the sync
/// itself went through.
async fn follow_shared_files(state: &AppState) {
    if let Err(e) = follow_file_moves(state).await {
        log::warn!("could not move songs to where other devices put them: {e}");
    }
}

/// Brings the songs this device streams up to the shared library after a sync
/// (`libsync::streamed`); a problem is only logged, the sync itself went through.
fn keep_streamed_songs(state: &AppState) {
    let Ok(root) = library_root(state) else {
        return;
    };
    let refreshed = state
        .db
        .lock()
        .map_err(|_| Error::Lock)
        .and_then(|mut conn| {
            let refreshed =
                libsync::streamed::refresh(&conn, &root, &state.data_dir.join("backups"))?;
            if refreshed.changed() {
                db::rebuild_tag_values(&mut conn)?;
                state.songs_unread.store(true, Ordering::SeqCst);
            }
            Ok(refreshed)
        });
    match refreshed {
        Ok(r) if r.changed() => log::info!(
            "streamed songs: {} added, {} updated, {} removed",
            r.added,
            r.updated,
            r.removed
        ),
        Ok(_) => {}
        Err(e) => log::warn!("could not bring the streamed songs up to date: {e}"),
    }
}

/// The removals that wait for someone's word, each with why.
#[tauri::command]
fn list_file_removals(
    state: State<'_, AppState>,
) -> Result<Vec<libsync::removals::Question>, Error> {
    let Ok(root) = library_root(&state) else {
        return Ok(Vec::new());
    };
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    libsync::removals::questions(&conn, &root)
}

/// The songs that were removed for everyone, newest first.
#[tauri::command]
fn list_removed_songs(
    state: State<'_, AppState>,
) -> Result<Vec<libsync::removals::RemovedSong>, Error> {
    let Ok(root) = library_root(&state) else {
        return Ok(Vec::new());
    };
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    libsync::removals::recently_removed(&conn, &root)
}

/// Puts removed songs back for everyone, from the Remote Library's trash.
#[tauri::command]
async fn restore_removed_songs(
    app: AppHandle,
    state: State<'_, AppState>,
    audio_fps: Vec<String>,
) -> Result<sync::trash::Restored, Error> {
    let restored = sync::trash::restore(&state, &audio_fps).await?;
    keep_streamed_songs(&state);
    fetch_kept_songs(&app)?;
    Ok(restored)
}

/// Keeps songs another device removed: every device has them again after its next sync. A song
/// with no file here comes back from the Remote Library, or not at all.
#[tauri::command]
async fn keep_file_removals(
    app: AppHandle,
    state: State<'_, AppState>,
    audio_fps: Vec<String>,
) -> Result<sync::trash::Restored, Error> {
    not_while_restoring(&state)?;
    let root = library_root(&state)?;
    let (kept, elsewhere) = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        let (here, elsewhere): (Vec<String>, Vec<String>) = audio_fps
            .into_iter()
            .partition(|fp| libsync::files::has_file(&conn, fp).unwrap_or(false));
        (libsync::files::keep(&conn, &root, &here)?, elsewhere)
    };
    let mut report = if elsewhere.is_empty() {
        sync::trash::Restored::default()
    } else {
        restore_removed_songs(app, state.clone(), elsewhere).await?
    };
    report.restored += kept;
    state.libsync_wake.notify_one();
    Ok(report)
}

/// Lets removals through that were waiting: the songs go to the system Trash here, and their
/// files to the trash of the Remote Library at the next sync, which is asked for. Only removals
/// that are waiting are touched, whatever was asked for. Returns how many there were.
#[tauri::command]
async fn apply_file_removals(
    state: State<'_, AppState>,
    audio_fps: Vec<String>,
) -> Result<usize, Error> {
    not_while_restoring(&state)?;
    let root = library_root(&state)?;
    let allowed = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        libsync::removals::allow(&conn, &root, &audio_fps)?
    };
    sync::trash::carry_out_here(&state, sync::trash::Which::Answered(&audio_fps)).await;
    state.libsync_asked.store(true, Ordering::SeqCst);
    state.libsync_wake.notify_one();
    Ok(allowed)
}

/// The present songs at or below `paths`, as `(id, path)`.
fn tracks_below(conn: &Connection, paths: &[PathBuf]) -> Result<Vec<(i64, PathBuf)>, Error> {
    Ok(db::present_tracks(conn)?
        .into_iter()
        .map(|(id, path)| (id, PathBuf::from(path)))
        .filter(|(_, path)| paths.iter().any(|p| path.starts_with(p)))
        .collect())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct LibraryStatus {
    missing: i64,
    grace_days: i64,
}

#[tauri::command(async)]
fn library_status(state: State<'_, AppState>) -> Result<LibraryStatus, Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    Ok(LibraryStatus {
        missing: db::missing_count(&conn)?,
        grace_days: GRACE_DAYS,
    })
}

/// Groups of present songs stored more than once (see `db::duplicate_groups`).
#[tauri::command]
async fn list_duplicates(state: State<'_, AppState>) -> Result<Vec<db::DuplicateGroup>, Error> {
    let mut groups = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        db::duplicate_groups(&conn)?
    };
    // Reading the files' tags happens off the lock and off the main thread.
    tauri::async_runtime::spawn_blocking(move || {
        for track in groups.iter_mut().flat_map(|g| g.tracks.iter_mut()) {
            track.embedded_cues = duplicate_trash::embedded_cues(Path::new(&track.path));
        }
        groups
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))
}

/// Moves the extra copies of duplicated songs to the Trash. Each copy is compared byte for byte
/// with the copy being kept first, unless both were converted from the same source file; one
/// that differs, or whose kept copy is gone, stays put.
#[tauri::command]
async fn trash_duplicates(
    state: State<'_, AppState>,
    groups: Vec<duplicate_trash::TrashGroup>,
) -> Result<duplicate_trash::TrashReport, Error> {
    let root = library_root(&state)?;
    let converted = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        db::converted_from(&conn)?
    };
    let r = root.clone();
    let report = tauri::async_runtime::spawn_blocking(move || {
        let converted_from: duplicate_trash::ConvertedFrom = converted
            .into_iter()
            .map(|(dest, source)| {
                let dest = PathBuf::from(dest);
                (dest.canonicalize().unwrap_or(dest), source)
            })
            .collect();
        duplicate_trash::trash_copies(&r, &groups, &converted_from)
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))??;
    {
        let trashed: Vec<PathBuf> = report.trashed.iter().map(PathBuf::from).collect();
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        let gone: Vec<i64> = tracks_below(&conn, &trashed)?
            .into_iter()
            .map(|(id, _)| id)
            .collect();
        backup::deleted_here(&conn, &gone)?;
    }
    refresh_after_fs_change(&state, root).await;
    Ok(report)
}

/// Songs re-encoded under the same name whose old audio has tags or playlists to carry over.
#[tauri::command(async)]
fn list_carry_candidates(
    state: State<'_, AppState>,
) -> Result<Vec<libsync::carry::Candidate>, Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    libsync::carry::candidates(&conn)
}

/// Moves tags, playlist places and hand-set tempo of the old audio to the song `track_id`.
#[tauri::command]
fn carry_over(
    state: State<'_, AppState>,
    old_fp: String,
    track_id: i64,
) -> Result<libsync::carry::Carried, Error> {
    let mut conn = state.db.lock().map_err(|_| Error::Lock)?;
    libsync::carry::carry_over(&mut conn, &old_fp, track_id)
}

/// Leaves the old audio's tags and playlists where they are.
#[tauri::command]
fn dismiss_carry(state: State<'_, AppState>, old_fp: String) -> Result<(), Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    libsync::carry::dismiss(&conn, &old_fp)
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct MissingTrackView {
    id: i64,
    path: String,
    title: String,
    artist: String,
    album: String,
    /// Unix seconds when the track is removed for good (already past once "Remove now" was used).
    removed_at: i64,
}

/// The tracks whose files are gone, with when each will be removed.
#[tauri::command]
fn list_missing(state: State<'_, AppState>) -> Result<Vec<MissingTrackView>, Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    Ok(db::missing_tracks(&conn)?
        .into_iter()
        .map(|t| MissingTrackView {
            id: t.id,
            path: t.path,
            title: t.title,
            artist: t.artist,
            album: t.album,
            removed_at: t.missing_since + GRACE_SECS,
        })
        .collect())
}

/// Ends the grace period for all missing tracks. Never-synced ones are purged immediately;
/// the rest go once the next sync has removed their remote copies.
#[tauri::command]
fn remove_missing_now(state: State<'_, AppState>) -> Result<(), Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    db::safety_backup(&conn, &state.data_dir.join("backups"), unix_now())?;
    db::expire_missing_now(&conn)?;
    purge_expired(&conn, &state.data_dir.join("backups"), unix_now())
}

/// Scans a newly chosen folder and makes it the library folder.
#[tauri::command]
async fn scan_library(
    app: AppHandle,
    state: State<'_, AppState>,
    root: PathBuf,
) -> Result<usize, Error> {
    allow_assets(&app, &root);
    let scanned = scan_and_store(&state, root, ScanDepth::Changed).await?;
    Ok(scanned.songs)
}

/// Lets the player load files from `dir` through the asset protocol. The static scope in
/// `tauri.conf.json` covers the home folder and `/Volumes` on macOS; a library or drive elsewhere
/// (another drive letter on Windows) is added here.
fn allow_assets(app: &AppHandle, dir: &Path) {
    if let Err(e) = app.asset_protocol_scope().allow_directory(dir, true) {
        log::warn!("allowing {} for playback: {e}", dir.display());
    }
}

#[tauri::command]
fn get_library_root(state: State<'_, AppState>) -> Result<Option<String>, Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    root_setting(&conn)
}

/// Rescans the remembered library folder. `None` when no folder was ever chosen. With `full`
/// every file is read again; without it only new and changed ones are (see [`ScanDepth`]).
#[tauri::command]
async fn rescan_library(
    state: State<'_, AppState>,
    full: Option<bool>,
) -> Result<Option<Rescanned>, Error> {
    let depth = if full == Some(true) {
        ScanDepth::Everything
    } else {
        ScanDepth::Changed
    };
    rescan(&state, depth).await
}

/// What a rescan tells the page.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct Rescanned {
    songs: usize,
    /// Whether the songs the page holds may be out of date: this scan changed the library, or one
    /// since the page last read them did.
    songs_changed: bool,
}

async fn rescan(state: &AppState, depth: ScanDepth) -> Result<Option<Rescanned>, Error> {
    if device::this().streams_everything() {
        return Ok(None);
    }
    let saved = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        root_setting(&conn)?
    };
    let Some(root) = saved else {
        return Ok(None);
    };
    let root = PathBuf::from(root);
    if !root.is_dir() {
        return Err(Error::Msg(format!(
            "library folder not found or not readable: {}",
            root.display()
        )));
    }
    let scanned = scan_and_store(state, root, depth).await;
    launch_mark("a library scan finished");
    let Scanned { songs, changed } = scanned?;
    Ok(Some(Rescanned {
        songs,
        songs_changed: changed || state.songs_unread.load(Ordering::SeqCst),
    }))
}

/// Wipes the track table and rebuilds it from the library folder. A backup is taken first.
/// Playlist and tag memberships and sync records go with the tracks (foreign-key cascade);
/// settings, destinations and the playlists/tags themselves stay.
#[tauri::command]
async fn reset_library(state: State<'_, AppState>) -> Result<Option<usize>, Error> {
    needs_library_folder()?;
    if state.restore.is_active() {
        return Err(backup::restore::refusal());
    }
    if state.syncing.load(Ordering::SeqCst) {
        return Err(Error::Msg(
            "a sync is running; try again when it finishes".to_owned(),
        ));
    }
    {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        db::safety_backup(&conn, &state.data_dir.join("backups"), unix_now())?;
        db::clear_tracks(&conn)?;
    }
    let read = rescan(&state, ScanDepth::Changed).await?;
    Ok(read.map(|read| read.songs))
}

/// Every song, for the page to hold until the next change. Remembers that the page has read them.
fn songs_for_page(state: &AppState, conn: &Connection) -> Result<Vec<Track>, Error> {
    let tracks = db::list(conn)?;
    state.songs_unread.store(false, Ordering::SeqCst);
    Ok(tracks)
}

#[tauri::command(async)]
fn list_tracks(app: AppHandle, state: State<'_, AppState>) -> Result<Vec<Track>, Error> {
    static FIRST: std::sync::Once = std::sync::Once::new();
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    let tracks = songs_for_page(&state, &conn).and_then(|mut tracks| {
        if device::this().streams_everything() {
            mark_kept(&conn, &stream_cache_of(&app)?, &mut tracks)?;
        }
        Ok(tracks)
    });
    FIRST.call_once(|| launch_mark("the song list reached the page"));
    tracks
}

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct AnalysisProgress {
    /// `analyzing` while detecting, `saving` while writing results into file tags.
    phase: &'static str,
    done: usize,
    total: usize,
    /// Songs that could not be analysed or saved so far.
    failed: usize,
    /// While analysing, the file just finished (several are analysed at once); while saving,
    /// the file being written.
    current: Option<String>,
}

/// The analysis settings in force: the shared library's inside one (`libsync::settings`).
fn analysis_settings_of(conn: &Connection) -> Result<AnalysisSettings, Error> {
    libsync::settings::analysis(conn)
}

#[tauri::command]
fn analysis_settings(state: State<'_, AppState>) -> Result<AnalysisSettings, Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    analysis_settings_of(&conn)
}

#[tauri::command]
fn set_analysis_settings(
    state: State<'_, AppState>,
    settings: AnalysisSettings,
) -> Result<(), Error> {
    let mut conn = state.db.lock().map_err(|_| Error::Lock)?;
    libsync::settings::set_analysis(&mut conn, settings)
}

/// Songs whose analysis failed, and why.
#[tauri::command]
fn analysis_failures(state: State<'_, AppState>) -> Result<Vec<audit::FixFailure>, Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    db::analysis_failures(&conn)
}

/// Tag edits that store a detection result: BPM as a whole number (what ID3 allows and DJ
/// players read), key in the chosen notation.
fn analysis_edits(
    result: &db::AnalysisResult,
    format: KeyFormat,
) -> std::collections::BTreeMap<String, String> {
    let mut edits = std::collections::BTreeMap::new();
    if let Some(bpm) = result.bpm {
        #[allow(clippy::cast_possible_truncation)]
        edits.insert("bpm".to_owned(), (bpm.round() as i64).to_string());
    }
    if let Some(key) = &result.key {
        let text = match format {
            KeyFormat::Musical => Some(key.clone()),
            KeyFormat::Camelot => analysis::camelot(key),
        };
        if let Some(text) = text {
            edits.insert("key".to_owned(), text);
        }
    }
    edits
}

#[derive(serde::Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
struct TagWriteReport {
    written: usize,
    /// Files whose tags already held these values.
    unchanged: usize,
    failed: Vec<audit::FixFailure>,
}

/// Says which streamed songs have their file among the ones this device keeps.
fn mark_kept(
    conn: &Connection,
    cache: &stream_cache::StreamCache,
    tracks: &mut [Track],
) -> Result<(), Error> {
    let kept = cache.kept_names();
    if kept.is_empty() {
        return Ok(());
    }
    let prints = db::audio_prints(conn)?;
    for track in tracks {
        track.kept = track.kept
            || prints.get(&track.id).is_some_and(|fp| {
                extension_of(&track.path)
                    .and_then(|ext| stream_cache::file_name(fp, ext))
                    .is_some_and(|name| kept.contains(&name))
            });
    }
    Ok(())
}

fn extension_of(path: &str) -> Option<&str> {
    Path::new(path).extension()?.to_str()
}

/// Writes detection results into the files' BPM and key tags, skipping files that already
/// hold them. Each file is rewritten beside itself and checked before it replaces the original.
fn write_analysis_tags(
    root: &Path,
    results: &[db::AnalysisResult],
    format: KeyFormat,
    report: &dyn Fn(AnalysisProgress),
) -> TagWriteReport {
    let mut out = TagWriteReport::default();
    let total = results.len();
    for (i, result) in results.iter().enumerate() {
        report(AnalysisProgress {
            phase: "saving",
            done: i,
            total,
            failed: out.failed.len(),
            current: Some(result.path.clone()),
        });
        let edits = analysis_edits(result, format);
        let paths = [PathBuf::from(&result.path)];
        let outcome = tags::preview(root, &paths, &edits).and_then(|p| {
            if p.files.is_empty() {
                Ok(None)
            } else {
                tags::write(root, &paths, &edits).map(Some)
            }
        });
        match outcome {
            Ok(None) => out.unchanged += 1,
            Ok(Some(r)) => {
                out.written += r.fixed;
                out.failed.extend(r.failed);
            }
            Err(e) => out.failed.push(audit::FixFailure {
                path: result.path.clone(),
                error: e.to_string(),
            }),
        }
    }
    report(AnalysisProgress {
        phase: "saving",
        done: total,
        total,
        failed: out.failed.len(),
        current: None,
    });
    out
}

/// Writes saved results for `track_ids` (every analyzed track when `None`) into file tags.
async fn save_analysis_tags(
    app: &AppHandle,
    state: &AppState,
    track_ids: Option<&[i64]>,
) -> Result<TagWriteReport, Error> {
    let root = library_root(state)?;
    let (results, settings) = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        (
            db::analysis_results(&conn, track_ids)?,
            analysis_settings_of(&conn)?,
        )
    };
    if results.is_empty() {
        return Ok(TagWriteReport::default());
    }
    if state.fixing.swap(true, Ordering::SeqCst) {
        return Err(Error::Msg(
            "another metadata change is running; try again when it finishes".to_owned(),
        ));
    }
    let _guard = SyncGuard(&state.fixing);
    let handle = app.clone();
    let r = root.clone();
    let out = tauri::async_runtime::spawn_blocking(move || {
        let report = |p: AnalysisProgress| {
            let _ = handle.emit("analysis-progress", p);
        };
        write_analysis_tags(&r, &results, settings.key_format, &report)
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?;
    if out.written > 0 {
        refresh_after_fs_change(state, root).await;
    }
    Ok(out)
}

/// Sets one song's BPM and/or key by hand (`""` clears): stored over the detected value and
/// written into the file's tags, BPM as a whole number and the key in the chosen notation.
#[tauri::command]
async fn set_tempo_key(
    state: State<'_, AppState>,
    track_id: i64,
    bpm: Option<String>,
    key: Option<String>,
) -> Result<audit::FixReport, Error> {
    let root = library_root(&state)?;
    let bpm = bpm
        .map(|b| {
            let t = b.trim().replace(',', ".");
            if t.is_empty() {
                return Ok(None);
            }
            t.parse::<f64>()
                .ok()
                .filter(|n| n.is_finite() && (1.0..1000.0).contains(n))
                .map(Some)
                .ok_or_else(|| Error::Msg(format!("not a tempo: {b}")))
        })
        .transpose()?;
    let key = key
        .map(|k| {
            if k.trim().is_empty() {
                return Ok(None);
            }
            analysis::normalize_key(&k)
                .map(Some)
                .ok_or_else(|| Error::Msg(format!("not a key: {k}")))
        })
        .transpose()?;
    let (path, format) = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        let place = db::track_place(&conn, track_id)?
            .ok_or_else(|| Error::Msg("song not found".to_owned()))?;
        db::set_tempo_key(&conn, track_id, bpm, key.as_ref().map(Option::as_deref))?;
        if place.file_state == db::FileState::Streamed {
            // No file here to write it in: the shared library carries it to the devices that
            // keep the song.
            return Ok(audit::FixReport {
                fixed: 1,
                ..audit::FixReport::default()
            });
        }
        (place.path, analysis_settings_of(&conn)?.key_format)
    };
    let mut edits = std::collections::BTreeMap::new();
    if let Some(bpm) = bpm {
        #[allow(clippy::cast_possible_truncation)]
        edits.insert(
            "bpm".to_owned(),
            bpm.map_or_else(String::new, |b| (b.round() as i64).to_string()),
        );
    }
    if let Some(key) = &key {
        let text = key.as_ref().and_then(|k| match format {
            KeyFormat::Musical => Some(k.clone()),
            KeyFormat::Camelot => analysis::camelot(k),
        });
        edits.insert("key".to_owned(), text.unwrap_or_default());
    }
    if state.fixing.swap(true, Ordering::SeqCst) {
        return Err(Error::Msg("a fix is already running".to_owned()));
    }
    let _guard = SyncGuard(&state.fixing);
    let r = root.clone();
    let paths = [PathBuf::from(path)];
    let report = tauri::async_runtime::spawn_blocking(move || tags::write(&r, &paths, &edits))
        .await
        .map_err(|e| Error::Msg(e.to_string()))??;
    refresh_after_fs_change(&state, root).await;
    Ok(report)
}

/// Writes every saved analysis result into the files' tags now.
#[tauri::command]
async fn save_analysis_to_files(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<TagWriteReport, Error> {
    if state.analyzing.swap(true, Ordering::SeqCst) {
        return Err(Error::Msg("an analysis is already running".to_owned()));
    }
    let _guard = SyncGuard(&state.analyzing);
    save_analysis_tags(&app, &state, None).await
}

#[derive(serde::Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
struct AnalysisReport {
    analyzed: usize,
    failed: usize,
    /// Files left unanalysed because the run was cancelled.
    cancelled: usize,
    /// Set when the results were also written into file tags.
    tags: Option<TagWriteReport>,
}

/// Detects BPM and key for `jobs` on several threads, storing each result as it arrives.
fn run_analysis(
    state: &AppState,
    jobs: &[db::AnalysisJob],
    replace_edits: bool,
    report: &(dyn Fn(AnalysisProgress) + Sync),
) -> Result<AnalysisReport, Error> {
    use std::sync::atomic::AtomicUsize;
    let total = jobs.len();
    let workers = std::thread::available_parallelism()
        .map_or(2, std::num::NonZero::get)
        .saturating_sub(1)
        .clamp(1, 8)
        .min(total.max(1));
    let next = AtomicUsize::new(0);
    let (tx, rx) = std::sync::mpsc::channel();
    let mut out = AnalysisReport::default();
    std::thread::scope(|scope| -> Result<(), Error> {
        for _ in 0..workers {
            let tx = tx.clone();
            let next = &next;
            scope.spawn(move || {
                while !state.cancel_analysis.load(Ordering::SeqCst) {
                    let i = next.fetch_add(1, Ordering::SeqCst);
                    let Some(job) = jobs.get(i) else { break };
                    let path = Path::new(&job.path);
                    // A file that cannot be opened (no permission, unplugged drive) says nothing
                    // about its audio, so it is not remembered as failed and is tried next time.
                    let readable = std::fs::File::open(path).is_ok();
                    // The full analysis (beat grid and waveform too) is kept in the database, so
                    // the library, USB drives and rekordbox share it.
                    let result = analysis::analyze_detail(path, None)
                        .map(|d| (d.analysis.clone(), anlz::Stored::from_detail(&d)));
                    if tx.send((i, result, readable)).is_err() {
                        break;
                    }
                }
            });
        }
        drop(tx);
        report(AnalysisProgress {
            phase: "analyzing",
            done: 0,
            total,
            failed: 0,
            current: None,
        });
        for (i, result, readable) in rx {
            if readable {
                let conn = state.db.lock().map_err(|_| Error::Lock)?;
                db::store_analysis(&conn, &jobs[i].audio_fp, &result, unix_now(), replace_edits)?;
            }
            if result.is_ok() {
                out.analyzed += 1;
            } else {
                out.failed += 1;
            }
            report(AnalysisProgress {
                phase: "analyzing",
                done: out.analyzed + out.failed,
                total,
                failed: out.failed,
                current: Some(jobs[i].path.clone()),
            });
        }
        Ok(())
    })?;
    out.cancelled = total - out.analyzed - out.failed;
    Ok(out)
}

/// Songs another device already analysed have their result (from its ops) but no waveform here
/// yet: their waveform is fetched from the sharing destination instead of analysing them again.
/// What could not be fetched stays in `jobs`.
async fn drop_analysed_elsewhere(
    state: &AppState,
    jobs: Vec<db::AnalysisJob>,
) -> Vec<db::AnalysisJob> {
    let waiting: Vec<String> = state.db.lock().map_or_else(
        |_| Vec::new(),
        |c| {
            jobs.iter()
                .filter(|j| {
                    c.query_row(
                        "SELECT EXISTS (SELECT 1 FROM analysis WHERE audio_fp = ?1
                             AND version >= ?2 AND waveform IS NULL)",
                        rusqlite::params![j.audio_fp, analysis::VERSION],
                        |r| r.get::<_, bool>(0),
                    )
                    .unwrap_or(false)
                })
                .map(|j| j.audio_fp.clone())
                .collect()
        },
    );
    for fp in &waiting {
        fetch_shared_waveform(state, fp).await;
    }
    let Ok(c) = state.db.lock() else {
        return jobs;
    };
    jobs.into_iter()
        .filter(|j| {
            !waiting.contains(&j.audio_fp)
                || c.query_row(
                    "SELECT waveform IS NULL FROM analysis WHERE audio_fp = ?1",
                    [&j.audio_fp],
                    |r| r.get::<_, bool>(0),
                )
                .unwrap_or(true)
        })
        .collect()
}

/// Detects BPM and key for the tracks in `track_ids` (every track when `None`). Unless
/// `force`, audio that was analysed before is skipped. Values set by hand are kept unless
/// `replace_edits` (the setting's value when `None`). Emits `analysis-progress` events.
#[tauri::command]
async fn analyze_tracks(
    app: AppHandle,
    track_ids: Option<Vec<i64>>,
    force: bool,
    replace_edits: Option<bool>,
) -> Result<AnalysisReport, Error> {
    analyze(&app, track_ids.as_deref(), force, replace_edits).await
}

/// One analysis run, from the page or the background: detects, stores, then writes the results
/// into the files' tags. Emits `analysis-finished` when it ends, however it ends, so every window
/// shows the new values.
async fn analyze(
    app: &AppHandle,
    track_ids: Option<&[i64]>,
    force: bool,
    replace_edits: Option<bool>,
) -> Result<AnalysisReport, Error> {
    let state = app.state::<AppState>();
    if state.analyzing.swap(true, Ordering::SeqCst) {
        return Err(Error::Msg("an analysis is already running".to_owned()));
    }
    let result = {
        let _guard = SyncGuard(&state.analyzing);
        analyze_locked(app, &state, track_ids, force, replace_edits).await
    };
    let _ = app.emit("analysis-finished", ());
    result
}

async fn analyze_locked(
    app: &AppHandle,
    state: &AppState,
    track_ids: Option<&[i64]>,
    force: bool,
    replace_edits: Option<bool>,
) -> Result<AnalysisReport, Error> {
    state.cancel_analysis.store(false, Ordering::SeqCst);
    let (jobs, ids, replace_edits) = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        let replace_edits = replace_edits.unwrap_or(analysis_settings_of(&conn)?.replace_edits);
        let jobs = db::analysis_jobs(&conn, track_ids, force)?;
        let ids = db::track_ids_with_audio_fps(
            &conn,
            &jobs.iter().map(|j| j.audio_fp.as_str()).collect::<Vec<_>>(),
        )?;
        (jobs, ids, replace_edits)
    };
    // Asked for these songs: a streamed one comes down into the stream cache to be analysed. In
    // the background only the ones already there are, so analysis never downloads the library.
    let mut jobs = jobs;
    let streamed =
        streamed_analysis_jobs(app, state, track_ids, force, track_ids.is_some()).await?;
    let queued: HashSet<String> = jobs.iter().map(|j| j.audio_fp.clone()).collect();
    jobs.extend(
        streamed
            .into_iter()
            .filter(|j| !queued.contains(&j.audio_fp)),
    );
    let jobs = if force {
        jobs
    } else {
        drop_analysed_elsewhere(state, jobs).await
    };
    if jobs.is_empty() {
        return Ok(AnalysisReport::default());
    }
    let handle = app.clone();
    let mut result = tauri::async_runtime::spawn_blocking(move || {
        let state = handle.state::<AppState>();
        let report = |p: AnalysisProgress| {
            let _ = handle.emit("analysis-progress", p);
        };
        run_analysis(&state, &jobs, replace_edits, &report)
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))??;
    if !state.cancel_analysis.load(Ordering::SeqCst) {
        // Only the songs this run looked at; older results are written from Settings. Waits for
        // a tag edit in progress rather than leave the files without their results.
        wait_for_metadata_changes(state).await;
        result.tags = Some(save_analysis_tags(app, state, Some(&ids)).await?);
    }
    Ok(result)
}

/// Analysis jobs for the streamed songs among `track_ids` (every one when `None`), each reading
/// the song's copy in the stream cache. With `fetch`, a song not cached yet is downloaded first;
/// without, it is left for later.
async fn streamed_analysis_jobs(
    app: &AppHandle,
    state: &AppState,
    track_ids: Option<&[i64]>,
    force: bool,
    fetch: bool,
) -> Result<Vec<db::AnalysisJob>, Error> {
    let songs: Vec<(StreamedFile, db::AnalysisJob)> = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        db::streamed_analysis_candidates(&conn, track_ids, force)?
            .into_iter()
            .filter_map(|(id, job)| match source_of(&conn, id) {
                Ok(Source::Streamed(song)) => Some((song, job)),
                _ => None,
            })
            .collect()
    };
    if songs.is_empty() {
        return Ok(Vec::new());
    }
    let cache = stream_cache_of(app)?;
    let mut jobs = Vec::new();
    for (song, job) in songs {
        let file = match cache.cached(&song.audio_fp, song.extension()) {
            Some(file) => Some(file),
            None if fetch => fill_stream_cache(app, &song).await.unwrap_or_else(|e| {
                log::info!("could not fetch a streamed song to analyse it: {e}");
                None
            }),
            None => None,
        };
        if let Some(file) = file {
            jobs.push(db::AnalysisJob {
                path: file.to_string_lossy().into_owned(),
                audio_fp: job.audio_fp,
            });
        }
    }
    Ok(jobs)
}

/// Waits (up to a few minutes) for another metadata change to finish writing files.
async fn wait_for_metadata_changes(state: &AppState) {
    for _ in 0..360 {
        if !state.fixing.load(Ordering::SeqCst) {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    }
}

/// How long the library has to stay still before new songs are analysed, so a big import or
/// copy is analysed once it is all in rather than a few songs at a time.
const ANALYSIS_SETTLE: std::time::Duration = std::time::Duration::from_secs(3);

/// Analyses every song that came into the library, however it came (a scan, an import, a pull
/// from a destination, a file copied in), once the library has stopped changing; and at launch,
/// whatever was left from before. Audio analysed before is not done again, and a BPM or key set
/// by hand is never replaced. Waits while a sync or another analysis runs.
async fn analysis_worker(app: AppHandle) {
    let state = app.state::<AppState>();
    // Lets the launch's own scan and fingerprinting go first.
    tokio::time::sleep(std::time::Duration::from_secs(5)).await;
    loop {
        while destinations_taken(&state) || state.analyzing.load(Ordering::SeqCst) {
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
        }
        if library_root(&state).is_ok()
            && let Err(e) = analyze(&app, None, false, Some(false)).await
        {
            log::warn!("background analysis failed: {e}");
        }
        state.analysis_wake.notified().await;
        // More may be on the way: wait until nothing has changed for a moment.
        while tokio::time::timeout(ANALYSIS_SETTLE, state.analysis_wake.notified())
            .await
            .is_ok()
        {}
    }
}

/// Stops the running analysis once the files being read now are done.
#[tauri::command]
fn cancel_analysis(state: State<'_, AppState>) {
    state.cancel_analysis.store(true, Ordering::SeqCst);
}

#[tauri::command]
fn is_analyzing(state: State<'_, AppState>) -> bool {
    state.analyzing.load(Ordering::SeqCst)
}

macro_rules! with_db {
    ($state:expr, |$conn:ident| $body:expr) => {{
        let mut guard = $state.db.lock().map_err(|_| Error::Lock)?;
        let $conn = &mut *guard;
        $body
    }};
}

/// Keeps these streamed songs on this device: their files are downloaded now and stay.
#[tauri::command]
fn keep_songs(
    app: AppHandle,
    state: State<'_, AppState>,
    track_ids: Vec<i64>,
) -> Result<(), Error> {
    with_db!(state, |c| {
        let rules: Vec<libsync::keep::KeepRule> = track_ids
            .iter()
            .filter_map(|id| db::track_place(c, *id).ok().flatten())
            .filter(|place| place.file_state == db::FileState::Streamed)
            .filter_map(|place| place.audio_fp.filter(|fp| !fp.is_empty()))
            .map(|id| libsync::keep::KeepRule {
                kind: libsync::keep::KeepKind::Song,
                id,
            })
            .collect();
        libsync::keep::add(c, &rules)
    })?;
    fetch_kept_songs(&app)
}

/// Keeps a playlist's songs on this device, the ones added later too, or stops keeping them (the
/// files already here stay until Stream only).
#[tauri::command]
fn set_playlist_kept(
    app: AppHandle,
    state: State<'_, AppState>,
    playlist_id: i64,
    kept: bool,
) -> Result<(), Error> {
    with_db!(state, |c| {
        let uid: String = c.query_row(
            "SELECT uid FROM playlists WHERE id = ?1",
            rusqlite::params![playlist_id],
            |r| r.get(0),
        )?;
        let rule = [libsync::keep::KeepRule {
            kind: libsync::keep::KeepKind::Playlist,
            id: uid,
        }];
        if kept {
            libsync::keep::add(c, &rule)
        } else {
            libsync::keep::remove(c, &rule)
        }
    })?;
    // A device that streams everything also lets go of the files no rule keeps any more.
    if kept || device::this().streams_everything() {
        fetch_kept_songs(&app)?;
    }
    Ok(())
}

/// What Stream only did to the songs it was given.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct StreamOnlyReport {
    /// Files moved to the trash; the songs stream from now on.
    streamed: usize,
    /// Left kept: a playlist this device keeps has them.
    kept_by_playlist: usize,
    /// Left kept: the destination does not have their file (yet), so this is the only copy.
    not_on_destination: usize,
}

/// A kept song Stream only may make streamed: its row, file and place on the destination.
struct Streamable {
    track_id: i64,
    audio_fp: String,
    file: PathBuf,
    rel: libsync::files::RelPath,
}

/// Streams these kept songs instead of keeping them: each file whose song the shared library's
/// destination has, the same audio, goes to the trash, and the song stays in the library,
/// streamed. Never tells other devices the song was removed (`files::record` sees it streamed).
#[tauri::command]
async fn stream_only(
    app: AppHandle,
    state: State<'_, AppState>,
    track_ids: Vec<i64>,
) -> Result<StreamOnlyReport, Error> {
    if device::this().streams_everything() {
        return stop_keeping(&app, &state, &track_ids);
    }
    let root = library_root(&state)?;
    // Not beside a tag edit or another fix: they read and write the same files.
    if state.fixing.swap(true, Ordering::SeqCst) {
        return Err(Error::Msg(
            "another metadata change is running; try again when it finishes".to_owned(),
        ));
    }
    let _guard = SyncGuard(&state.fixing);
    let mut report = StreamOnlyReport::default();
    let (target, candidates) = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        let target = library_destination(&conn)?.ok_or_else(|| {
            Error::Msg(
                "songs stream only from a Remote Library on another machine or in a bucket"
                    .to_owned(),
            )
        })?;
        let mut candidates = Vec::new();
        for id in &track_ids {
            let Some(place) = db::track_place(&conn, *id)? else {
                continue;
            };
            let Some(fp) = place.audio_fp.filter(|fp| !fp.is_empty()) else {
                report.not_on_destination += 1;
                continue;
            };
            if place.file_state != db::FileState::Here {
                continue;
            }
            libsync::keep::remove(
                &conn,
                &[libsync::keep::KeepRule {
                    kind: libsync::keep::KeepKind::Song,
                    id: fp.clone(),
                }],
            )?;
            if libsync::keep::kept_by_playlist(&conn, *id)? {
                report.kept_by_playlist += 1;
                continue;
            }
            match libsync::files::shared_path(&conn, &fp)? {
                Some(rel) => candidates.push(Streamable {
                    track_id: *id,
                    audio_fp: fp,
                    file: PathBuf::from(place.path),
                    rel,
                }),
                None => report.not_on_destination += 1,
            }
        }
        (target, candidates)
    };
    for song in candidates {
        if !destination_has_the_song(&app, &state, &target, &song.rel, &song.audio_fp).await? {
            report.not_on_destination += 1;
            continue;
        }
        let (handle, root, file, track_id) =
            (app.clone(), root.clone(), song.file.clone(), song.track_id);
        tauri::async_runtime::spawn_blocking(move || {
            let state = handle.state::<AppState>();
            let conn = state.db.lock().map_err(|_| Error::Lock)?;
            stream_one(&conn, &root, track_id, &file)
        })
        .await
        .map_err(|e| Error::Msg(e.to_string()))??;
        report.streamed += 1;
    }
    if report.streamed > 0 {
        library_changed(&state);
    }
    Ok(report)
}

/// [`stream_only`] on a device without a library folder: the songs' files go back to the stream
/// cache, unless a kept playlist has them.
fn stop_keeping(
    app: &AppHandle,
    state: &AppState,
    track_ids: &[i64],
) -> Result<StreamOnlyReport, Error> {
    let cache = stream_cache_of(app)?;
    let mut report = StreamOnlyReport::default();
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    for id in track_ids {
        let Ok(Source::Streamed(song)) = source_of(&conn, *id) else {
            continue;
        };
        libsync::keep::remove(
            &conn,
            &[libsync::keep::KeepRule {
                kind: libsync::keep::KeepKind::Song,
                id: song.audio_fp.clone(),
            }],
        )?;
        if libsync::keep::kept_by_playlist(&conn, *id)? {
            report.kept_by_playlist += 1;
            continue;
        }
        cache.release(&song.audio_fp, song.extension())?;
        report.streamed += 1;
    }
    Ok(report)
}

/// Whether the destination has the file of `song` at its place, and it is the same audio: only
/// then may this device's copy go. A file that is there but cannot be read, or is another song,
/// says no.
async fn destination_has_the_song(
    app: &AppHandle,
    state: &AppState,
    target: &db::SyncTarget,
    rel: &libsync::files::RelPath,
    audio_fp: &str,
) -> Result<bool, Error> {
    let Some(size) = sync::remote_file_size(&state.http, target, rel.parts()).await? else {
        return Ok(false);
    };
    let remote = sync::Remote {
        rel: rel.parts().to_vec(),
        size,
        version: None,
    };
    let prints = sync::fingerprint_remote(app, &state.http, target, &[remote]).await?;
    Ok(is_same_audio(
        prints.into_iter().next().flatten().as_deref(),
        audio_fp,
    ))
}

/// Whether a file's fingerprint (`None` when it could not be read) is the audio `expected`.
fn is_same_audio(found: Option<&str>, expected: &str) -> bool {
    !expected.is_empty() && found == Some(expected)
}

/// Makes a kept song streamed and puts its file in the Trash. The caller holds the database for
/// the whole call, so a scan cannot write the song's row between the two steps. The row goes back
/// to kept when the file cannot be trashed or is still there afterwards.
fn stream_one(conn: &Connection, root: &Path, track_id: i64, file: &Path) -> Result<(), Error> {
    db::set_file_state(conn, track_id, db::FileState::Streamed)?;
    let trashed = fsops::trash(root, &[file.to_path_buf()]).and_then(|()| {
        if file.exists() {
            Err(Error::Msg(format!(
                "{} is still there after it was moved to the Trash",
                file.display()
            )))
        } else {
            Ok(())
        }
    });
    if trashed.is_err() {
        db::set_file_state(conn, track_id, db::FileState::Here)?;
    }
    trashed
}

/// What becomes of songs other devices add to the shared library: streamed or downloaded.
#[tauri::command]
fn new_shared_songs(state: State<'_, AppState>) -> Result<libsync::streamed::NewSongs, Error> {
    with_db!(state, |c| libsync::streamed::NewSongs::get(c))
}

/// Sets [`new_shared_songs`]. Songs already streamed stay streamed; only later ones follow it.
#[tauri::command]
fn set_new_shared_songs(
    state: State<'_, AppState>,
    choice: libsync::streamed::NewSongs,
) -> Result<(), Error> {
    with_db!(state, |c| choice.set(c))
}

#[tauri::command(async)]
fn list_playlists(state: State<'_, AppState>) -> Result<Vec<Playlist>, Error> {
    with_db!(state, |c| db::list_playlists(c))
}

#[tauri::command]
fn create_playlist(
    state: State<'_, AppState>,
    name: String,
    scope: Option<String>,
) -> Result<i64, Error> {
    let id = with_db!(state, |c| db::create_playlist(
        c,
        name.trim(),
        scope.as_deref()
    ))?;
    Ok(id)
}

/// A new empty tag, shared or only on this device.
#[tauri::command]
fn create_tag(
    state: State<'_, AppState>,
    name: String,
    scope: Option<String>,
) -> Result<(), Error> {
    with_db!(state, |c| db::create_tag(c, name.trim(), scope.as_deref()))
}

/// The scope new tags and playlists get: `shared` or `local`.
#[tauri::command]
fn default_scope(state: State<'_, AppState>) -> Result<String, Error> {
    with_db!(state, |c| libsync::default_scope(c).map(str::to_owned))
}

#[tauri::command]
fn set_default_scope(state: State<'_, AppState>, scope: String) -> Result<(), Error> {
    with_db!(state, |c| libsync::set_default_scope(c, &scope))
}

#[tauri::command]
fn rename_playlist(state: State<'_, AppState>, id: i64, name: String) -> Result<(), Error> {
    with_db!(state, |c| db::rename_playlist(c, id, name.trim()))?;
    Ok(())
}

#[tauri::command]
fn delete_playlist(state: State<'_, AppState>, id: i64) -> Result<(), Error> {
    with_db!(state, |c| db::delete_playlist(c, id))?;
    Ok(())
}

#[tauri::command]
fn add_to_playlist(
    state: State<'_, AppState>,
    playlist_id: i64,
    track_ids: Vec<i64>,
) -> Result<(), Error> {
    with_db!(state, |c| db::add_to_playlist(c, playlist_id, &track_ids))?;
    Ok(())
}

/// Moves songs of a playlist to right after the song `after`, or to its start.
#[tauri::command]
fn move_in_playlist(
    state: State<'_, AppState>,
    playlist_id: i64,
    track_ids: Vec<i64>,
    after: Option<i64>,
) -> Result<(), Error> {
    with_db!(state, |c| db::move_in_playlist(
        c,
        playlist_id,
        &track_ids,
        after
    ))?;
    Ok(())
}

#[tauri::command]
fn remove_from_playlist(
    state: State<'_, AppState>,
    playlist_id: i64,
    track_id: i64,
) -> Result<(), Error> {
    with_db!(state, |c| db::remove_from_playlist(
        c,
        playlist_id,
        track_id
    ))?;
    Ok(())
}

#[tauri::command]
fn playlists_holding(state: State<'_, AppState>, track_ids: Vec<i64>) -> Result<Vec<i64>, Error> {
    with_db!(state, |c| db::playlists_holding(c, &track_ids))
}

#[tauri::command(async)]
fn playlist_tracks(state: State<'_, AppState>, playlist_id: i64) -> Result<Vec<Track>, Error> {
    with_db!(state, |c| db::playlist_tracks(c, playlist_id))
}

#[tauri::command(async)]
fn list_tags(state: State<'_, AppState>) -> Result<Vec<Tag>, Error> {
    with_db!(state, |c| db::list_tags(c))
}

/// Tags songs; returns the tags they lost to a one-of tag above it. `keep_others` takes nothing
/// off, for an undo putting tags back.
#[tauri::command]
fn tag_tracks(
    state: State<'_, AppState>,
    name: String,
    track_ids: Vec<i64>,
    keep_others: Option<bool>,
) -> Result<Vec<db::TakenOff>, Error> {
    if keep_others == Some(true) {
        with_db!(state, |c| db::tag_tracks_as(
            c,
            name.trim(),
            &track_ids,
            false
        ))
    } else {
        with_db!(state, |c| db::tag_tracks(c, name.trim(), &track_ids))
    }
}

#[tauri::command]
fn untag_track(state: State<'_, AppState>, name: String, track_id: i64) -> Result<(), Error> {
    with_db!(state, |c| db::untag_track(c, &name, track_id))?;
    Ok(())
}

/// Renames, merges or deletes library tags by name (see `db::migrate_tags`).
#[tauri::command]
fn migrate_library_tags(
    state: State<'_, AppState>,
    from: Vec<String>,
    to: Option<String>,
) -> Result<(), Error> {
    let to = to.as_deref().map(str::trim).filter(|t| !t.is_empty());
    with_db!(state, |c| db::migrate_tags(c, &from, to))?;
    Ok(())
}

#[tauri::command]
fn delete_tag(state: State<'_, AppState>, id: i64) -> Result<(), Error> {
    with_db!(state, |c| db::delete_tag(c, id))?;
    Ok(())
}

#[tauri::command]
async fn tailscale_status(state: State<'_, AppState>) -> Result<tailscale::Status, Error> {
    if device::this().streams_everything() {
        return tailscale::status_from_taildrive(&state.http).await;
    }
    tauri::async_runtime::spawn_blocking(tailscale::status)
        .await
        .map_err(|e| Error::Msg(e.to_string()))?
}

#[tauri::command]
async fn drive_list(
    state: State<'_, AppState>,
    tailnet: String,
    machine: String,
    path: Vec<String>,
) -> Result<Vec<webdav::Entry>, Error> {
    let segments: Vec<String> = [tailnet, machine].into_iter().chain(path).collect();
    webdav::list(&state.http, &segments).await
}

#[tauri::command]
fn list_sync_targets(state: State<'_, AppState>) -> Result<Vec<SyncTarget>, Error> {
    with_db!(state, |c| db::list_targets(c))
}

/// Adds a destination. Nothing reads or writes it until the user says what it is for.
#[tauri::command]
fn add_sync_target(state: State<'_, AppState>, target: NewTarget) -> Result<i64, Error> {
    with_db!(state, |c| db::add_target(c, &target))
}

#[tauri::command]
async fn add_r2_target(
    state: State<'_, AppState>,
    account: String,
    bucket: String,
    prefix: String,
    key_id: String,
    secret: String,
) -> Result<i64, Error> {
    let (account, bucket) = (account.trim(), bucket.trim());
    if account.is_empty() || bucket.is_empty() || key_id.trim().is_empty() || secret.is_empty() {
        return Err(Error::Msg("fill in every field".to_owned()));
    }
    let client = r2::R2::new(account, bucket, key_id.trim(), secret.trim());
    client.check(&state.http).await?;
    let path: Vec<String> = prefix
        .split('/')
        .filter(|s| !s.trim().is_empty())
        .map(str::to_owned)
        .collect();
    let (tailnet, machine) = db::TargetService::R2 {
        account: account.to_owned(),
        bucket: bucket.to_owned(),
    }
    .columns();
    let id = with_db!(state, |c| db::add_target(
        c,
        &NewTarget {
            tailnet,
            machine,
            path,
        }
    ))?;
    client.save_credentials(id)?;
    Ok(id)
}

/// Edits a destination: its folder (clears synced state when it changes) and,
/// for R2, the access key. A blank `secret` keeps the stored credentials.
#[tauri::command]
async fn update_sync_target(
    app: AppHandle,
    state: State<'_, AppState>,
    id: i64,
    path: Vec<String>,
    key_id: Option<String>,
    secret: Option<String>,
) -> Result<(), Error> {
    let target = with_db!(state, |c| db::list_targets(c))?
        .into_iter()
        .find(|t| t.id == id)
        .ok_or_else(|| Error::Msg("that folder is no longer in dubpl8".to_owned()))?;
    let path: Vec<String> = path
        .into_iter()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
        .collect();
    match &target.service {
        db::TargetService::R2 { account, bucket } => {
            let secret = secret.filter(|s| !s.is_empty());
            if let (Some(key_id), Some(secret)) = (key_id.filter(|k| !k.trim().is_empty()), secret)
            {
                let client = r2::R2::new(account, bucket, key_id.trim(), secret.trim());
                client.check(&state.http).await?;
                client.save_credentials(id)?;
            }
        }
        db::TargetService::Tailscale { .. } if path.is_empty() => {
            return Err(Error::Msg("choose a shared folder".to_owned()));
        }
        db::TargetService::Tailscale { .. } => {}
    }
    if path != target.path {
        let count = with_db!(state, |c| libsync::streamed::streamed_from(c, id))?;
        if count > 0 {
            return Err(Error::Msg(format!(
                "This device streams {count} {} from the shared library in this folder. \
                 Leave the shared library first, and choose what happens to them.",
                if count == 1 { "song" } else { "songs" }
            )));
        }
    }
    with_db!(state, |c| db::set_target_path(c, id, &path)).map_err(|e| {
        if e.to_string().contains("UNIQUE") {
            Error::Msg("dubpl8 already uses that folder".to_owned())
        } else {
            e
        }
    })?;
    match target.role {
        Some(db::TargetRole::RemoteLibrary) => queue_scans(&app, &[id], true, ReadDepth::Full),
        Some(db::TargetRole::Backup) => {
            state.backups.restart(id);
            Ok(())
        }
        None => Ok(()),
    }
}

fn find_target(state: &AppState, id: i64) -> Result<(SyncTarget, PathBuf), Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    let target = db::get_targets(&conn, Some(&[id]))?
        .into_iter()
        .next()
        .ok_or_else(|| Error::Msg("that folder is no longer in dubpl8".to_owned()))?;
    let root = root_setting(&conn)?.ok_or_else(|| {
        Error::Msg("library folder unknown: choose one in Library first".to_owned())
    })?;
    Ok((target, PathBuf::from(root)))
}

/// [`find_target`], to copy songs to or from: refused until the user has said what it is for.
fn find_decided_target(state: &AppState, id: i64) -> Result<(SyncTarget, PathBuf), Error> {
    let (target, root) = find_target(state, id)?;
    match target.undecided() {
        Some(asks) => Err(Error::Msg(asks)),
        None => Ok((target, root)),
    }
}

/// One folder of a destination, for the file browser. `rel` is relative to the destination folder.
#[tauri::command]
async fn remote_list(
    state: State<'_, AppState>,
    target_id: i64,
    rel: Vec<String>,
) -> Result<Vec<webdav::Entry>, Error> {
    if rel
        .iter()
        .any(|s| s.is_empty() || s == "." || s == ".." || s.contains('/'))
    {
        return Err(Error::Msg("invalid folder".to_owned()));
    }
    let (target, _) = find_target(&state, target_id)?;
    sync::browse_remote(&state.http, &target, &rel).await
}

/// Size of each subfolder of a destination folder, by name.
#[tauri::command]
async fn remote_dir_sizes(
    state: State<'_, AppState>,
    target_id: i64,
    rel: Vec<String>,
) -> Result<HashMap<String, u64>, Error> {
    if rel
        .iter()
        .any(|s| s.is_empty() || s == "." || s == ".." || s.contains('/'))
    {
        return Err(Error::Msg("invalid folder".to_owned()));
    }
    let (target, _) = find_target(&state, target_id)?;
    sync::remote_dir_sizes(&state.http, &target, &rel).await
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct Verified {
    rel: Vec<String>,
    /// Library file with identical audio, relative to the library folder.
    duplicate_of: Option<String>,
    /// False when the remote file could not be sampled.
    checked: bool,
}

/// Compares the audio of remote files with the library by content fingerprint.
#[tauri::command]
async fn remote_verify(
    app: AppHandle,
    state: State<'_, AppState>,
    target_id: i64,
    files: Vec<Vec<String>>,
) -> Result<Vec<Verified>, Error> {
    let (target, root) = find_target(&state, target_id)?;
    let library: HashMap<String, String> = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        db::present_fingerprints(&conn)?
            .into_iter()
            .map(|(path, fp)| (fp, path))
            .collect()
    };
    let wanted: HashSet<Vec<String>> = files.into_iter().collect();
    let chosen: Vec<sync::Remote> = sync::list_remote(&state.http, &target)
        .await?
        .into_iter()
        .filter(|r| wanted.contains(&r.rel))
        .collect();
    let prints = sync::fingerprint_remote(&app, &state.http, &target, &chosen).await?;
    Ok(chosen
        .into_iter()
        .zip(prints)
        .map(|(file, fp)| Verified {
            checked: fp.is_some(),
            duplicate_of: fp.and_then(|fp| library.get(&fp)).map(|path| {
                rel_path(&root, path).map_or_else(|| path.clone(), |rel| rel.join("/"))
            }),
            rel: file.rel,
        })
        .collect())
}

/// Downloads the chosen files (and the contents of chosen folders) from a destination into the
/// library, then rescans.
#[tauri::command]
async fn remote_pull(
    app: AppHandle,
    state: State<'_, AppState>,
    target_id: i64,
    files: Vec<Vec<String>>,
) -> Result<sync::PullOutcome, Error> {
    let (target, root) = find_decided_target(&state, target_id)?;
    let _claim = claim_sync(&state).await?;
    // Only paths the destination really lists are downloaded. A chosen folder brings everything
    // under it.
    let wanted: HashSet<Vec<String>> = files.into_iter().collect();
    let chosen: Vec<sync::Remote> = sync::list_remote(&state.http, &target)
        .await?
        .into_iter()
        .filter(|r| (1..=r.rel.len()).any(|n| wanted.contains(&r.rel[..n])))
        .collect();
    let outcome = sync::pull(&app, &state.http, &target, &root, &chosen).await;
    if outcome.pulled > 0 {
        scan_and_store(&state, root, ScanDepth::Changed).await?;
        // The pulled songs no longer count as missing. Plans made before stay applicable.
        queue_scans(&app, &[target_id], false, ReadDepth::Full)?;
    }
    Ok(outcome)
}

/// Copies files and folders of a destination into a library folder (a drag from a destination
/// onto the library), then rescans. Files already there are skipped.
#[tauri::command]
async fn remote_download(
    app: AppHandle,
    state: State<'_, AppState>,
    target_id: i64,
    items: Vec<sync::transfer::Item>,
    dest: PathBuf,
) -> Result<sync::PullOutcome, Error> {
    let (target, root) = find_decided_target(&state, target_id)?;
    let dest = fsops::inside(&root, &dest)?;
    if !dest.is_dir() {
        return Err(Error::Msg("that is not a folder".to_owned()));
    }
    let _claim = claim_sync(&state).await?;
    let outcome = sync::transfer::download(&app, &state.http, &target, &items, &dest).await?;
    if outcome.pulled > 0 {
        scan_and_store(&state, root, ScanDepth::Changed).await?;
    }
    Ok(outcome)
}

/// Every file at or under `paths`, with where it goes below `dest` on a destination. Hidden
/// files and folders are left out.
fn upload_list(
    root: &Path,
    paths: &[PathBuf],
    dest: &[String],
) -> Result<Vec<(PathBuf, Vec<String>)>, Error> {
    let mut out = Vec::new();
    for p in paths {
        let from = fsops::inside(root, p)?;
        let Some(name) = from.file_name().and_then(|n| n.to_str()).map(str::to_owned) else {
            continue;
        };
        let head: Vec<String> = dest.iter().cloned().chain([name]).collect();
        if from.is_file() {
            out.push((from, head));
            continue;
        }
        for entry in walkdir::WalkDir::new(&from)
            .into_iter()
            .filter_entry(|e| !e.file_name().to_string_lossy().starts_with('.'))
            .filter_map(Result::ok)
            .filter(|e| e.file_type().is_file())
        {
            let Ok(rel) = entry.path().strip_prefix(&from) else {
                continue;
            };
            let parts: Option<Vec<String>> = rel
                .components()
                .map(|c| c.as_os_str().to_str().map(str::to_owned))
                .collect();
            if let Some(parts) = parts {
                out.push((
                    entry.path().to_path_buf(),
                    head.iter().cloned().chain(parts).collect(),
                ));
            }
        }
    }
    Ok(out)
}

/// Copies library files and folders to a destination folder (a drag from the library onto a
/// destination). Files already there are skipped; the library is not changed.
#[tauri::command]
async fn remote_upload(
    app: AppHandle,
    state: State<'_, AppState>,
    target_id: i64,
    paths: Vec<PathBuf>,
    dest: Vec<String>,
) -> Result<sync::PullOutcome, Error> {
    let (target, root) = find_decided_target(&state, target_id)?;
    let files = tauri::async_runtime::spawn_blocking(move || upload_list(&root, &paths, &dest))
        .await
        .map_err(|e| Error::Msg(e.to_string()))??;
    upload_to(&app, &state, &target, &files).await
}

/// [`remote_upload`], once it is known which file goes where.
async fn upload_to(
    app: &impl events::Events,
    state: &AppState,
    target: &db::SyncTarget,
    files: &[(PathBuf, Vec<String>)],
) -> Result<sync::PullOutcome, Error> {
    let _claim = claim_sync(state).await?;
    let held = sync::lock_for_files(&state.scan_http, target, &lock_owner(state)?).await?;
    let uploaded = sync::transfer::upload(app, state.clients(), target, files).await;
    held.release().await;
    uploaded
}

/// Moves files and folders into another folder of the same destination.
#[tauri::command]
async fn remote_move(
    state: State<'_, AppState>,
    target_id: i64,
    items: Vec<sync::transfer::Item>,
    dest: Vec<String>,
) -> Result<usize, Error> {
    let (target, _) = find_decided_target(&state, target_id)?;
    move_on(&state, &target, &items, &dest).await
}

/// [`remote_move`] on `target`.
async fn move_on(
    state: &AppState,
    target: &db::SyncTarget,
    items: &[sync::transfer::Item],
    dest: &[String],
) -> Result<usize, Error> {
    let _claim = claim_sync(state).await?;
    let held = sync::lock_for_files(&state.http, target, &lock_owner(state)?).await?;
    let moved = sync::transfer::move_items(&state.http, target, items, dest).await;
    held.release().await;
    moved
}

/// Removes a destination. When it holds the shared library this device streams songs from,
/// `streamed` says what becomes of them, as when leaving the library ([`libsync_leave`]).
#[tauri::command]
async fn remove_sync_target(
    app: AppHandle,
    state: State<'_, AppState>,
    id: i64,
    streamed: Option<libsync::streamed::OnLeaving>,
) -> Result<(), Error> {
    let count = with_db!(state, |c| libsync::streamed::streamed_from(c, id))?;
    streamed_choice_needed(count, streamed)?;
    if count > 0 && streamed == Some(libsync::streamed::OnLeaving::Download) {
        let (target, _) = find_target(&state, id)?;
        download_every_streamed_song(&app, &target).await?;
    }
    forget_destination(&app, &state, id)?;
    if count > 0 && streamed == Some(libsync::streamed::OnLeaving::Remove) {
        with_db!(state, |c| libsync::streamed::remove(
            c,
            None,
            &state.data_dir.join("backups")
        ))?;
    }
    Ok(())
}

/// Forgets a destination and what this device keeps for it: its credentials, its Jellyfin
/// server, its reads. The files on it stay.
fn forget_destination(app: &AppHandle, state: &AppState, id: i64) -> Result<(), Error> {
    with_db!(state, |c| db::remove_target(c, id))?;
    r2::forget_credentials(id);
    jellyfin::forget_key(id);
    with_db!(state, |c| db::remove_export_selection(
        c,
        &jellyfin_destination(id)
    ))?;
    state.scans.lock().map_err(|_| Error::Lock)?.forget(id);
    state.backups.forget(id);
    let _ = app.emit("sync-scan", ());
    Ok(())
}

// ---- Jellyfin ----------------------------------------------------------------------------------

/// The Jellyfin server saved for a destination, if any.
#[tauri::command]
fn jellyfin_settings(
    state: State<'_, AppState>,
    target_id: i64,
) -> Result<Option<jellyfin::Settings>, Error> {
    with_db!(state, |c| db::jellyfin_settings(c, target_id))
}

/// The key typed, or the one saved for the destination when none was typed.
fn typed_or_saved_key(target_id: i64, api_key: Option<&str>) -> Result<jellyfin::ApiKey, Error> {
    match api_key.filter(|k| !k.trim().is_empty()) {
        Some(typed) => jellyfin::ApiKey::parse(typed),
        None => jellyfin::load_key(target_id),
    }
}

/// Reads a server's users and song libraries, to choose from before saving.
#[tauri::command]
async fn jellyfin_probe(
    state: State<'_, AppState>,
    target_id: i64,
    url: String,
    api_key: Option<String>,
) -> Result<jellyfin::Server, Error> {
    let url = jellyfin::ServerUrl::parse(&url)?;
    let key = typed_or_saved_key(target_id, api_key.as_deref())?;
    jellyfin::Jellyfin::new(&state.http, &url, &key)
        .server()
        .await
}

/// Saves the Jellyfin server that scans a destination, once the server confirms the key, the
/// user and the library. An empty `api_key` keeps the saved one.
#[tauri::command]
async fn jellyfin_save(
    state: State<'_, AppState>,
    target_id: i64,
    url: String,
    api_key: Option<String>,
    user_id: String,
    library_id: String,
    visibility: jellyfin::Visibility,
) -> Result<jellyfin::Settings, Error> {
    if !with_db!(state, |c| db::list_targets(c))?
        .iter()
        .any(|t| t.id == target_id)
    {
        return Err(Error::Msg("that folder is no longer in dubpl8".to_owned()));
    }
    let url = jellyfin::ServerUrl::parse(&url)?;
    let typed = api_key.as_deref().is_some_and(|k| !k.trim().is_empty());
    let key = typed_or_saved_key(target_id, api_key.as_deref())?;
    let server = jellyfin::Jellyfin::new(&state.http, &url, &key)
        .server()
        .await?;
    let user = server
        .users
        .iter()
        .find(|u| u.id.0 == user_id)
        .cloned()
        .ok_or_else(|| Error::Msg("that Jellyfin user is no longer on the server".to_owned()))?;
    let library = server
        .libraries
        .into_iter()
        .find(|l| l.id.0 == library_id)
        .ok_or_else(|| Error::Msg("that Jellyfin library is no longer on the server".to_owned()))?;
    let visibility = visibility.normalised(&user.id);
    if let jellyfin::Visibility::Users { users } = &visibility
        && users
            .iter()
            .any(|u| !server.users.iter().any(|s| &s.id == u))
    {
        return Err(Error::Msg(
            "a user chosen to see the playlists is no longer on the server".to_owned(),
        ));
    }
    let settings = jellyfin::Settings {
        url,
        server_name: server.name,
        user,
        library: jellyfin::LibraryRef {
            id: library.id,
            name: library.name,
        },
        visibility,
    };
    if typed {
        jellyfin::save_key(target_id, &key)?;
    }
    with_db!(state, |c| db::save_jellyfin(c, target_id, &settings))?;
    Ok(settings)
}

/// How many of a destination's songs its Jellyfin server has, with a few it does not.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct JellyfinSongCheck {
    synced: usize,
    found: usize,
    missing: usize,
    ambiguous: usize,
    /// Destination paths of up to [`SONG_CHECK_EXAMPLES`] songs not found, missing ones first.
    examples: Vec<String>,
}

const SONG_CHECK_EXAMPLES: usize = 5;

/// Songs synced to a destination, by their path inside it (the same as inside the library).
fn destination_songs(
    conn: &Connection,
    target_id: i64,
) -> Result<Vec<jellyfin::matching::DestinationSong>, Error> {
    let Some(root) = root_setting(conn)? else {
        return Ok(Vec::new());
    };
    let root = Path::new(&root);
    Ok(db::synced_track_paths(conn, target_id)?
        .into_iter()
        .filter_map(|(track_id, path)| {
            Some(jellyfin::matching::DestinationSong {
                track_id,
                rel: rel_path(root, &path)?,
            })
        })
        .collect())
}

/// Matches the destination's songs to the songs in its Jellyfin library.
#[tauri::command]
async fn jellyfin_check_songs(
    state: State<'_, AppState>,
    target_id: i64,
) -> Result<JellyfinSongCheck, Error> {
    let (settings, songs) = with_db!(state, |c| Ok::<_, Error>((
        db::jellyfin_settings(c, target_id)?,
        destination_songs(c, target_id)?
    )))?;
    let settings =
        settings.ok_or_else(|| Error::Msg("connect a Jellyfin server first".to_owned()))?;
    let key = jellyfin::load_key(target_id)?;
    let items = jellyfin::Jellyfin::new(&state.http, &settings.url, &key)
        .audio_items(&settings.library.id, &settings.user.id)
        .await?;
    let matches = jellyfin::matching::match_songs(&songs, &items);
    let rel_of: HashMap<i64, String> = songs
        .iter()
        .map(|s| (s.track_id, s.rel.join("/")))
        .collect();
    let examples = matches
        .missing
        .iter()
        .chain(&matches.ambiguous)
        .filter_map(|id| rel_of.get(id).cloned())
        .take(SONG_CHECK_EXAMPLES)
        .collect();
    Ok(JellyfinSongCheck {
        synced: songs.len(),
        found: matches.found.len(),
        missing: matches.missing.len(),
        ambiguous: matches.ambiguous.len(),
        examples,
    })
}

/// The `export_selections` key of what a destination sends its Jellyfin server.
fn jellyfin_destination(target_id: i64) -> String {
    format!("jellyfin:{target_id}")
}

/// A destination with a Jellyfin server, and the playlists chosen for it.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct JellyfinDestination {
    target_id: i64,
    server_name: String,
    selection: db::ExportSelection,
    last_push: Option<LastJellyfinPush>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct LastJellyfinPush {
    /// Unix seconds, UTC.
    at: i64,
    summary: jellyfin::push::Summary,
}

/// Every destination with a Jellyfin server, with what each sends it.
#[tauri::command]
fn jellyfin_destinations(state: State<'_, AppState>) -> Result<Vec<JellyfinDestination>, Error> {
    with_db!(state, |c| {
        let mut out = Vec::new();
        for target in db::list_targets(c)? {
            if let Some(settings) = db::jellyfin_settings(c, target.id)? {
                out.push(JellyfinDestination {
                    target_id: target.id,
                    server_name: settings.server_name,
                    selection: db::export_selection(c, &jellyfin_destination(target.id))?
                        .unwrap_or_default(),
                    last_push: db::last_jellyfin_push(c, target.id)?.and_then(|(at, json)| {
                        Some(LastJellyfinPush {
                            at,
                            summary: serde_json::from_str(&json).ok()?,
                        })
                    }),
                });
            }
        }
        Ok(out)
    })
}

/// Saves which playlists, tags and smart playlists go to a destination's Jellyfin server.
#[tauri::command]
fn jellyfin_set_selection(
    state: State<'_, AppState>,
    target_id: i64,
    selection: db::ExportSelection,
) -> Result<db::ExportSelection, Error> {
    with_db!(state, |c| {
        if db::jellyfin_settings(c, target_id)?.is_none() {
            return Err(Error::Msg("connect a Jellyfin server first".to_owned()));
        }
        db::set_export_selection(c, &jellyfin_destination(target_id), &selection)?;
        Ok(db::export_selection(c, &jellyfin_destination(target_id))?.unwrap_or_default())
    })
}

/// The playlists the destination's Jellyfin user has on the server now.
#[tauri::command]
async fn jellyfin_server_playlists(
    state: State<'_, AppState>,
    target_id: i64,
) -> Result<Vec<jellyfin::ServerPlaylist>, Error> {
    let settings = with_db!(state, |c| db::jellyfin_settings(c, target_id))?
        .ok_or_else(|| Error::Msg("connect a Jellyfin server first".to_owned()))?;
    let key = jellyfin::load_key(target_id)?;
    jellyfin::Jellyfin::new(&state.http, &settings.url, &key)
        .playlists(&settings.user.id)
        .await
}

/// The chosen playlists with their songs now: library playlists, tags (named as on a USB drive,
/// "Genre › House") and smart playlists (named with their folders), each with a key that survives renames.
fn jellyfin_wanted(
    conn: &Connection,
    selection: &db::ExportSelection,
    tag_order: &smart_tree::TagOrder,
) -> Result<Vec<jellyfin::push::Wanted>, Error> {
    use jellyfin::push::{PlaylistKey, Wanted};
    use smart_tree::ListId;
    use smart_tree::store::PlaylistId;
    let mut out = Vec::new();
    let (_, lists) = db::export_data(conn)?;
    for id in &selection.playlists {
        if let Some(p) = lists.iter().find(|p| p.id == Some(*id)) {
            let uid = db::uid_of(conn, "playlists", *id)?.unwrap_or_else(|| id.to_string());
            out.push(Wanted {
                key: PlaylistKey(format!("playlist:{uid}")),
                name: p.exported_as.clone(),
                track_ids: p.track_ids.clone(),
            });
        }
    }
    for p in db::export_tag_playlists(conn, selection, tag_order)? {
        out.push(Wanted {
            key: PlaylistKey(format!("tag:{}", p.name.to_lowercase())),
            name: p.exported_as,
            track_ids: p.track_ids,
        });
    }
    for SmartExport { place, track_ids } in chosen_smart(conn, selection, tag_order)? {
        let key = match &place.id {
            PlaylistId::Own(ListId(id)) => {
                let uid =
                    db::uid_of(conn, "smart_playlists", *id)?.unwrap_or_else(|| id.to_string());
                format!("smart:{uid}")
            }
            PlaylistId::Computed(key) => format!("computed:{key}"),
        };
        out.push(Wanted {
            key: PlaylistKey(key),
            name: place.flat_name(),
            track_ids,
        });
    }
    Ok(out)
}

/// Works out what a push would change, reading the server for its songs and playlists.
/// How long a push waits for Jellyfin to scan songs a sync just uploaded.
const JELLYFIN_SCAN_WAIT: std::time::Duration = std::time::Duration::from_secs(120);
const JELLYFIN_SCAN_POLL: std::time::Duration = std::time::Duration::from_secs(5);

/// Chosen songs on the destination that Jellyfin does not have yet: it is told about them, then
/// read again until it has them all, stops finding more, or [`JELLYFIN_SCAN_WAIT`] passes.
async fn jellyfin_wait_for_new(
    server: &jellyfin::Jellyfin<'_>,
    settings: &jellyfin::Settings,
    songs: &[jellyfin::matching::DestinationSong],
    chosen: &HashSet<i64>,
    mut items: Vec<jellyfin::matching::ServerItem>,
) -> Result<Vec<jellyfin::matching::ServerItem>, Error> {
    let missing_of = |items: &[jellyfin::matching::ServerItem]| -> Vec<i64> {
        jellyfin::matching::match_songs(songs, items)
            .missing
            .into_iter()
            .filter(|t| chosen.contains(t))
            .collect()
    };
    let mut missing = missing_of(&items);
    if missing.is_empty() {
        return Ok(items);
    }
    let locations = server.library_locations(&settings.library.id).await?;
    let not_scanned: HashSet<i64> = missing.iter().copied().collect();
    let paths: Vec<String> = songs
        .iter()
        .filter(|s| not_scanned.contains(&s.track_id))
        .flat_map(|s| jellyfin::matching::server_paths(&locations, &s.rel))
        .collect();
    server.report_new_files(&paths).await?;
    let started = std::time::Instant::now();
    let mut quiet_polls = 0;
    while !missing.is_empty() && started.elapsed() < JELLYFIN_SCAN_WAIT && quiet_polls < 6 {
        tokio::time::sleep(JELLYFIN_SCAN_POLL).await;
        items = server
            .audio_items(&settings.library.id, &settings.user.id)
            .await?;
        let now_missing = missing_of(&items);
        quiet_polls = if now_missing.len() < missing.len() {
            0
        } else {
            quiet_polls + 1
        };
        missing = now_missing;
    }
    Ok(items)
}

/// Works out what a push would change, reading the server for its songs and playlists. With
/// `wait_for_new`, chosen songs Jellyfin has not scanned yet are waited for first.
async fn jellyfin_prepare(
    state: &AppState,
    target_id: i64,
    wait_for_new: bool,
    tag_order: &smart_tree::TagOrder,
) -> Result<Vec<jellyfin::push::Planned>, Error> {
    let (settings, wanted, songs, known) = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        let settings = db::jellyfin_settings(&conn, target_id)?
            .ok_or_else(|| Error::Msg("connect a Jellyfin server first".to_owned()))?;
        let selection =
            db::export_selection(&conn, &jellyfin_destination(target_id))?.unwrap_or_default();
        (
            settings,
            jellyfin_wanted(&conn, &selection, tag_order)?,
            destination_songs(&conn, target_id)?,
            db::jellyfin_known(&conn, target_id)?,
        )
    };
    let key = jellyfin::load_key(target_id)?;
    let server = jellyfin::Jellyfin::new(&state.http, &settings.url, &key);
    let mut items = server
        .audio_items(&settings.library.id, &settings.user.id)
        .await?;
    if wait_for_new {
        let chosen: HashSet<i64> = wanted
            .iter()
            .flat_map(|w| w.track_ids.iter().copied())
            .collect();
        items = jellyfin_wait_for_new(&server, &settings, &songs, &chosen, items).await?;
    }
    let found = jellyfin::matching::match_songs(&songs, &items).found;
    // Songs are read only for playlists dubpl8 may change: its own, and same-named ones.
    let names: HashSet<&str> = wanted.iter().map(|w| w.name.as_str()).collect();
    let owned: HashSet<&jellyfin::PlaylistId> = known.values().map(|s| &s.id).collect();
    let mut on_server = Vec::new();
    for p in server.playlists(&settings.user.id).await? {
        if !owned.contains(&p.id) && !names.contains(p.name.as_str()) {
            continue;
        }
        let entries = server.playlist_entries(&p.id, &settings.user.id).await?;
        on_server.push(jellyfin::push::OnServer {
            songs: entries.into_iter().map(|e| e.song).collect(),
            id: p.id,
            name: p.name,
        });
    }
    Ok(jellyfin::push::plan(
        &wanted,
        &known,
        &on_server,
        &found,
        &settings.visibility,
    ))
}

/// A playlist's name and songs before it is changed or deleted, under
/// `jellyfin-backups/<unix time>/`, pruned like the sync backups.
fn jellyfin_backup(
    dir: &Path,
    target_id: i64,
    id: &jellyfin::PlaylistId,
    name: &str,
    songs: &[jellyfin::AudioId],
) -> Result<(), Error> {
    std::fs::create_dir_all(dir)?;
    let json = serde_json::json!({ "targetId": target_id, "playlistId": id, "name": name, "songs": songs });
    let file = dir.join(format!(
        "{target_id}-{}.json",
        id.0.replace(['/', '\\'], "_")
    ));
    std::fs::write(
        file,
        serde_json::to_vec_pretty(&json).map_err(|e| Error::Msg(e.to_string()))?,
    )?;
    Ok(())
}

/// Carries out one planned playlist change.
async fn jellyfin_apply_one(
    state: &AppState,
    server: &jellyfin::Jellyfin<'_>,
    settings: &jellyfin::Settings,
    target_id: i64,
    backup_dir: &Path,
    p: &jellyfin::push::Planned,
) -> Result<(), Error> {
    use jellyfin::push::Action;
    let user = &settings.user.id;
    let visibility = &settings.visibility;
    // `made` is who a new playlist was made visible to; `None` keeps what was recorded.
    let remember = |id: &jellyfin::PlaylistId, made: Option<&jellyfin::Visibility>| {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        db::set_jellyfin_known(&conn, target_id, &p.key, id, made)
    };
    match &p.action {
        Action::Create => {
            let id = server
                .create_playlist(&p.name, &p.songs, user, visibility)
                .await?;
            remember(&id, Some(visibility))?;
        }
        Action::Refill { id } => {
            jellyfin_backup(backup_dir, target_id, id, &p.name, &p.before)?;
            remember(id, None)?;
            let entries: Vec<jellyfin::EntryId> = server
                .playlist_entries(id, user)
                .await?
                .into_iter()
                .map(|e| e.entry)
                .collect();
            server.remove_entries(id, &entries).await?;
            server.add_songs(id, &p.songs, user).await?;
        }
        Action::Rename { old, old_name } => {
            let id = server
                .create_playlist(&p.name, &p.songs, user, visibility)
                .await?;
            remember(&id, Some(visibility))?;
            jellyfin_backup(backup_dir, target_id, old, old_name, &p.before)?;
            server.delete_playlist(old, user).await?;
        }
        Action::Reshare { old } => {
            let id = server
                .create_playlist(&p.name, &p.songs, user, visibility)
                .await?;
            remember(&id, Some(visibility))?;
            jellyfin_backup(backup_dir, target_id, old, &p.name, &p.before)?;
            server.delete_playlist(old, user).await?;
        }
        Action::Remove { id } => {
            jellyfin_backup(backup_dir, target_id, id, &p.name, &p.before)?;
            server.delete_playlist(id, user).await?;
            let conn = state.db.lock().map_err(|_| Error::Lock)?;
            db::forget_jellyfin_known(&conn, target_id, &p.key)?;
        }
        Action::Unchanged { id } => remember(id, None)?,
    }
    Ok(())
}

/// Sends planned changes. Without `reviewed`, changes that delete or take over a playlist are
/// left for a review and counted as waiting.
async fn jellyfin_send(
    state: &AppState,
    target_id: i64,
    planned: &[jellyfin::push::Planned],
    reviewed: bool,
) -> Result<jellyfin::push::Summary, Error> {
    use jellyfin::push::{Action, Summary};
    let _one_at_a_time = state.jellyfin_pushing.lock().await;
    let settings = with_db!(state, |c| db::jellyfin_settings(c, target_id))?
        .ok_or_else(|| Error::Msg("connect a Jellyfin server first".to_owned()))?;
    let key = jellyfin::load_key(target_id)?;
    let server = jellyfin::Jellyfin::new(&state.http, &settings.url, &key);
    let now = unix_now();
    let backups = state.data_dir.join("jellyfin-backups");
    let backup_dir = backups.join(format!("{now:012}"));
    let mut summary = Summary::default();
    for p in planned {
        if !reviewed && p.needs_review() {
            summary.waiting += usize::from(p.changes() || p.adopted);
            continue;
        }
        match jellyfin_apply_one(state, &server, &settings, target_id, &backup_dir, p).await {
            Ok(()) => match p.action {
                Action::Create => summary.created += 1,
                Action::Refill { .. } => summary.updated += 1,
                Action::Rename { .. } => summary.renamed += 1,
                Action::Reshare { .. } => summary.reshared += 1,
                Action::Remove { .. } => summary.removed += 1,
                Action::Unchanged { .. } => {}
            },
            Err(e) => summary.failed.push(format!("{}: {e}", p.name)),
        }
    }
    let json = serde_json::to_string(&summary).map_err(|e| Error::Msg(e.to_string()))?;
    with_db!(state, |c| db::record_jellyfin_push(
        c, target_id, now, &json
    ))?;
    if old_things_may_go(state, now) {
        sync::prune_backups(&backups, now, SYNC_BACKUP_KEEP_SECS);
    }
    Ok(summary)
}

/// What sending the chosen playlists would change, for review. Kept until Send.
#[tauri::command]
async fn jellyfin_plan(
    state: State<'_, AppState>,
    target_id: i64,
    tag_order: smart_tree::TagOrder,
) -> Result<Vec<jellyfin::push::Row>, Error> {
    let planned = jellyfin_prepare(&state, target_id, false, &tag_order).await?;
    let rows = planned.iter().map(jellyfin::push::Planned::row).collect();
    state
        .jellyfin_plans
        .lock()
        .map_err(|_| Error::Lock)?
        .insert(target_id, planned);
    Ok(rows)
}

/// Sends the reviewed playlists to Jellyfin, exactly as the review showed them.
#[tauri::command]
async fn jellyfin_push(
    app: AppHandle,
    state: State<'_, AppState>,
    target_id: i64,
) -> Result<jellyfin::push::Summary, Error> {
    let planned = state
        .jellyfin_plans
        .lock()
        .map_err(|_| Error::Lock)?
        .remove(&target_id)
        .ok_or_else(|| Error::Msg("review the playlists again before sending".to_owned()))?;
    let summary = jellyfin_send(&state, target_id, &planned, true).await?;
    let _ = app.emit("jellyfin-push", target_id);
    Ok(summary)
}

/// After a sync: sends new songs and new playlists to each synced destination's Jellyfin server.
/// Renames, removals and take-overs wait for a review.
async fn jellyfin_after_sync(app: AppHandle, target_ids: Vec<i64>) {
    let state = app.state::<AppState>();
    for target_id in target_ids {
        // Nothing chosen and nothing sent before: no need to read the server.
        let has_work = state.db.lock().is_ok_and(|c| {
            let connected = db::jellyfin_settings(&c, target_id)
                .ok()
                .flatten()
                .is_some();
            let chosen = db::export_selection(&c, &jellyfin_destination(target_id))
                .ok()
                .flatten()
                .is_some_and(|s| {
                    !(s.playlists.is_empty() && s.tags.is_empty() && s.smart.is_empty())
                });
            let sent = db::jellyfin_known(&c, target_id).is_ok_and(|k| !k.is_empty());
            connected && (chosen || sent)
        });
        if !has_work {
            continue;
        }
        // No page asked for this, so nobody's sidebar gives it an order.
        let by_name = smart_tree::TagOrder::default();
        let outcome = match jellyfin_prepare(&state, target_id, true, &by_name).await {
            Ok(planned) => jellyfin_send(&state, target_id, &planned, false).await,
            Err(e) => Err(e),
        };
        if let Err(e) = outcome {
            let failed = jellyfin::push::Summary {
                failed: vec![e.to_string()],
                ..Default::default()
            };
            if let (Ok(json), Ok(conn)) = (serde_json::to_string(&failed), state.db.lock()) {
                let _ = db::record_jellyfin_push(&conn, target_id, unix_now(), &json);
            }
        }
        let _ = app.emit("jellyfin-push", target_id);
    }
}

/// Forgets a destination's Jellyfin server and its API key. Playlists already on the server stay.
#[tauri::command]
fn jellyfin_forget(state: State<'_, AppState>, target_id: i64) -> Result<(), Error> {
    with_db!(state, |c| db::remove_jellyfin(c, target_id))?;
    jellyfin::forget_key(target_id);
    Ok(())
}

#[tauri::command]
fn dismiss_sync_runs(state: State<'_, AppState>, ids: Vec<i64>) -> Result<(), Error> {
    with_db!(state, |c| db::dismiss_runs(c, &ids))
}

#[tauri::command]
fn sync_history(state: State<'_, AppState>, limit: i64) -> Result<Vec<RunView>, Error> {
    with_db!(state, |c| db::history(c, limit))
}

/// The files a past sync run touched.
#[tauri::command]
fn sync_run_files(state: State<'_, AppState>, run_id: i64) -> Result<Vec<db::RunFileView>, Error> {
    with_db!(state, |c| db::run_files(c, run_id))
}

/// Which edits the edit history lists: a song by its id in the library instead of its audio.
#[derive(Debug, Clone, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct EditHistoryQuery {
    track_id: Option<i64>,
    device: Option<String>,
    batch: Option<i64>,
    #[serde(default)]
    kinds: Vec<String>,
    before: Option<i64>,
    limit: u32,
}

/// Edits to the shared library's data, this device's and other devices', newest first.
#[tauri::command]
fn edit_history(
    state: State<'_, AppState>,
    query: EditHistoryQuery,
) -> Result<Vec<libsync::history::Entry>, Error> {
    use rusqlite::OptionalExtension as _;
    with_db!(state, |c| {
        let song = match query.track_id {
            Some(id) => {
                let fp: Option<String> = c
                    .query_row("SELECT audio_fp FROM tracks WHERE id = ?1", [id], |r| {
                        r.get(0)
                    })
                    .optional()?
                    .flatten();
                match fp {
                    Some(fp) => Some(fp),
                    // A song without its audio identity yet has no edits under it.
                    None => return Ok(Vec::new()),
                }
            }
            None => None,
        };
        libsync::history::list(
            c,
            &libsync::history::Query {
                song,
                device: query.device,
                batch: query.batch,
                kinds: query.kinds,
                before: query.before,
                limit: query.limit,
            },
        )
    })
}

/// The devices with edits in the edit history.
#[tauri::command]
fn edit_history_devices(
    state: State<'_, AppState>,
) -> Result<Vec<libsync::history::DeviceEdits>, Error> {
    with_db!(state, |c| libsync::history::devices(c))
}

/// Removable drives that are plugged in right now.
#[tauri::command]
async fn usb_drives(app: AppHandle) -> Result<Vec<usb::Drive>, Error> {
    let drives = tauri::async_runtime::spawn_blocking(usb::list_for_page)
        .await
        .map_err(|e| Error::Msg(e.to_string()))?;
    for d in &drives {
        allow_assets(&app, &d.mount);
    }
    app.state::<AppState>()
        .usb_libraries
        .keep_only(drives.iter().map(|d| d.mount.as_path()));
    Ok(drives)
}

/// Which rekordbox library formats a plugged-in drive holds, with their sizes.
#[tauri::command]
async fn usb_formats(mount: PathBuf) -> Result<usb::Formats, Error> {
    tauri::async_runtime::spawn_blocking(move || {
        usb::check_mount(&mount)?;
        Ok(usb::formats(&mount))
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?
    .map_err(Error::Msg)
}

/// One of the libraries on a plugged-in drive (its main one, rekordbox's or dubpl8's own list,
/// when `format` is not given); empty if it has none.
#[tauri::command]
async fn usb_library(
    mount: PathBuf,
    format: Option<usb_browse::Format>,
) -> Result<pdb::Library, Error> {
    tauri::async_runtime::spawn_blocking(move || {
        usb::check_mount(&mount)?;
        match format {
            None => usb::library(&mount),
            Some(format) => usb_browse::library(&mount, format),
        }
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?
    .map_err(Error::Msg)
}

/// What was last exported to a drive (by its `Drive::id`); `None` before its first export.
#[tauri::command]
fn usb_export_selection(
    state: State<'_, AppState>,
    drive_id: String,
) -> Result<Option<db::ExportSelection>, Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    db::export_selection(&conn, &format!("usb:{drive_id}"))
}

/// The drive now holds this choice, so the next export to it starts from it.
fn remember_usb_selection(
    state: &AppState,
    drive_id: &str,
    selection: db::ExportSelection,
) -> Result<(), String> {
    let conn = state
        .db
        .lock()
        .map_err(|_| "database lock poisoned".to_owned())?;
    db::set_export_selection(&conn, &format!("usb:{drive_id}"), &selection)
        .map_err(|e| e.to_string())
}

/// What goes onto a drive: the chosen library playlists, then tags as top-level playlists (named
/// as in the rekordbox file, "Genre › House"), then smart playlists in their folders. Empty tags
/// and smart playlists are left out.
fn usb_playlists(
    conn: &Connection,
    lists: &[db::ExportPlaylist],
    selection: &db::ExportSelection,
    tag_order: &smart_tree::TagOrder,
) -> Result<Vec<usb_export::SourcePlaylist>, Error> {
    use smart_tree::ListId;
    use smart_tree::store::PlaylistId;
    let library = selection
        .playlists
        .iter()
        .filter_map(|id| lists.iter().find(|p| p.id == Some(*id)))
        .filter_map(|p| {
            Some(usb_export::SourcePlaylist::at_top(
                usb_export::Origin::Playlist { id: p.id? },
                p.exported_as.clone(),
                p.track_ids.clone(),
            ))
        });
    let tags = db::export_tag_playlists(conn, selection, tag_order)?
        .into_iter()
        .filter(|p| !p.track_ids.is_empty())
        .map(|p| {
            usb_export::SourcePlaylist::at_top(
                usb_export::Origin::Tag { name: p.name },
                p.exported_as,
                p.track_ids,
            )
        });
    let smart = chosen_smart(conn, selection, tag_order)?
        .into_iter()
        .filter(|p| !p.track_ids.is_empty())
        .map(
            |SmartExport { place, track_ids }| usb_export::SourcePlaylist {
                origin: match place.id {
                    PlaylistId::Own(ListId(id)) => usb_export::Origin::Smart { id },
                    PlaylistId::Computed(key) => usb_export::Origin::Computed { key },
                },
                folders: place.folders,
                name: place.name,
                track_ids,
            },
        );
    Ok(library.chain(tags).chain(smart).collect())
}

/// A chosen smart playlist: where an export puts it, and the songs its rules pick now.
struct SmartExport {
    place: smart_tree::store::ExportPlace,
    track_ids: Vec<i64>,
}

impl From<SmartExport> for db::ExportPlaylist {
    fn from(SmartExport { place, track_ids }: SmartExport) -> Self {
        Self {
            id: match place.id {
                smart_tree::store::PlaylistId::Own(id) => Some(id.0),
                smart_tree::store::PlaylistId::Computed(_) => None,
            },
            name: place.name.clone(),
            folders: place.folders,
            exported_as: place.name,
            track_ids,
        }
    }
}

/// The chosen smart playlists, in the order of their tree. A choice that names none now, because
/// the playlist, the folder or a tag of it is gone, is left out.
fn chosen_smart(
    conn: &Connection,
    selection: &db::ExportSelection,
    tag_order: &smart_tree::TagOrder,
) -> Result<Vec<SmartExport>, Error> {
    use smart_tree::store::PlaylistId;
    if selection.smart.is_empty() && selection.computed.is_empty() {
        return Ok(Vec::new());
    }
    let own: HashSet<i64> = selection.smart.iter().copied().collect();
    let computed: HashSet<&smart_tree::ComputedKey> = selection.computed.iter().collect();
    let tracks = db::list(conn)?;
    let now = unix_now();
    let names = labels::ExportNames::load(conn)?;
    Ok(smart_tree::store::export_places(conn, &names, tag_order)?
        .into_iter()
        .filter(|place| match &place.id {
            PlaylistId::Own(id) => own.contains(&id.0),
            PlaylistId::Computed(key) => computed.contains(key),
        })
        .map(|place| SmartExport {
            track_ids: smart::resolve(&place.rules, &tracks, now),
            place,
        })
        .collect())
}

/// Every smart playlist in the library.
#[tauri::command(async)]
fn smart_playlists(state: State<'_, AppState>) -> Result<Vec<db::SmartListing>, Error> {
    with_db!(state, |c| db::smart_listing(c))
}

/// Adds (`id` 0) or changes a smart playlist. Only its rules and how it is named are kept; its
/// songs are worked out whenever it is shown or exported.
#[tauri::command]
fn smart_playlist_save(
    state: State<'_, AppState>,
    playlist: smart::SmartSave,
) -> Result<smart::SmartPlaylist, Error> {
    let name = playlist.name.trim();
    if name.is_empty() && playlist.naming == smart_name::Naming::ByHand {
        return Err(Error::Msg("Give the smart playlist a name.".into()));
    }
    let playlist = smart::SmartSave {
        name: name.to_owned(),
        ..playlist
    };
    with_db!(state, |c| db::save_smart_playlist(c, &playlist))
}

/// The templates smart playlists can be named after, their slots' tags by name.
#[tauri::command]
fn name_templates(state: State<'_, AppState>) -> Result<Vec<smart_name::NameTemplate>, Error> {
    with_db!(state, |c| smart_name::templates(c))
}

/// Keeps the name templates (for everyone inside a shared library) and names again the smart
/// playlists named after them.
#[tauri::command]
fn set_name_templates(
    state: State<'_, AppState>,
    templates: Vec<smart_name::NameTemplate>,
) -> Result<(), Error> {
    with_db!(state, |c| smart_name::set_templates(c, &templates))
}

/// Whether exported names put a tag's emoji in place of its words.
#[tauri::command]
fn export_emoji(state: State<'_, AppState>) -> Result<bool, Error> {
    with_db!(state, |c| libsync::settings::export_emoji(c))
}

#[tauri::command]
fn set_export_emoji(state: State<'_, AppState>, on: bool) -> Result<(), Error> {
    with_db!(state, |c| libsync::settings::set(
        c,
        &libsync::settings::LibrarySetting::ExportEmoji(on)
    ))
}

#[tauri::command]
fn smart_playlist_delete(state: State<'_, AppState>, id: i64) -> Result<(), Error> {
    with_db!(state, |c| db::delete_smart_playlist(c, id))
}

/// The smart playlists in their folders, as the sidebar, Perform and the exports show them.
#[tauri::command(async)]
fn smart_tree(
    state: State<'_, AppState>,
    tag_order: smart_tree::TagOrder,
) -> Result<Vec<smart_tree::SmartNode>, Error> {
    with_db!(state, |c| smart_tree::store::tree(c, &tag_order))
}

/// Makes a folder last in `parent`, or at the top.
#[tauri::command]
fn smart_folder_create(
    state: State<'_, AppState>,
    name: smart_tree::FolderName,
    parent: Option<smart_tree::FolderId>,
    kind: smart_tree::FolderKind<smart_tree::TagPath>,
) -> Result<smart_tree::FolderId, Error> {
    with_db!(state, |c| smart_tree::store::create_folder(
        c,
        &name,
        parent.as_ref(),
        &kind
    ))
}

#[tauri::command]
fn smart_folder_rename(
    state: State<'_, AppState>,
    id: smart_tree::FolderId,
    name: smart_tree::FolderName,
) -> Result<(), Error> {
    with_db!(state, |c| smart_tree::store::rename_folder(c, &id, &name))
}

/// Sets the tag branches a "Group by" folder groups by, in order.
#[tauri::command]
fn smart_folder_set_group_by(
    state: State<'_, AppState>,
    id: smart_tree::FolderId,
    by: Vec<smart_tree::TagPath>,
) -> Result<(), Error> {
    with_db!(state, |c| smart_tree::store::set_group_by(c, &id, &by))
}

/// What sharing a folder only this device has would send.
#[tauri::command]
fn smart_folder_share_preview(
    state: State<'_, AppState>,
    id: smart_tree::FolderId,
) -> Result<libsync::share::SharePreview, Error> {
    with_db!(state, |c| smart_tree::store::share_preview(c, &id))
}

/// Makes a folder shared. `tags` says what to do with each local tag it groups by.
#[tauri::command]
fn smart_folder_share(
    state: State<'_, AppState>,
    id: smart_tree::FolderId,
    tags: std::collections::BTreeMap<String, libsync::share::TagChoice>,
) -> Result<(), Error> {
    with_db!(state, |c| smart_tree::store::share(c, &id, &tags))
}

/// What making a shared folder private takes from others.
#[tauri::command]
fn smart_folder_private_preview(
    state: State<'_, AppState>,
    id: smart_tree::FolderId,
) -> Result<libsync::share::PrivatePreview, Error> {
    with_db!(state, |c| smart_tree::store::private_preview(c, &id))
}

/// Makes a shared folder private: others lose it, this device keeps it.
#[tauri::command]
fn smart_folder_make_private(
    state: State<'_, AppState>,
    id: smart_tree::FolderId,
) -> Result<(), Error> {
    with_db!(state, |c| smart_tree::store::make_private(c, &id))
}

/// Deletes a folder; what is in it moves to where the folder was.
#[tauri::command]
fn smart_folder_delete(state: State<'_, AppState>, id: smart_tree::FolderId) -> Result<(), Error> {
    with_db!(state, |c| smart_tree::store::delete_folder(c, &id))
}

/// Puts a smart playlist or a folder in `parent` (the top without one), at `place` there.
#[tauri::command]
fn smart_item_move(
    state: State<'_, AppState>,
    item: smart_tree::store::SmartItem,
    parent: Option<smart_tree::FolderId>,
    place: smart_tree::store::Place,
) -> Result<(), Error> {
    with_db!(state, |c| smart_tree::store::move_item(
        c,
        &item,
        parent.as_ref(),
        &place
    ))
}

/// The songs a rule set picks right now.
#[tauri::command(async)]
fn smart_playlist_preview(
    state: State<'_, AppState>,
    rules: smart::Rules,
) -> Result<smart::Preview, Error> {
    with_db!(state, |c| Ok(smart::preview(
        &rules,
        &db::list(c)?,
        unix_now()
    )))
}

/// Which streamed songs a USB export or its preview takes.
#[derive(Clone, Copy, PartialEq, Eq)]
enum StreamedForUsb {
    /// The ones in the stream cache: an export, after `download_streamed_for_usb`.
    Cached,
    /// Every one, as if cached: a preview, before anything is downloaded.
    Planned,
}

/// The library's songs and the chosen playlists, as a USB export or its preview takes them. A
/// streamed song goes from its copy in the stream cache (see [`StreamedForUsb`]).
fn usb_inputs(
    state: &AppState,
    cache: Option<&stream_cache::StreamCache>,
    streamed: StreamedForUsb,
    selection: &db::ExportSelection,
    tag_order: &smart_tree::TagOrder,
) -> Result<
    (
        Vec<usb_export::Source>,
        Vec<usb_export::SourcePlaylist>,
        bool,
    ),
    Error,
> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    let camelot = analysis_settings_of(&conn)?.key_format == KeyFormat::Camelot;
    let (tracks, lists) = db::export_data(&conn)?;
    let streamed_titles: HashMap<i64, String> = tracks
        .iter()
        .filter(|t| t.file_state == db::FileState::Streamed)
        .map(|t| (t.id, format!("{} - {}", t.artist, t.title)))
        .collect();
    let sources: Vec<usb_export::Source> = tracks
        .into_iter()
        .filter_map(|t| {
            let path = PathBuf::from(&t.path);
            let mut size = u64::try_from(t.size).unwrap_or(0);
            let (path, name) = match t.file_state {
                db::FileState::Here => (path, None),
                db::FileState::Streamed => {
                    let ext = path.extension()?.to_str()?;
                    let fp = t.audio_fp.as_deref()?;
                    let cached = match streamed {
                        StreamedForUsb::Cached => cache?.peek(fp, ext)?,
                        StreamedForUsb::Planned => cache?.file_for(fp, ext)?,
                    };
                    // The room it needs is the cached file's, not what the log said once.
                    if let Ok(meta) = std::fs::metadata(&cached) {
                        size = meta.len();
                    }
                    let name = path.file_name()?.to_string_lossy().into_owned();
                    (cached, Some(name))
                }
            };
            Some((t, path, name, size))
        })
        .map(|(t, path, name, size)| usb_export::Source {
            id: t.id,
            path,
            name,
            artist: t.artist,
            album: t.album,
            title: t.title,
            size,
            duration_ms: t.duration_ms,
            bitrate: t.bitrate,
            sample_rate: t.sample_rate,
            bpm: t.bpm,
            key: t.key.map(|k| {
                if camelot {
                    analysis::camelot(&k).unwrap_or(k)
                } else {
                    k
                }
            }),
            // Read for each song, and only an export writes them.
            cues: match streamed {
                StreamedForUsb::Cached => t
                    .audio_fp
                    .as_deref()
                    .and_then(|fp| db::cues_of(&conn, fp).ok().flatten()),
                StreamedForUsb::Planned => None,
            },
            audio_fp: t.audio_fp,
            grid_edited: t.grid_edited,
        })
        .collect();
    let playlists = usb_playlists(&conn, &lists, selection, tag_order)?;
    if streamed == StreamedForUsb::Cached {
        if playlists.is_empty() {
            return Err(Error::Msg(
                "Choose at least one playlist, tag or smart playlist with songs.".into(),
            ));
        }
        let have: HashSet<i64> = sources.iter().map(|s| s.id).collect();
        let left_out = chosen_songs_without_a_file(&playlists, &have);
        if !left_out.is_empty() {
            let titles: Vec<&str> = left_out
                .iter()
                .filter_map(|id| streamed_titles.get(id).map(String::as_str))
                .collect();
            return Err(songs_not_downloaded(left_out.len(), &titles));
        }
    }
    Ok((sources, playlists, camelot))
}

/// The songs of `playlists` that are not among `have` (the songs with a file to copy): a USB
/// export would leave them out of the drive, and in a mode that replaces what is there, delete
/// them from it.
fn chosen_songs_without_a_file(
    playlists: &[usb_export::SourcePlaylist],
    have: &HashSet<i64>,
) -> Vec<i64> {
    let mut left_out: Vec<i64> = playlists
        .iter()
        .flat_map(|p| p.track_ids.iter().copied())
        .filter(|id| !have.contains(id))
        .collect();
    left_out.sort_unstable();
    left_out.dedup();
    left_out
}

/// How many titles an error names before it says "and N more".
const NAMED_IN_AN_ERROR: usize = 5;

/// The error of a USB export stopped before it touched the drive, because `count` chosen songs
/// have no file to copy. `names` are some of them.
fn songs_not_downloaded(count: usize, names: &[&str]) -> Error {
    let shown = names
        .iter()
        .take(NAMED_IN_AN_ERROR)
        .copied()
        .collect::<Vec<_>>();
    let more = count.saturating_sub(shown.len());
    let mut list = shown.join(", ");
    if more > 0 {
        let joiner = if list.is_empty() { "" } else { " and " };
        list = format!("{list}{joiner}{more} more");
    }
    Error::Msg(format!(
        "{count} streamed {} could not be downloaded, so nothing was written to the drive: {list}.",
        if count == 1 { "song" } else { "songs" }
    ))
}

/// What exporting `selection` would change on the drive: playlists added, changed and removed,
/// and songs copied and deleted. Nothing is written.
#[tauri::command]
async fn usb_export_preview(
    app: AppHandle,
    mount: PathBuf,
    selection: db::ExportSelection,
    tag_order: smart_tree::TagOrder,
) -> Result<usb_export::Diff, Error> {
    tauri::async_runtime::spawn_blocking(move || {
        usb::check_mount(&mount).map_err(Error::Msg)?;
        let state = app.state::<AppState>();
        let cache = stream_cache_of(&app).ok();
        let (sources, playlists, _) = usb_inputs(
            &state,
            cache.as_ref(),
            StreamedForUsb::Planned,
            &selection,
            &tag_order,
        )?;
        let before = state.usb_libraries.read(&mount).map_err(Error::Msg)?;
        Ok(usb_export::preview(
            &mount,
            &before,
            &sources,
            &playlists,
            &usb_export::PreviewOptions {
                mode: selection.usb_mode,
                outputs: selection.usb_outputs,
                folder_file_names: &selection.usb_folder_file_names,
            },
        ))
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?
}

/// The tags the chosen lists' exported names show in words though the library's "Emoji icons in
/// exported names" is on, because they have no icon; none while it is off. Asked beside an
/// export's preview, so the person can give them one first.
#[tauri::command]
async fn export_word_tags(
    app: AppHandle,
    selection: db::ExportSelection,
    tag_order: smart_tree::TagOrder,
) -> Result<Vec<labels::WordTag>, Error> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        word_tags_of(&conn, &selection, &tag_order)
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?
}

fn word_tags_of(
    conn: &Connection,
    selection: &db::ExportSelection,
    tag_order: &smart_tree::TagOrder,
) -> Result<Vec<labels::WordTag>, Error> {
    if !libsync::settings::export_emoji(conn)? {
        return Ok(Vec::new());
    }
    // The lists the export writes, so an empty one, left out, names no tags.
    let lists: Vec<usb_export::Origin> = usb_playlists(conn, &[], selection, tag_order)?
        .into_iter()
        .map(|p| p.origin)
        .collect();
    labels::word_tags(conn, &lists)
}

/// A playlist, tag or smart playlist an export can take, and how much is in it.
#[derive(serde::Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct ExportList {
    origin: usb_export::Origin,
    /// The folders it is exported in, outermost first; only smart playlists are in any.
    folders: Vec<String>,
    /// The name it is exported under there.
    name: String,
    songs: usize,
    bytes: u64,
}

/// Every playlist, tag and smart playlist with songs, as an export would take it; the tags of
/// `tag_only` without the songs of their subtags. In the order an export writes them.
#[tauri::command]
async fn export_lists(
    app: AppHandle,
    tag_only: Vec<String>,
    tag_order: smart_tree::TagOrder,
) -> Result<Vec<ExportList>, Error> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let selection = {
            let conn = state.db.lock().map_err(|_| Error::Lock)?;
            everything_to_export(&conn, tag_only)?
        };
        let cache = stream_cache_of(&app).ok();
        let (sources, playlists, _) = usb_inputs(
            &state,
            cache.as_ref(),
            StreamedForUsb::Planned,
            &selection,
            &tag_order,
        )?;
        let sizes = sources.iter().map(|s| (s.id, s.size)).collect();
        Ok(sizes_of_lists(&sizes, playlists))
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?
}

/// The choice of every playlist, tag and smart playlist there is.
fn everything_to_export(
    conn: &Connection,
    tag_only: Vec<String>,
) -> Result<db::ExportSelection, Error> {
    Ok(db::ExportSelection {
        playlists: db::playlist_ids(conn)?,
        tags: db::list_tags(conn)?.into_iter().map(|t| t.name).collect(),
        tag_only,
        smart: db::smart_playlists(conn)?.iter().map(|p| p.id).collect(),
        computed: smart_tree::placed_lists(&smart_tree::store::tree(
            conn,
            &smart_tree::TagOrder::default(),
        )?)
        .into_iter()
        .filter_map(|placed| match placed.playlist {
            smart_tree::PlacedPlaylist::Computed { key, .. } => Some(key),
            smart_tree::PlacedPlaylist::Own(_) => None,
        })
        .collect(),
        ..db::ExportSelection::default()
    })
}

fn sizes_of_lists(
    sizes: &HashMap<i64, u64>,
    playlists: Vec<usb_export::SourcePlaylist>,
) -> Vec<ExportList> {
    playlists
        .into_iter()
        .map(|p| ExportList {
            songs: p.track_ids.len(),
            bytes: p
                .track_ids
                .iter()
                .collect::<HashSet<_>>()
                .into_iter()
                .filter_map(|id| sizes.get(id))
                .sum(),
            origin: p.origin,
            folders: p.folders,
            name: p.name,
        })
        .filter(|list| list.songs > 0)
        .collect()
}

/// The songs of one playlist, tag or smart playlist, as an export would take them.
#[tauri::command]
async fn export_list_songs(
    app: AppHandle,
    origin: usb_export::Origin,
    tag_only: Vec<String>,
) -> Result<Vec<usb_export::SongRef>, Error> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut selection = db::ExportSelection {
            tag_only,
            ..db::ExportSelection::default()
        };
        match origin {
            usb_export::Origin::Playlist { id } => selection.playlists.push(id),
            usb_export::Origin::Tag { name } => selection.tags.push(name),
            usb_export::Origin::Smart { id } => selection.smart.push(id),
            usb_export::Origin::Computed { key } => selection.computed.push(key),
            usb_export::Origin::Drive { .. } => {
                return Err(Error::Msg("That playlist is only on the drive.".into()));
            }
        }
        let state = app.state::<AppState>();
        let cache = stream_cache_of(&app).ok();
        let (sources, playlists, _) = usb_inputs(
            &state,
            cache.as_ref(),
            StreamedForUsb::Planned,
            &selection,
            &smart_tree::TagOrder::default(),
        )?;
        let by_id: HashMap<i64, &usb_export::Source> = sources.iter().map(|s| (s.id, s)).collect();
        Ok(playlists
            .iter()
            .flat_map(|p| &p.track_ids)
            .filter_map(|id| by_id.get(id).map(|s| usb_export::SongRef::of_source(s)))
            .collect())
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?
}

/// What [`download_streamed_for_usb`] did.
struct StreamedDownload {
    /// The songs that could not be downloaded.
    failed: Vec<usb_export::Failure>,
    /// Keeps the downloaded files in the cache while the export reads them.
    pins: stream_cache::Pins,
}

/// Downloads into the stream cache the songs of `selection` this device streams and has not
/// cached, so a USB export takes every chosen song, and pins them there until the export is
/// over. Emits `usb-export-progress` in the `Downloading` phase while the shared library is on a
/// destination.
async fn download_streamed_for_usb(
    app: &AppHandle,
    state: &AppState,
    selection: &db::ExportSelection,
) -> Result<StreamedDownload, Error> {
    let (streaming, songs) = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        let streaming = library_destination(&conn)?.is_some();
        let (tracks, lists) = db::export_data(&conn)?;
        let by_name = smart_tree::TagOrder::default();
        let chosen: HashSet<i64> = usb_playlists(&conn, &lists, selection, &by_name)?
            .into_iter()
            .flat_map(|p| p.track_ids)
            .collect();
        let mut songs = Vec::new();
        for t in tracks
            .iter()
            .filter(|t| t.file_state == db::FileState::Streamed)
        {
            if chosen.contains(&t.id)
                && let Source::Streamed(song) = source_of(&conn, t.id)?
            {
                songs.push((t.title.clone(), song));
            }
        }
        (streaming, songs)
    };
    let cache = stream_cache_of(app)?;
    let pins = cache.pin(
        songs
            .iter()
            .map(|(_, song)| (song.audio_fp.as_str(), song.extension())),
    );
    if !streaming {
        return Ok(StreamedDownload {
            failed: Vec::new(),
            pins,
        });
    }
    let wanted: Vec<(String, StreamedFile)> = songs
        .into_iter()
        .filter(|(_, song)| cache.peek(&song.audio_fp, song.extension()).is_none())
        .collect();
    let total = wanted.len();
    let report = |done: usize, current: &str| {
        let _ = app.emit(
            "usb-export-progress",
            usb_export::Progress {
                phase: usb_export::Phase::Downloading,
                done,
                total,
                current: current.to_owned(),
            },
        );
    };
    let mut failed = Vec::new();
    for (done, (title, song)) in wanted.iter().enumerate() {
        report(done, title);
        let got = fill_stream_cache(app, song).await;
        if !matches!(got, Ok(Some(_))) {
            failed.push(usb_export::Failure {
                path: song.rel.parts().join("/"),
                error: match got {
                    Err(e) => format!("could not download it: {e}"),
                    Ok(_) => "the Remote Library does not have it".to_owned(),
                },
            });
        }
    }
    report(total, "");
    Ok(StreamedDownload { failed, pins })
}

/// Copies the chosen playlists and their songs onto a USB drive and rewrites its rekordbox
/// library; `selection.usb_mode` says what happens to what is already there. Emits
/// `usb-export-progress`.
#[tauri::command]
async fn export_to_usb(
    app: AppHandle,
    state: State<'_, AppState>,
    mount: PathBuf,
    selection: db::ExportSelection,
    tag_order: smart_tree::TagOrder,
) -> Result<usb_export::Report, Error> {
    if state.usb_exporting.swap(true, Ordering::SeqCst) {
        return Err(Error::Msg(
            "An export to a USB drive is already running.".into(),
        ));
    }
    let _guard = SyncGuard(&state.usb_exporting);
    let cache = stream_cache_of(&app).ok();
    let downloaded = download_streamed_for_usb(&app, &state, &selection).await?;
    if !downloaded.failed.is_empty() {
        let named: Vec<String> = downloaded
            .failed
            .iter()
            .map(|f| format!("{} ({})", f.path, f.error))
            .collect();
        let named: Vec<&str> = named.iter().map(String::as_str).collect();
        return Err(songs_not_downloaded(downloaded.failed.len(), &named));
    }
    let exported =
        export_with_streamed_songs(&app, &state, &mount, selection, &tag_order, cache.as_ref())
            .await;
    // The cache is trimmed only now: the export read the files it had pinned.
    drop(downloaded.pins);
    if let Some(cache) = &cache
        && let Ok(conn) = state.db.lock()
        && let Ok(limit) = stream_cache::limit(&conn)
    {
        cache.trim(limit, None);
    }
    exported
}

/// Where the export drawer keeps which computer a drive's `VirtualDJ` library is for.
const SETTING_VIRTUALDJ_COMPUTER: &str = "ui.virtualDjComputer";

/// The computer the `VirtualDJ` library is written for when this one cannot run `VirtualDJ`;
/// a Mac until one is chosen.
fn virtual_dj_computer(state: &AppState) -> Result<virtualdj::Computer, Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    Ok(db::get_setting(&conn, SETTING_VIRTUALDJ_COMPUTER)?
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default())
}

/// The export itself, once every chosen streamed song is in the cache. Stops before the drive
/// is touched when one is not.
async fn export_with_streamed_songs(
    app: &AppHandle,
    state: &AppState,
    mount: &Path,
    selection: db::ExportSelection,
    tag_order: &smart_tree::TagOrder,
    cache: Option<&stream_cache::StreamCache>,
) -> Result<usb_export::Report, Error> {
    let (sources, playlists, camelot) =
        usb_inputs(state, cache, StreamedForUsb::Cached, &selection, tag_order)?;
    let virtual_dj_computer = virtual_dj_computer(state)?;
    let (app, mount) = (app.clone(), mount.to_path_buf());
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let drive = usb::list()
            .into_iter()
            .find(|d| d.mount == mount)
            .ok_or_else(|| format!("{} is not a connected USB drive", mount.display()))?;
        if !drive.writable {
            return Err(format!("{} is read-only.", drive.name));
        }
        let now = unix_now();
        let today = usb_export::date(now);
        let secs = now.rem_euclid(86_400);
        let stamp = format!(
            "{today}-{:02}{:02}{:02}",
            secs / 3600,
            secs / 60 % 60,
            secs % 60
        );
        let opts = usb_export::Options {
            today: &today,
            stamp: &stamp,
            free_bytes: drive.free_bytes,
            store: Some(&state.db),
            camelot,
            mode: selection.usb_mode,
            outputs: selection.usb_outputs,
            folder_file_names: &selection.usb_folder_file_names,
            virtual_dj_computer,
        };
        let exported = usb_export::export(&mount, &sources, &playlists, &opts, |p| {
            let _ = app.emit("usb-export-progress", p);
        });
        // Also after a failure, which can leave some of it written.
        state.usb_libraries.forget(&mount);
        usb::free_space_changed();
        let report = exported?;
        remember_usb_selection(&state, &drive.id, selection)?;
        Ok(report)
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?
    .map_err(Error::Msg)
}

/// Renames, deletes, creates or moves a playlist on a USB drive, or takes songs out of one.
/// Returns the drive's library as it is now.
#[tauri::command]
async fn usb_edit_playlists(
    state: State<'_, AppState>,
    mount: PathBuf,
    edit: usb_edit::Edit,
) -> Result<usb_edit::Outcome, Error> {
    if state.usb_exporting.load(Ordering::SeqCst) {
        return Err(Error::Msg(
            "Songs are being exported to a USB drive. Try again when that finishes.".into(),
        ));
    }
    let drive = mount.clone();
    let edited = tauri::async_runtime::spawn_blocking(move || {
        usb::check_mount(&mount)?;
        let today = usb_export::date(unix_now());
        let stamp = format!("{today}-edits");
        let edited = usb_edit::edit(&mount, edit, &stamp, &today);
        usb::free_space_changed();
        edited
    })
    .await;
    state.usb_libraries.forget(&drive);
    edited
        .map_err(|e| Error::Msg(e.to_string()))?
        .map_err(Error::Msg)
}

/// An error while songs are being exported: a drive let go of mid-export is left half-written.
fn check_no_usb_export(usb_exporting: &AtomicBool) -> Result<(), Error> {
    if usb_exporting.load(Ordering::SeqCst) {
        return Err(Error::Msg(
            "Songs are being exported to a USB drive. Keep it connected until that finishes."
                .into(),
        ));
    }
    Ok(())
}

/// Unmounts a drive so it can be unplugged.
#[tauri::command]
async fn usb_eject(state: State<'_, AppState>, mount: PathBuf) -> Result<(), Error> {
    check_no_usb_export(&state.usb_exporting)?;
    tauri::async_runtime::spawn_blocking(move || {
        usb::check_mount(&mount)?;
        usb::eject(&mount)
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?
    .map_err(Error::Msg)
}

/// Opens a drive in Finder.
#[tauri::command]
async fn usb_reveal(mount: PathBuf) -> Result<(), Error> {
    tauri::async_runtime::spawn_blocking(move || {
        usb::check_mount(&mount)?;
        usb::reveal(&mount)
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?
    .map_err(Error::Msg)
}

/// The copies of earlier libraries dubpl8 kept on a drive.
#[tauri::command]
async fn usb_backups(mount: PathBuf) -> Result<usb::Backups, Error> {
    tauri::async_runtime::spawn_blocking(move || {
        usb::check_mount(&mount)?;
        Ok(usb::backups(&mount))
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?
    .map_err(Error::Msg)
}

/// Deletes all but the newest `keep` library backups on a drive; returns what is left.
#[tauri::command]
async fn usb_delete_backups(
    state: State<'_, AppState>,
    mount: PathBuf,
    keep: usize,
) -> Result<usb::Backups, Error> {
    if state.usb_exporting.load(Ordering::SeqCst) {
        return Err(Error::Msg(
            "Songs are being exported to a USB drive. Try again when that finishes.".into(),
        ));
    }
    tauri::async_runtime::spawn_blocking(move || {
        usb::check_mount(&mount)?;
        let left = usb::delete_backups(&mount, keep);
        usb::free_space_changed();
        left
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?
    .map_err(Error::Msg)
}

/// Starts a drive afresh: moves its rekordbox libraries, analysis files, artwork and the songs
/// exported to it into the drive's Trash. Player settings and other files stay.
#[tauri::command]
async fn usb_reset(state: State<'_, AppState>, mount: PathBuf) -> Result<usize, Error> {
    if state.usb_exporting.swap(true, Ordering::SeqCst) {
        return Err(Error::Msg(
            "Songs are being exported to a USB drive. Try again when that finishes.".into(),
        ));
    }
    let _guard = SyncGuard(&state.usb_exporting);
    tauri::async_runtime::spawn_blocking(move || {
        usb::check_mount(&mount)?;
        if !usb::list().iter().any(|d| d.mount == mount && d.writable) {
            return Err(format!("{} is read-only.", mount.display()));
        }
        let moved = usb_edit::reset(&mount);
        usb::free_space_changed();
        moved
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?
    .map_err(Error::Msg)
}

/// Whether songs are being copied onto a USB drive right now.
#[tauri::command]
fn is_exporting_to_usb(state: State<'_, AppState>) -> bool {
    state.usb_exporting.load(Ordering::SeqCst)
}

/// What the library shows for a track's analysis: its beat grid and detail waveform.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct TrackAnalysisView {
    grid_bpm: Option<f64>,
    first_beat: f64,
    bar_offset: u8,
    duration: f64,
    /// Columns per second of `detail`.
    rate: f64,
    /// Each whiteness << 5 | height, as on a CDJ.
    detail: Vec<u8>,
}

/// The kept beat grid and waveform of a track; `None` until it has been analysed.
#[tauri::command]
async fn track_analysis(
    state: State<'_, AppState>,
    track_id: i64,
) -> Result<Option<TrackAnalysisView>, Error> {
    let (fp, stored) = with_db!(state, |c| {
        db::audio_fp_of(c, track_id).map(|fp| {
            let stored = fp.as_deref().and_then(|fp| anlz::load(c, fp));
            (fp, stored)
        })
    })?;
    let stored = match (stored, fp) {
        (Some(s), _) => Some(s),
        // Analysed on another device: the waveform comes from the sharing destination.
        (None, Some(fp)) => {
            fetch_shared_waveform(&state, &fp).await;
            with_db!(state, |c| Ok::<_, Error>(anlz::load(c, &fp)))?
        }
        (None, None) => None,
    };
    Ok(stored.map(|s| TrackAnalysisView {
        grid_bpm: s.grid_bpm,
        first_beat: s.first_beat,
        bar_offset: s.bar_offset,
        duration: s.duration,
        rate: analysis::WAVEFORM_RATE,
        detail: s.detail,
    }))
}

/// Asks the sharing destination for the waveform of audio that has an analysis here but no
/// waveform (it was analysed on another device). Failing is fine: the song shows without one.
async fn fetch_shared_waveform(state: &AppState, audio_fp: &str) {
    let place = state.db.lock().ok().and_then(|c| {
        let waiting = c
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM analysis WHERE audio_fp = ?1 AND waveform IS NULL)",
                [audio_fp],
                |r| r.get::<_, bool>(0),
            )
            .unwrap_or(false);
        if !waiting {
            return None;
        }
        shared_place_of(&c).ok().flatten()
    });
    let fetched = match place {
        Some(SharedPlace::Target(target)) => {
            sync::fetch_waveform(&state.http, &target, &state.db, &state.wf_misses, audio_fp).await
        }
        Some(SharedPlace::Folder(root)) => {
            let store = libsync::folder::FolderStore::new(&root);
            libsync::waveforms::fetch(&state.db, &store, &state.wf_misses, audio_fp).await
        }
        None => return,
    };
    if let Err(e) = fetched {
        log::debug!("no waveform from the shared library: {e}");
    }
}

/// Replaces a track's kept beat grid, as edited in the grid editor, and makes its BPM match.
/// USB exports and the rekordbox file use the edited grid from then on.
#[tauri::command]
async fn set_beat_grid(
    state: State<'_, AppState>,
    track_id: i64,
    grid_bpm: Option<f64>,
    first_beat: f64,
    bar_offset: u8,
) -> Result<Option<TrackAnalysisView>, Error> {
    let Some(fp) = with_db!(state, |c| db::audio_fp_of(c, track_id))? else {
        return Err(Error::Msg(
            "This song has no audio to keep a grid for.".into(),
        ));
    };
    let stored = with_db!(state, |c| {
        let mut s = anlz::load(c, &fp).ok_or_else(|| {
            Error::Msg("Analyze the song first; there is no grid to edit yet.".into())
        })?;
        s.set_grid(grid_bpm, first_beat, bar_offset);
        anlz::save(c, &fp, &s)?;
        Ok::<_, Error>(s)
    })?;
    with_db!(state, |c| {
        if let Some(bpm) = stored.grid_bpm {
            db::set_tempo_key(c, track_id, Some(Some(bpm)), None)?;
        }
        db::mark_grid_edited(c, track_id)
    })?;
    Ok(Some(TrackAnalysisView {
        grid_bpm: stored.grid_bpm,
        first_beat: stored.first_beat,
        bar_offset: stored.bar_offset,
        duration: stored.duration,
        rate: analysis::WAVEFORM_RATE,
        detail: stored.detail,
    }))
}

/// The cues set in dubpl8 for a song; empty when there are none.
#[tauri::command]
fn track_cues(state: State<'_, AppState>, track_id: i64) -> Result<Vec<db::Cue>, Error> {
    with_db!(state, |c| {
        match db::audio_fp_of(c, track_id)? {
            Some(fp) => Ok(db::cues_of(c, &fp)?.unwrap_or_default()),
            None => Ok(Vec::new()),
        }
    })
}

/// Changes a song's cues and returns all of them. From then on they go into the rekordbox file
/// and onto USB drives, replacing the cues already there.
#[tauri::command]
fn edit_track_cues(
    state: State<'_, AppState>,
    track_id: i64,
    edits: Vec<libsync::cues::CueEdit>,
) -> Result<Vec<db::Cue>, Error> {
    with_db!(state, |c| {
        let fp = db::audio_fp_of(c, track_id)?.unwrap_or_default();
        libsync::cues::edit(c, &fp, &edits)?;
        Ok(db::cues_of(c, &fp)?.unwrap_or_default())
    })
}

/// The songs whose cues here were replaced by the shared library's, with both sets.
#[tauri::command(async)]
fn list_differing_cues(state: State<'_, AppState>) -> Result<Vec<libsync::cues::Differing>, Error> {
    with_db!(state, |c| libsync::cues::differing(c))
}

/// Settles songs of [`list_differing_cues`], by `audio_fp`.
#[tauri::command]
fn choose_cues(
    state: State<'_, AppState>,
    audio_fps: Vec<String>,
    keep: libsync::cues::Keep,
) -> Result<(), Error> {
    with_db!(state, |c| libsync::cues::choose(c, &audio_fps, keep))
}

/// Takes [`choose_cues`] back.
#[tauri::command]
fn unchoose_cues(
    state: State<'_, AppState>,
    songs: Vec<libsync::cues::Unchosen>,
) -> Result<(), Error> {
    with_db!(state, |c| libsync::cues::unchoose(c, &songs))
}

#[tauri::command]
fn service_flags(state: State<'_, AppState>) -> Result<Vec<(String, String)>, Error> {
    with_db!(state, |c| db::service_flags(c))
}

#[tauri::command]
fn set_service_enabled(state: State<'_, AppState>, id: String, enabled: bool) -> Result<(), Error> {
    with_db!(state, |c| db::set_service_enabled(c, &id, enabled))
}

#[tauri::command]
fn activity_history(
    state: State<'_, AppState>,
    source: String,
    limit: i64,
) -> Result<Vec<db::Activity>, Error> {
    with_db!(state, |c| db::activity_history(c, &source, limit))
}

#[tauri::command]
fn dismiss_activity(state: State<'_, AppState>, ids: Vec<i64>) -> Result<(), Error> {
    with_db!(state, |c| db::dismiss_activity(c, &ids))
}

fn unix_now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_secs()).unwrap_or(0))
}

/// A song this device has the file of, as its row says.
struct ListedSong {
    track_id: i64,
    rel: Vec<String>,
    local: PathBuf,
    identity: Option<String>,
}

/// The library's songs with a file here, for [`songs_with_files`] to look at once the database is
/// free again.
fn listed_songs(conn: &Connection) -> Result<Vec<ListedSong>, Error> {
    let Some(root) = root_setting(conn)? else {
        return Err(Error::Msg(
            "library folder unknown: click Scan folder in Library once, then sync".to_owned(),
        ));
    };
    let root = Path::new(&root);
    Ok(db::all_track_rows(conn)?
        .into_iter()
        .filter(|t| t.missing_since.is_none() && t.file_state == db::FileState::Here)
        .filter_map(|t| {
            Some(ListedSong {
                track_id: t.id,
                rel: rel_path(root, &t.path)?,
                local: PathBuf::from(t.path),
                identity: sync::library_identity(t.audio_fp, t.fingerprint),
            })
        })
        .collect())
}

/// The songs whose file is there, with its size and time as they are now. Asks the disk about
/// every song, so never call it while holding the database: on a slow disk everything else waits.
///
/// A song can change between its row and its file being read, as it always could outside the
/// app; a plan made from both is checked against the library again before it is carried out.
fn songs_with_files(listed: Vec<ListedSong>) -> Vec<sync::Item> {
    let mut items: Vec<sync::Item> = listed
        .into_iter()
        .filter_map(|song| {
            // Files deleted since the last scan are skipped rather than reported as failures.
            let meta = std::fs::metadata(&song.local).ok()?;
            Some(sync::Item {
                track_id: song.track_id,
                rel: song.rel,
                local: song.local,
                size: meta.len(),
                identity: song.identity,
                modified: sync::modified_secs(&meta),
            })
        })
        .collect();
    items.sort_by(|a, b| a.rel.cmp(&b.rel));
    items
}

/// The identities of the songs this device streams ([`sync::library_identity`]).
fn collect_streamed(conn: &Connection) -> Result<HashSet<String>, Error> {
    Ok(db::all_track_rows(conn)?
        .into_iter()
        .filter(|t| t.file_state == db::FileState::Streamed)
        .filter_map(|t| sync::library_identity(t.audio_fp, t.fingerprint))
        .collect())
}

/// Every library path (present or missing) that maps onto a destination, for recognising which
/// destination files belong to tracks that are only missing for now.
fn collect_known(conn: &Connection) -> Result<HashMap<Vec<String>, sync::Known>, Error> {
    let Some(root) = root_setting(conn)? else {
        return Ok(HashMap::new());
    };
    let root = Path::new(&root);
    let cutoff = unix_now() - GRACE_SECS;
    Ok(db::all_track_rows(conn)?
        .into_iter()
        .filter_map(|t| {
            let known = sync::Known {
                track_id: t.id,
                missing: t.missing_since.is_some(),
                in_grace: t.missing_since.is_some_and(|m| m > cutoff),
                streamed: t.file_state == db::FileState::Streamed,
            };
            Some((rel_path(root, &t.path)?, known))
        })
        .collect())
}

/// Clears the "sync running" flag even if the sync future is dropped or errors.
struct SyncGuard<'a>(&'a AtomicBool);

impl Drop for SyncGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// A running sync job: the "sync running" flag, and the destinations to itself once a background
/// read in progress has finished.
struct SyncClaim<'a> {
    _flag: SyncGuard<'a>,
    _io: tokio::sync::MutexGuard<'a, ()>,
    _libsync: tokio::sync::MutexGuard<'a, ()>,
}

impl<'a> SyncClaim<'a> {
    /// For whoever has just set the "sync running" flag.
    async fn of_flag(state: &'a AppState) -> Self {
        Self {
            _flag: SyncGuard(&state.syncing),
            _io: state.destination_io.lock().await,
            _libsync: state.libsync_io.lock().await,
        }
    }
}

/// Fails while a whole restore has the library, which can take hours: what waits for the same
/// locks would wait as long.
fn not_while_restoring(state: &AppState) -> Result<(), Error> {
    if state.restore.is_active() {
        return Err(backup::restore::refusal());
    }
    Ok(())
}

async fn claim_sync(state: &AppState) -> Result<SyncClaim<'_>, Error> {
    not_while_restoring(state)?;
    if state.syncing.swap(true, Ordering::SeqCst) {
        return Err(Error::Msg("a sync is already running".to_owned()));
    }
    Ok(SyncClaim::of_flag(state).await)
}

/// Whether the destinations belong to a sync the user started or to a whole restore: every
/// background job that reads or writes them waits.
fn destinations_taken(state: &AppState) -> bool {
    state.syncing.load(Ordering::SeqCst) || state.restore.is_active()
}

/// [`claim_sync`] for a whole restore, once the sync that runs, if any, has ended. Meanwhile
/// every other claim is refused (`restore::Session::is_active`).
async fn claim_for_restore(state: &AppState) -> SyncClaim<'_> {
    while state.syncing.swap(true, Ordering::SeqCst) {
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    }
    SyncClaim::of_flag(state).await
}

/// This device, as a destination lock names it to other devices.
fn lock_owner(state: &AppState) -> Result<sync::lock::Owner, Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    Ok(sync::lock::Owner {
        device: sync::lock::DeviceId(libsync::write::device_id(&conn)?),
        name: libsync::membership::device_name(&conn)?,
    })
}

/// Queues destinations for a background read; `urgent` ones are read next.
fn queue_scans(app: &AppHandle, ids: &[i64], urgent: bool, depth: ReadDepth) -> Result<(), Error> {
    if device::this().streams_everything() {
        // No library folder to compare a destination with.
        return Ok(());
    }
    let state = app.state::<AppState>();
    state
        .scans
        .lock()
        .map_err(|_| Error::Lock)?
        .enqueue(ids, urgent, depth);
    state.scan_wake.notify_one();
    let _ = app.emit("sync-scan", ());
    Ok(())
}

fn queue_all_scans(app: &AppHandle, depth: ReadDepth) -> Result<(), Error> {
    let state = app.state::<AppState>();
    let ids: Vec<i64> = with_db!(state, |c| db::list_targets(c))?
        .iter()
        // A Backup copies on its own, one way (`backup.rs`), and one without a role waits for the
        // user to choose: neither has a review to read.
        .filter(|t| t.role == Some(db::TargetRole::RemoteLibrary))
        .map(|t| t.id)
        .collect();
    queue_scans(app, &ids, false, depth)
}

/// Reads the destinations in the background, one at a time: every destination in full at launch,
/// a quick check of each every [`sync_scans::RESCAN_INTERVAL`] and after the library changed,
/// and any queued by [`queue_scans`]. Waits while a sync runs, so a review is never compared with
/// a destination halfway through a change; a sync that starts during a read stops it.
async fn scan_worker(app: AppHandle) {
    let state = app.state::<AppState>();
    if let Err(e) = queue_all_scans(&app, ReadDepth::Full) {
        log::warn!("could not queue destination reads: {e}");
    }
    let mut last_round = std::time::Instant::now();
    let mut runs = sync::auto_files::Runs::default();
    // A destination was read since the songs last synced on their own.
    let mut read_since = false;
    loop {
        let settled = library_settled(&state);
        if settled || last_round.elapsed() >= sync_scans::RESCAN_INTERVAL {
            last_round = std::time::Instant::now();
            if let Err(e) = queue_all_scans(&app, ReadDepth::Quick) {
                log::warn!("could not queue destination reads: {e}");
            }
        }
        if runs.time_to_look(std::time::Instant::now())
            && let Err(e) = read_remote_library(&app)
        {
            log::warn!("could not queue a read of the Remote Library: {e}");
        }
        if destinations_taken(&state) {
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            continue;
        }
        let next = state.scans.lock().ok().and_then(|mut s| s.start_next());
        let Some((id, depth)) = next else {
            if std::mem::take(&mut read_since) {
                if let Err(e) = sync_songs(&app, &state, &mut runs).await {
                    log::warn!("songs could not be synced: {e}");
                }
            } else {
                let wake = next_wake(&state, last_round, runs.look_again());
                let _ = tokio::time::timeout(wake, state.scan_wake.notified()).await;
            }
            continue;
        };
        read_since = true;
        let _ = app.emit("sync-scan", ());
        let read = tokio::select! {
            read = async {
                let _io = state.destination_io.lock().await;
                scan_target(&app, &state, id, depth).await
            } => Some(read),
            () = sync_started(&state) => None,
        };
        let Some(read) = read else {
            // Stopped for a sync: read again once it is done.
            if let Ok(mut store) = state.scans.lock() {
                store.abandon();
                store.enqueue(&[id], true, depth);
            }
            let _ = app.emit("sync-scan", ());
            continue;
        };
        keep_read(&state, id, read);
        let _ = app.emit("sync-scan", ());
    }
}

/// Keeps what a read of destination `id` came to, for the reviews and for the songs that sync on
/// their own.
fn keep_read(state: &AppState, id: i64, read: Result<DestinationRead, Error>) {
    let Ok(mut store) = state.scans.lock() else {
        return;
    };
    match read {
        Ok(DestinationRead::Read(read)) => {
            let FreshRead {
                scan,
                stored,
                stamp,
            } = *read;
            store.finish(scan, stored, stamp, unix_now());
        }
        Ok(DestinationRead::Unchanged) => {}
        Ok(DestinationRead::Gone) => store.abandon(),
        Err(e) => {
            log::warn!("reading destination {id} failed: {e}");
            store.abandon();
        }
    }
}

/// Syncs the songs of the Remote Library as far as nothing is left to decide
/// (`sync::auto_files`).
async fn sync_songs(
    app: &AppHandle,
    state: &AppState,
    runs: &mut sync::auto_files::Runs,
) -> Result<(), Error> {
    use sync::auto_files::LibraryFirst;
    let Some(target) = with_db!(state, |c| library_destination(c))? else {
        return Ok(());
    };
    let id = target.id;
    let library_first = async || {
        let Some(_slot) = library_sync_slot(state) else {
            return LibraryFirst::Busy;
        };
        let outcome = sync_shared_target(app, state, target).await;
        remember_library_sync(app, state, LastLibrarySync::of_outcome(&outcome));
        LibraryFirst::after(&outcome)
    };
    if sync::auto_files::pass(app, state, runs, id, library_first).await? {
        tauri::async_runtime::spawn(jellyfin_after_sync(app.clone(), vec![id]));
    }
    Ok(())
}

/// Has the Remote Library looked at now, and its songs synced, when this device is in one.
fn read_remote_library(app: &AppHandle) -> Result<(), Error> {
    let state = app.state::<AppState>();
    let target = with_db!(state, |c| library_destination(c))?;
    match target {
        Some(target) => queue_scans(app, &[target.id], true, ReadDepth::Quick),
        None => Ok(()),
    }
}

/// Whether the library changed since the destinations were last checked against it.
fn library_settling(state: &AppState) -> bool {
    state
        .library_changed
        .lock()
        .is_ok_and(|changed| changed.is_some())
}

/// Whether the library changed and has been still for [`sync_scans::LIBRARY_SETTLE`]; clears the
/// change when it has.
fn library_settled(state: &AppState) -> bool {
    let Ok(mut changed) = state.library_changed.lock() else {
        return false;
    };
    let settled = changed.is_some_and(|at| at.elapsed() >= sync_scans::LIBRARY_SETTLE);
    if settled {
        *changed = None;
    }
    settled
}

/// How long the background reader can sleep: until the next round, until a library change
/// has settled, or until `look_again`.
fn next_wake(
    state: &AppState,
    last_round: std::time::Instant,
    look_again: Option<std::time::Instant>,
) -> std::time::Duration {
    let round = sync_scans::RESCAN_INTERVAL.saturating_sub(last_round.elapsed());
    let settle = state
        .library_changed
        .lock()
        .ok()
        .and_then(|c| *c)
        .map(|at| sync_scans::LIBRARY_SETTLE.saturating_sub(at.elapsed()));
    let look = look_again.map(|at| at.saturating_duration_since(std::time::Instant::now()));
    [settle, look]
        .into_iter()
        .flatten()
        .fold(round, std::cmp::min)
}

/// Resolves once a sync has started, so a background read gives way to it.
async fn sync_started(state: &AppState) {
    while !destinations_taken(state) {
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    }
}

/// What a read of one destination compares it with: the database in one go, then the files.
struct ScanInputs {
    root: PathBuf,
    items: Vec<sync::Item>,
    known: HashMap<Vec<String>, sync::Known>,
    /// Identities of the songs this device streams.
    streamed: HashSet<String>,
    synced_at: HashMap<i64, i64>,
    cached: HashMap<(String, u64), String>,
    bases: HashMap<i64, db::Base>,
    signatures: sync::SignatureCache,
    library: sync_scans::KnownLibrary,
    /// `(path, size)` of every track on disk.
    present: Vec<(String, i64)>,
}

impl ScanInputs {
    /// What a [`sync_scans::ReadStamp`] holds of the library, with `bases` as they are now.
    fn library_hash(&self, bases: &HashMap<i64, db::Base>) -> sync_scans::LibraryHash {
        sync_scans::LibraryHash::of(
            &sync_scans::LibraryDigest::of(&self.items, &self.known),
            &self.synced_at,
            bases,
            &self.present,
        )
    }
}

/// Takes the database to give it back before the files are looked at.
fn scan_inputs(conn: MutexGuard<'_, Connection>, target_id: i64) -> Result<ScanInputs, Error> {
    let root = root_setting(&conn)?.ok_or_else(|| {
        Error::Msg(
            "library folder unknown: click Scan folder in Library once, then sync".to_owned(),
        )
    })?;
    let listed = listed_songs(&conn)?;
    let known = collect_known(&conn)?;
    let streamed = collect_streamed(&conn)?;
    let synced_at = db::synced_times(&conn, target_id)?;
    let bases = db::synced_bases(&conn, target_id)?;
    let present = db::present_sizes(&conn)?;
    let cached = db::remote_prints(&conn, target_id)?;
    let signatures = db::remote_signatures(&conn, target_id)?;
    drop(conn);
    let items = songs_with_files(listed);
    // An empty library would propose deleting everything on the destination.
    if items.is_empty() {
        return Err(Error::Msg(
            "no tracks under the library folder to sync".to_owned(),
        ));
    }
    Ok(ScanInputs {
        root: PathBuf::from(root),
        items,
        known,
        streamed,
        synced_at,
        cached,
        bases,
        signatures,
        library: sync_scans::KnownLibrary::of(&present),
        present,
    })
}

/// What a background read of one destination came to.
enum DestinationRead {
    /// The destination was removed.
    Gone,
    /// A quick read found nothing changed; the latest read stands.
    Unchanged,
    Read(Box<FreshRead>),
}

/// A new read to store, with what it compared when a quick read can keep it.
struct FreshRead {
    scan: sync_scans::TargetScan,
    stored: sync_scans::StoredPlan,
    stamp: Option<sync_scans::ReadStamp>,
}

impl FreshRead {
    /// A read that could not start, e.g. the library folder is unknown.
    fn failed(target: &SyncTarget, plan_id: sync_scans::PlanId, now: i64, reason: String) -> Self {
        let plan = sync::TargetPlan::failed(target, reason.clone());
        Self {
            scan: sync_scans::TargetScan {
                target_id: target.id,
                plan_id: plan_id.clone(),
                scanned_at: now,
                plan: plan.clone(),
                pull: sync_scans::PullScan::failed(reason),
            },
            stored: sync_scans::StoredPlan {
                id: plan_id,
                target_id: target.id,
                scanned_at: now,
                library: sync_scans::LibraryDigest::of(&[], &HashMap::new()),
                plan,
            },
            stamp: None,
        }
    }
}

/// Reads one destination: what a push would do and what the library lacks. Changes nothing on
/// the destination; remembers fingerprints and bases it learned. A quick read stops after listing
/// the destination when nothing changed since the latest read.
async fn scan_target(
    app: &impl events::Events,
    state: &AppState,
    target_id: i64,
    depth: ReadDepth,
) -> Result<DestinationRead, Error> {
    let (target, inputs) = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        let Some(target) = db::get_targets(&conn, Some(&[target_id]))?
            .into_iter()
            .find(|target| target.undecided().is_none())
        else {
            return Ok(DestinationRead::Gone);
        };
        (target, scan_inputs(conn, target_id))
    };
    let now = unix_now();
    let plan_id = state
        .scans
        .lock()
        .map_err(|_| Error::Lock)?
        .new_plan_id(now);
    let inputs = match inputs {
        Ok(inputs) => inputs,
        Err(e) => {
            let read = FreshRead::failed(&target, plan_id, now, e.to_string());
            return Ok(DestinationRead::Read(Box::new(read)));
        }
    };
    let listing = sync::list_remote(&state.scan_http, &target).await;
    let stamp_with = |bases: &HashMap<i64, db::Base>| {
        listing
            .as_deref()
            .ok()
            .and_then(|remote| sync_scans::ReadStamp::of(remote, inputs.library_hash(bases)))
    };
    if let (ReadDepth::Quick, Some(stamp)) = (depth, stamp_with(&inputs.bases)) {
        let confirmed =
            state
                .scans
                .lock()
                .map_err(|_| Error::Lock)?
                .confirm(target_id, stamp, unix_now());
        if confirmed {
            return Ok(DestinationRead::Unchanged);
        }
    }
    let pull = match &listing {
        Ok(remote) => sync_scans::PullScan {
            total: remote.len(),
            missing: sync_scans::missing_files(remote, &inputs.root, &inputs.library),
            error: None,
        },
        Err(e) => sync_scans::PullScan::failed(e.to_string()),
    };
    let mut next_id = state.next_action_id.load(Ordering::SeqCst);
    let mut plan = sync::plan_target(
        app,
        &state.scan_http,
        &target,
        &sync::Inputs {
            items: &inputs.items,
            known: &inputs.known,
            synced_at: &inputs.synced_at,
            cached: &inputs.cached,
            bases: &inputs.bases,
            signatures: &inputs.signatures,
            streamed: &inputs.streamed,
        },
        listing.as_deref(),
        &mut next_id,
    )
    .await;
    state.next_action_id.store(next_id, Ordering::SeqCst);
    // Same audio in another folder is already in the library, whatever the name or path.
    let mut pull = pull;
    pull.missing
        .retain(|m| !plan.in_library.contains(&m.file.rel));
    let bases = remember_read(state, target.id, &mut plan, listing.is_ok()).await?;
    // New bases change no plan (their files match), so the stamp counts them as already there.
    let stamp = stamp_with(bases.as_ref().unwrap_or(&inputs.bases));
    let scan = sync_scans::TargetScan {
        target_id,
        plan_id: plan_id.clone(),
        scanned_at: now,
        plan: plan.clone(),
        pull,
    };
    let stored = sync_scans::StoredPlan {
        id: plan_id,
        target_id,
        scanned_at: now,
        library: sync_scans::LibraryDigest::of(&inputs.items, &inputs.known),
        plan,
    };
    // A read that failed part way is tried in full again rather than kept by a quick read.
    let stamp = stamp.filter(|_| scan.plan.error.is_none() && scan.pull.error.is_none());
    Ok(DestinationRead::Read(Box::new(FreshRead {
        scan,
        stored,
        stamp,
    })))
}

/// Stores what a read learned about a destination: fingerprints, signatures (when it could be
/// listed) and bases for files found identical, so the next review knows who edits what. Returns
/// the destination's bases when new ones were stored.
async fn remember_read(
    state: &AppState,
    target_id: i64,
    plan: &mut sync::TargetPlan,
    listed: bool,
) -> Result<Option<HashMap<i64, db::Base>>, Error> {
    {
        let mut conn = state.db.lock().map_err(|_| Error::Lock)?;
        if !plan.fresh_prints.is_empty() {
            db::store_remote_prints(&mut conn, target_id, &plan.fresh_prints)?;
        }
        if listed {
            db::replace_remote_signatures(&mut conn, target_id, &plan.signatures)?;
        }
    }
    let seeds = sync::seed_bases(std::mem::take(&mut plan.seeds)).await;
    if seeds.is_empty() {
        return Ok(None);
    }
    let mut conn = state.db.lock().map_err(|_| Error::Lock)?;
    db::store_bases(&mut conn, target_id, &seeds)?;
    Ok(Some(db::synced_bases(&conn, target_id)?))
}

/// What the background reads found for each destination, and which are queued or being read.
#[tauri::command]
fn sync_scans(state: State<'_, AppState>) -> Result<sync_scans::ScanStatus, Error> {
    let (ignores, said) = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        (libsync::settings::ignores(&conn)?, shared_songs(&conn)?)
    };
    let home = said.as_ref().map(|(id, said)| (*id, said));
    Ok(state
        .scans
        .lock()
        .map_err(|_| Error::Lock)?
        .status(&ignores, home))
}

/// The Remote Library this device is in, and what the shared library says about its songs.
fn shared_songs(
    conn: &Connection,
) -> Result<Option<(sync_scans::TargetId, sync::auto_files::SharedSongs)>, Error> {
    let Some(target) = library_destination(conn)? else {
        return Ok(None);
    };
    let said = sync::auto_files::SharedSongs::load(conn, target.id)?;
    Ok(Some((target.id, said)))
}

/// The latest read of one destination in full, if it has been read yet, without the files the
/// user ignored there. On the Remote Library every file says what becomes of it on its own.
#[tauri::command]
fn sync_scan(
    state: State<'_, AppState>,
    target_id: i64,
) -> Result<Option<sync_ignore::ShownScan>, Error> {
    let (list, said) = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        let list = libsync::settings::ignores(&conn)?.remove(&target_id);
        (list.unwrap_or_default(), shared_songs(&conn)?)
    };
    let mut shown = state
        .scans
        .lock()
        .map_err(|_| Error::Lock)?
        .latest(target_id)
        .map(|scan| sync_ignore::shown(scan, &list));
    if let (Some(shown), Some((home, said))) = (&mut shown, said)
        && home == target_id
    {
        sync::auto_files::mark(&mut shown.scan, &said, &list);
    }
    Ok(shown)
}

/// Leaves destination-only files or folders out of a destination's review from now on.
#[tauri::command]
fn sync_ignore(
    app: AppHandle,
    state: State<'_, AppState>,
    target_id: i64,
    rules: Vec<sync_ignore::IgnoreRule>,
) -> Result<(), Error> {
    with_db!(state, |c| libsync::settings::ignore(
        c,
        target_id,
        &rules,
        true,
        unix_now()
    ))?;
    let _ = app.emit("sync-scan", ());
    Ok(())
}

/// Shows ignored files or folders in a destination's review again.
#[tauri::command]
fn sync_unignore(
    app: AppHandle,
    state: State<'_, AppState>,
    target_id: i64,
    rules: Vec<sync_ignore::IgnoreRule>,
) -> Result<(), Error> {
    with_db!(state, |c| libsync::settings::ignore(
        c,
        target_id,
        &rules,
        false,
        unix_now()
    ))?;
    let _ = app.emit("sync-scan", ());
    Ok(())
}

/// Reads the given destinations again, before any other waiting.
#[tauri::command]
fn sync_rescan(
    app: AppHandle,
    state: State<'_, AppState>,
    target_ids: Vec<i64>,
) -> Result<(), Error> {
    let targets = with_db!(state, |c| db::get_targets(c, Some(&target_ids)))?;
    if let Some(asks) = targets.iter().find_map(SyncTarget::undecided) {
        return Err(Error::Msg(asks));
    }
    queue_scans(&app, &target_ids, true, ReadDepth::Full)
}

/// Executes the actions the user confirmed from the reviewed plans (see [`scan_target`]). Each
/// plan is used once, and refused when it is older than [`sync_scans::MAX_PLAN_AGE_SECS`] or the
/// library tracks it was compared with have changed. Anything that would be overwritten or
/// deleted is copied to the app's backup folder first.
#[tauri::command]
async fn sync_apply(
    app: AppHandle,
    state: State<'_, AppState>,
    plan_ids: Vec<sync_scans::PlanId>,
    action_ids: Vec<u32>,
    resolutions: Option<HashMap<u32, sync::Resolution>>,
) -> Result<Vec<sync::ApplySummary>, Error> {
    let plans = state
        .scans
        .lock()
        .map_err(|_| Error::Lock)?
        .take(&plan_ids, unix_now())?;
    let claim = claim_sync(&state).await;
    // Taking the plans dropped these destinations' reads. Queued once this sync holds the
    // destinations, they are read again after it, whatever its outcome.
    let ids: Vec<i64> = plans.iter().map(|p| p.target_id).collect();
    queue_scans(&app, &ids, true, ReadDepth::Full)?;
    let _claim = claim?;
    let (listed, known) = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        (listed_songs(&conn)?, collect_known(&conn)?)
    };
    let library = sync_scans::LibraryDigest::of(&songs_with_files(listed), &known);
    if plans.iter().any(|p| !p.library.still_matches(&library)) {
        return Err(Error::Msg(sync_scans::OUT_OF_DATE.to_owned()));
    }
    let selected: HashSet<u32> = action_ids.into_iter().collect();
    let review = Confirmed {
        selected: &selected,
        resolutions: &resolutions.unwrap_or_default(),
    };
    let run = sync::Run::Person;
    let summaries = apply_plans(&app, &state, &plans, &review, run, unix_now()).await?;
    let synced: Vec<i64> = summaries.iter().map(|s| s.target_id).collect();
    tauri::async_runtime::spawn(jellyfin_after_sync(app.clone(), synced));
    Ok(summaries)
}

/// The actions to carry out, and how the user settled merges and conflicts.
struct Confirmed<'a> {
    selected: &'a HashSet<u32>,
    resolutions: &'a HashMap<u32, sync::Resolution>,
}

/// How often the songs syncing on their own save a copy of the database first. They run many
/// times a day and what they change in it is which files match, so one copy a day is enough; one
/// before each run would push out the copies taken before something larger.
const DATABASE_COPY_EVERY: std::time::Duration = std::time::Duration::from_secs(24 * 60 * 60);

/// Why a destination is not synced from a review: only the Remote Library is.
fn why_no_review(target: &SyncTarget) -> Option<String> {
    if target.is_backup() {
        Some("A Backup copies on its own, one way: it is not synced from a review.".to_owned())
    } else {
        target.undecided()
    }
}

/// The lock to write files to `target`, whose library this version must know. `None` when a sync
/// the user started goes first.
async fn lock_for_plan(
    state: &AppState,
    target: &db::SyncTarget,
    owner: &sync::lock::Owner,
    run: sync::Run<'_>,
) -> Option<Result<sync::lock::Held, Error>> {
    let lock = sync::lock::acquire(&state.scan_http, target, owner);
    let lock = match run {
        sync::Run::Person => lock.await,
        // It waits for other devices, but not while the user waits for it.
        sync::Run::App { .. } => tokio::select! {
            lock = lock => lock,
            () = sync_started(state) => return None,
        },
    };
    Some(match lock {
        Ok(held) => sync::unless_newer(held, &state.scan_http, target).await,
        Err(e) => Err(e),
    })
}

/// Carries out the `confirmed` actions of `plans`, for a sync the user started and for the songs
/// that sync on their own (`run`). Runs with one `batch` show as one sync in the history.
async fn apply_plans(
    app: &impl events::Events,
    state: &AppState,
    plans: &[sync_scans::StoredPlan],
    confirmed: &Confirmed<'_>,
    run: sync::Run<'_>,
    batch: UnixSeconds,
) -> Result<Vec<sync::ApplySummary>, Error> {
    let Confirmed {
        selected,
        resolutions,
    } = *confirmed;

    let root = library_root(state)?;
    let ids: Vec<i64> = plans.iter().map(|p| p.target_id).collect();
    let targets = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        // Safety net for the library records, taken before anything on a destination changes.
        let copies = state.data_dir.join("backups");
        let has_one_today = match run {
            sync::Run::Person => false,
            sync::Run::App { .. } => db::backed_up_within(&copies, DATABASE_COPY_EVERY),
        };
        if !has_one_today {
            db::backup(&conn, &copies, unix_now(), BACKUPS_KEEP)?;
        }
        db::get_targets(&conn, Some(&ids))?
    };
    let owner = lock_owner(state)?;
    let backups = state.data_dir.join("sync-backups");
    let backup_dir = backups.join(format!("{batch:012}"));
    let mut summaries = Vec::new();
    for tp in plans.iter().map(|p| &p.plan) {
        let Some(target) = targets.iter().find(|t| t.id == tp.target_id) else {
            continue;
        };
        if tp.error.is_some() || !tp.actions.iter().any(|a| selected.contains(&a.id)) {
            continue;
        }
        if let Some(why) = why_no_review(target) {
            summaries.push(sync::ApplySummary::refused(target.id, tp.name.clone(), why));
            continue;
        }
        let started_at = unix_now();
        let review = sync::Review {
            selected,
            resolutions,
            backup_dir: &backup_dir,
            root: &root,
            run,
        };
        let Some(lock) = lock_for_plan(state, target, &owner, run).await else {
            return Ok(summaries);
        };
        let held = match lock {
            Ok(held) => held,
            Err(e) => {
                summaries.push(sync::ApplySummary::refused(
                    target.id,
                    tp.name.clone(),
                    e.to_string(),
                ));
                continue;
            }
        };
        // On the heap: every sync in the app holds this one's state.
        let applied = Box::pin(sync::apply_target(
            app,
            state.clients(),
            target,
            tp,
            &review,
        ))
        .await;
        held.release().await;
        let s = &applied.summary;
        let record = db::RunRecord {
            target_id: target.id,
            started_at,
            finished_at: unix_now(),
            uploaded: s.uploaded + s.moved + s.merged,
            skipped: tp.in_sync,
            failed: s.failed_total,
            deleted: s.deleted,
            first_error: s.failed.first().cloned(),
            errors: s.failed.clone(),
            batch,
            files: applied.files.clone(),
        };
        let mut conn = state.db.lock().map_err(|_| Error::Lock)?;
        db::record_run(&mut conn, &record, &applied.present, &applied.removed)?;
        state.songs_unread.store(true, Ordering::SeqCst);
        // Destination files are now matched by content, so old-location bookkeeping is moot.
        let old_places = db::stale_for(&conn, target.id)?;
        db::clear_stale(&conn, target.id, &old_places)?;
        drop(conn);
        summaries.push(applied.summary);
    }

    // Library files rewritten by an update or merge: read them again.
    if summaries.iter().any(|s| s.updated + s.merged > 0) {
        scan_and_store(state, root, ScanDepth::Changed).await?;
    }
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    purge_expired(&conn, &state.data_dir.join("backups"), unix_now())?;
    if libsync::skew::old_things_may_go(&conn, unix_now() * 1000)? {
        sync::prune_backups(&backups, unix_now(), SYNC_BACKUP_KEEP_SECS);
    }
    Ok(summaries)
}

/// Clashes waiting for the user: two items with one name.
#[tauri::command]
fn list_clashes(state: State<'_, AppState>) -> Result<Vec<libsync::clashes::Clash>, Error> {
    with_db!(state, |c| libsync::clashes::list(c))
}

/// Shared items deleted in the last 90 days, newest first.
#[tauri::command]
fn list_recently_deleted(
    state: State<'_, AppState>,
) -> Result<Vec<libsync::recent::Deleted>, Error> {
    with_db!(state, |c| libsync::recent::list(
        c,
        libsync::clock::now_ms()
    ))
}

/// Takes a deleted item back with its old uid and its songs.
#[tauri::command]
fn restore_deleted(state: State<'_, AppState>, kind: String, uid: String) -> Result<(), Error> {
    with_db!(state, |c| libsync::recent::restore(
        c,
        &kind,
        &uid,
        libsync::clock::now_ms()
    ))
}

/// What combining the two sides of a clash would share and remove.
#[tauri::command]
fn clash_combine_preview(
    state: State<'_, AppState>,
    id: i64,
) -> Result<libsync::clashes::CombinePreview, Error> {
    with_db!(state, |c| libsync::clashes::combine_preview(c, id))
}

/// Settles a clash: combine the two, or rename one side (`new_name`).
#[tauri::command]
fn resolve_clash(
    state: State<'_, AppState>,
    id: i64,
    choice: libsync::clashes::Choice,
    new_name: Option<String>,
) -> Result<(), Error> {
    with_db!(state, |c| libsync::clashes::resolve(
        c,
        id,
        choice,
        new_name.as_deref()
    ))
}

/// What sharing a local tag, playlist or smart playlist would send.
#[tauri::command]
fn share_preview(
    state: State<'_, AppState>,
    kind: String,
    id: i64,
) -> Result<libsync::share::SharePreview, Error> {
    with_db!(state, |c| libsync::share::share_preview(c, &kind, id))
}

/// Makes a local item shared. `tags` says what to do with each local tag a smart playlist uses.
#[tauri::command]
fn share_item(
    state: State<'_, AppState>,
    kind: String,
    id: i64,
    tags: std::collections::BTreeMap<String, libsync::share::TagChoice>,
) -> Result<(), Error> {
    with_db!(state, |c| libsync::share::share(c, &kind, id, &tags))
}

/// Which shared smart playlists would lose a rule if the tag became private.
#[tauri::command]
fn private_preview(
    state: State<'_, AppState>,
    kind: String,
    id: i64,
) -> Result<libsync::share::PrivatePreview, Error> {
    with_db!(state, |c| libsync::share::private_preview(c, &kind, id))
}

/// Makes a shared item private: others lose it, this device keeps a local copy.
#[tauri::command]
fn make_private(
    state: State<'_, AppState>,
    kind: String,
    id: i64,
    remove_rules: bool,
) -> Result<(), Error> {
    with_db!(state, |c| libsync::share::make_private(
        c,
        &kind,
        id,
        remove_rules
    ))
}

/// Hides an item on this device only, or shows it again.
#[tauri::command]
fn set_item_hidden(
    state: State<'_, AppState>,
    kind: String,
    id: i64,
    hidden: bool,
) -> Result<(), Error> {
    with_db!(state, |c| libsync::share::set_hidden(c, &kind, id, hidden))
}

/// Gives a tag an icon shown in place of its name, or takes it away (`None`).
#[tauri::command]
fn set_tag_icon(
    state: State<'_, AppState>,
    id: i64,
    icon: Option<labels::TagIcon>,
) -> Result<(), Error> {
    with_db!(state, |c| labels::set_tag_icon(c, id, icon.as_ref()))
}

/// Makes a tag's subtags one-of (a song takes one at a time), or ordinary again.
#[tauri::command]
fn set_tag_one_of(state: State<'_, AppState>, id: i64, on: bool) -> Result<(), Error> {
    with_db!(state, |c| labels::set_tag_one_of(c, id, on))
}

/// Sets the name a tag, playlist or smart playlist is exported as; `None` goes back to its own.
#[tauri::command]
fn set_export_name(
    state: State<'_, AppState>,
    kind: String,
    id: i64,
    name: Option<labels::ExportName>,
) -> Result<(), Error> {
    with_db!(state, |c| labels::set_export_name(
        c,
        &kind,
        id,
        name.as_ref()
    ))
}

/// Local tags the rules (as the editor shows them) use, for a smart playlist that is shared.
#[tauri::command]
fn smart_local_tags(
    state: State<'_, AppState>,
    rules: smart::Rules,
) -> Result<Vec<libsync::share::LocalTagUse>, Error> {
    with_db!(state, |c| libsync::share::local_tags_of_editor_rules(
        c, &rules
    ))
}

/// What a destination holds: a shared library with its members, or none.
#[tauri::command]
async fn libsync_inspect(
    state: State<'_, AppState>,
    target_id: i64,
) -> Result<Option<libsync::membership::Found>, Error> {
    let target = shared_target(&state, target_id)?;
    sync::inspect_library(&state.http, &target, &state.db).await
}

/// Joins the shared library on a destination, or starts one there, and syncs it once.
#[tauri::command]
async fn libsync_join(
    app: AppHandle,
    state: State<'_, AppState>,
    target_id: i64,
    choice: libsync::membership::JoinChoice,
) -> Result<sync::LibraryOutcome, Error> {
    if device::this().streams_everything()
        && matches!(choice, libsync::membership::JoinChoice::Start)
    {
        return Err(Error::Msg(
            "There is no shared library here yet. Share one from a computer first.".to_owned(),
        ));
    }
    let _claim = claim_sync(&state).await?;
    let target = shared_target(&state, target_id)?;
    // A Backup's private database copies would be read by every member of a library there.
    if target.is_backup() || backup::folder_holds_backup(&state.http, &target).await? {
        return Err(Error::Msg(
            "This folder holds a Backup of a device. A shared library needs a folder of its own."
                .to_owned(),
        ));
    }
    state.wf_misses.clear();
    let out = sync::join_library(&state.http, &target, &state.db, choice).await?;
    if device::this().streams_everything() {
        keep_streamed_songs(&state);
    }
    let target = shared_target(&state, target_id)?;
    queue_scans(&app, &[target_id], true, ReadDepth::Full)?;
    tauri::async_runtime::spawn(transfer_waveforms(app, SharedPlace::Target(target)));
    Ok(out)
}

/// The songs this device streams from its shared library, for the choice to make before leaving
/// it or removing its destination.
#[derive(Debug, Clone, Copy, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct StreamedSongs {
    /// How many songs are listed here without a file.
    count: usize,
    /// Whether they can play: the shared library they come from is on a destination this device is
    /// in. When not, they are unavailable entries.
    playable: bool,
}

#[tauri::command(async)]
fn streamed_songs(state: State<'_, AppState>) -> Result<StreamedSongs, Error> {
    with_db!(state, |c| Ok(StreamedSongs {
        count: libsync::streamed::count(c)?,
        playable: libsync::streamed::streamed_from_home(c)? > 0,
    }))
}

/// Removes the songs listed without a file from a shared library this device is not in any more,
/// after a copy of the database was saved. Songs that can still play are left alone.
#[tauri::command]
fn remove_unavailable_streamed_songs(state: State<'_, AppState>) -> Result<usize, Error> {
    with_db!(state, |c| {
        if libsync::streamed::streamed_from_home(c)? > 0 {
            return Err(Error::Msg(
                "These songs still play from the shared library this device is in.".to_owned(),
            ));
        }
        libsync::streamed::remove(c, None, &state.data_dir.join("backups"))
    })
}

/// Fails unless `choice` says what happens to the `count` songs this device streams from the
/// library it is about to leave.
fn streamed_choice_needed(
    count: usize,
    choice: Option<libsync::streamed::OnLeaving>,
) -> Result<(), Error> {
    if count > 0 && choice.is_none() {
        return Err(Error::Msg(format!(
            "This device streams {count} {} from this library. Choose what happens to them first.",
            if count == 1 { "song" } else { "songs" }
        )));
    }
    Ok(())
}

/// Downloads every streamed song into the library folder, with progress in the status bar, and
/// reads the library again. Fails, saying how many are missing, unless all of them are here.
async fn download_every_streamed_song(
    app: &AppHandle,
    target: &db::SyncTarget,
) -> Result<(), Error> {
    let _fetching = claim_fetching().await;
    let state = app.state::<AppState>();
    let root = library_root(&state)?;
    let (wanted, total) = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        let unfetchable = libsync::streamed::cannot_be_downloaded(&conn, &root)?;
        if unfetchable > 0 {
            return Err(Error::Msg(format!(
                "{unfetchable} of the streamed songs have no recorded audio to download, so \
                 nothing was changed. Choose to keep them as unplayable entries or to remove \
                 them instead."
            )));
        }
        let wanted: Vec<sync::SongToFetch> = libsync::streamed::all(&conn, &root)?
            .into_iter()
            .map(|song| sync::SongToFetch {
                rel: song.path.parts().to_vec(),
                audio_fp: song.audio_fp,
            })
            .collect();
        (wanted, libsync::streamed::count(&conn)?)
    };
    if total == 0 {
        return Ok(());
    }
    let report = |progress: sync::FetchProgress| {
        let _ = app.emit("song-fetch-progress", progress);
    };
    let fetched = sync::fetch_songs(&state.http, target, &root, &wanted, report).await;
    // After the library was read again, so the songs are in the lists when the bar goes.
    let read = scan_and_store(&state, root, ScanDepth::Changed).await;
    report(sync::FetchProgress::default());
    let fetched = fetched?;
    read?;
    let left = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        libsync::streamed::count(&conn)?
    };
    if left > 0 {
        return Err(Error::Msg(format!(
            "{left} of {total} streamed songs could not be downloaded ({} not on the destination, \
             {} failed), so nothing was changed. Try again, or choose another way.",
            fetched.waiting, fetched.failed
        )));
    }
    Ok(())
}

/// Leaves the shared library. `sync` sends and receives one last time first. When this device
/// streams songs from it, `streamed` says what becomes of them: downloaded first (and the device
/// leaves only when every one is here), kept as songs that cannot play, or removed.
#[tauri::command]
async fn libsync_leave(
    app: AppHandle,
    state: State<'_, AppState>,
    choice: libsync::membership::LeaveChoice,
    sync: bool,
    streamed: Option<libsync::streamed::OnLeaving>,
) -> Result<(), Error> {
    let count = with_db!(state, |c| libsync::streamed::streamed_from_home(c))?;
    streamed_choice_needed(count, streamed)?;
    if count > 0 && streamed == Some(libsync::streamed::OnLeaving::Download) {
        let target = with_db!(state, |c| library_destination(c))?.ok_or_else(|| {
            Error::Msg("The songs can only be downloaded from the Remote Library.".to_owned())
        })?;
        download_every_streamed_song(&app, &target).await?;
    }
    let claim = claim_sync(&state).await?;
    match shared_place(&state)? {
        Some(SharedPlace::Target(target)) => {
            sync::leave_library(&state.http, &target, &state.db, choice, sync).await?;
            drop(claim);
            // Leaving a Remote Library takes its destination away too. The files there stay.
            forget_destination(&app, &state, target.id)?;
        }
        Some(SharedPlace::Folder(root)) => {
            let store = libsync::folder::FolderStore::new(&root);
            libsync::membership::leave(&state.db, &store, choice, sync).await?;
        }
        None => {
            return Err(Error::Msg(
                "This device is not in a shared library.".to_owned(),
            ));
        }
    }
    if count > 0 && streamed == Some(libsync::streamed::OnLeaving::Remove) {
        with_db!(state, |c| libsync::streamed::remove(
            c,
            None,
            &state.data_dir.join("backups")
        ))?;
    }
    Ok(())
}

/// Where this device's shared library is kept, with what is needed to reach it.
#[derive(Debug, Clone)]
enum SharedPlace {
    Target(db::SyncTarget),
    /// The library folder, by its path.
    Folder(PathBuf),
}

fn shared_place(state: &AppState) -> Result<Option<SharedPlace>, Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    shared_place_of(&conn)
}

fn shared_place_of(conn: &rusqlite::Connection) -> Result<Option<SharedPlace>, Error> {
    Ok(match libsync::membership::home(conn)? {
        Some(libsync::membership::Home::Target(id)) => db::list_targets(conn)?
            .into_iter()
            .find(|t| t.id == id)
            .map(SharedPlace::Target),
        Some(libsync::membership::Home::Folder) => root_setting(conn)?
            .map(PathBuf::from)
            .map(SharedPlace::Folder),
        None => None,
    })
}

/// Where this device's shared library is kept, as the settings show it.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum LibraryHome {
    None,
    #[serde(rename_all = "camelCase")]
    Target {
        target_id: i64,
        name: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    Folder {
        root: String,
        name: Option<String>,
    },
}

#[tauri::command(async)]
fn libsync_home(state: State<'_, AppState>) -> Result<LibraryHome, Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    let name = libsync::membership::library_name(&conn)?;
    Ok(match libsync::membership::home(&conn)? {
        Some(libsync::membership::Home::Target(target_id)) => {
            LibraryHome::Target { target_id, name }
        }
        Some(libsync::membership::Home::Folder) => LibraryHome::Folder {
            root: root_setting(&conn)?.unwrap_or_default(),
            name,
        },
        None => LibraryHome::None,
    })
}

/// The name a library started in the library folder gets: the folder's own name.
fn folder_label(root: &Path) -> String {
    root.file_name()
        .and_then(|n| n.to_str())
        .map_or_else(|| "Library".to_owned(), str::to_owned)
}

/// What the library folder holds: a shared library other computers keep there (its members), or
/// none. Reads `.manplay/library.json` and `devices/`; writes nothing.
#[tauri::command]
async fn libsync_inspect_folder(
    state: State<'_, AppState>,
) -> Result<Option<libsync::membership::Found>, Error> {
    let root = library_root(&state)?;
    let store = libsync::folder::FolderStore::new(&root);
    libsync::membership::inspect(&state.db, &store).await
}

/// Joins the shared library in the library folder, or starts one there, and syncs it once.
#[tauri::command]
async fn libsync_join_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    choice: libsync::membership::JoinChoice,
) -> Result<libsync::remote::RunSummary, Error> {
    let _claim = claim_sync(&state).await?;
    let root = library_root(&state)?;
    if !root.is_dir() {
        return Err(Error::Msg(format!(
            "The library folder {} cannot be reached.",
            root.display()
        )));
    }
    let owner = lock_owner(&state)?;
    let held = sync::lock::acquire_folder(&root, &owner).await?;
    state.wf_misses.clear();
    let store = libsync::folder::FolderStore::new(&root);
    let home = libsync::membership::Home::Folder;
    let out =
        libsync::membership::join(&state.db, home, &store, choice, &folder_label(&root)).await;
    held.release().await;
    let out = out?;
    tauri::async_runtime::spawn(transfer_waveforms(app, SharedPlace::Folder(root)));
    Ok(out)
}

fn shared_target(state: &AppState, id: i64) -> Result<db::SyncTarget, Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    db::list_targets(&conn)?
        .into_iter()
        .find(|t| t.id == id)
        .ok_or_else(|| Error::Msg("That folder is no longer in dubpl8.".to_owned()))
}

/// Renames the shared library for everyone, under its place's lock. Returns the name.
#[tauri::command]
async fn libsync_rename(state: State<'_, AppState>, name: String) -> Result<String, Error> {
    let _claim = claim_sync(&state).await?;
    let owner = lock_owner(&state)?;
    match shared_place(&state)? {
        Some(SharedPlace::Target(target)) => {
            let held = sync::lock::acquire(&state.http, &target, &owner).await?;
            let out = sync::rename_library(&state.http, &target, &state.db, &name).await;
            held.release().await;
            out
        }
        Some(SharedPlace::Folder(root)) => {
            let held = sync::lock::acquire_folder(&root, &owner).await?;
            let store = libsync::folder::FolderStore::new(&root);
            let out = libsync::membership::rename(&state.db, &store, &name).await;
            held.release().await;
            out
        }
        None => Err(Error::Msg(
            "This device is not in a shared library.".to_owned(),
        )),
    }
}

/// The name other members see this device as.
#[tauri::command]
fn get_device_name(state: State<'_, AppState>) -> Result<String, Error> {
    with_db!(state, |c| libsync::membership::device_name(c))
}

/// Names this device; an empty name goes back to the machine's own.
#[tauri::command]
fn set_device_name(state: State<'_, AppState>, name: String) -> Result<String, Error> {
    with_db!(state, |c| {
        libsync::membership::set_device_name(c, &name)?;
        libsync::membership::device_name(c)
    })
}

/// Shares library data with the destinations that have it switched on: sends this device's
/// edits and applies everyone else's. Run before the files of a sync.
#[tauri::command]
async fn libsync_run(
    app: AppHandle,
    state: State<'_, AppState>,
    target_ids: Vec<i64>,
) -> Result<Vec<sync::LibraryOutcome>, Error> {
    let _claim = claim_sync(&state).await?;
    let targets = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        db::get_targets(&conn, Some(&target_ids))?
    };
    let mut out = Vec::new();
    for target in targets.into_iter().filter(SyncTarget::is_remote_library) {
        let outcome = sync_shared_target(&app, &state, target).await;
        remember_library_sync(&app, &state, LastLibrarySync::of_outcome(&outcome));
        out.push(outcome);
    }
    Ok(out)
}

/// One sync of the shared library kept on `target`; new songs, covers and waveforms follow in
/// the background.
async fn sync_shared_target(
    app: &AppHandle,
    state: &AppState,
    target: db::SyncTarget,
) -> sync::LibraryOutcome {
    let outcome = exchange_library_data(state, &target).await;
    if outcome.error.is_none() {
        tauri::async_runtime::spawn(fetch_shared_songs(app.clone(), target.clone()));
        tauri::async_runtime::spawn(transfer_covers(
            app.clone(),
            SharedPlace::Target(target.clone()),
        ));
        tauri::async_runtime::spawn(transfer_waveforms(app.clone(), SharedPlace::Target(target)));
    }
    outcome
}

/// The sync itself of [`sync_shared_target`]: exchanges edits under the destination's lock, then
/// brings the library in line with what other devices did to their songs.
async fn exchange_library_data(state: &AppState, target: &db::SyncTarget) -> sync::LibraryOutcome {
    let owner = match lock_owner(state) {
        Ok(owner) => owner,
        Err(e) => return sync::LibraryOutcome::failed(target, e.to_string()),
    };
    state.wf_misses.clear();
    let held = match sync::lock::acquire(&state.http, target, &owner).await {
        Ok(held) => held,
        Err(e) => return sync::LibraryOutcome::failed(target, e.to_string()),
    };
    let mut outcome = sync::run_library_data(&state.http, target, &state.db).await;
    let complete = sync::trash::heard_everything(&outcome);
    if complete {
        sync::trash::carry_out_there(state, target, &held).await;
    }
    held.release().await;
    if outcome.error.is_none() {
        follow_shared_files(state).await;
        if complete {
            outcome.songs_gone = sync::trash::carry_out_here(state, sync::trash::Which::All).await;
        }
        keep_streamed_songs(state);
    }
    outcome
}

/// One sync of the shared library kept in the library folder `root`, under the folder's lock;
/// the waveforms follow in the background.
async fn sync_shared_folder(
    app: &AppHandle,
    state: &AppState,
    root: PathBuf,
) -> libsync::remote::RunSummary {
    let out = run_shared_folder(state, &root).await;
    if out.error.is_none() {
        follow_shared_files(state).await;
        tauri::async_runtime::spawn(transfer_covers(
            app.clone(),
            SharedPlace::Folder(root.clone()),
        ));
        tauri::async_runtime::spawn(transfer_waveforms(app.clone(), SharedPlace::Folder(root)));
    }
    out
}

/// The sync itself of [`sync_shared_folder`]: takes the folder's lock, exchanges edits, gives
/// the lock back.
async fn run_shared_folder(state: &AppState, root: &Path) -> libsync::remote::RunSummary {
    let failed = |error: String| libsync::remote::RunSummary {
        error: Some(error),
        ..libsync::remote::RunSummary::default()
    };
    if !root.is_dir() {
        return failed(format!(
            "The library folder {} cannot be reached.",
            root.display()
        ));
    }
    let owner = match lock_owner(state) {
        Ok(owner) => owner,
        Err(e) => return failed(e.to_string()),
    };
    let held = match sync::lock::acquire_folder(root, &owner).await {
        Ok(held) => held,
        Err(e) => return failed(e.to_string()),
    };
    state.wf_misses.clear();
    let store = libsync::folder::FolderStore::new(root);
    let out = libsync::membership::run_joined(&state.db, &store, &folder_label(root)).await;
    held.release().await;
    out
}

/// Unix time in seconds, UTC.
type UnixSeconds = i64;

/// How the shared library's last sync went.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct LastLibrarySync {
    at: UnixSeconds,
    /// This device's edits sent.
    sent: usize,
    /// Other devices' edits applied here.
    received: usize,
    /// Songs that left this device because they were removed from the library.
    songs_gone: usize,
    /// What went wrong, or what keeps part of it and the song files waiting.
    error: Option<String>,
    /// It did not get through.
    #[serde(skip)]
    failed: bool,
}

impl LastLibrarySync {
    fn of_summary(summary: &libsync::remote::RunSummary) -> Self {
        Self {
            at: unix_now(),
            sent: summary.sent,
            received: summary.received,
            songs_gone: 0,
            error: summary.error.clone(),
            failed: summary.error.is_some(),
        }
    }

    fn of_outcome(outcome: &sync::LibraryOutcome) -> Self {
        Self {
            at: unix_now(),
            sent: outcome.sent,
            received: outcome.received,
            songs_gone: outcome.songs_gone,
            error: outcome.error.clone().or_else(|| outcome.kept_back()),
            failed: outcome.error.is_some(),
        }
    }
}

/// Keeps how a sync of the shared library went and tells the window (`libsync-synced`), which
/// shows what arrived.
fn remember_library_sync(app: &AppHandle, state: &AppState, last: LastLibrarySync) {
    SONG_TAGS_TO_COMPARE.store(true, Ordering::SeqCst);
    let _ = app.emit("libsync-synced", &last);
    if let Ok(mut slot) = state.libsync_last.lock() {
        *slot = Some(last);
    }
}

/// The shared library, as the settings show its syncing.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct LibrarySyncStatus {
    /// Whether it syncs on its own.
    auto: bool,
    last: Option<LastLibrarySync>,
    /// Deletions another device made that wait for the user's word.
    hold: Option<libsync::brake::Hold>,
}

#[tauri::command]
fn libsync_status(state: State<'_, AppState>) -> Result<LibrarySyncStatus, Error> {
    let last = state.libsync_last.lock().map_err(|_| Error::Lock)?.clone();
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    Ok(LibrarySyncStatus {
        auto: libsync::auto::enabled(&conn)?,
        last,
        hold: libsync::brake::waiting(&conn)?,
    })
}

/// Switches the syncing of the shared library and its songs on this device on or off. Off, it
/// syncs when asked and with a Sync of its destination.
#[tauri::command]
fn libsync_set_auto(app: AppHandle, state: State<'_, AppState>, on: bool) -> Result<(), Error> {
    with_db!(state, |c| libsync::auto::set_enabled(c, on))?;
    state.libsync_wake.notify_one();
    if on {
        read_remote_library(&app)?;
    }
    Ok(())
}

/// Asks for a sync of the shared library and its songs now; it runs in the background.
#[tauri::command]
fn libsync_sync_now(app: AppHandle, state: State<'_, AppState>) -> Result<(), Error> {
    ask_library_sync(&state);
    sync::auto_files::ask();
    read_remote_library(&app)
}

fn ask_library_sync(state: &AppState) {
    state.libsync_asked.store(true, Ordering::SeqCst);
    state.libsync_wake.notify_one();
}

/// Settles the deletions a sync held back: let them through, or keep the items (they are
/// restored for everyone). The sync that carries it out starts at once.
#[tauri::command]
fn libsync_decide_deletes(
    state: State<'_, AppState>,
    choice: libsync::brake::Decision,
) -> Result<(), Error> {
    with_db!(state, |c| libsync::brake::decide(c, choice))?;
    ask_library_sync(&state);
    Ok(())
}

/// What other devices' edits changed here in the last 30 days, one entry per sync, newest first.
#[tauri::command]
fn list_library_changes(state: State<'_, AppState>) -> Result<Vec<libsync::journal::Batch>, Error> {
    with_db!(state, |c| libsync::journal::list(
        c,
        libsync::clock::now_ms()
    ))
}

/// Takes one sync's changes back, for everyone.
#[tauri::command]
fn undo_library_changes(
    state: State<'_, AppState>,
    batch: libsync::journal::BatchId,
) -> Result<libsync::journal::Undone, Error> {
    let undone = with_db!(state, |c| libsync::journal::undo(
        c,
        batch,
        libsync::clock::now_ms()
    ))?;
    SONG_TAGS_TO_COMPARE.store(true, Ordering::SeqCst);
    ask_library_sync(&state);
    Ok(undone)
}

/// Keeps the shared library in sync on its own while the app is open (see `libsync::auto` for
/// when). It gives way to a sync the user started and never runs beside one.
async fn libsync_worker(app: AppHandle) {
    let state = app.state::<AppState>();
    let mut pace = libsync::auto::Pace::default();
    let mut last_try: Option<std::time::Instant> = None;
    loop {
        // Before the look at what is unsent, so a tag edited in a file goes out with this sync.
        if let Err(e) = keep_song_tags(&state).await {
            log::warn!("could not keep the files' tags and the shared library the same: {e}");
        }
        let asked = state.libsync_asked.swap(false, Ordering::SeqCst);
        let focused = state.libsync_focused.swap(false, Ordering::SeqCst);
        match due_library_sync(&state, pace, last_try, asked, focused) {
            Ok(Some(home)) => {
                if let Some(last) = auto_sync_library(&app, &state, home).await {
                    if last.failed {
                        pace.failed();
                    } else {
                        pace.succeeded();
                    }
                    last_try = Some(std::time::Instant::now());
                    remember_library_sync(&app, &state, last);
                } else if asked {
                    // Another sync is running: what was asked for is done after it.
                    state.libsync_asked.store(true, Ordering::SeqCst);
                }
            }
            Ok(None) => {}
            Err(e) => log::warn!("could not check whether the shared library is due: {e}"),
        }
        let _ = tokio::time::timeout(libsync::auto::TICK, state.libsync_wake.notified()).await;
    }
}

/// Where the shared library is kept, when it should sync now.
fn due_library_sync(
    state: &AppState,
    pace: libsync::auto::Pace,
    last_try: Option<std::time::Instant>,
    asked: bool,
    focused: bool,
) -> Result<Option<SharedPlace>, Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    let auto = libsync::auto::enabled(&conn)?;
    if !auto && !asked {
        return Ok(None);
    }
    let moment = libsync::auto::Moment {
        since_last: last_try.map(|at| at.elapsed()),
        unsent_age: libsync::auto::unsent_age(&conn, libsync::clock::now_ms())?,
        asked: asked || focused,
    };
    if !pace.due(moment) {
        return Ok(None);
    }
    shared_place_of(&conn)
}

/// The right to sync the shared library on its own, held until dropped. `None` while a sync the
/// user started is running or another library sync holds the library.
fn library_sync_slot(state: &AppState) -> Option<tokio::sync::MutexGuard<'_, ()>> {
    let slot = state.libsync_io.try_lock().ok()?;
    if destinations_taken(state) {
        return None;
    }
    Some(slot)
}

/// One sync of the shared library at `place`. `None` when a sync the user started is running or
/// another library sync holds the library: the next look tries again.
async fn auto_sync_library(
    app: &AppHandle,
    state: &AppState,
    place: SharedPlace,
) -> Option<LastLibrarySync> {
    let _slot = library_sync_slot(state)?;
    Some(match place {
        SharedPlace::Target(target) => {
            LastLibrarySync::of_outcome(&sync_shared_target(app, state, target).await)
        }
        SharedPlace::Folder(root) => {
            LastLibrarySync::of_summary(&sync_shared_folder(app, state, root).await)
        }
    })
}

/// A device that streams every song fetches a waveform when its song is shown or played: all of
/// them would take about 1 GB for 20,000 songs.
fn waveforms_to_fetch() -> libsync::waveforms::Wanted {
    if device::this().streams_everything() {
        libsync::waveforms::Wanted::WhenShown
    } else {
        libsync::waveforms::Wanted::All
    }
}

/// Uploads this device's waveforms and downloads everyone else's after a sync, all of them, in
/// the background, with `waveform-progress` events for the status bar. Problems are only logged:
/// what is left goes after the next sync, and a missing waveform is fetched when its song shows.
async fn transfer_waveforms(app: AppHandle, place: SharedPlace) {
    let state = app.state::<AppState>();
    if state.wf_filling.swap(true, Ordering::SeqCst) {
        // The running transfer goes round again for what this sync brought.
        state.wf_again.store(true, Ordering::SeqCst);
        return;
    }
    let _guard = SyncGuard(&state.wf_filling);
    loop {
        state.wf_again.store(false, Ordering::SeqCst);
        let report = |p: libsync::waveforms::Progress| {
            let _ = app.emit("waveform-progress", p);
        };
        let (moved, where_) = match &place {
            SharedPlace::Target(target) => (
                sync::transfer_waveforms(
                    &state.http,
                    target,
                    &state.db,
                    &state.wf_misses,
                    waveforms_to_fetch(),
                    report,
                )
                .await,
                sync::target_name(target),
            ),
            SharedPlace::Folder(root) => (
                libsync::waveforms::transfer(
                    &state.db,
                    &libsync::folder::FolderStore::new(root),
                    &state.wf_misses,
                    sync::WAVEFORM_BATCH,
                    sync::FILL_PAUSE,
                    waveforms_to_fetch(),
                    report,
                )
                .await,
                "the library folder".to_owned(),
            ),
        };
        match moved {
            Ok(t) => {
                log::info!(
                    "waveforms on {where_}: {} sent, {} fetched",
                    t.sent,
                    t.fetched
                );
                if let Some(e) = t.upload_error {
                    log::warn!("waveform uploads stopped early: {e}");
                }
            }
            Err(e) => {
                log::warn!("could not move waveforms: {e}");
                let _ = app.emit("waveform-progress", libsync::waveforms::Progress::done());
            }
        }
        if !state.wf_again.load(Ordering::SeqCst) {
            break;
        }
    }
}

#[tauri::command]
fn is_syncing(state: State<'_, AppState>) -> bool {
    state.syncing.load(Ordering::SeqCst)
}

// ---- file browser ------------------------------------------------------------

fn library_root(state: &AppState) -> Result<PathBuf, Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    root_setting(&conn)?
        .map(PathBuf::from)
        .ok_or_else(|| Error::Msg("choose a library folder in Library first".to_owned()))
}

#[tauri::command]
async fn fs_list(state: State<'_, AppState>, path: PathBuf) -> Result<Vec<fsops::FsEntry>, Error> {
    let root = library_root(&state)?;
    tauri::async_runtime::spawn_blocking(move || fsops::list(&root, &path))
        .await
        .map_err(|e| Error::Msg(e.to_string()))?
}

/// Size of each subfolder of a library folder, by name. Slow on big folders, so the file
/// browser asks for it separately from the listing.
#[tauri::command]
async fn fs_dir_sizes(
    state: State<'_, AppState>,
    path: PathBuf,
) -> Result<HashMap<String, u64>, Error> {
    let root = library_root(&state)?;
    tauri::async_runtime::spawn_blocking(move || fsops::dir_sizes(&root, &path))
        .await
        .map_err(|e| Error::Msg(e.to_string()))?
}

/// Rescans so the database follows a change on disk: renamed and moved files keep their
/// tags and playlists (see `detect_moves`). The change itself already succeeded, so a failed
/// rescan is only logged.
async fn refresh_after_fs_change(state: &AppState, root: PathBuf) {
    if device::this().streams_everything() {
        // Nothing on disk to read again; the edit is in the songs' rows already.
        let rebuilt = state
            .db
            .lock()
            .map_err(|_| Error::Lock)
            .and_then(|mut conn| db::rebuild_tag_values(&mut conn));
        if let Err(e) = rebuilt {
            log::warn!("could not bring the pick lists up to date: {e}");
        }
        return;
    }
    if let Err(e) = scan_and_store(state, root, ScanDepth::Changed).await {
        log::warn!("rescan after file change failed: {e}");
    }
}

/// Runs a file picker read off the main thread: a slow disk or network share must not freeze
/// the window.
async fn picker_task<T: Send + 'static>(
    task: impl FnOnce() -> Result<T, Error> + Send + 'static,
) -> Result<T, Error> {
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|e| Error::Msg(e.to_string()))?
}

/// The text on the clipboard, for Paste in the app's own text-field menu; empty when it holds
/// none. Read here because the webview asks the user with a system bubble before it reads.
#[tauri::command]
async fn clipboard_read_text(app: AppHandle) -> Result<String, Error> {
    use tauri_plugin_clipboard_manager::ClipboardExt;
    Ok(app.clipboard().read_text().unwrap_or_default())
}

/// The folders the file picker's sidebar offers: the user's own, then every disk.
#[tauri::command]
async fn picker_places(app: AppHandle) -> Result<Vec<file_picker::Place>, Error> {
    use file_picker::PlaceKind;
    let paths = app.path();
    let personal = [
        (PlaceKind::Home, paths.home_dir()),
        (PlaceKind::Desktop, paths.desktop_dir()),
        (PlaceKind::Documents, paths.document_dir()),
        (PlaceKind::Downloads, paths.download_dir()),
        (PlaceKind::Music, paths.audio_dir()),
    ]
    .into_iter()
    .filter_map(|(kind, path)| path.ok().map(|path| (kind, path)))
    .collect();
    picker_task(move || Ok(file_picker::places(personal))).await
}

#[tauri::command]
async fn picker_list(path: PathBuf) -> Result<file_picker::Listing, Error> {
    picker_task(move || file_picker::list(&path)).await
}

#[tauri::command]
async fn picker_make_dir(parent: PathBuf, name: String) -> Result<PathBuf, Error> {
    picker_task(move || file_picker::make_dir(&parent, &name)).await
}

/// The bytes of a picture picked for a cover, as the response body.
#[tauri::command]
async fn picker_read_image(path: PathBuf) -> Result<tauri::ipc::Response, Error> {
    picker_task(move || file_picker::read_image(&path))
        .await
        .map(tauri::ipc::Response::new)
}

#[tauri::command]
async fn fs_make_dir(
    state: State<'_, AppState>,
    parent: PathBuf,
    name: String,
) -> Result<PathBuf, Error> {
    let root = library_root(&state)?;
    fsops::make_dir(&root, &parent, &name)
}

#[tauri::command]
async fn fs_rename(
    state: State<'_, AppState>,
    path: PathBuf,
    new_name: String,
) -> Result<PathBuf, Error> {
    let root = library_root(&state)?;
    let to = fsops::rename(&root, &path, &new_name)?;
    refresh_after_fs_change(&state, root).await;
    Ok(to)
}

#[tauri::command]
async fn fs_copy(
    state: State<'_, AppState>,
    paths: Vec<PathBuf>,
    dest: PathBuf,
) -> Result<Vec<PathBuf>, Error> {
    let root = library_root(&state)?;
    let created = fsops::copy_into(&root, &paths, &dest)?;
    refresh_after_fs_change(&state, root).await;
    Ok(created)
}

/// Shows a file or folder of the library in Finder.
#[tauri::command]
async fn fs_reveal(state: State<'_, AppState>, path: PathBuf) -> Result<(), Error> {
    let root = library_root(&state)?;
    tauri::async_runtime::spawn_blocking(move || fsops::reveal(&root, &path))
        .await
        .map_err(|e| Error::Msg(e.to_string()))?
}

#[tauri::command]
async fn fs_trash(state: State<'_, AppState>, paths: Vec<PathBuf>) -> Result<(), Error> {
    delete_songs(&state, paths).await
}

/// Moves what the app just made (a copy, a new folder) back out, to the system Trash. Nobody
/// asked for songs to be deleted, so one that went with it only counts as missing: no other device
/// is told to remove it.
#[tauri::command]
async fn fs_undo_create(state: State<'_, AppState>, paths: Vec<PathBuf>) -> Result<(), Error> {
    take_back_created(&state, paths).await
}

async fn take_back_created(state: &AppState, paths: Vec<PathBuf>) -> Result<(), Error> {
    let root = library_root(state)?;
    let r = root.clone();
    tauri::async_runtime::spawn_blocking(move || fsops::trash(&r, &paths))
        .await
        .map_err(|e| Error::Msg(e.to_string()))??;
    refresh_after_fs_change(state, root).await;
    Ok(())
}

/// Moves what the user deletes to the system Trash. The songs that went are marked missing at
/// once, and the shared library hears they were deleted on purpose
/// (`libsync::files::deleted_here`): they leave every device.
async fn delete_songs(state: &AppState, paths: Vec<PathBuf>) -> Result<(), Error> {
    let root = library_root(state)?;
    let r = root.clone();
    let doomed = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        libsync::removals::begin(&conn)?;
        tracks_below(&conn, &paths)?
    };
    let gone = tauri::async_runtime::spawn_blocking(move || trash_songs(&r, &paths, doomed))
        .await
        .map_err(|e| Error::Msg(e.to_string()))??;
    {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        let why = libsync::files::Gone::OnPurpose;
        backup::deleted_here(&conn, &gone)?;
        libsync::files::deleted_here(&conn, &root, &gone, unix_now(), why)?;
    }
    state.libsync_wake.notify_one();
    refresh_after_fs_change(state, root).await;
    Ok(())
}

/// Moves `paths` to the system Trash and returns which of the songs `below` them went with it. A
/// song whose file was gone before is not one: nobody deleted it just now.
fn trash_songs(
    root: &Path,
    paths: &[PathBuf],
    below: Vec<(i64, PathBuf)>,
) -> Result<Vec<i64>, Error> {
    let there: Vec<(i64, PathBuf)> = below.into_iter().filter(|(_, p)| p.exists()).collect();
    let trashed = fsops::trash(root, paths);
    let gone = there.into_iter().filter(|(_, p)| !p.exists());
    let gone: Vec<i64> = gone.map(|(id, _)| id).collect();
    // Looked at last: the files of a drive that went away meanwhile only seem to be gone.
    if !root.is_dir() {
        return Err(Error::Msg(
            "the library folder cannot be reached".to_owned(),
        ));
    }
    // Some may have gone before one was refused: those were deleted all the same.
    match trashed {
        Err(e) if gone.is_empty() => Err(e),
        Err(e) => {
            log::warn!("not everything went to the Trash: {e}");
            Ok(gone)
        }
        Ok(()) => Ok(gone),
    }
}

#[tauri::command]
async fn fs_move(
    state: State<'_, AppState>,
    paths: Vec<PathBuf>,
    dest: PathBuf,
) -> Result<(), Error> {
    let root = library_root(&state)?;
    fsops::move_into(&root, &paths, &dest)?;
    refresh_after_fs_change(&state, root).await;
    Ok(())
}

/// Where a song plays from.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Source {
    /// Its file in the library folder.
    File(String),
    /// The shared library's destination.
    Streamed(StreamedFile),
}

/// A streamed song's file on the shared library's destination.
#[derive(Debug, Clone, PartialEq, Eq)]
struct StreamedFile {
    target_id: i64,
    rel: libsync::files::RelPath,
    audio_fp: String,
}

impl StreamedFile {
    /// The player's name for it (`remoteTrackPath` in `api.ts`).
    fn remote(&self) -> String {
        format!("remote:{}/{}", self.target_id, self.rel.parts().join("/"))
    }

    fn extension(&self) -> &str {
        self.rel
            .parts()
            .last()
            .and_then(|name| name.rsplit_once('.'))
            .map_or("", |(_, ext)| ext)
    }

    /// Where it is or would be kept in the stream cache.
    fn cache_file(&self, cache: &stream_cache::StreamCache) -> Option<PathBuf> {
        cache.file_for(&self.audio_fp, self.extension())
    }
}

/// Where song `track_id` plays from.
fn source_of(conn: &Connection, track_id: i64) -> Result<Source, Error> {
    let place =
        db::track_place(conn, track_id)?.ok_or_else(|| Error::Msg("song not found".to_owned()))?;
    if place.file_state == db::FileState::Here {
        return Ok(Source::File(place.path));
    }
    let Some(libsync::membership::Home::Target(target_id)) = libsync::membership::home(conn)?
    else {
        return Err(Error::Msg(
            "This song is listed from a shared library this device is no longer in, so it cannot play."
                .to_owned(),
        ));
    };
    let root =
        root_setting(conn)?.ok_or_else(|| Error::Msg("library folder unknown".to_owned()))?;
    let rel = libsync::files::RelPath::below(Path::new(&root), Path::new(&place.path))
        .ok_or_else(|| Error::Msg("this song is outside the library folder".to_owned()))?;
    let audio_fp = place
        .audio_fp
        .filter(|fp| !fp.is_empty())
        .ok_or_else(|| Error::Msg("this streamed song has no audio print".to_owned()))?;
    Ok(Source::Streamed(StreamedFile {
        target_id,
        rel,
        audio_fp,
    }))
}

/// The stream cache, in the app's cache folder.
fn stream_cache_of(app: &AppHandle) -> Result<stream_cache::StreamCache, Error> {
    let dir = device::cache_dir(app)?.join("stream-cache");
    std::fs::create_dir_all(&dir)?;
    let kept = device::data_dir(app)?.join("kept-songs");
    if device::this().streams_everything() {
        std::fs::create_dir_all(&kept)?;
    }
    Ok(stream_cache::StreamCache::new(dir, kept))
}

/// The songs coming down into the stream cache, by audio print.
static FILLING: Mutex<Vec<String>> = Mutex::new(Vec::new());

fn being_filled(audio_fp: &str) -> bool {
    FILLING
        .lock()
        .is_ok_and(|filling| filling.iter().any(|fp| fp == audio_fp))
}

/// Downloads a streamed song's whole file into the stream cache, then trims the cache to its
/// size. One download per song at a time; `None` when another one is under way or the
/// destination does not have the file.
async fn fill_stream_cache(app: &AppHandle, song: &StreamedFile) -> Result<Option<PathBuf>, Error> {
    let cache = stream_cache_of(app)?;
    let dest = song
        .cache_file(&cache)
        .ok_or_else(|| Error::Msg("this song cannot be cached".to_owned()))?;
    if let Some(cached) = cache.cached(&song.audio_fp, song.extension()) {
        return Ok(Some(cached));
    }
    {
        let mut filling = FILLING.lock().map_err(|_| Error::Lock)?;
        if filling.contains(&song.audio_fp) {
            return Ok(None);
        }
        filling.push(song.audio_fp.clone());
    }
    let state = app.state::<AppState>();
    let fetched = async {
        let target = {
            let conn = state.db.lock().map_err(|_| Error::Lock)?;
            db::get_targets(&conn, Some(&[song.target_id]))?
                .into_iter()
                .next()
                .ok_or_else(|| Error::Msg("the Remote Library's folder is gone".to_owned()))?
        };
        // What comes down must be the song's audio, or nothing is cached. The player's reads of
        // the song are answered from this download as it comes.
        stream::fill(
            &state.http,
            &target,
            song.rel.parts(),
            &dest,
            Some(&song.audio_fp),
        )
        .await
    }
    .await;
    if let Ok(mut filling) = FILLING.lock() {
        filling.retain(|fp| *fp != song.audio_fp);
    }
    if fetched? == sync::Fetch::NotOnDestination {
        return Ok(None);
    }
    let limit = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        stream_cache::limit(&conn)?
    };
    cache.trim(limit, Some(&dest));
    Ok(Some(dest))
}

/// Whether the webview may be unable to play a file of this kind straight from the destination:
/// AIFF and ALAC on Windows go through `pcm://`, which needs a local file.
fn needs_local_file(song: &StreamedFile) -> bool {
    cfg!(windows)
        && matches!(
            song.extension().to_ascii_lowercase().as_str(),
            "aif" | "aiff" | "aifc" | "m4a" | "mp4" | "alac"
        )
}

/// Where the player loads a song from: its file when it is kept; for a streamed song, its copy in
/// the stream cache when there is one, else the shared library's destination as
/// `remote:<destination id>/<path>` (see `stream.rs`) while the whole file comes down into the
/// cache in the background. A song the webview cannot play from the destination is fetched first.
#[tauri::command]
async fn stream_source(
    app: AppHandle,
    state: State<'_, AppState>,
    track_id: i64,
) -> Result<String, Error> {
    let source = with_db!(state, |c| source_of(c, track_id))?;
    let song = match source {
        Source::File(path) => return Ok(path),
        Source::Streamed(song) => song,
    };
    let cache = stream_cache_of(&app)?;
    if let Some(cached) = cache.cached(&song.audio_fp, song.extension()) {
        return Ok(cached.to_string_lossy().into_owned());
    }
    if needs_local_file(&song) {
        return fill_stream_cache(&app, &song)
            .await?
            .map(|file| file.to_string_lossy().into_owned())
            .ok_or_else(|| Error::Msg("this song is not in the Remote Library yet".to_owned()));
    }
    let remote = song.remote();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = fill_stream_cache(&app, &song).await {
            log::info!("could not cache a streamed song: {e}");
        }
    });
    Ok(remote)
}

/// Downloads a streamed song so it plays with no network; waits for a download of it that is
/// under way. Does nothing for a kept song.
#[cfg(target_os = "ios")]
async fn download_to_play(app: &AppHandle, track_id: i64) -> Result<(), Error> {
    let state = app.state::<AppState>();
    let source = with_db!(state, |c| source_of(c, track_id))?;
    let Source::Streamed(song) = source else {
        return Ok(());
    };
    while fill_stream_cache(app, &song).await?.is_none() {
        if !being_filled(&song.audio_fp) {
            return Err(Error::Msg("the Remote Library does not have it".to_owned()));
        }
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    }
    Ok(())
}

/// Starts fetching a streamed song into the stream cache ahead of playing it (the next song in
/// the queue). Does nothing for a kept song.
#[tauri::command]
fn stream_prefetch(app: AppHandle, state: State<'_, AppState>, track_id: i64) -> Result<(), Error> {
    if let Source::Streamed(song) = with_db!(state, |c| source_of(c, track_id))? {
        tauri::async_runtime::spawn(async move {
            if let Err(e) = fill_stream_cache(&app, &song).await {
                log::info!("could not fetch the next streamed song ahead: {e}");
            }
        });
    }
    Ok(())
}

/// How full the stream cache is and how big it may grow.
#[tauri::command]
fn stream_cache_usage(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<stream_cache::Usage, Error> {
    let limit = with_db!(state, |c| stream_cache::limit(c))?;
    Ok(stream_cache_of(&app)?.usage(limit))
}

/// Sets how big the stream cache may grow, and trims it to that at once.
#[tauri::command]
fn set_stream_cache_limit(
    app: AppHandle,
    state: State<'_, AppState>,
    bytes: stream_cache::Bytes,
) -> Result<stream_cache::Usage, Error> {
    with_db!(state, |c| stream_cache::set_limit(c, bytes))?;
    let cache = stream_cache_of(&app)?;
    cache.trim(bytes, None);
    Ok(cache.usage(bytes))
}

/// Removes every song from the stream cache; they stream from the destination again.
#[tauri::command]
fn empty_stream_cache(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<stream_cache::Usage, Error> {
    if state.usb_exporting.load(Ordering::SeqCst) {
        return Err(Error::Msg(
            "Songs are being exported to a USB drive. Empty the cache when that finishes.".into(),
        ));
    }
    let limit = with_db!(state, |c| stream_cache::limit(c))?;
    let cache = stream_cache_of(&app)?;
    cache.empty()?;
    Ok(cache.usage(limit))
}

/// Whether the player should load `path` through `pcm://` (AIFF and ALAC on Windows, whose
/// webview cannot decode them).
#[tauri::command]
async fn playback_needs_decoding(path: PathBuf) -> bool {
    tauri::async_runtime::spawn_blocking(move || playback::needs_decoding(&path))
        .await
        .unwrap_or(false)
}

/// What the URLs of the server on this computer that the player loads songs from start with
/// (see `local_audio.rs`); `None` where the webview plays the app's own schemes.
struct LocalAudio(Mutex<Option<String>>);

#[tauri::command]
fn local_audio_base(app: AppHandle) -> Option<String> {
    local_audio_server(&app)
}

/// The server's address now. A phone may close the server while the app sleeps, so it is asked
/// for with every song, and started again when it no longer answers.
fn local_audio_server(app: &AppHandle) -> Option<String> {
    let server = app.state::<LocalAudio>();
    let mut base = server.0.lock().ok()?;
    if cfg!(mobile) && !base.as_deref().is_some_and(local_audio::answers) {
        *base = start_local_audio(app);
    }
    base.clone()
}

/// Starts the server the player loads songs from where the webview needs one. It answers with
/// what the `asset`, `pcm` and `remote` schemes would.
fn start_local_audio(app: &AppHandle) -> Option<String> {
    if !local_audio::wanted() {
        return None;
    }
    let app = app.clone();
    let handler: local_audio::Handler = std::sync::Arc::new(move |kind, rest, range| {
        let scope = app.asset_protocol_scope();
        match kind {
            "file" => local_audio::respond_file(rest, range, |p| scope.is_allowed(p)),
            "pcm" => playback::respond(rest, range, |p| scope.is_allowed(p)),
            "remote" => tauri::async_runtime::block_on(stream::respond(&app, rest, range)),
            _ => tauri::http::Response::builder()
                .status(404)
                .body(Vec::new())
                .unwrap_or_default(),
        }
    });
    local_audio::start(handler)
        .inspect_err(|e| log::warn!("no local audio server, so songs will not play: {e}"))
        .ok()
}

/// Set when the library database was set up by a newer dubpl8 and was not opened.
struct LibraryGate(Option<db::NewerLibrary>);

/// Why the library was not opened, when a newer dubpl8 set it up; `None` when it is open.
#[tauri::command]
fn newer_library(gate: State<'_, LibraryGate>) -> Option<db::NewerLibrary> {
    gate.0
}

/// Opens the macOS Full Disk Access pane, for when the system blocks the library folder.
/// Windows and Linux have no such permission, so there it does nothing.
#[tauri::command]
#[cfg_attr(
    not(target_os = "macos"),
    expect(
        clippy::unnecessary_wraps,
        reason = "one command for every system: only the macOS one can fail"
    )
)]
fn open_privacy_settings() -> Result<(), Error> {
    #[cfg(target_os = "macos")]
    process::command("open")
        .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles")
        .spawn()?;
    Ok(())
}

// ---- tag editor --------------------------------------------------------------

/// Values already used in the library for a tag field, for the editor's pick lists.
#[tauri::command]
fn tag_values(state: State<'_, AppState>, field: String) -> Result<Vec<db::TagValue>, Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    db::tag_values(&conn, &field)
}

/// Adds a value to a tag field's pick list before any song uses it.
#[tauri::command]
fn tag_value_create(state: State<'_, AppState>, field: String, value: String) -> Result<(), Error> {
    if !tags::SUGGEST.contains(&field.as_str()) {
        return Err(Error::Msg(format!("cannot manage values of: {field}")));
    }
    let value = value.trim();
    if value.is_empty() {
        return Err(Error::Msg("a value needs a name".to_owned()));
    }
    with_db!(state, |c| db::create_tag_value(c, &field, value))
}

/// Replaces (or, with `to` unset, removes) values of a tag field in every song of the library.
#[tauri::command]
async fn tag_values_migrate(
    state: State<'_, AppState>,
    field: String,
    from: Vec<String>,
    to: Option<String>,
) -> Result<audit::FixReport, Error> {
    let root = library_root(&state)?;
    let to = to.map(|t| t.trim().to_owned()).filter(|t| !t.is_empty());
    if state.fixing.swap(true, Ordering::SeqCst) {
        return Err(Error::Msg("a fix is already running".to_owned()));
    }
    let _guard = SyncGuard(&state.fixing);
    {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        db::migrate_custom_values(&conn, &field, &from, to.as_deref())?;
    }
    let mut report = if device::this().streams_everything() {
        audit::FixReport::default()
    } else {
        let (r, field, from, to) = (root.clone(), field.clone(), from.clone(), to.clone());
        tauri::async_runtime::spawn_blocking(move || {
            tags::migrate(&r, &field, &from, to.as_deref())
        })
        .await
        .map_err(|e| Error::Msg(e.to_string()))??
    };
    {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        migrate_streamed_values(&conn, &field, &from, to.as_deref(), &mut report)?;
        libsync::streamed::refresh(&conn, &root, &state.data_dir.join("backups"))?;
    }
    refresh_after_fs_change(&state, root).await;
    Ok(report)
}

/// [`tags::migrate`] for the songs this device streams: the new values go to the shared library.
fn migrate_streamed_values(
    conn: &Connection,
    field: &str,
    from: &[String],
    to: Option<&str>,
    report: &mut audit::FixReport,
) -> Result<(), Error> {
    if !tags::SUGGEST.contains(&field) {
        return Err(Error::Msg(format!("cannot manage values of: {field}")));
    }
    for song in every_streamed_song(conn)? {
        let current = libsync::song_tags::streamed_values(conn, &song.audio_fp)?
            .remove(field)
            .flatten();
        let Some(new) = current.and_then(|c| tags::migrated(field, &c, from, to)) else {
            continue;
        };
        let edits = BTreeMap::from([(field.to_owned(), new)]);
        match libsync::song_tags::edit_streamed(conn, &song.audio_fp, &edits) {
            Ok(_) => report.fixed += 1,
            Err(e) => report.failed.push(audit::FixFailure {
                path: song.path.to_string_lossy().into_owned(),
                error: e.to_string(),
            }),
        }
    }
    Ok(())
}

/// Every song this device streams, with its place in the library folder.
fn every_streamed_song(conn: &Connection) -> Result<Vec<StreamedTags>, Error> {
    let mut stmt = conn.prepare_cached(
        "SELECT path, audio_fp FROM tracks
         WHERE file_state = 'streamed' AND audio_fp IS NOT NULL AND audio_fp <> ''",
    )?;
    Ok(stmt
        .query_map([], |r| {
            Ok(StreamedTags {
                path: PathBuf::from(r.get::<_, String>(0)?),
                audio_fp: r.get(1)?,
            })
        })?
        .collect::<Result<_, _>>()?)
}

/// A streamed song named among the paths of a tag command: it has no file to read or write, so
/// its tags are the shared library's (`libsync::song_tags`).
struct StreamedTags {
    path: PathBuf,
    audio_fp: String,
}

/// Splits `paths` into the streamed songs among them and the rest (files and folders). A folder
/// stays in the rest, to be read for its kept files, and its streamed songs come out as well:
/// they have no file under it to find. A folder that exists only as the place of streamed songs
/// is not left in the rest: there is nothing on disk to read.
fn split_streamed(
    conn: &Connection,
    paths: Vec<PathBuf>,
) -> Result<(Vec<StreamedTags>, Vec<PathBuf>), Error> {
    let all_streamed: Vec<(PathBuf, String)> = every_streamed_song(conn)?
        .into_iter()
        .map(|song| (song.path, song.audio_fp))
        .collect();
    let mut streamed: BTreeMap<PathBuf, String> = BTreeMap::new();
    let mut rest = Vec::new();
    for path in paths {
        if let Some((_, audio_fp)) = all_streamed.iter().find(|(own, _)| *own == path) {
            streamed.insert(path, audio_fp.clone());
            continue;
        }
        let below: Vec<&(PathBuf, String)> = all_streamed
            .iter()
            .filter(|(own, _)| own.starts_with(&path))
            .collect();
        for (own, audio_fp) in &below {
            streamed.insert(own.clone(), audio_fp.clone());
        }
        if below.is_empty() || path.exists() {
            rest.push(path);
        }
    }
    let streamed = streamed
        .into_iter()
        .map(|(path, audio_fp)| StreamedTags { path, audio_fp })
        .collect();
    Ok((streamed, rest))
}

/// The songs at or under `paths` with their tags: files as they are, streamed songs as the
/// shared library has them.
async fn tag_songs(state: &AppState, paths: Vec<PathBuf>) -> Result<Vec<tags::SongValues>, Error> {
    let root = library_root(state)?;
    let (streamed, rest) = split_streamed(&*state.db.lock().map_err(|_| Error::Lock)?, paths)?;
    let mut songs = tauri::async_runtime::spawn_blocking(move || tags::file_songs(&root, &rest))
        .await
        .map_err(|e| Error::Msg(e.to_string()))??;
    {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        for song in streamed {
            songs.push(tags::SongValues {
                values: libsync::song_tags::streamed_values(&conn, &song.audio_fp)?,
                path: song.path,
            });
        }
    }
    songs.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(songs)
}

/// Tags shared by every song at or under `paths` (songs and/or folders).
#[tauri::command]
async fn tags_read(
    state: State<'_, AppState>,
    paths: Vec<PathBuf>,
) -> Result<tags::TagView, Error> {
    Ok(tags::view(&tag_songs(&state, paths).await?))
}

/// What a tag edit would change per song, without writing anything.
#[tauri::command]
async fn tags_preview(
    state: State<'_, AppState>,
    paths: Vec<PathBuf>,
    edits: std::collections::BTreeMap<String, String>,
) -> Result<tags::Preview, Error> {
    tags::check_fields(&edits)?;
    tags::preview_songs(&tag_songs(&state, paths).await?, &edits)
}

/// Writes tag edits to one song or every song under a folder: into the files, and for a streamed
/// song into the shared library, whose row then shows them.
async fn write_tags(
    state: &AppState,
    root: &Path,
    paths: Vec<PathBuf>,
    edits: std::collections::BTreeMap<String, String>,
) -> Result<audit::FixReport, Error> {
    tags::check_fields(&edits)?;
    let (streamed, rest) = split_streamed(&*state.db.lock().map_err(|_| Error::Lock)?, paths)?;
    let (r, e) = (root.to_path_buf(), edits.clone());
    let mut report = tauri::async_runtime::spawn_blocking(move || tags::write(&r, &rest, &e))
        .await
        .map_err(|e| Error::Msg(e.to_string()))??;
    if streamed.is_empty() || edits.is_empty() {
        return Ok(report);
    }
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    for song in streamed {
        let failed = |error: String| audit::FixFailure {
            path: song.path.to_string_lossy().into_owned(),
            error,
        };
        match libsync::song_tags::edit_streamed(&conn, &song.audio_fp, &edits) {
            Ok(left_out) if left_out.is_empty() => report.fixed += 1,
            Ok(left_out) => report.failed.push(failed(format!(
                "a streamed song keeps {} in its analysis, not in tags",
                left_out.join(" and ")
            ))),
            Err(e) => report.failed.push(failed(e.to_string())),
        }
    }
    libsync::streamed::refresh(&conn, root, &state.data_dir.join("backups"))?;
    Ok(report)
}

/// The songs at or under `paths` for a lookup, by path. A streamed one comes with what the shared
/// library says of it, as it has no file here to read.
async fn songs_to_look_up(
    state: &AppState,
    root: PathBuf,
    paths: Vec<PathBuf>,
) -> Result<Vec<(PathBuf, Option<lookup::Song>)>, Error> {
    let (streamed, rest) = split_streamed(&*state.db.lock().map_err(|_| Error::Lock)?, paths)?;
    let mut songs: Vec<(PathBuf, Option<lookup::Song>)> =
        tauri::async_runtime::spawn_blocking(move || tags::songs(&root, &rest))
            .await
            .map_err(|e| Error::Msg(e.to_string()))??
            .into_iter()
            .map(|file| (file, None))
            .collect();
    {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        for song in streamed {
            let fields = libsync::song_tags::streamed_values(&conn, &song.audio_fp)?
                .into_iter()
                .filter_map(|(field, value)| Some((field, value?)))
                .collect();
            let looked_up = lookup::Song {
                fields,
                duration_ms: db::duration_of(&conn, &song.audio_fp)?,
                has_cover: libsync::song_tags::cover_of(&conn, &song.audio_fp)?.is_some(),
            };
            songs.push((song.path, Some(looked_up)));
        }
    }
    songs.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(songs)
}

/// Looks up the songs at or under `paths` in `MusicBrainz` and says, per song, which tags it
/// would give. Nothing is written. Emits `lookup-progress`; stops early on [`cancel_tag_lookup`],
/// returning the songs done so far.
#[tauri::command]
async fn tags_lookup(
    app: AppHandle,
    state: State<'_, AppState>,
    paths: Vec<PathBuf>,
    refresh: bool,
) -> Result<Vec<lookup::SongLookup>, Error> {
    lookup_allowed(&state)?;
    let root = library_root(&state)?;
    if state.lookup.running.swap(true, Ordering::SeqCst) {
        return Err(Error::Msg("a tag lookup is already running".to_owned()));
    }
    let _guard = SyncGuard(&state.lookup.running);
    state.lookup.cancelled.store(false, Ordering::SeqCst);

    let files = songs_to_look_up(&state, root, paths).await?;
    let source = lookup::musicbrainz::MusicBrainz::new(&state.http, &state.lookup.pace);
    let discogs = discogs(&state);
    let cache = lookup::Cache::new(&state.db, unix_now());
    let total = files.len();
    let mut looked_up = Vec::with_capacity(total);
    for (done, (file, streamed)) in files.into_iter().enumerate() {
        if state.lookup.cancelled.load(Ordering::SeqCst) {
            break;
        }
        let _ = app.emit("lookup-progress", lookup::Progress { done, total });
        let path = file.clone();
        let song = match streamed {
            Some(song) => Some(song),
            None => tauri::async_runtime::spawn_blocking(move || lookup::read_song(&path))
                .await
                .map_err(|e| Error::Msg(e.to_string()))?,
        };
        looked_up.push(lookup::song(&source, discogs.as_ref(), &cache, &file, song, refresh).await);
    }
    let _ = app.emit(
        "lookup-progress",
        lookup::Progress {
            done: looked_up.len(),
            total,
        },
    );
    Ok(looked_up)
}

/// Stops the running tag lookup after the song in progress.
#[tauri::command]
fn cancel_tag_lookup(state: State<'_, AppState>) {
    state.lookup.cancelled.store(true, Ordering::SeqCst);
}

const SETTING_LIBRARY_VIEW: &str = "library_view";

/// Library tab last used (`albums`, `songs` or `artists`), so it is open again after leaving.
#[tauri::command]
fn get_library_view(state: State<'_, AppState>) -> Result<Option<String>, Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    db::get_setting(&conn, SETTING_LIBRARY_VIEW)
}

#[tauri::command]
fn set_library_view(state: State<'_, AppState>, view: String) -> Result<(), Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    db::set_setting(&conn, SETTING_LIBRARY_VIEW, Some(&view))
}

const SETTING_PANEL_TABS: &str = "panel_tabs";

/// Tabs last picked in the song and album views (JSON), so the next one opens on the same tab.
#[tauri::command]
fn get_panel_tabs(state: State<'_, AppState>) -> Result<Option<String>, Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    db::get_setting(&conn, SETTING_PANEL_TABS)
}

#[tauri::command]
fn set_panel_tabs(state: State<'_, AppState>, tabs: String) -> Result<(), Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    db::set_setting(&conn, SETTING_PANEL_TABS, Some(&tabs))
}

/// A display preference (JSON) such as how a list is sorted, kept under `ui.<name>`.
#[tauri::command]
fn get_ui_setting(state: State<'_, AppState>, name: String) -> Result<Option<String>, Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    db::get_setting(&conn, &format!("ui.{name}"))
}

#[tauri::command]
fn set_ui_setting(state: State<'_, AppState>, name: String, value: String) -> Result<(), Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    db::set_setting(&conn, &format!("ui.{name}"), Some(&value))
}

const SETTING_TAG_CLIPBOARD: &str = "tag_clipboard";

/// Tags copied in the Files view (JSON), kept across restarts. `None` when nothing is copied.
#[tauri::command]
fn get_tag_clipboard(state: State<'_, AppState>) -> Result<Option<String>, Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    db::get_setting(&conn, SETTING_TAG_CLIPBOARD)
}

#[tauri::command]
fn set_tag_clipboard(state: State<'_, AppState>, json: Option<String>) -> Result<(), Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    db::set_setting(&conn, SETTING_TAG_CLIPBOARD, json.as_deref())
}

/// Writes tag edits (field -> value, empty clears) to one song or every song under a folder.
#[tauri::command]
async fn tags_write(
    state: State<'_, AppState>,
    paths: Vec<PathBuf>,
    edits: std::collections::BTreeMap<String, String>,
) -> Result<audit::FixReport, Error> {
    let root = library_root(&state)?;
    if state.fixing.swap(true, Ordering::SeqCst) {
        return Err(Error::Msg("a fix is already running".to_owned()));
    }
    let _guard = SyncGuard(&state.fixing);
    let report = write_tags(&state, &root, paths, edits).await?;
    refresh_after_fs_change(&state, root).await;
    Ok(report)
}

/// One song's tag edits, for [`tags_write_many`].
#[derive(serde::Deserialize)]
struct TagWrite {
    path: PathBuf,
    edits: std::collections::BTreeMap<String, String>,
}

/// Writes several songs' edits in one go (one rescan), used to undo a tag edit.
#[tauri::command]
async fn tags_write_many(
    state: State<'_, AppState>,
    items: Vec<TagWrite>,
) -> Result<audit::FixReport, Error> {
    let root = library_root(&state)?;
    if state.fixing.swap(true, Ordering::SeqCst) {
        return Err(Error::Msg("a fix is already running".to_owned()));
    }
    let _guard = SyncGuard(&state.fixing);
    let mut report = audit::FixReport::default();
    for item in items {
        let one = write_tags(&state, &root, vec![item.path], item.edits).await?;
        report.fixed += one.fixed;
        report.failed.extend(one.failed);
    }
    refresh_after_fs_change(&state, root).await;
    Ok(report)
}

/// Sets the front cover of a song, or of every song under a folder, from raw image bytes
/// (the request body). The target path travels URL-encoded in the `x-path` header.
#[tauri::command]
async fn tags_set_cover(
    app: AppHandle,
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> Result<tags::CoverReport, Error> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(Error::Msg("expected image bytes".to_owned()));
    };
    let bytes = bytes.clone();
    // Songs and/or folders, as a percent-encoded JSON array.
    let paths: Vec<PathBuf> = request
        .headers()
        .get("x-paths")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| percent_encoding::percent_decode_str(v).decode_utf8().ok())
        .and_then(|p| serde_json::from_str(&p).ok())
        .ok_or_else(|| Error::Msg("missing paths".to_owned()))?;
    write_cover(&app, &state, paths, bytes).await
}

/// Writes `bytes` as the front cover of the songs at or under `paths`, then drops their saved
/// thumbnails and rescans. A kept song's cover goes into its file; a streamed song's goes to the
/// shared library, which sends the picture and has every device that keeps the song write it in.
/// A folder every one of whose songs gets the cover also gets it as `cover.jpg` (or `.png`): in
/// the library folder, or on the shared library's destination for streamed songs; a cover file
/// already there is saved under `cover-backups` first.
async fn write_cover(
    app: &AppHandle,
    state: &State<'_, AppState>,
    paths: Vec<PathBuf>,
    bytes: Vec<u8>,
) -> Result<tags::CoverReport, Error> {
    let root = library_root(state)?;
    let name = tags::CoverBackupName::of_image(&bytes)?;
    if state.fixing.swap(true, Ordering::SeqCst) {
        return Err(Error::Msg("a fix is already running".to_owned()));
    }
    let _guard = SyncGuard(&state.fixing);
    let (streamed, rest) = split_streamed(&*state.db.lock().map_err(|_| Error::Lock)?, paths)?;
    let (r, backups, b) = (root.clone(), cover_backups(state), bytes.clone());
    let (files, mut report) =
        tauri::async_runtime::spawn_blocking(move || tags::write_cover(&r, &rest, &b, &backups))
            .await
            .map_err(|e| Error::Msg(e.to_string()))??;

    let covered: HashSet<PathBuf> = files
        .iter()
        .cloned()
        .chain(streamed.iter().map(|s| s.path.clone()))
        .collect();
    let (here, there) = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        whole_folders(&conn, &covered)?
    };
    let (backups, b) = (cover_backups(state), bytes.clone());
    let folder_report = tauri::async_runtime::spawn_blocking(move || {
        let mut previous = Vec::new();
        let mut failed = Vec::new();
        for dir in here {
            match tags::write_folder_cover(&dir, &b, &backups) {
                Ok(p) => previous.extend(p),
                Err(e) => failed.push(audit::FixFailure {
                    path: dir.to_string_lossy().into_owned(),
                    error: e.to_string(),
                }),
            }
        }
        (previous, failed)
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?;
    report.previous.extend(folder_report.0);
    report.failed.extend(folder_report.1);

    if !streamed.is_empty() {
        cover_streamed_songs(
            app,
            state,
            &root,
            &streamed,
            &there,
            &name,
            &bytes,
            &mut report,
        )
        .await?;
    }
    // A streamed song's thumbnail is filed under its own folder, like a kept one's.
    let shown: Vec<PathBuf> = covered.into_iter().collect();
    covers_changed(app, state, &shown, root).await;
    Ok(report)
}

/// The folders where every song (kept or streamed, not missing) is in `covered`: the ones that
/// hold a kept song, in the library folder, and the ones that hold a streamed song, below it.
fn whole_folders(
    conn: &Connection,
    covered: &HashSet<PathBuf>,
) -> Result<(Vec<PathBuf>, Vec<PathBuf>), Error> {
    let mut stmt =
        conn.prepare("SELECT path, file_state FROM tracks WHERE missing_since IS NULL")?;
    let rows = stmt.query_map([], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, db::FileState>(1)?))
    })?;
    // folder -> (every song covered, holds a kept one, holds a streamed one)
    let mut folders: HashMap<PathBuf, (bool, bool, bool)> = HashMap::new();
    for row in rows {
        let (path, file_state) = row?;
        let path = PathBuf::from(path);
        let Some(dir) = path.parent() else { continue };
        let entry = folders
            .entry(dir.to_path_buf())
            .or_insert((true, false, false));
        entry.0 &= covered.contains(&path);
        match file_state {
            db::FileState::Here => entry.1 |= covered.contains(&path),
            db::FileState::Streamed => entry.2 |= covered.contains(&path),
        }
    }
    let mut here = Vec::new();
    let mut there = Vec::new();
    for (dir, (whole, kept, streamed)) in folders {
        if whole && kept {
            here.push(dir.clone());
        }
        if whole && streamed {
            there.push(dir);
        }
    }
    here.sort();
    there.sort();
    Ok((here, there))
}

/// Sets the cover of streamed songs in the shared library and, for the folders in `folders`
/// (below `root`), puts it on the destination as the folder's cover file, after saving the one
/// there. Then sends the picture.
#[allow(clippy::too_many_arguments)]
async fn cover_streamed_songs(
    app: &AppHandle,
    state: &AppState,
    root: &Path,
    songs: &[StreamedTags],
    folders: &[PathBuf],
    name: &tags::CoverBackupName,
    bytes: &[u8],
    report: &mut tags::CoverReport,
) -> Result<(), Error> {
    let kept = shared_covers(state);
    std::fs::create_dir_all(&kept)?;
    std::fs::write(kept.join(name.as_str()), bytes)?;
    let target = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        for song in songs {
            match libsync::song_tags::set_streamed_cover(&conn, &song.audio_fp, name) {
                Ok(()) => report.fixed += 1,
                Err(e) => report.failed.push(audit::FixFailure {
                    path: song.path.to_string_lossy().into_owned(),
                    error: e.to_string(),
                }),
            }
        }
        library_destination(&conn)?
    };
    let Some(target) = target else {
        return Ok(());
    };
    let file_name = tags::folder_cover_name(bytes)?;
    let upload = kept.join(name.as_str());
    for dir in folders {
        let Some(rel) = libsync::files::RelPath::below(root, &dir.join(file_name)) else {
            continue;
        };
        if let Err(e) = put_folder_cover(state, &target, &rel, &upload).await {
            report.failed.push(audit::FixFailure {
                path: rel.parts().join("/"),
                error: format!("not put there: {e}"),
            });
        }
    }
    tauri::async_runtime::spawn(transfer_covers(app.clone(), SharedPlace::Target(target)));
    Ok(())
}

/// Puts the picture `upload` at `rel` on the destination, after saving the file there under
/// `destination-cover-backups`, in a folder named for the destination and the folder the cover
/// was in. A cover on the destination that could not be saved is not replaced. (Undo puts back
/// covers in the library folder only; the saved copy of one on the destination stays there, never
/// removed by the app, for a person to put back.)
async fn put_folder_cover(
    state: &AppState,
    target: &db::SyncTarget,
    rel: &libsync::files::RelPath,
    upload: &Path,
) -> Result<(), Error> {
    sync::refuse_newer_library(&state.http, target).await?;
    let backups = destination_cover_backups(state);
    std::fs::create_dir_all(&backups)?;
    let incoming = backups.join(unique_incoming_name());
    let fetched = sync::fetch_file(&state.http, target, rel.parts(), &incoming, None, None).await?;
    if must_save_before_replacing(fetched)? {
        let saved = std::fs::read(&incoming)
            .map_err(Error::from)
            .and_then(|held| {
                let saved = tags::CoverBackupName::of_image(&held)?;
                let folder = destination_cover_backup_folder(&backups, target.id, rel);
                std::fs::create_dir_all(&folder)?;
                std::fs::rename(&incoming, folder.join(saved.as_str()))?;
                Ok(())
            });
        if let Err(e) = saved {
            let _ = std::fs::remove_file(&incoming);
            return Err(e);
        }
    }
    sync::replace_file(&state.http, target, rel.parts(), upload).await
}

/// Whether the cover that was on the destination was fetched and has to be saved before the new
/// one goes there. Fails when a file in the way stopped the fetch: the cover on the destination
/// was not saved, so it must not be replaced.
fn must_save_before_replacing(fetched: sync::Fetch) -> Result<bool, Error> {
    match fetched {
        sync::Fetch::Downloaded => Ok(true),
        sync::Fetch::NotOnDestination => Ok(false),
        sync::Fetch::DestinationTaken => Err(Error::Msg(
            "the cover there could not be saved first, so it was left as it is".to_owned(),
        )),
    }
}

/// A file name no other download in `destination-cover-backups` has, even within the same second or from
/// another run.
fn unique_incoming_name() -> String {
    static COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    format!(
        "incoming-{}-{}-{}",
        std::process::id(),
        unix_now(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    )
}

/// Where the covers that were replaced are kept, so a cover change can be undone.
fn cover_backups(state: &AppState) -> PathBuf {
    state.data_dir.join("cover-backups")
}

/// Where the covers that were replaced on destinations are kept. Nothing removes them.
fn destination_cover_backups(state: &AppState) -> PathBuf {
    state.data_dir.join("destination-cover-backups")
}

/// The folder under `base` that holds the covers saved from the destination folder of `rel`:
/// the destination's id, then the folder's path with everything but letters and digits written
/// as `%` and the byte in hex, so the person can tell where each came from. A long path keeps
/// its end and gains a hash of the whole, so two folders never share one.
fn destination_cover_backup_folder(
    base: &Path,
    target_id: i64,
    rel: &libsync::files::RelPath,
) -> PathBuf {
    use std::fmt::Write;
    const LONGEST: usize = 100;
    let parts = rel.parts();
    let folder = parts.split_last().map_or(&[][..], |(_, folder)| folder);
    let mut encoded = String::new();
    for byte in folder.join("/").bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b' ') {
            encoded.push(char::from(byte));
        } else {
            let _ = write!(encoded, "%{byte:02X}");
        }
    }
    if encoded.len() > LONGEST {
        let hash = blake3::hash(folder.join("/").as_bytes()).to_hex();
        let end = encoded.len() - LONGEST;
        // The cut is on a byte boundary of ASCII text: `encoded` is ASCII.
        encoded = format!("{}-{}", &hash.as_str()[..16], &encoded[end..]);
    }
    if encoded.is_empty() {
        encoded.push_str("(top)");
    }
    base.join(target_id.to_string()).join(encoded)
}

/// After covers were rewritten: drops the songs' saved thumbnails and rescans.
async fn covers_changed(
    app: &AppHandle,
    state: &State<'_, AppState>,
    files: &[PathBuf],
    root: PathBuf,
) {
    if let Ok(dir) = device::cache_dir(app).map(|d| d.join("art")) {
        for f in files {
            art::forget(f, &dir);
        }
    }
    refresh_after_fs_change(state, root).await;
}

/// Puts back the covers a cover change replaced, from what that change reported.
#[tauri::command]
async fn tags_restore_covers(
    app: AppHandle,
    state: State<'_, AppState>,
    previous: Vec<tags::PreviousCover>,
) -> Result<audit::FixReport, Error> {
    let root = library_root(&state)?;
    if state.fixing.swap(true, Ordering::SeqCst) {
        return Err(Error::Msg("a fix is already running".to_owned()));
    }
    let _guard = SyncGuard(&state.fixing);
    let (r, backups) = (root.clone(), cover_backups(&state));
    let (files, report) =
        tauri::async_runtime::spawn_blocking(move || tags::restore_covers(&r, &previous, &backups))
            .await
            .map_err(|e| Error::Msg(e.to_string()))??;
    covers_changed(&app, &state, &files, root).await;
    Ok(report)
}

fn lookup_allowed(state: &AppState) -> Result<(), Error> {
    if with_db!(state, |c| db::service_on(c, lookup::SERVICE))? {
        Ok(())
    } else {
        Err(Error::Msg(
            "Tag lookup is off. Turn it on in Settings to search MusicBrainz.".to_owned(),
        ))
    }
}

/// Discogs as a second place to look, when the user has saved a token for it.
fn discogs(state: &AppState) -> Option<lookup::discogs::Discogs<'_>> {
    let token = lookup::discogs::load_token().ok().flatten()?;
    Some(lookup::discogs::Discogs::new(
        &state.http,
        &state.lookup.discogs_pace,
        &state.lookup.discogs_pages,
        token,
    ))
}

/// The front cover of `release`, from the source that knows the release.
async fn fetch_cover(
    state: &AppState,
    release: &lookup::ReleaseId,
    size: lookup::CoverSize,
) -> Result<Vec<u8>, Error> {
    use lookup::Source;
    match release {
        lookup::ReleaseId::MusicBrainz(_) => {
            lookup::musicbrainz::MusicBrainz::new(&state.http, &state.lookup.pace)
                .cover(release, size)
                .await
        }
        lookup::ReleaseId::Discogs(_) => {
            discogs(state)
                .ok_or_else(|| {
                    Error::Msg("Enter a Discogs token in Settings to use its covers".to_owned())
                })?
                .cover(release, size)
                .await
        }
    }
}

/// Whether a Discogs token is saved, which is what makes lookups ask Discogs too.
#[tauri::command]
fn discogs_token_saved() -> Result<bool, Error> {
    Ok(lookup::discogs::load_token()?.is_some())
}

/// Saves the user's Discogs token in the keychain, once Discogs has accepted it.
#[tauri::command]
async fn discogs_token_save(state: State<'_, AppState>, token: String) -> Result<(), Error> {
    let token = lookup::discogs::Token::parse(&token)?;
    lookup::discogs::Discogs::new(
        &state.http,
        &state.lookup.discogs_pace,
        &state.lookup.discogs_pages,
        token.clone(),
    )
    .check_token()
    .await?;
    lookup::discogs::save_token(&token)
}

#[tauri::command]
fn discogs_token_forget() {
    lookup::discogs::forget_token();
}

/// Fetches the front cover of `release` and sets it on the songs at or under `paths`, in
/// place of any cover they have. The caller has shown the user the new cover first.
#[tauri::command]
async fn tags_lookup_cover(
    app: AppHandle,
    state: State<'_, AppState>,
    paths: Vec<PathBuf>,
    release: lookup::ReleaseId,
) -> Result<tags::CoverReport, Error> {
    lookup_allowed(&state)?;
    let fetched = fetch_cover(&state, &release, lookup::CoverSize::Embedded).await?;
    let image = tauri::async_runtime::spawn_blocking(move || lookup::fit_cover(fetched))
        .await
        .map_err(|e| Error::Msg(e.to_string()))??;
    write_cover(&app, &state, paths, image).await
}

/// Finds the releases of the album the songs at or under `paths` belong to, going by the first
/// song's tags, to choose a cover from. Nothing is written.
#[tauri::command]
async fn cover_search(
    state: State<'_, AppState>,
    paths: Vec<PathBuf>,
    refresh: bool,
) -> Result<lookup::CoverSearch, Error> {
    lookup_allowed(&state)?;
    let root = library_root(&state)?;
    let first = songs_to_look_up(&state, root, paths)
        .await?
        .into_iter()
        .next();
    let terms = match first {
        Some((_, Some(song))) => Some(song),
        Some((path, None)) => {
            tauri::async_runtime::spawn_blocking(move || lookup::read_song(&path))
                .await
                .map_err(|e| Error::Msg(e.to_string()))?
        }
        None => None,
    }
    .and_then(|song| lookup::ReleaseTerms::from_tags(&song.fields))
    .ok_or_else(|| {
        Error::Msg("Needs an album or title tag, and an artist, to search with".to_owned())
    })?;
    let source = lookup::musicbrainz::MusicBrainz::new(&state.http, &state.lookup.pace);
    let cache = lookup::Cache::new(&state.db, unix_now());
    lookup::cover_search(&source, discogs(&state).as_ref(), &cache, terms, refresh).await
}

/// The small cover a `lookup-cover://` request asks for, by release id: what a match's cover
/// looks like, shown before anything is written.
async fn lookup_cover_response(app: &AppHandle, uri_path: &str) -> tauri::http::Response<Vec<u8>> {
    let not_found = || {
        tauri::http::Response::builder()
            .status(404)
            .body(Vec::new())
            .unwrap_or_default()
    };
    let state = app.state::<AppState>();
    let raw = uri_path.strip_prefix('/').unwrap_or(uri_path);
    let Ok(release) = lookup::ReleaseId::try_from(raw.to_owned()) else {
        return not_found();
    };
    if lookup_allowed(&state).is_err() {
        return not_found();
    }
    let image = fetch_cover(&state, &release, lookup::CoverSize::Thumbnail).await;
    image.map_or_else(
        |_| not_found(),
        |bytes| {
            let png = bytes.starts_with(b"\x89PNG");
            tauri::http::Response::builder()
                .header("Content-Type", if png { "image/png" } else { "image/jpeg" })
                .header("Cache-Control", "max-age=86400")
                .body(bytes)
                .unwrap_or_default()
        },
    )
}

// ---- library health ----------------------------------------------------------

/// Lists files that break the library conventions (see `audit`).
#[tauri::command]
async fn audit_library(state: State<'_, AppState>) -> Result<Vec<audit::Issue>, Error> {
    let root = library_root(&state)?;
    let ffmpeg = convert::find_ffmpeg().is_some();
    tauri::async_runtime::spawn_blocking(move || audit::audit(&root, ffmpeg))
        .await
        .map_err(|e| Error::Msg(e.to_string()))?
}

/// Files one song under the artist and album the user typed.
#[tauri::command]
async fn audit_place(
    state: State<'_, AppState>,
    path: PathBuf,
    artist: String,
    album: String,
) -> Result<(), Error> {
    let root = library_root(&state)?;
    let r = root.clone();
    tauri::async_runtime::spawn_blocking(move || audit::place_file(&r, &path, &artist, &album))
        .await
        .map_err(|e| Error::Msg(e.to_string()))??;
    refresh_after_fs_change(&state, root).await;
    Ok(())
}

/// Fixes the given files one by one; failures are reported per file and never undo the rest.
#[tauri::command]
async fn audit_fix(
    state: State<'_, AppState>,
    paths: Vec<PathBuf>,
) -> Result<audit::FixReport, Error> {
    let root = library_root(&state)?;
    if state.fixing.swap(true, Ordering::SeqCst) {
        return Err(Error::Msg("a fix is already running".to_owned()));
    }
    let _guard = SyncGuard(&state.fixing);
    let r = root.clone();
    let report = tauri::async_runtime::spawn_blocking(move || {
        audit::fix_all(&r, &paths, convert::find_ffmpeg().as_deref())
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?;
    refresh_after_fs_change(&state, root).await;
    Ok(report)
}

// ---- import folders ----------------------------------------------------------

/// Every import folder.
#[tauri::command]
fn import_folders(state: State<'_, AppState>) -> Result<Vec<db::ImportFolder>, Error> {
    with_db!(state, |c| db::import_folders(c))
}

/// Adds a folder to import from.
#[tauri::command]
fn import_add_folder(
    state: State<'_, AppState>,
    path: PathBuf,
    convert_aac: bool,
    auto_import: bool,
) -> Result<db::ImportFolder, Error> {
    if !path.is_dir() {
        return Err(Error::Msg(format!("not a folder: {}", path.display())));
    }
    let text = path
        .to_str()
        .ok_or_else(|| Error::Msg("path is not valid text".to_owned()))?;
    let folder = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        db::add_import_folder(&conn, text, convert_aac, auto_import)?
    };
    state.import_wake.notify_one();
    Ok(folder)
}

/// Saves a folder's switch and options.
#[tauri::command]
fn import_update_folder(state: State<'_, AppState>, folder: db::ImportFolder) -> Result<(), Error> {
    {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        db::update_import_folder(&conn, &folder)?;
    }
    state.import_wake.notify_one();
    Ok(())
}

/// Stops importing from a folder. Its files are never touched.
#[tauri::command]
fn import_remove_folder(state: State<'_, AppState>, id: db::ImportFolderId) -> Result<(), Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    db::remove_import_folder(&conn, id)
}

fn import_folder_of(state: &AppState, id: db::ImportFolderId) -> Result<db::ImportFolder, Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    db::import_folder(&conn, id)
}

/// Looks through a folder (and inside zips) for music that is not in the library. Files that
/// have not changed since the last scan of this folder come from the cache unless `fresh`.
/// Emits `import-progress` events while it works.
#[tauri::command]
async fn import_scan(
    app: AppHandle,
    state: State<'_, AppState>,
    folder: db::ImportFolderId,
    fresh: bool,
) -> Result<import::ImportScan, Error> {
    let folder = import_folder_of(&state, folder)?;
    scan_import_folder(&app, &state, Path::new(&folder.path), fresh).await
}

async fn scan_import_folder(
    app: &AppHandle,
    state: &AppState,
    folder: &Path,
    fresh: bool,
) -> Result<import::ImportScan, Error> {
    if !folder.is_dir() {
        return Err(Error::Msg(format!("not a folder: {}", folder.display())));
    }
    let key = folder.to_string_lossy().into_owned();
    let (known, cache, mut audio, unprinted, converted) = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        let saved = if fresh {
            None
        } else {
            db::get_import_cache(&conn, &key)?
        };
        (
            db::content_index(&conn)?,
            saved
                .map(|j| import::Cache::from_json(&j))
                .unwrap_or_default(),
            db::audio_index(&conn)?,
            db::tracks_without_audio_fp(&conn)?,
            db::converted_sources(&conn)?,
        )
    };
    let app = app.clone();
    let folder = folder.to_path_buf();
    let (found, json, printed) = tauri::async_runtime::spawn_blocking(move || {
        let report = |p: &import::Progress| {
            let _ = app.emit("import-progress", p);
        };
        // Library songs not fingerprinted yet, once each, so retagged copies can be recognised.
        let mut printed = Vec::with_capacity(unprinted.len());
        for (n, (id, path)) in unprinted.into_iter().enumerate() {
            if n % 16 == 0 {
                report(&import::Progress {
                    phase: "library",
                    done: n,
                    total: printed.capacity(),
                });
            }
            let fp = audioprint::audio_print_path(Path::new(&path)).unwrap_or_default();
            if !fp.is_empty() {
                audio.insert(fp.clone(), path);
            }
            printed.push((id, fp));
        }
        audio.remove("");
        let opts = import::Options {
            cached_only: false,
            report: &report,
            same_audio: &audio,
            converted: &converted,
        };
        let (found, next) = import::scan(&folder, &known, &cache, &opts);
        (found, next.to_json(), printed)
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?;
    let mut conn = state.db.lock().map_err(|_| Error::Lock)?;
    db::set_audio_fps(&mut conn, &printed)?;
    db::put_import_cache(&conn, &key, &json)?;
    Ok(found)
}

/// Moves files, zips or folders from an import folder to the Trash. Only paths inside that
/// folder are accepted, and never the folder itself.
#[tauri::command]
async fn import_trash(
    state: State<'_, AppState>,
    folder: db::ImportFolderId,
    paths: Vec<PathBuf>,
) -> Result<(), Error> {
    let folder = import_folder_of(&state, folder)?;
    tauri::async_runtime::spawn_blocking(move || fsops::trash(Path::new(&folder.path), &paths))
        .await
        .map_err(|e| Error::Msg(e.to_string()))?
}

/// What the last scan of a folder found, rebuilt from the cache without reading any file.
/// `None` when the folder was never scanned.
#[tauri::command]
async fn import_cached(
    state: State<'_, AppState>,
    folder: db::ImportFolderId,
) -> Result<Option<import::ImportScan>, Error> {
    let folder = PathBuf::from(import_folder_of(&state, folder)?.path);
    let key = folder.to_string_lossy().into_owned();
    let (known, saved, audio, converted) = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        (
            db::content_index(&conn)?,
            db::get_import_cache(&conn, &key)?,
            db::audio_index(&conn)?,
            db::converted_sources(&conn)?,
        )
    };
    let Some(json) = saved else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        let opts = import::Options {
            cached_only: true,
            report: &|_| {},
            same_audio: &audio,
            converted: &converted,
        };
        let cache = import::Cache::from_json(&json);
        Some(import::scan(&folder, &known, &cache, &opts).0)
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))
}

/// A local file the player can stream for an import candidate (zip entries are extracted
/// to the cache folder first).
#[tauri::command]
async fn import_preview(
    app: AppHandle,
    state: State<'_, AppState>,
    folder: db::ImportFolderId,
    src: import::SourceRef,
) -> Result<String, Error> {
    let folder = PathBuf::from(import_folder_of(&state, folder)?.path);
    let dir = device::cache_dir(&app)?.join("import-preview");
    let path = tauri::async_runtime::spawn_blocking(move || import::preview(&folder, &src, &dir))
        .await
        .map_err(|e| Error::Msg(e.to_string()))??;
    path.to_str()
        .map(str::to_owned)
        .ok_or_else(|| Error::Msg("path is not valid text".to_owned()))
}

/// Copies the chosen tracks into `library/Artist/Album/`, then rescans the library.
#[tauri::command]
async fn import_run(
    state: State<'_, AppState>,
    folder: db::ImportFolderId,
    groups: Vec<import::ImportRequest>,
) -> Result<import::ImportReport, Error> {
    let folder = import_folder_of(&state, folder)?;
    import_into_library(&state, &folder, groups).await
}

/// Covers from Apple for the bought songs among `groups` that come without one, when asking
/// Apple is switched on. Keyed by [`import::SourceRef::key`]. Songs in zips are left as they are.
async fn apple_covers_for(
    state: &AppState,
    groups: &[import::ImportRequest],
) -> HashMap<String, Vec<u8>> {
    let on = state
        .db
        .lock()
        .ok()
        .and_then(|c| db::service_on(&c, apple_art::SERVICE).ok())
        .unwrap_or(false);
    if !on {
        return HashMap::new();
    }
    let files: Vec<import::SourceRef> = groups
        .iter()
        .flat_map(|g| g.tracks.iter())
        .filter(|t| t.entry.is_none() && t.path.to_ascii_lowercase().ends_with(".m4a"))
        .cloned()
        .collect();
    let albums: Vec<(String, apple_art::AlbumId)> =
        tauri::async_runtime::spawn_blocking(move || {
            files
                .iter()
                .filter_map(|f| {
                    let bytes = std::fs::read(&f.path).ok()?;
                    if apple_art::has_cover(&bytes) {
                        return None;
                    }
                    apple_art::album_id(&bytes).map(|id| (f.key(), id))
                })
                .collect()
        })
        .await
        .unwrap_or_default();
    if albums.is_empty() {
        return HashMap::new();
    }
    let ids = albums.iter().map(|(_, id)| *id).collect();
    let found = match apple_art::covers(&state.http, &ids).await {
        Ok(found) => found,
        Err(e) => {
            log::warn!("could not fetch covers from Apple: {e}");
            return HashMap::new();
        }
    };
    albums
        .into_iter()
        .filter_map(|(key, id)| found.get(&id).map(|bytes| (key, bytes.clone())))
        .collect()
}

/// Brings the chosen songs of `folder` into the library as the folder says (converting AAC,
/// with covers from Apple when allowed), remembers converted songs, rescans the library and
/// records the run in the folder's history.
async fn import_into_library(
    state: &AppState,
    folder: &db::ImportFolder,
    groups: Vec<import::ImportRequest>,
) -> Result<import::ImportReport, Error> {
    let library = library_root(state)?;
    let ffmpeg = if folder.convert_aac {
        Some(convert::find_ffmpeg().ok_or_else(|| {
            Error::Msg("ffmpeg was not found, so AAC songs cannot be converted".to_owned())
        })?)
    } else {
        None
    };
    let started_at = unix_now();
    let items: Vec<String> = groups
        .iter()
        .filter(|g| !g.tracks.is_empty())
        .map(|g| format!("{} — {} ({} tracks)", g.artist, g.album, g.tracks.len()))
        .collect();
    let covers = apple_covers_for(state, &groups).await;
    let lib = library.clone();
    let source = PathBuf::from(&folder.path);
    let report = tauri::async_runtime::spawn_blocking(move || {
        let opts = import::RunOptions {
            convert_with: ffmpeg.as_deref(),
            covers,
        };
        import::run(&source, &lib, &groups, &opts)
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?;
    {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        for c in &report.converted {
            db::record_converted(&conn, c, started_at)?;
        }
    }
    if report.imported > 0 {
        refresh_after_fs_change(state, library).await;
    }
    if report.imported > 0 || !report.failed.is_empty() {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        db::record_activity(
            &conn,
            &db::Activity {
                source: folder.id.activity_source(),
                started_at,
                finished_at: unix_now(),
                ok: i64::try_from(report.imported).unwrap_or(0),
                failed: i64::try_from(report.failed.len()).unwrap_or(0),
                items,
                errors: report
                    .failed
                    .iter()
                    .map(|f| format!("{}: {}", f.file, f.error))
                    .collect(),
                ..db::Activity::default()
            },
        )?;
    }
    Ok(report)
}

/// How often folders that import everything are looked at, besides when they are added or
/// changed and at launch.
const AUTO_IMPORT_EVERY: std::time::Duration = std::time::Duration::from_secs(10 * 60);

/// Imports every new song from the folders set to import everything: at launch, whenever a
/// folder is added or changed, and every [`AUTO_IMPORT_EVERY`]. Songs come in as their folder
/// says, and new songs are then analysed like any other.
async fn auto_import_worker(app: AppHandle) {
    let state = app.state::<AppState>();
    tokio::time::sleep(std::time::Duration::from_secs(20)).await;
    loop {
        if let Err(e) = auto_import_once(&app, &state).await {
            log::warn!("automatic import failed: {e}");
        }
        let _ = tokio::time::timeout(AUTO_IMPORT_EVERY, state.import_wake.notified()).await;
    }
}

async fn auto_import_once(app: &AppHandle, state: &AppState) -> Result<(), Error> {
    if library_root(state).is_err() {
        return Ok(());
    }
    let folders = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        db::import_folders(&conn)?
    };
    for folder in folders.iter().filter(|f| f.enabled && f.auto_import) {
        let found = scan_import_folder(app, state, Path::new(&folder.path), false).await?;
        let groups: Vec<import::ImportRequest> = found
            .groups
            .into_iter()
            .map(|g| import::ImportRequest {
                tracks: g
                    .tracks
                    .into_iter()
                    .filter(|t| t.status == import::Status::New)
                    .map(|t| t.src)
                    .collect(),
                artist: g.artist,
                album: g.album,
                images: g.images,
            })
            .filter(|g| !g.tracks.is_empty())
            .collect();
        if !groups.is_empty() {
            import_into_library(state, folder, groups).await?;
            let _ = app.emit("import-folder-changed", folder.id);
        }
    }
    Ok(())
}

// ---- rekordbox ---------------------------------------------------------------

const SETTING_RB_PATH: &str = "rekordbox_xml_path";
const SETTING_RB_LAST: &str = "rekordbox_last_export";

/// What goes into the playlists part of the file: the chosen playlists, and each chosen tag as a
/// playlist. Before the first choice is saved, a file that exists holds every playlist (as dubpl8
/// used to export), so that is what it starts with.
fn rekordbox_selection_of(conn: &Connection) -> Result<db::ExportSelection, Error> {
    if let Some(saved) = db::export_selection(conn, db::RB_DESTINATION)? {
        return Ok(saved);
    }
    if db::get_setting(conn, SETTING_RB_PATH)?.is_none() {
        return Ok(db::ExportSelection::default());
    }
    Ok(db::ExportSelection {
        playlists: db::playlist_ids(conn)?,
        ..db::ExportSelection::default()
    })
}

#[derive(serde::Serialize, serde::Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
struct RekordboxLast {
    exported_at: Option<i64>,
    playlists: usize,
    tracks: usize,
    error: Option<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct RekordboxStatus {
    path: Option<String>,
    #[serde(flatten)]
    last: RekordboxLast,
}

fn rekordbox_status_of(conn: &Connection) -> Result<RekordboxStatus, Error> {
    let last = db::get_setting(conn, SETTING_RB_LAST)?
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();
    Ok(RekordboxStatus {
        path: db::get_setting(conn, SETTING_RB_PATH)?,
        last,
    })
}

fn store_last(conn: &Connection, last: &RekordboxLast) -> Result<(), Error> {
    let raw = serde_json::to_string(last).map_err(|e| Error::Msg(e.to_string()))?;
    db::set_setting(conn, SETTING_RB_LAST, Some(&raw))
}

/// Writes the rekordbox XML to the configured file, atomically so rekordbox never reads a
/// half-written library. `Ok(false)` when no file is configured. `record_ok` adds successful runs to the history; failures are always recorded.
fn export_inner(
    state: &AppState,
    record_ok: bool,
    tag_order: &smart_tree::TagOrder,
) -> Result<bool, Error> {
    let started_at = unix_now();
    let (path, tracks, playlists, tag_playlists, smart_playlists) = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        let Some(path) = db::get_setting(&conn, SETTING_RB_PATH)? else {
            return Ok(false);
        };
        let selection = rekordbox_selection_of(&conn)?;
        let (mut tracks, mut playlists) = db::export_data(&conn)?;
        // rekordbox plays the files the XML names; a streamed song has none here.
        tracks.retain(|t| t.file_state == db::FileState::Here);
        for t in &mut tracks {
            t.cues = t
                .audio_fp
                .as_deref()
                .map(|fp| db::cues_of(&conn, fp))
                .transpose()?
                .flatten()
                .unwrap_or_default();
            t.grid = t
                .audio_fp
                .as_deref()
                .and_then(|fp| anlz::load(&conn, fp))
                .and_then(|s| {
                    s.grid_bpm.map(|bpm| rekordbox::Grid {
                        bpm,
                        first_beat: s.first_beat,
                        bar_offset: s.bar_offset,
                    })
                });
        }
        playlists.retain(|p| p.id.is_none_or(|id| selection.playlists.contains(&id)));
        let tag_playlists = db::export_tag_playlists(&conn, &selection, tag_order)?;
        let smart_playlists: Vec<db::ExportPlaylist> = chosen_smart(&conn, &selection, tag_order)?
            .into_iter()
            .filter(|p| !p.track_ids.is_empty())
            .map(db::ExportPlaylist::from)
            .collect();
        (
            PathBuf::from(path),
            tracks,
            playlists,
            tag_playlists,
            smart_playlists,
        )
    };
    let xml = rekordbox::build_xml(&tracks, &playlists, &tag_playlists, &smart_playlists);
    let tmp = path.with_extension("xml.tmp");
    let written = std::fs::write(&tmp, xml).and_then(|()| std::fs::rename(&tmp, &path));

    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    let mut last: RekordboxLast = rekordbox_status_of(&conn)?.last;
    match written {
        Ok(()) => {
            last = RekordboxLast {
                exported_at: Some(unix_now()),
                playlists: playlists.len() + tag_playlists.len() + smart_playlists.len(),
                tracks: tracks.len(),
                error: None,
            };
            store_last(&conn, &last)?;
            if record_ok {
                db::record_activity(
                    &conn,
                    &db::Activity {
                        source: "rekordbox".to_owned(),
                        started_at,
                        finished_at: unix_now(),
                        ok: i64::try_from(tracks.len()).unwrap_or(0),
                        items: vec![format!(
                            "{} tracks · {} playlists",
                            tracks.len(),
                            playlists.len() + tag_playlists.len() + smart_playlists.len()
                        )],
                        ..db::Activity::default()
                    },
                )?;
            }
            Ok(true)
        }
        Err(e) => {
            let msg = format!("could not write {}: {e}", path.display());
            last.error = Some(msg.clone());
            store_last(&conn, &last)?;
            db::record_activity(
                &conn,
                &db::Activity {
                    source: "rekordbox".to_owned(),
                    started_at,
                    finished_at: unix_now(),
                    failed: 1,
                    errors: vec![msg],
                    ..db::Activity::default()
                },
            )?;
            Err(Error::Io(e))
        }
    }
}

#[tauri::command]
fn rekordbox_status(state: State<'_, AppState>) -> Result<RekordboxStatus, Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    rekordbox_status_of(&conn)
}

/// Chooses (or clears, with `None`) the XML file. Nothing is written until an export is asked for.
#[tauri::command]
fn rekordbox_set_path(
    state: State<'_, AppState>,
    path: Option<String>,
) -> Result<RekordboxStatus, Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    db::set_setting(&conn, SETTING_RB_PATH, path.as_deref())?;
    if path.is_none() {
        db::set_setting(&conn, SETTING_RB_LAST, None)?;
    }
    rekordbox_status_of(&conn)
}

#[tauri::command]
fn rekordbox_export(
    state: State<'_, AppState>,
    tag_order: smart_tree::TagOrder,
) -> Result<RekordboxStatus, Error> {
    if !export_inner(&state, true, &tag_order)? {
        return Err(Error::Msg(
            "choose where to save the rekordbox file first".to_owned(),
        ));
    }
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    rekordbox_status_of(&conn)
}

/// What the configured rekordbox file holds right now, read back from disk. `None` before a file
/// is chosen or written.
#[tauri::command]
fn rekordbox_library(state: State<'_, AppState>) -> Result<Option<rekordbox::Library>, Error> {
    let path = {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        db::get_setting(&conn, SETTING_RB_PATH)?
    };
    let Some(path) = path else {
        return Ok(None);
    };
    let xml = match std::fs::read_to_string(&path) {
        Ok(xml) => xml,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(Error::Io(e)),
    };
    rekordbox::read_library(&xml).map(Some).map_err(Error::Msg)
}

#[tauri::command]
fn rekordbox_selection(state: State<'_, AppState>) -> Result<db::ExportSelection, Error> {
    let conn = state.db.lock().map_err(|_| Error::Lock)?;
    rekordbox_selection_of(&conn)
}

/// Saves what to export and writes the file (recorded in the history).
#[tauri::command]
fn rekordbox_set_selection(
    state: State<'_, AppState>,
    selection: db::ExportSelection,
    tag_order: smart_tree::TagOrder,
) -> Result<db::ExportSelection, Error> {
    {
        let conn = state.db.lock().map_err(|_| Error::Lock)?;
        db::set_export_selection(&conn, db::RB_DESTINATION, &selection)?;
    }
    export_inner(&state, true, &tag_order)?;
    Ok(selection)
}

/// What an `art://` request asks for: a track id, or a path in the library (file browser).
enum ArtTarget {
    None,
    Track(i64),
    Path(PathBuf),
}

impl ArtTarget {
    fn parse(uri_path: &str) -> Self {
        let raw = uri_path.strip_prefix('/').unwrap_or(uri_path);
        if let Ok(id) = raw.parse::<i64>() {
            return Self::Track(id);
        }
        percent_encoding::percent_decode_str(raw)
            .decode_utf8()
            .map_or(Self::None, |p| Self::Path(PathBuf::from(p.as_ref())))
    }
}

/// The audio file whose artwork represents `path` (itself, or the first track inside a folder).
/// Only paths inside the library folder qualify, and songs on a mounted drive (for the review of
/// an export, which lists songs only the drive has).
fn fs_art_source(state: &AppState, path: &Path) -> Option<String> {
    if usb::on_drive(path)
        && !path
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir))
        && scan::is_audio(path)
        && path.is_file()
    {
        return path.to_str().map(str::to_owned);
    }
    let root = library_root(state).ok()?;
    let resolved = fsops::inside(&root, path).ok()?;
    let track = if resolved.is_dir() {
        fsops::first_audio(&resolved)?
    } else if scan::is_audio(&resolved) {
        resolved
    } else {
        return None;
    };
    track.to_str().map(str::to_owned)
}

/// How many covers are fetched from the destination at once: a page of albums asks for all of
/// its covers together.
static ART_FETCHES: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(4);

/// A streamed song's cover, from the first place that has it: the picture the shared library
/// names, when this device has it; the song's file in the stream cache; that picture on the
/// destination; the song's own file there, of which only the tags are read. Runs on a thread of
/// its own (it waits for the network).
fn streamed_art(
    app: &AppHandle,
    state: &AppState,
    song: &StreamedFile,
    cache: &Path,
) -> Option<Vec<u8>> {
    let (name, target) = {
        let conn = state.db.lock().ok()?;
        (
            libsync::song_tags::cover_of(&conn, &song.audio_fp)
                .ok()
                .flatten(),
            db::get_targets(&conn, Some(&[song.target_id]))
                .ok()
                .and_then(|targets| targets.into_iter().next()),
        )
    };
    let cached = || {
        stream_cache_of(app)
            .ok()?
            .peek(&song.audio_fp, song.extension())
    };
    let Some(name) = name else {
        let root = library_root(state).ok()?;
        let folder = song.rel.under(&root).parent()?.to_path_buf();
        return match cached() {
            Some(file) => art::thumbnail_in(&file, &folder, cache),
            None => art::fetched_thumbnail(&folder, cache, || match &target {
                Some(target) => embedded_on_destination(state, target, song),
                None => remote_art::Embedded::Unreadable,
            }),
        };
    };
    art::named_thumbnail(name.as_str(), cache, || {
        let is_it = |bytes: Vec<u8>| {
            let is_it = name.names(&bytes);
            (bytes, is_it)
        };
        if let Ok(bytes) = std::fs::read(shared_covers(state).join(name.as_str())) {
            return Some(is_it(bytes));
        }
        let in_file = cached().and_then(|file| tags::front_cover(&file));
        if let Some((found, bytes)) = &in_file
            && *found == name
        {
            return Some((bytes.clone(), true));
        }
        let target = target?;
        let sent = tauri::async_runtime::block_on(async {
            let _turn = ART_FETCHES.acquire().await.ok()?;
            sync::fetch_cover(&state.http, &target, &name).await.ok()?
        });
        if let Some(bytes) = sent {
            return Some((bytes, true));
        }
        if let Some((_, bytes)) = in_file {
            return Some((bytes, false));
        }
        match embedded_on_destination(state, &target, song) {
            remote_art::Embedded::Found(bytes) => Some(is_it(bytes)),
            _ => None,
        }
    })
}

/// The cover inside a streamed song's file on the destination.
fn embedded_on_destination(
    state: &AppState,
    target: &db::SyncTarget,
    song: &StreamedFile,
) -> remote_art::Embedded {
    let Ok(_turn) = tauri::async_runtime::block_on(ART_FETCHES.acquire()) else {
        return remote_art::Embedded::Unreadable;
    };
    let size = tauri::async_runtime::block_on(sync::remote_file_size(
        &state.http,
        target,
        song.rel.parts(),
    ));
    match size {
        Ok(Some(size)) => remote_art::embedded(size, |start, len| {
            tauri::async_runtime::block_on(sync::read_remote_range(
                &state.http,
                target,
                song.rel.parts(),
                start,
                len,
            ))
            .ok()
        }),
        // Not there yet, or out of reach.
        _ => remote_art::Embedded::Unreadable,
    }
}

/// A song's cover as a small JPEG.
fn cover_of_track(app: &AppHandle, track_id: i64) -> Option<Vec<u8>> {
    let state = app.state::<AppState>();
    let cache = device::cache_dir(app).ok()?.join("art");
    let source = source_of(&*state.db.lock().ok()?, track_id).ok()?;
    match source {
        Source::File(path) => art::thumbnail(Path::new(&path), &cache),
        Source::Streamed(song) => streamed_art(app, &state, &song, &cache),
    }
}

fn art_response(app: &AppHandle, target: ArtTarget) -> tauri::http::Response<Vec<u8>> {
    let not_found = || {
        tauri::http::Response::builder()
            .status(404)
            .body(Vec::new())
            .unwrap_or_default()
    };
    let state = app.state::<AppState>();
    let Ok(cache) = device::cache_dir(app).map(|d| d.join("art")) else {
        return not_found();
    };
    let bytes = match target {
        ArtTarget::None => None,
        ArtTarget::Track(id) => cover_of_track(app, id),
        ArtTarget::Path(p) => {
            fs_art_source(&state, &p).and_then(|p| art::thumbnail(Path::new(&p), &cache))
        }
    };
    bytes.map_or_else(not_found, |b| {
        tauri::http::Response::builder()
            .header("Content-Type", "image/jpeg")
            .header("Cache-Control", "max-age=31536000")
            .body(b)
            .unwrap_or_default()
    })
}

/// How many of this device's edits the shared library does not have yet.
#[tauri::command]
fn unsent_changes(state: State<'_, AppState>) -> Result<usize, Error> {
    with_db!(state, |c| libsync::auto::unsent(c))
}

/// Asks for a USB drive in the system's picker and lists it from then on; `None` when cancelled.
#[tauri::command]
async fn phone_pick_drive() -> Result<Option<usb::Drive>, Error> {
    #[cfg(target_os = "ios")]
    return Ok(manplay_phone::pick_drive().await?.map(usb::Drive::from));
    #[cfg(not(target_os = "ios"))]
    Err(only_on_a_phone())
}

/// Stops listing a picked drive. Nothing on it changes.
#[tauri::command]
async fn phone_forget_drive(state: State<'_, AppState>, mount: PathBuf) -> Result<(), Error> {
    check_no_usb_export(&state.usb_exporting)?;
    #[cfg(target_os = "ios")]
    return Ok(manplay_phone::forget_drive(&mount).await?);
    #[cfg(not(target_os = "ios"))]
    {
        let _ = mount;
        Err(only_on_a_phone())
    }
}

/// Asks for a picture from the photo library and answers with its bytes, empty when cancelled.
#[tauri::command]
async fn phone_pick_picture() -> Result<tauri::ipc::Response, Error> {
    #[cfg(target_os = "ios")]
    {
        let Some(file) = manplay_phone::pick_picture().await? else {
            return Ok(tauri::ipc::Response::new(Vec::new()));
        };
        let bytes = file_picker::read_image(&file);
        let _ = std::fs::remove_file(&file);
        return Ok(tauri::ipc::Response::new(bytes?));
    }
    #[cfg(not(target_os = "ios"))]
    Err(only_on_a_phone())
}

/// Opens an address in the app it belongs to; `false` when no app takes it.
#[tauri::command]
async fn phone_open_url(url: String) -> Result<bool, Error> {
    #[cfg(target_os = "ios")]
    return Ok(manplay_phone::open_url(&url).await?);
    #[cfg(not(target_os = "ios"))]
    {
        let _ = url;
        Err(only_on_a_phone())
    }
}

#[cfg(not(target_os = "ios"))]
fn only_on_a_phone() -> Error {
    Error::Msg("only a phone does this".to_owned())
}

/// Listens to the system's player and to the app being left and opened.
#[cfg(target_os = "ios")]
async fn listen_to_the_phone(app: AppHandle) {
    if let Err(e) = manplay_phone::learn_model().await {
        log::warn!("the phone did not say what it is: {e}");
    }
    let (heard, mut events) = tokio::sync::mpsc::unbounded_channel();
    let for_app = app.clone();
    let listening = manplay_phone::listen(
        move |event| {
            let _ = heard.send(event);
        },
        move |event| match event {
            manplay_phone::AppEventKind::Left => {
                tauri::async_runtime::spawn(sync_before_sleep(for_app.clone()));
            }
            manplay_phone::AppEventKind::Opened => {
                let state = for_app.state::<AppState>();
                state.libsync_focused.store(true, Ordering::SeqCst);
                state.libsync_wake.notify_one();
            }
        },
    )
    .await;
    if let Err(e) = listening {
        log::warn!("the phone's player cannot be heard: {e}");
        return;
    }
    if let Ok(cache) = stream_cache_of(&app)
        && let Err(e) = manplay_phone::leave_out_of_backup(cache.kept_dir()).await
    {
        log::warn!("kept songs may be in the iCloud backup: {e}");
    }
    while let Some(event) = events.recv().await {
        if let Err(e) = player::heard(&app, event).await {
            log::warn!("player: {e}");
        }
    }
}

/// The app was left: sends the edits the shared library does not have yet at once, as the phone
/// may be locked before the usual wait after an edit is over. What does not make it goes the next
/// time the app is open.
#[cfg(target_os = "ios")]
async fn sync_before_sleep(app: AppHandle) {
    let state = app.state::<AppState>();
    let waiting = || {
        state
            .db
            .lock()
            .is_ok_and(|conn| libsync::auto::unsent(&conn).is_ok_and(|left| left > 0))
    };
    // Another sync may hold the library, and may have started before the last edit.
    for _ in 0..40 {
        if !waiting() {
            break;
        }
        let place = shared_place(&state).ok().flatten();
        let Some(place) = place else { break };
        if let Some(last) = auto_sync_library(&app, &state, place).await {
            let failed = last.failed;
            remember_library_sync(&app, &state, last);
            if failed {
                break;
            }
        } else {
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        }
    }
    let _ = manplay_phone::done_after_leaving().await;
}

/// Starts the work this device does in the background. Without a library folder there is nothing
/// to print again, to compare with destinations, or to import into.
fn start_workers(app: &AppHandle) {
    // First, so a restore that goes on has the destinations before any other work looks at them.
    backup::restore::resume(app);
    tauri::async_runtime::spawn(libsync_worker(app.clone()));
    tauri::async_runtime::spawn(analysis_worker(app.clone()));
    #[cfg(target_os = "ios")]
    tauri::async_runtime::spawn(listen_to_the_phone(app.clone()));
    if device::this().streams_everything() {
        return;
    }
    tauri::async_runtime::spawn(reprint_audio_fps(app.clone()));
    tauri::async_runtime::spawn(scan_worker(app.clone()));
    tauri::async_runtime::spawn(auto_import_worker(app.clone()));
    tauri::async_runtime::spawn(backup::worker::work(app.clone()));
}

/// # Panics
/// Panics if the Tauri application fails to start.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
#[allow(clippy::expect_used)]
#[expect(
    clippy::too_many_lines,
    reason = "one builder chain: plugins, setup and the list of commands"
)]
pub fn run() {
    launch_mark("the app started");
    let builder = tauri::Builder::default();
    // The former identifier's folders move first, before any other plugin makes the new ones.
    // A phone keeps no folders outside its own app, so there is nothing to move there.
    #[cfg(desktop)]
    let builder = builder
        .plugin(former_identifier::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());
    #[cfg(target_os = "ios")]
    let builder = builder.plugin(manplay_phone::init());
    builder
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Focused(true))
                && let Some(state) = window.try_state::<AppState>()
            {
                state.libsync_focused.store(true, Ordering::SeqCst);
                state.libsync_wake.notify_one();
            }
        })
        .on_page_load(|_, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Finished {
                launch_mark("the page loaded");
            }
        })
        .plugin(tauri_plugin_clipboard_manager::init())
        .register_asynchronous_uri_scheme_protocol("art", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            let target = ArtTarget::parse(request.uri().path());
            std::thread::spawn(move || responder.respond(art_response(&app, target)));
        })
        .register_asynchronous_uri_scheme_protocol("lookup-cover", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            let path = request.uri().path().to_owned();
            tauri::async_runtime::spawn(async move {
                responder.respond(lookup_cover_response(&app, &path).await);
            });
        })
        .register_asynchronous_uri_scheme_protocol("pcm", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            let path = request.uri().path().to_owned();
            let range = request
                .headers()
                .get("range")
                .and_then(|v| v.to_str().ok())
                .map(str::to_owned);
            tauri::async_runtime::spawn_blocking(move || {
                let scope = app.asset_protocol_scope();
                responder.respond(playback::respond(&path, range.as_deref(), |p| {
                    scope.is_allowed(p)
                }));
            });
        })
        .register_asynchronous_uri_scheme_protocol("remote", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            let path = request.uri().path().to_owned();
            let range = request
                .headers()
                .get("range")
                .and_then(|v| v.to_str().ok())
                .map(str::to_owned);
            tauri::async_runtime::spawn(async move {
                responder.respond(stream::respond(&app, &path, range.as_deref()).await);
            });
        })
        .setup(|app| {
            let dir = device::data_dir(app.handle())?;
            std::fs::create_dir_all(&dir)?;
            // A restored library takes the database's place while nothing has it open.
            let restore = backup::restore::at_launch(&dir, unix_now(), &fsops::trash_unattended);
            // A database a newer dubpl8 set up is left alone: the app runs on an empty one in
            // memory, starts no background work, and the window only says to update.
            let (conn, newer) = match db::open(&dir.join("library.db")) {
                Ok(conn) => (conn, None),
                Err(Error::NewerLibrary(newer)) => {
                    log::warn!("library.db is of a newer layout: {newer:?}");
                    (db::open(Path::new(":memory:"))?, Some(newer))
                }
                Err(e) => return Err(e.into()),
            };
            // Before anyone can delete a song: what was removed until now waits for a person.
            libsync::removals::begin(&conn)?;
            app.manage(LibraryGate(newer));
            app.manage(LocalAudio(Mutex::new(start_local_audio(app.handle()))));
            app.manage(player::Player::default());
            if let Some(root) =
                root_setting(&conn)?.filter(|_| !device::this().streams_everything())
            {
                allow_assets(app.handle(), Path::new(&root));
            }
            // The stream cache's files play like the library's own.
            match stream_cache_of(app.handle()) {
                Ok(cache) => {
                    allow_assets(app.handle(), cache.dir());
                    allow_assets(app.handle(), cache.kept_dir());
                }
                Err(e) => log::warn!("no stream cache: {e}"),
            }
            let http = reqwest::Client::builder()
                .connect_timeout(std::time::Duration::from_secs(5))
                .build()
                .map_err(|e| Error::Msg(e.to_string()))?;
            let scan_http = reqwest::Client::builder()
                .connect_timeout(std::time::Duration::from_secs(5))
                .read_timeout(sync_scans::STALLED_AFTER)
                .build()
                .map_err(|e| Error::Msg(e.to_string()))?;
            app.manage(AppState {
                db: Mutex::new(conn),
                data_dir: dir.clone(),
                http,
                scan_http,
                syncing: AtomicBool::new(false),
                fixing: AtomicBool::new(false),
                analyzing: AtomicBool::new(false),
                usb_exporting: AtomicBool::new(false),
                usb_libraries: usb_library_cache::UsbLibraryCache::default(),
                cancel_analysis: AtomicBool::new(false),
                lookup: lookup::Session::default(),
                scans: Mutex::new(sync_scans::ScanStore::default()),
                scan_wake: tokio::sync::Notify::new(),
                analysis_wake: tokio::sync::Notify::new(),
                import_wake: tokio::sync::Notify::new(),
                destination_io: tokio::sync::Mutex::new(()),
                next_action_id: AtomicU32::new(0),
                songs_unread: AtomicBool::new(false),
                library_changed: Mutex::new(None),
                wf_misses: libsync::waveforms::Misses::default(),
                wf_filling: AtomicBool::new(false),
                wf_again: AtomicBool::new(false),
                jellyfin_plans: Mutex::new(HashMap::new()),
                jellyfin_pushing: tokio::sync::Mutex::new(()),
                libsync_io: tokio::sync::Mutex::new(()),
                libsync_wake: tokio::sync::Notify::new(),
                libsync_asked: AtomicBool::new(false),
                libsync_focused: AtomicBool::new(false),
                libsync_last: Mutex::new(None),
                backups: backup::worker::Worker::default(),
                restore,
            });
            if newer.is_some() {
                return Ok(());
            }
            start_workers(app.handle());
            launch_mark("the backend is set up");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            device,
            scan_library,
            get_library_root,
            library_status,
            list_missing,
            list_duplicates,
            list_carry_candidates,
            carry_over,
            dismiss_carry,
            remove_missing_now,
            rescan_library,
            reset_library,
            list_tracks,
            analyze_tracks,
            cancel_analysis,
            is_analyzing,
            analysis_settings,
            set_analysis_settings,
            analysis_failures,
            usb_drives,
            playback_needs_decoding,
            local_audio_base,
            usb_library,
            usb_formats,
            export_to_usb,
            usb_edit_playlists,
            usb_reset,
            usb_eject,
            usb_reveal,
            usb_backups,
            usb_delete_backups,
            set_beat_grid,
            track_cues,
            edit_track_cues,
            list_differing_cues,
            choose_cues,
            unchoose_cues,
            track_analysis,
            is_exporting_to_usb,
            save_analysis_to_files,
            set_tempo_key,
            list_playlists,
            create_playlist,
            create_tag,
            default_scope,
            set_default_scope,
            name_templates,
            set_name_templates,
            export_emoji,
            set_export_emoji,
            libsync_rename,
            rename_playlist,
            delete_playlist,
            add_to_playlist,
            move_in_playlist,
            remove_from_playlist,
            playlist_tracks,
            playlists_holding,
            list_tags,
            tag_tracks,
            untag_track,
            delete_tag,
            migrate_library_tags,
            tailscale_status,
            drive_list,
            list_sync_targets,
            add_sync_target,
            add_r2_target,
            update_sync_target,
            libsync_inspect,
            libsync_inspect_folder,
            libsync_join_folder,
            libsync_status,
            libsync_set_auto,
            libsync_sync_now,
            libsync_decide_deletes,
            list_library_changes,
            list_file_removals,
            list_removed_songs,
            restore_removed_songs,
            keep_file_removals,
            apply_file_removals,
            undo_library_changes,
            libsync_home,
            libsync_join,
            libsync_leave,
            backup::worker::backup_views,
            backup::worker::backup_now,
            backup::worker::backup_allow_removals,
            backup::worker::backup_allow_replacing,
            backup::worker::choose_backup,
            backup::restore::restore_view,
            backup::restore::restore_contents,
            backup::restore::start_restore,
            backup::restore::retry_restore,
            backup::restore::stop_restore,
            backup::restore::dismiss_restored,
            backup::restore::take_over_backup,
            streamed_songs,
            remove_unavailable_streamed_songs,
            get_device_name,
            set_device_name,
            list_clashes,
            list_recently_deleted,
            restore_deleted,
            clash_combine_preview,
            resolve_clash,
            share_preview,
            share_item,
            private_preview,
            make_private,
            set_item_hidden,
            set_tag_icon,
            set_tag_one_of,
            set_export_name,
            smart_local_tags,
            libsync_run,
            remove_sync_target,
            jellyfin_settings,
            jellyfin_probe,
            jellyfin_save,
            jellyfin_forget,
            jellyfin_check_songs,
            jellyfin_destinations,
            jellyfin_set_selection,
            jellyfin_server_playlists,
            jellyfin_plan,
            jellyfin_push,
            sync_history,
            sync_run_files,
            edit_history,
            edit_history_devices,
            activity_history,
            service_flags,
            set_service_enabled,
            dismiss_activity,
            dismiss_sync_runs,
            sync_scans,
            sync_scan,
            sync_ignore,
            sync_unignore,
            sync_rescan,
            sync_apply,
            remote_list,
            remote_download,
            remote_upload,
            remote_move,
            remote_dir_sizes,
            remote_pull,
            remote_verify,
            is_syncing,
            rekordbox_status,
            rekordbox_set_path,
            rekordbox_export,
            rekordbox_library,
            rekordbox_selection,
            usb_export_selection,
            smart_playlists,
            smart_playlist_save,
            smart_playlist_delete,
            smart_playlist_preview,
            smart_tree,
            smart_folder_create,
            smart_folder_rename,
            smart_folder_set_group_by,
            smart_folder_delete,
            smart_folder_share_preview,
            smart_folder_share,
            smart_folder_private_preview,
            smart_folder_make_private,
            smart_item_move,
            usb_export_preview,
            export_word_tags,
            export_lists,
            export_list_songs,
            rekordbox_set_selection,
            clipboard_read_text,
            picker_places,
            picker_list,
            picker_make_dir,
            picker_read_image,
            fs_list,
            fs_dir_sizes,
            fs_reveal,
            fs_make_dir,
            fs_rename,
            fs_move,
            fs_copy,
            fs_trash,
            fs_undo_create,
            trash_duplicates,
            open_privacy_settings,
            newer_library,
            new_shared_songs,
            stream_source,
            stream_prefetch,
            stream_cache_usage,
            set_stream_cache_limit,
            empty_stream_cache,
            keep_songs,
            set_playlist_kept,
            stream_only,
            set_new_shared_songs,
            audit_library,
            tags_read,
            tag_values,
            tag_value_create,
            tag_values_migrate,
            tags_preview,
            tags_lookup,
            tags_lookup_cover,
            tags_restore_covers,
            cover_search,
            cancel_tag_lookup,
            discogs_token_saved,
            discogs_token_save,
            discogs_token_forget,
            get_library_view,
            set_library_view,
            get_panel_tabs,
            set_panel_tabs,
            get_ui_setting,
            import_trash,
            set_ui_setting,
            get_tag_clipboard,
            set_tag_clipboard,
            player::player_play,
            player::player_set_queue,
            player::player_next,
            player::player_previous,
            player::player_resume,
            player::player_pause,
            player::player_seek,
            player::player_set_repeat,
            player::player_state,
            player::player_session,
            player::player_set_source,
            phone_pick_drive,
            phone_forget_drive,
            phone_pick_picture,
            phone_open_url,
            phone_feel::phone_page_shown,
            phone_feel::phone_haptic,
            phone_feel::phone_set_theme,
            unsent_changes,
            tags_write,
            tags_write_many,
            tags_set_cover,
            audit_fix,
            audit_place,
            import_folders,
            import_add_folder,
            import_update_folder,
            import_remove_folder,
            import_scan,
            import_cached,
            import_preview,
            import_run,
            perform::commands::perform_start,
            perform::commands::perform_outputs,
            perform::commands::perform_set_output,
            perform::commands::perform_stop,
            perform::commands::perform_control,
            perform::commands::perform_load
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
#[allow(clippy::expect_used, clippy::unused_self)] // test fixtures: panicking is the failure mode
mod tests {
    use super::*;

    #[test]
    fn analysis_edits_round_bpm_and_pick_key_notation() {
        let result = db::AnalysisResult {
            path: "/a.mp3".into(),
            bpm: Some(127.6),
            key: Some("Am".into()),
        };
        let musical = analysis_edits(&result, KeyFormat::Musical);
        assert_eq!(musical.get("bpm").map(String::as_str), Some("128"));
        assert_eq!(musical.get("key").map(String::as_str), Some("Am"));
        let camelot = analysis_edits(&result, KeyFormat::Camelot);
        assert_eq!(camelot.get("key").map(String::as_str), Some("8A"));

        let only_key = db::AnalysisResult {
            bpm: None,
            ..result
        };
        assert!(!analysis_edits(&only_key, KeyFormat::Musical).contains_key("bpm"));
    }

    #[test]
    fn a_file_is_the_expected_song_only_when_its_fingerprint_matches() {
        for (found, expected, same) in [
            (Some("fp1"), "fp1", true),
            (Some("fp2"), "fp1", false),
            (None, "fp1", false),
            (Some(""), "", false),
            (None, "", false),
        ] {
            assert_eq!(is_same_audio(found, expected), same, "{found:?} {expected}");
        }
    }

    #[test]
    fn a_song_whose_file_cannot_be_trashed_stays_kept() {
        let dir = std::env::temp_dir().join(format!("manplay-stream-one-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let (root, outside) = (dir.join("library"), dir.join("elsewhere"));
        std::fs::create_dir_all(&root).expect("root");
        std::fs::create_dir_all(&outside).expect("outside");
        let file = outside.join("song.mp3");
        std::fs::write(&file, b"audio").expect("file");
        let conn = db::open(Path::new(":memory:")).expect("db");
        conn.execute(
            "INSERT INTO tracks (id, path, artist, album, title, size, audio_fp)
             VALUES (1, ?1, 'a', 'b', 't', 5, 'fp1')",
            [file.to_string_lossy()],
        )
        .expect("track");
        assert!(stream_one(&conn, &root, 1, &file).is_err());
        let state: db::FileState = conn
            .query_row("SELECT file_state FROM tracks WHERE id = 1", [], |r| {
                r.get(0)
            })
            .expect("state");
        assert_eq!(state, db::FileState::Here, "the row is put back");
        assert!(file.exists(), "the file is untouched");
    }

    #[test]
    fn the_size_of_a_list_counts_each_of_its_songs_once_and_empty_lists_are_left_out() {
        let list = |id: i64, ids: &[i64]| {
            let origin = usb_export::Origin::Playlist { id };
            usb_export::SourcePlaylist::at_top(origin, format!("Set {id}"), ids.to_vec())
        };
        let got = sizes_of_lists(
            &HashMap::from([(1, 10), (2, 200)]),
            vec![list(1, &[1, 2, 1]), list(2, &[]), list(3, &[2])],
        );
        assert_eq!(
            got.iter()
                .map(|l| (l.name.as_str(), l.songs, l.bytes))
                .collect::<Vec<_>>(),
            [("Set 1", 3, 210), ("Set 3", 1, 200)]
        );
    }

    #[test]
    fn a_usb_export_names_the_chosen_songs_that_have_no_file() {
        let playlist = |ids: &[i64]| {
            let origin = usb_export::Origin::Playlist { id: 1 };
            usb_export::SourcePlaylist::at_top(origin, "Set", ids.to_vec())
        };
        for (what, playlists, have, left_out) in [
            ("all there", vec![playlist(&[1, 2])], vec![1, 2, 9], vec![]),
            ("one missing", vec![playlist(&[1, 2])], vec![1], vec![2]),
            (
                "missing from two lists, named once",
                vec![playlist(&[3, 1]), playlist(&[3, 4])],
                vec![1],
                vec![3, 4],
            ),
            ("none there", vec![playlist(&[5])], vec![], vec![5]),
        ] {
            let have: HashSet<i64> = have.into_iter().collect();
            assert_eq!(
                chosen_songs_without_a_file(&playlists, &have),
                left_out,
                "{what}"
            );
        }
    }

    #[test]
    fn the_error_of_a_stopped_usb_export_says_how_many_and_which() {
        for (count, names, want) in [
            (
                1,
                vec!["Kas - Night"],
                "1 streamed song could not be downloaded, so nothing was written to the drive: Kas - Night.",
            ),
            (
                7,
                vec!["a", "b", "c", "d", "e", "f", "g"],
                "7 streamed songs could not be downloaded, so nothing was written to the drive: a, b, c, d, e and 2 more.",
            ),
            (
                2,
                vec![],
                "2 streamed songs could not be downloaded, so nothing was written to the drive: 2 more.",
            ),
        ] {
            assert_eq!(songs_not_downloaded(count, &names).to_string(), want);
        }
    }

    #[test]
    fn a_cover_on_the_destination_is_replaced_only_when_it_was_saved_or_was_not_there() {
        for (fetched, saves) in [
            (sync::Fetch::Downloaded, Some(true)),
            (sync::Fetch::NotOnDestination, Some(false)),
            (sync::Fetch::DestinationTaken, None),
        ] {
            assert_eq!(
                must_save_before_replacing(fetched).ok(),
                saves,
                "{fetched:?}"
            );
        }
    }

    #[test]
    fn two_covers_fetched_in_the_same_second_get_different_names() {
        let names: HashSet<String> = (0..50).map(|_| unique_incoming_name()).collect();
        assert_eq!(names.len(), 50);
    }

    #[test]
    fn analysis_settings_fall_back_to_defaults_for_what_is_not_saved() {
        for (json, format, replace) in [
            ("{}", KeyFormat::Musical, false),
            (
                r#"{"keyFormat":"musical","replaceEdits":true}"#,
                KeyFormat::Musical,
                true,
            ),
        ] {
            let parsed: AnalysisSettings = serde_json::from_str(json).expect("json");
            assert_eq!(parsed.key_format, format, "{json}");
            assert_eq!(parsed.replace_edits, replace, "{json}");
        }
    }
    use crate::db::NewTrack;
    use crate::scan::ScanResult;

    struct Fixture {
        dir: PathBuf,
        conn: Connection,
    }

    impl Fixture {
        fn new(name: &str) -> Self {
            let dir =
                std::env::temp_dir().join(format!("manplay-test-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap_or_default();
            let conn = db::open(&dir.join("library.db")).expect("open db");
            Self { dir, conn }
        }

        fn root(&self) -> PathBuf {
            PathBuf::from("/music")
        }

        fn scan_of(&self, names: &[&str], errors: usize) -> ScanResult {
            ScanResult {
                values: HashMap::new(),
                tracks: names
                    .iter()
                    .map(|n| NewTrack {
                        path: format!("/music/{n}"),
                        artist: "a".into(),
                        album: "b".into(),
                        title: (*n).into(),
                        size: 1,
                        fingerprint: Some(format!("fp-{}", n.rsplit('/').next().unwrap_or(n))),
                        ..NewTrack::default()
                    })
                    .collect(),
                errors,
            }
        }

        fn apply(&mut self, scan: &ScanResult) {
            let root = self.root();
            detect_moves(&mut self.conn, &self.dir, &root, scan).expect("moves");
            db::upsert(&mut self.conn, &scan.tracks).expect("upsert");
            reconcile_missing(&mut self.conn, &self.dir, scan).expect("reconcile");
        }

        fn visible(&self) -> usize {
            db::list(&self.conn).expect("list").len()
        }

        fn backups(&self) -> usize {
            std::fs::read_dir(self.dir.join("backups")).map_or(0, Iterator::count)
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    #[test]
    fn clean_scan_soft_deletes_missing_tracks_after_backing_up() {
        let mut f = Fixture::new("softdelete");
        f.apply(&f.scan_of(&["1", "2", "3"], 0));
        assert_eq!(f.visible(), 3);
        assert_eq!(f.backups(), 0);

        f.apply(&f.scan_of(&["1", "2"], 0));
        assert_eq!(f.visible(), 2);
        assert_eq!(db::missing_count(&f.conn).expect("count"), 1);
        assert_eq!(f.backups(), 1);
    }

    fn file_state_at(f: &Fixture, name: &str) -> Option<db::FileState> {
        db::all_track_rows(&f.conn)
            .expect("rows")
            .into_iter()
            .find(|t| t.path == format!("/music/{name}"))
            .map(|t| t.file_state)
    }

    fn stream(f: &Fixture, name: &str) {
        let id = db::all_track_rows(&f.conn)
            .expect("rows")
            .into_iter()
            .find(|t| t.path == format!("/music/{name}"))
            .expect("track")
            .id;
        db::set_file_state(&f.conn, id, db::FileState::Streamed).expect("stream");
    }

    /// A streamed song has no file here: a scan that does not find it says nothing about it.
    #[test]
    fn a_streamed_song_is_never_marked_missing_or_moved() {
        let mut f = Fixture::new("streamed-stays");
        f.apply(&f.scan_of(&["1", "2", "3"], 0));
        stream(&f, "3");
        f.apply(&f.scan_of(&["1", "2"], 0));
        f.apply(&f.scan_of(&["1", "2"], 0));
        assert_eq!(db::missing_count(&f.conn).expect("count"), 0);
        assert_eq!(f.visible(), 3);
        assert_eq!(file_state_at(&f, "3"), Some(db::FileState::Streamed));

        // A copy of its audio found elsewhere is a song of its own, not the streamed one moved.
        f.apply(&f.scan_of(&["1", "2", "elsewhere/3"], 0));
        assert_eq!(file_state_at(&f, "3"), Some(db::FileState::Streamed));
        assert_eq!(file_state_at(&f, "elsewhere/3"), Some(db::FileState::Here));
    }

    /// A folder gets a cover file only when the cover goes to every song in it, here for kept
    /// songs and on the destination for streamed ones.
    #[test]
    fn a_folder_cover_goes_only_where_every_song_gets_the_cover() {
        /// What is covered, and the folders that get the cover here and on the destination.
        type Case<'a> = (&'a str, &'a [&'a str], &'a [&'a str], &'a [&'a str]);
        let f = Fixture::new("whole-folders");
        for (path, state) in [
            ("/music/A/1.mp3", "here"),
            ("/music/A/2.mp3", "here"),
            ("/music/B/1.mp3", "streamed"),
            ("/music/C/1.mp3", "here"),
            ("/music/C/2.mp3", "streamed"),
        ] {
            f.conn
                .execute(
                    "INSERT INTO tracks (path, artist, album, title, size, file_state, added_at)
                     VALUES (?1, 'a', 'b', 'c', 1, ?2, 0)",
                    rusqlite::params![path, state],
                )
                .expect("track");
        }
        let cases: [Case; 4] = [
            ("one of two songs", &["/music/A/1.mp3"], &[], &[]),
            (
                "both songs",
                &["/music/A/1.mp3", "/music/A/2.mp3"],
                &["/music/A"],
                &[],
            ),
            ("a streamed album", &["/music/B/1.mp3"], &[], &["/music/B"]),
            (
                "a folder of both",
                &["/music/C/1.mp3", "/music/C/2.mp3"],
                &["/music/C"],
                &["/music/C"],
            ),
        ];
        for (what, covered, here, there) in cases {
            let covered: HashSet<PathBuf> = covered.iter().map(PathBuf::from).collect();
            let (local, remote) = whole_folders(&f.conn, &covered).expect("folders");
            let paths = |v: &[&str]| v.iter().map(PathBuf::from).collect::<Vec<_>>();
            assert_eq!(local, paths(here), "{what}");
            assert_eq!(remote, paths(there), "{what}");
        }
    }

    /// Where the player loads a song from, for each place a song can be.
    #[test]
    fn a_song_plays_from_its_file_or_from_the_shared_librarys_destination() {
        struct Case {
            what: &'static str,
            path: &'static str,
            state: db::FileState,
            /// Whether the shared library is on a destination.
            on_destination: bool,
            want: Option<&'static str>,
        }
        let cases = [
            Case {
                what: "kept",
                path: "/music/House/a.mp3",
                state: db::FileState::Here,
                on_destination: true,
                want: Some("/music/House/a.mp3"),
            },
            Case {
                what: "streamed",
                path: "/music/House/a b.mp3",
                state: db::FileState::Streamed,
                on_destination: true,
                want: Some("remote:{target}/House/a b.mp3"),
            },
            Case {
                what: "streamed, but no longer in a shared library",
                path: "/music/House/a.mp3",
                state: db::FileState::Streamed,
                on_destination: false,
                want: None,
            },
            Case {
                what: "streamed, outside the library folder",
                path: "/elsewhere/a.mp3",
                state: db::FileState::Streamed,
                on_destination: true,
                want: None,
            },
        ];
        for case in cases {
            let mut f = Fixture::new("stream-source");
            db::set_setting(&f.conn, SETTING_ROOT, Some("/music")).expect("root");
            f.conn
                .execute(
                    "INSERT INTO tracks (path, artist, album, title, size, file_state, audio_fp, added_at)
                     VALUES (?1, 'a', 'b', 'c', 1, ?2, 'a1:01', 0)",
                    rusqlite::params![case.path, case.state],
                )
                .expect("track");
            let id = f.conn.last_insert_rowid();
            let target = if case.on_destination {
                f.conn
                    .execute(
                        "INSERT INTO sync_targets (tailnet, machine, path, role)
                         VALUES ('t', 'm', '[]', 'backup')",
                        [],
                    )
                    .expect("target");
                let target = f.conn.last_insert_rowid();
                db::set_target_role(&mut f.conn, target, db::TargetRole::RemoteLibrary)
                    .expect("share");
                target
            } else {
                0
            };
            let want = case
                .want
                .map(|w| w.replace("{target}", &target.to_string()));
            let got = source_of(&f.conn, id).ok().map(|source| match source {
                Source::File(path) => path,
                Source::Streamed(song) => song.remote(),
            });
            assert_eq!(got, want, "{}", case.what);
        }
    }

    #[test]
    fn a_folder_among_the_paths_of_a_tag_command_brings_its_streamed_songs_along() {
        let dir = std::env::temp_dir().join(format!("manplay-split-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("kept-folder")).expect("dir");
        let at = |name: &str| dir.join(name).to_string_lossy().into_owned();
        let conn = db::open(Path::new(":memory:")).expect("db");
        for (name, fp, state) in [
            ("kept-folder/a.mp3", "fp-a", "here"),
            ("kept-folder/b.mp3", "fp-b", "streamed"),
            ("only-streamed/c.mp3", "fp-c", "streamed"),
            ("only-streamed/deep/d.mp3", "fp-d", "streamed"),
            ("other/e.mp3", "fp-e", "streamed"),
        ] {
            conn.execute(
                "INSERT INTO tracks (path, artist, album, title, size, audio_fp, file_state, added_at)
                 VALUES (?1, 'a', 'b', 't', 1, ?2, ?3, 0)",
                rusqlite::params![at(name), fp, state],
            )
            .expect("track");
        }
        // (selection, streamed songs found, paths left for the files)
        let cases: [(&[&str], &[&str], &[&str]); 4] = [
            (&["kept-folder/b.mp3"], &["kept-folder/b.mp3"], &[]),
            (&["kept-folder"], &["kept-folder/b.mp3"], &["kept-folder"]),
            (
                &["only-streamed"],
                &["only-streamed/c.mp3", "only-streamed/deep/d.mp3"],
                &[],
            ),
            (
                &["only-streamed", "only-streamed/c.mp3"],
                &["only-streamed/c.mp3", "only-streamed/deep/d.mp3"],
                &[],
            ),
        ];
        for (selected, found, left) in cases {
            let paths = selected.iter().map(|p| dir.join(p)).collect();
            let (streamed, rest) = split_streamed(&conn, paths).expect("split");
            let streamed: Vec<PathBuf> = streamed.into_iter().map(|s| s.path).collect();
            assert_eq!(
                streamed,
                found.iter().map(|p| dir.join(p)).collect::<Vec<_>>(),
                "{selected:?}"
            );
            assert_eq!(
                rest,
                left.iter().map(|p| dir.join(p)).collect::<Vec<_>>(),
                "{selected:?}"
            );
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn replaced_destination_covers_are_saved_under_a_name_that_says_where_they_were() {
        let base = Path::new("/data/destination-cover-backups");
        let root = Path::new("/music");
        let long = "x".repeat(150);
        // (destination, path below the library folder, expected folder under `base`)
        let cases = [
            (3, "Album/cover.jpg", Some("3/Album")),
            (3, "A/B/cover.jpg", Some("3/A%2FB")),
            (4, "Album/cover.jpg", Some("4/Album")),
            (
                3,
                "Beyoncé/Lemonade/cover.jpg",
                Some("3/Beyonc%C3%A9%2FLemonade"),
            ),
            (3, "cover.jpg", Some("3/(top)")),
            (3, &format!("{long}/cover.jpg"), None),
        ];
        let mut seen = std::collections::HashSet::new();
        for (target, below, expected) in cases {
            let rel = libsync::files::RelPath::below(root, &root.join(below)).expect("below");
            let folder = destination_cover_backup_folder(base, target, &rel);
            if let Some(expected) = expected {
                assert_eq!(folder, base.join(expected), "{below}");
            } else {
                let name = folder
                    .file_name()
                    .expect("name")
                    .to_string_lossy()
                    .into_owned();
                assert!(name.len() <= 117, "{name}");
            }
            assert!(seen.insert(folder), "{below} shares a folder");
        }
    }

    /// Keeping a streamed song puts its file at its path; the next scan makes it kept. A scan that
    /// lists a file that is not there (it went to the Trash after the scan listed it) does not.
    #[test]
    fn a_file_found_at_a_streamed_songs_path_makes_it_kept() {
        for (what, file_there, state) in [
            ("the file is there", true, db::FileState::Here),
            (
                "the file went away after the scan listed it",
                false,
                db::FileState::Streamed,
            ),
        ] {
            let mut f = Fixture::new("streamed-kept");
            let song = f.dir.join("2.mp3");
            let mut scan = f.scan_of(&["1"], 0);
            scan.tracks.push(NewTrack {
                path: song.to_string_lossy().into_owned(),
                audio_fp: Some("a1:2".to_owned()),
                ..f.scan_of(&["2"], 0).tracks.remove(0)
            });
            f.apply(&scan);
            let id: i64 = f
                .conn
                .query_row(
                    "SELECT id FROM tracks WHERE path = ?1",
                    [song.to_string_lossy()],
                    |r| r.get(0),
                )
                .expect("id");
            db::set_file_state(&f.conn, id, db::FileState::Streamed).expect("stream");
            if file_there {
                std::fs::write(&song, b"audio").expect("file");
            }
            f.apply(&scan);
            let found: db::FileState = f
                .conn
                .query_row("SELECT file_state FROM tracks WHERE id = ?1", [id], |r| {
                    r.get(0)
                })
                .expect("state");
            assert_eq!(found, state, "{what}");
            assert_eq!(f.visible(), 2, "{what}");
        }
    }

    /// A file that changed bytes and path together is followed by its audio, but only when the
    /// match is unambiguous.
    #[test]
    fn moves_fall_back_to_the_audio_fingerprint_only_when_unambiguous() {
        struct Case {
            name: &'static str,
            /// `(path, audio_fp)` of the first scan.
            before: &'static [(&'static str, &'static str)],
            /// `(path, audio_fp)` of the second scan; every whole-file print is new.
            after: &'static [(&'static str, &'static str)],
            moved: usize,
        }
        let cases = [
            Case {
                name: "one gone, one new",
                before: &[("a/1.mp3", "a1:x")],
                after: &[("b/1.mp3", "a1:x")],
                moved: 1,
            },
            Case {
                name: "one gone, two new",
                before: &[("a/1.mp3", "a1:x")],
                after: &[("b/1.mp3", "a1:x"), ("c/1.mp3", "a1:x")],
                moved: 0,
            },
            Case {
                name: "two gone, one new",
                before: &[("a/1.mp3", "a1:x"), ("a/2.mp3", "a1:x")],
                after: &[("b/1.mp3", "a1:x")],
                moved: 0,
            },
            Case {
                name: "audio not fingerprinted",
                before: &[("a/1.mp3", "")],
                after: &[("b/1.mp3", "")],
                moved: 0,
            },
            Case {
                name: "different audio",
                before: &[("a/1.mp3", "a1:x")],
                after: &[("b/1.mp3", "a1:y")],
                moved: 0,
            },
        ];
        for case in cases {
            let mut f = Fixture::new(&format!("audiomove-{}", case.name.replace(' ', "-")));
            let scan = |files: &[(&str, &str)], generation: &str| ScanResult {
                values: HashMap::new(),
                errors: 0,
                tracks: files
                    .iter()
                    .map(|(path, audio)| NewTrack {
                        path: format!("/music/{path}"),
                        title: (*path).into(),
                        size: 1,
                        fingerprint: Some(format!("{generation}-{path}")),
                        audio_fp: Some((*audio).into()),
                        ..NewTrack::default()
                    })
                    .collect(),
            };
            f.apply(&scan(case.before, "old"));
            let after = scan(case.after, "new");
            let root = f.root();
            let moved = detect_moves(&mut f.conn, &f.dir, &root, &after).expect("moves");
            assert_eq!(moved, case.moved, "{}", case.name);
        }
    }

    /// Songs left from a library folder used before are not part of the library any more.
    #[test]
    fn songs_outside_the_scanned_folder_are_marked_missing() {
        let mut f = Fixture::new("old-folder");
        let mut first = f.scan_of(&["1", "2"], 0);
        first.tracks[1].path = "/old-music/2".into();
        f.apply(&first);
        assert_eq!(f.visible(), 2);

        f.apply(&f.scan_of(&["1"], 0));
        assert_eq!(f.visible(), 1);
        assert_eq!(db::missing_count(&f.conn).expect("count"), 1);
        assert_eq!(f.backups(), 1, "backed up first");
    }

    #[test]
    fn scan_with_errors_marks_nothing() {
        let mut f = Fixture::new("errors");
        f.apply(&f.scan_of(&["1", "2", "3"], 0));
        f.apply(&f.scan_of(&["1"], 2));
        assert_eq!(f.visible(), 3);
        assert_eq!(f.backups(), 0);
    }

    #[test]
    fn empty_scan_marks_nothing() {
        let mut f = Fixture::new("empty");
        f.apply(&f.scan_of(&["1", "2"], 0));
        f.apply(&f.scan_of(&[], 0));
        assert_eq!(f.visible(), 2);
    }

    /// How long each step of a launch takes on a real library:
    /// `MANPLAY_BENCH_DB=<a copy of library.db> MANPLAY_BENCH_ROOT=<library folder>
    /// cargo test --release launch_timing -- --ignored --nocapture`. It writes to the copy.
    #[test]
    #[ignore = "timing, not a check; needs a library"]
    fn launch_timing() {
        let (Ok(db_path), Ok(root)) = (
            std::env::var("MANPLAY_BENCH_DB"),
            std::env::var("MANPLAY_BENCH_ROOT"),
        ) else {
            return;
        };
        let root = PathBuf::from(root);
        let dir = std::env::temp_dir().join("manplay-launch-timing");
        let mut last = std::time::Instant::now();
        let mut step = |name: &str| {
            println!("{:>8.1} ms  {name}", last.elapsed().as_secs_f64() * 1000.0);
            last = std::time::Instant::now();
        };
        let mut conn = db::open(Path::new(&db_path)).expect("open");
        step("open the database");
        let listed = db::list(&conn).expect("list").len();
        step("list the songs");
        let known = db::scanned_tracks(&conn).expect("known");
        let remembered = known.len();
        step("load what the last scan read");
        let result = scan::scan(&root, known);
        step("walk the folder and read changed files");
        detect_moves(&mut conn, &dir, &root, &result).expect("moves");
        step("detect moves");
        db::upsert(&mut conn, &result.tracks).expect("upsert");
        step("store the songs");
        libsync::apply::materialize_pending(&mut conn).expect("pending");
        step("apply waiting shared edits");
        db::replace_tag_values(&mut conn, &result.values).expect("values");
        step("replace tag values");
        reconcile_missing(&mut conn, &dir, &result).expect("missing");
        step("reconcile missing");
        let everything = scan::scan(&root, HashMap::new()).tracks.len();
        step("read every file, as a full rescan does");
        let http = reqwest::Client::builder().build().is_ok();
        step("make an HTTP client");
        println!("{everything} read in full, HTTP client made: {http}");
        println!(
            "{listed} songs listed, {remembered} remembered, {} found, {} errors",
            result.tracks.len(),
            result.errors
        );
    }

    #[test]
    fn reappearing_file_comes_back_with_its_tags_and_playlists() {
        let mut f = Fixture::new("reappear");
        f.apply(&f.scan_of(&["1", "2"], 0));
        let id = db::list(&f.conn).expect("list")[0].id;
        db::tag_tracks(&mut f.conn, "keep", &[id]).expect("tag");
        let pl = db::create_playlist(&f.conn, "p", None).expect("playlist");
        db::add_to_playlist(&mut f.conn, pl, &[id]).expect("add");

        f.apply(&f.scan_of(&["2"], 0)); // track 1 disappears
        assert_eq!(db::playlist_tracks(&f.conn, pl).expect("pl").len(), 0);

        f.apply(&f.scan_of(&["1", "2"], 0)); // and comes back
        let back = db::playlist_tracks(&f.conn, pl).expect("pl");
        assert_eq!(back.len(), 1);
        assert_eq!(back[0].tags, vec!["keep".to_owned()]);
    }

    #[test]
    fn tags_in_words_are_listed_only_with_emoji_on_and_only_for_lists_that_are_exported() {
        let mut f = Fixture::new("wordtags");
        f.apply(&f.scan_of(&["1"], 0));
        let id = db::list(&f.conn).expect("list")[0].id;
        db::tag_tracks(&mut f.conn, "Genre/House", &[id]).expect("tag");
        db::create_tag(&mut f.conn, "Mood/Dark", None).expect("empty tag");
        let selection = db::ExportSelection {
            tags: vec!["Genre/House".to_owned(), "Mood/Dark".to_owned()],
            ..db::ExportSelection::default()
        };
        let listed = |conn: &Connection, on: bool| -> Vec<String> {
            libsync::settings::set(conn, &libsync::settings::LibrarySetting::ExportEmoji(on))
                .expect("setting");
            word_tags_of(conn, &selection, &smart_tree::TagOrder::default())
                .expect("word tags")
                .into_iter()
                .map(|w| w.path)
                .collect()
        };
        assert_eq!(listed(&f.conn, false), Vec::<String>::new());
        // Mood/Dark has no songs, so it is not exported and names nothing.
        assert_eq!(listed(&f.conn, true), ["Genre", "Genre/House"]);
    }

    fn tag_counts(conn: &rusqlite::Connection) -> Vec<(String, i64)> {
        db::list_tags(conn)
            .expect("tags")
            .into_iter()
            .map(|t| (t.name, t.track_count))
            .collect()
    }

    #[test]
    fn hierarchical_tags_count_songs_of_every_level_below() {
        let mut f = Fixture::new("tag-tree");
        f.apply(&f.scan_of(&["1", "2", "3"], 0));
        let ids: Vec<i64> = db::list(&f.conn)
            .expect("list")
            .iter()
            .map(|t| t.id)
            .collect();
        db::tag_tracks(&mut f.conn, " Genre / Electronic /House ", &[ids[0]]).expect("tag");
        db::tag_tracks(&mut f.conn, "Genre/Electronic", &[ids[0], ids[1]]).expect("tag");
        db::tag_tracks(&mut f.conn, "Mood/Calm", &[ids[2]]).expect("tag");
        assert_eq!(
            tag_counts(&f.conn),
            vec![
                ("Genre".into(), 2),
                ("Genre/Electronic".into(), 2),
                ("Genre/Electronic/House".into(), 1),
                ("Mood".into(), 1),
                ("Mood/Calm".into(), 1),
            ]
        );
    }

    #[test]
    fn renaming_a_parent_tag_moves_its_children() {
        let mut f = Fixture::new("tag-rename");
        f.apply(&f.scan_of(&["1"], 0));
        let id = db::list(&f.conn).expect("list")[0].id;
        db::tag_tracks(&mut f.conn, "Genre/House", &[id]).expect("tag");
        db::migrate_tags(&mut f.conn, &["genre".into()], Some("Style")).expect("rename");
        assert_eq!(
            tag_counts(&f.conn),
            vec![("Style".into(), 1), ("Style/House".into(), 1)]
        );
        db::migrate_tags(&mut f.conn, &["Style".into()], Some("Style/Old")).expect("nest");
        assert_eq!(
            tag_counts(&f.conn),
            vec![
                ("Style".into(), 1),
                ("Style/Old".into(), 1),
                ("Style/Old/House".into(), 1),
            ]
        );
        db::migrate_tags(&mut f.conn, &["Style".into()], None).expect("delete");
        assert_eq!(tag_counts(&f.conn), [] as [(String, i64); 0]);
    }

    #[test]
    fn purge_waits_for_grace_period_and_remote_copies() {
        let mut f = Fixture::new("purge");
        f.apply(&f.scan_of(&["1", "2"], 0));
        let ids: Vec<i64> = db::list(&f.conn)
            .expect("list")
            .iter()
            .map(|t| t.id)
            .collect();
        let target = db::add_target(
            &f.conn,
            &db::NewTarget {
                tailnet: "t".into(),
                machine: "m".into(),
                path: vec!["s".into()],
            },
        )
        .expect("target");
        let record = db::RunRecord {
            target_id: target,
            started_at: 1,
            finished_at: 1,
            uploaded: 2,
            skipped: 0,
            failed: 0,
            deleted: 0,
            first_error: None,
            errors: Vec::new(),
            batch: 0,
            files: Vec::new(),
        };
        db::record_run(
            &mut f.conn,
            &record,
            &[db::Synced::kept(ids[0], 1), db::Synced::kept(ids[1], 1)],
            &[],
        )
        .expect("run");

        f.apply(&f.scan_of(&["2"], 0)); // track 1 now missing, marked just now
        assert_eq!(db::missing_count(&f.conn).expect("count"), 1);

        // Inside the grace period nothing is purged.
        purge_expired(&f.conn, &f.dir.join("backups"), unix_now()).expect("purge");
        assert_eq!(db::missing_count(&f.conn).expect("count"), 1);

        // Past the grace period it is still kept while a remote copy is recorded.
        let later = unix_now() + GRACE_SECS + 10;
        purge_expired(&f.conn, &f.dir.join("backups"), later).expect("purge");
        assert_eq!(db::missing_count(&f.conn).expect("count"), 1);

        // Once the remote copy is deleted, the track record can go.
        db::record_run(&mut f.conn, &record, &[], &[ids[0]]).expect("run");
        purge_expired(&f.conn, &f.dir.join("backups"), later).expect("purge");
        assert_eq!(db::missing_count(&f.conn).expect("count"), 0);
    }

    #[test]
    fn a_sync_stores_replaces_keeps_and_clears_the_base_of_a_file() {
        let mut f = Fixture::new("base");
        f.apply(&f.scan_of(&["1"], 0));
        let id = ids_by_title(&f)["1"];
        let target = db::add_target(
            &f.conn,
            &db::NewTarget {
                tailnet: "t".into(),
                machine: "m".into(),
                path: vec!["s".into()],
            },
        )
        .expect("target");
        let record = db::RunRecord {
            target_id: target,
            started_at: 0,
            finished_at: 1,
            uploaded: 0,
            skipped: 0,
            failed: 0,
            deleted: 0,
            first_error: None,
            errors: Vec::new(),
            batch: 0,
            files: Vec::new(),
        };
        let base = |sig: &str| db::Base {
            local_sig: sig.to_owned(),
            remote_sig: sig.to_owned(),
            tags: Some("{}".to_owned()),
            exact: Some(db::Exact {
                content: format!("content-{sig}"),
                local_modified: 7,
                remote_version: (sig == "b").then(|| "etag".to_owned()),
            }),
        };
        let synced = |update| db::Synced {
            track_id: id,
            size: 1,
            base: update,
        };
        db::record_run(
            &mut f.conn,
            &record,
            &[synced(db::BaseUpdate::Set(base("a")))],
            &[],
        )
        .expect("set");
        assert_eq!(
            db::synced_bases(&f.conn, target).expect("read")[&id],
            base("a")
        );
        // A file nothing happened to keeps its base.
        db::record_run(&mut f.conn, &record, &[synced(db::BaseUpdate::Keep)], &[]).expect("keep");
        assert_eq!(
            db::synced_bases(&f.conn, target).expect("read")[&id],
            base("a")
        );
        // Seeding replaces it in place.
        db::store_bases(&mut f.conn, target, &[(id, base("b"))]).expect("seed");
        assert_eq!(
            db::synced_bases(&f.conn, target).expect("read")[&id],
            base("b")
        );
        // A file the sync may have left different forgets it: rows without a base fall back.
        db::record_run(&mut f.conn, &record, &[synced(db::BaseUpdate::Clear)], &[]).expect("clear");
        assert_eq!(db::synced_bases(&f.conn, target).expect("read").len(), 0);
    }

    /// A read that finds both copies identical gives a song a base, whether or not it was sent
    /// from here, and the base goes along when the song moves.
    #[test]
    fn a_song_found_identical_counts_as_synced_and_keeps_its_base_when_it_moves() {
        let mut f = Fixture::new("base-moves");
        f.apply(&f.scan_of(&["1"], 0));
        let id = ids_by_title(&f)["1"];
        let target = db::add_target(
            &f.conn,
            &db::NewTarget {
                tailnet: "t".into(),
                machine: "m".into(),
                path: vec!["s".into()],
            },
        )
        .expect("target");
        let synced = |conn: &Connection| db::list_targets(conn).expect("targets")[0].synced_tracks;
        let base = db::Base {
            local_sig: "a".to_owned(),
            remote_sig: "a".to_owned(),
            tags: None,
            exact: None,
        };
        assert_eq!(synced(&f.conn), 0);
        db::store_bases(&mut f.conn, target, &[(id, base.clone())]).expect("seed");
        assert_eq!(synced(&f.conn), 1);

        let mut moved = f.scan_of(&["1"], 0).tracks.remove(0);
        moved.path = f.dir.join("elsewhere.mp3").to_string_lossy().into_owned();
        let stale = ["1.mp3".to_owned()];
        db::apply_move(&mut f.conn, id, &moved, Some(&stale)).expect("move");
        assert_eq!(synced(&f.conn), 0, "it is not at its new place there yet");
        assert_eq!(db::synced_bases(&f.conn, target).expect("read")[&id], base);
        // Moved once more before any sync: nothing was ever at the place between.
        let between = ["elsewhere.mp3".to_owned()];
        moved.path = f.dir.join("further.mp3").to_string_lossy().into_owned();
        db::apply_move(&mut f.conn, id, &moved, Some(&between)).expect("move");
        assert_eq!(
            db::stale_for(&f.conn, target).expect("stale"),
            [(id, stale.to_vec())]
        );
    }

    #[test]
    fn the_parts_of_one_run_are_one_entry_in_the_history() {
        let mut f = Fixture::new("run-parts");
        let target = db::add_target(
            &f.conn,
            &db::NewTarget {
                tailnet: "t".into(),
                machine: "m".into(),
                path: vec!["s".into()],
            },
        )
        .expect("target");
        let part = |finished_at, uploaded, error: Option<&str>, path: &str| db::RunRecord {
            target_id: target,
            started_at: 1,
            finished_at,
            uploaded,
            skipped: 5,
            failed: usize::from(error.is_some()),
            deleted: 0,
            first_error: error.map(str::to_owned),
            errors: error.map(str::to_owned).into_iter().collect(),
            batch: 1,
            files: vec![sync::RunFile {
                kind: sync::Kind::Upload,
                path: path.to_owned(),
                from: None,
                size: Some(1),
                error: error.map(str::to_owned),
            }],
        };
        for run in [
            part(2, 1, None, "a.mp3"),
            part(3, 0, Some("refused"), "b.mp3"),
            part(4, 2, None, "c.mp3"),
            db::RunRecord {
                batch: 5,
                ..part(6, 1, None, "d.mp3")
            },
        ] {
            db::record_run(&mut f.conn, &run, &[], &[]).expect("run");
        }
        let rows = |sql: &str| -> Vec<String> {
            let mut stmt = f.conn.prepare(sql).expect("query");
            let rows = stmt.query_map([], |r| r.get(0)).expect("rows");
            rows.collect::<Result<_, _>>().expect("row")
        };
        assert_eq!(
            rows(
                "SELECT started_at || ' ' || finished_at || ' ' || uploaded || ' ' || skipped || ' '
                     || failed || ' ' || COALESCE(first_error, '-') || ' ' || errors
                 FROM sync_runs ORDER BY id"
            ),
            ["1 4 3 5 1 refused [\"refused\"]", "1 6 1 5 0 - []"]
        );
        assert_eq!(
            rows("SELECT n || ' ' || path FROM sync_run_files ORDER BY run_id, n"),
            ["0 a.mp3", "1 b.mp3", "2 c.mp3", "0 d.mp3"]
        );
    }

    fn ids_by_title(f: &Fixture) -> HashMap<String, i64> {
        db::list(&f.conn)
            .expect("list")
            .into_iter()
            .map(|t| (t.title, t.id))
            .collect()
    }

    #[test]
    fn rename_keeps_identity_tags_and_playlists() {
        let mut f = Fixture::new("rename");
        f.apply(&f.scan_of(&["1", "2"], 0));
        let id = ids_by_title(&f)["1"];
        db::tag_tracks(&mut f.conn, "keep", &[id]).expect("tag");
        let pl = db::create_playlist(&f.conn, "p", None).expect("playlist");
        db::add_to_playlist(&mut f.conn, pl, &[id]).expect("add");

        f.apply(&f.scan_of(&["new/1", "2"], 0)); // "1" moved to new/1

        assert_eq!(f.visible(), 2);
        assert_eq!(db::missing_count(&f.conn).expect("count"), 0);
        let moved = db::playlist_tracks(&f.conn, pl).expect("pl");
        assert_eq!(moved.len(), 1);
        assert_eq!(moved[0].id, id);
        assert_eq!(moved[0].path, "/music/new/1");
        assert_eq!(moved[0].tags, vec!["keep".to_owned()]);
        assert!(f.backups() >= 1);
    }

    #[test]
    fn a_copy_is_a_new_track_not_a_move() {
        let mut f = Fixture::new("copy");
        f.apply(&f.scan_of(&["1"], 0));
        f.apply(&f.scan_of(&["1", "copy/1"], 0));
        assert_eq!(f.visible(), 2);
        assert_eq!(db::missing_count(&f.conn).expect("count"), 0);
    }

    #[test]
    fn ambiguous_matches_are_not_guessed() {
        let mut f = Fixture::new("ambiguous");
        f.apply(&f.scan_of(&["x/1", "y/1", "keep"], 0));
        f.apply(&f.scan_of(&["z/1", "keep"], 0)); // both x/1 and y/1 vanish, z/1 appears
        let titles = ids_by_title(&f);
        assert!(titles.contains_key("z/1"));
        assert_eq!(db::missing_count(&f.conn).expect("count"), 2);
    }

    #[test]
    fn missing_track_that_reappears_elsewhere_is_recognised() {
        let mut f = Fixture::new("late-move");
        f.apply(&f.scan_of(&["1", "2"], 0));
        let id = ids_by_title(&f)["1"];
        f.apply(&f.scan_of(&["2"], 0)); // "1" goes missing
        assert_eq!(db::missing_count(&f.conn).expect("count"), 1);
        f.apply(&f.scan_of(&["moved/1", "2"], 0)); // and shows up at a new path
        assert_eq!(db::missing_count(&f.conn).expect("count"), 0);
        assert_eq!(ids_by_title(&f)["moved/1"], id);
    }

    #[test]
    fn move_queues_the_old_remote_copy_and_resets_sync_state() {
        let mut f = Fixture::new("stale");
        f.apply(&f.scan_of(&["1", "2"], 0));
        let id = ids_by_title(&f)["1"];
        let target = db::add_target(
            &f.conn,
            &db::NewTarget {
                tailnet: "t".into(),
                machine: "m".into(),
                path: vec!["s".into()],
            },
        )
        .expect("target");
        let record = db::RunRecord {
            target_id: target,
            started_at: 1,
            finished_at: 1,
            uploaded: 1,
            skipped: 0,
            failed: 0,
            deleted: 0,
            first_error: None,
            errors: Vec::new(),
            batch: 0,
            files: Vec::new(),
        };
        db::record_run(&mut f.conn, &record, &[db::Synced::kept(id, 1)], &[]).expect("run");
        assert_eq!(db::list(&f.conn).expect("list")[0].synced_count, 1);

        f.apply(&f.scan_of(&["new/1", "2"], 0));

        let moved = db::list(&f.conn)
            .expect("list")
            .into_iter()
            .find(|t| t.id == id)
            .expect("track");
        assert_eq!(moved.synced_count, 0, "must be re-synced at the new path");
        let stale = db::stale_for(&f.conn, target).expect("stale");
        assert_eq!(stale, vec![(id, vec!["1".to_owned()])]);

        db::clear_stale(&f.conn, target, &stale).expect("clear");
        assert_eq!(db::stale_for(&f.conn, target).expect("stale"), vec![]);
    }

    #[test]
    fn a_drive_is_let_go_of_only_when_no_export_is_writing() {
        let exporting = AtomicBool::new(false);
        check_no_usb_export(&exporting).expect("nothing is being exported");

        let running = {
            exporting.store(true, Ordering::SeqCst);
            SyncGuard(&exporting)
        };
        check_no_usb_export(&exporting).expect_err("an export is writing");

        drop(running);
        check_no_usb_export(&exporting).expect("the export ended");
    }

    #[test]
    fn export_writes_the_xml_file_with_playlists_and_updates_status() {
        let mut f = Fixture::new("rekordbox");
        f.apply(&f.scan_of(&["1", "2", "3"], 0));
        let ids: Vec<i64> = db::list(&f.conn)
            .expect("list")
            .iter()
            .map(|t| t.id)
            .collect();
        let pl = db::create_playlist(&f.conn, "Friday", None).expect("playlist");
        db::add_to_playlist(&mut f.conn, pl, &[ids[2], ids[0]]).expect("add");

        let out = f.dir.join("out").join("rekordbox.xml");
        std::fs::create_dir_all(out.parent().expect("parent")).expect("mkdir");
        db::set_setting(&f.conn, SETTING_RB_PATH, out.to_str()).expect("setting");

        let dir = f.dir.clone();
        let conn = std::mem::replace(&mut f.conn, Connection::open_in_memory().expect("mem"));
        let state = AppState {
            db: Mutex::new(conn),
            data_dir: dir,
            http: reqwest::Client::new(),
            scan_http: reqwest::Client::new(),
            syncing: AtomicBool::new(false),
            fixing: AtomicBool::new(false),
            analyzing: AtomicBool::new(false),
            usb_exporting: AtomicBool::new(false),
            usb_libraries: usb_library_cache::UsbLibraryCache::default(),
            cancel_analysis: AtomicBool::new(false),
            lookup: lookup::Session::default(),
            scans: Mutex::new(sync_scans::ScanStore::default()),
            scan_wake: tokio::sync::Notify::new(),
            analysis_wake: tokio::sync::Notify::new(),
            import_wake: tokio::sync::Notify::new(),
            destination_io: tokio::sync::Mutex::new(()),
            next_action_id: AtomicU32::new(0),
            songs_unread: AtomicBool::new(false),
            library_changed: Mutex::new(None),
            wf_misses: libsync::waveforms::Misses::default(),
            wf_filling: AtomicBool::new(false),
            wf_again: AtomicBool::new(false),
            jellyfin_plans: Mutex::new(HashMap::new()),
            jellyfin_pushing: tokio::sync::Mutex::new(()),
            libsync_io: tokio::sync::Mutex::new(()),
            libsync_wake: tokio::sync::Notify::new(),
            libsync_asked: AtomicBool::new(false),
            libsync_focused: AtomicBool::new(false),
            libsync_last: Mutex::new(None),
            backups: backup::worker::Worker::default(),
            restore: backup::restore::Session::default(),
        };
        assert!(export_inner(&state, false, &smart_tree::TagOrder::default()).expect("export"));

        let xml = std::fs::read_to_string(&out).expect("file written");
        let doc = roxmltree::Document::parse(&xml).expect("well-formed");
        assert_eq!(
            doc.descendants()
                .filter(|n| n.has_tag_name("TRACK") && n.has_attribute("Location"))
                .count(),
            3
        );
        let node = doc
            .descendants()
            .find(|n| n.has_tag_name("NODE") && n.attribute("Name") == Some("Friday"))
            .expect("playlist node");
        assert_eq!(node.attribute("Entries"), Some("2"));
        assert!(
            !out.with_extension("xml.tmp").exists(),
            "temp file is renamed away"
        );

        let conn = state.db.lock().expect("lock");
        let status = rekordbox_status_of(&conn).expect("status");
        assert_eq!(status.last.playlists, 1);
        assert_eq!(status.last.tracks, 3);
        assert!(status.last.error.is_none());
    }

    #[test]
    fn export_honours_chosen_playlists_and_tag_selection() {
        let mut f = Fixture::new("rekordbox-select");
        f.apply(&f.scan_of(&["1", "2", "3"], 0));
        let ids: Vec<i64> = db::list(&f.conn)
            .expect("list")
            .iter()
            .map(|t| t.id)
            .collect();
        let keep = db::create_playlist(&f.conn, "Keep", None).expect("playlist");
        let skip = db::create_playlist(&f.conn, "Skip", None).expect("playlist");
        db::add_to_playlist(&mut f.conn, keep, &[ids[0]]).expect("add");
        db::add_to_playlist(&mut f.conn, skip, &[ids[1]]).expect("add");
        db::tag_tracks(&mut f.conn, "Genre/House", &[ids[0], ids[2]]).expect("tag");
        db::tag_tracks(&mut f.conn, "Genre/House/Deep", &[ids[1]]).expect("tag");

        let out = f.dir.join("out").join("rekordbox.xml");
        std::fs::create_dir_all(out.parent().expect("parent")).expect("mkdir");
        db::set_setting(&f.conn, SETTING_RB_PATH, out.to_str()).expect("setting");
        db::create_tag(&mut f.conn, "Unused", None).expect("empty tag");
        let deep = db::save_smart_playlist(
            &f.conn,
            &smart::SmartSave {
                id: 0,
                name: "Deep cuts".to_owned(),
                rules: smart::Rules::tagged(smart::Of::All, &["Genre/House/Deep"]),
                naming: smart_name::Naming::ByHand,
            },
        )
        .expect("smart");
        let nothing = db::save_smart_playlist(
            &f.conn,
            &smart::SmartSave {
                id: 0,
                name: "Matches nothing".to_owned(),
                rules: smart::Rules::tagged(smart::Of::All, &["Unused"]),
                naming: smart_name::Naming::ByHand,
            },
        )
        .expect("smart");
        let selection = db::ExportSelection {
            playlists: vec![keep],
            tags: vec!["genre/house".to_owned(), "Nope".to_owned()],
            smart: vec![deep.id, nothing.id],
            ..db::ExportSelection::default()
        };
        db::set_export_selection(&f.conn, db::RB_DESTINATION, &selection).expect("selection");

        let dir = f.dir.clone();
        let conn = std::mem::replace(&mut f.conn, Connection::open_in_memory().expect("mem"));
        let state = AppState {
            db: Mutex::new(conn),
            data_dir: dir,
            http: reqwest::Client::new(),
            scan_http: reqwest::Client::new(),
            syncing: AtomicBool::new(false),
            fixing: AtomicBool::new(false),
            analyzing: AtomicBool::new(false),
            usb_exporting: AtomicBool::new(false),
            usb_libraries: usb_library_cache::UsbLibraryCache::default(),
            cancel_analysis: AtomicBool::new(false),
            lookup: lookup::Session::default(),
            scans: Mutex::new(sync_scans::ScanStore::default()),
            scan_wake: tokio::sync::Notify::new(),
            analysis_wake: tokio::sync::Notify::new(),
            import_wake: tokio::sync::Notify::new(),
            destination_io: tokio::sync::Mutex::new(()),
            next_action_id: AtomicU32::new(0),
            songs_unread: AtomicBool::new(false),
            library_changed: Mutex::new(None),
            wf_misses: libsync::waveforms::Misses::default(),
            wf_filling: AtomicBool::new(false),
            wf_again: AtomicBool::new(false),
            jellyfin_plans: Mutex::new(HashMap::new()),
            jellyfin_pushing: tokio::sync::Mutex::new(()),
            libsync_io: tokio::sync::Mutex::new(()),
            libsync_wake: tokio::sync::Notify::new(),
            libsync_asked: AtomicBool::new(false),
            libsync_focused: AtomicBool::new(false),
            libsync_last: Mutex::new(None),
            backups: backup::worker::Worker::default(),
            restore: backup::restore::Session::default(),
        };
        assert!(export_inner(&state, false, &smart_tree::TagOrder::default()).expect("export"));

        let lib = rekordbox::read_library(&std::fs::read_to_string(&out).expect("file"))
            .expect("library");
        let names: Vec<_> = lib
            .playlists
            .iter()
            .map(|p| (p.folders.join("/"), p.name.clone(), p.tracks.len()))
            .collect();
        assert_eq!(
            names,
            [
                ("dubpl8".to_owned(), "Keep".to_owned(), 1),
                ("dubpl8/Tags".to_owned(), "Genre › House".to_owned(), 3),
                ("dubpl8/Smart".to_owned(), "Deep cuts".to_owned(), 1),
            ],
            "Skip is not chosen, the tag includes songs from tags below it, unknown tags and \
             empty smart playlists vanish"
        );
    }

    #[test]
    fn export_is_a_no_op_until_a_file_is_chosen() {
        let mut f = Fixture::new("rekordbox-off");
        f.apply(&f.scan_of(&["1"], 0));
        let dir = f.dir.clone();
        let conn = std::mem::replace(&mut f.conn, Connection::open_in_memory().expect("mem"));
        let state = AppState {
            db: Mutex::new(conn),
            data_dir: dir,
            http: reqwest::Client::new(),
            scan_http: reqwest::Client::new(),
            syncing: AtomicBool::new(false),
            fixing: AtomicBool::new(false),
            analyzing: AtomicBool::new(false),
            usb_exporting: AtomicBool::new(false),
            usb_libraries: usb_library_cache::UsbLibraryCache::default(),
            cancel_analysis: AtomicBool::new(false),
            lookup: lookup::Session::default(),
            scans: Mutex::new(sync_scans::ScanStore::default()),
            scan_wake: tokio::sync::Notify::new(),
            analysis_wake: tokio::sync::Notify::new(),
            import_wake: tokio::sync::Notify::new(),
            destination_io: tokio::sync::Mutex::new(()),
            next_action_id: AtomicU32::new(0),
            songs_unread: AtomicBool::new(false),
            library_changed: Mutex::new(None),
            wf_misses: libsync::waveforms::Misses::default(),
            wf_filling: AtomicBool::new(false),
            wf_again: AtomicBool::new(false),
            jellyfin_plans: Mutex::new(HashMap::new()),
            jellyfin_pushing: tokio::sync::Mutex::new(()),
            libsync_io: tokio::sync::Mutex::new(()),
            libsync_wake: tokio::sync::Notify::new(),
            libsync_asked: AtomicBool::new(false),
            libsync_focused: AtomicBool::new(false),
            libsync_last: Mutex::new(None),
            backups: backup::worker::Worker::default(),
            restore: backup::restore::Session::default(),
        };
        assert!(!export_inner(&state, false, &smart_tree::TagOrder::default()).expect("no-op"));
    }
}
