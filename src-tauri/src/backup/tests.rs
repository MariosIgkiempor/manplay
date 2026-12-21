//! Backups against a `WebDAV` server on this computer, on real files: a library folder of small WAV
//! files scanned into a real database, backed up by the code the app runs.
#![allow(clippy::expect_used)] // tests: panicking is the failure mode

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicI64, AtomicUsize, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rusqlite::{Connection, params};

use super::run::{GiveWay, Run, run};
use super::{BackupStatus, LastRun, Progress, claim, database, keep, store};
use crate::db::{self, SyncTarget};
use crate::sync::lock::{DeviceId, Owner};
use crate::test_dav::{Method, ServerClock, ServerDate, TestDav};

pub(super) const DAY: i64 = 24 * 60 * 60;
/// 2026-12-17 10:15:00 UTC.
pub(super) const NOW: i64 = 1_797_502_500;

/// A short mono WAV whose samples and length depend on `seed`, so each song is its own file.
pub(super) fn wav(seed: u32) -> Vec<u8> {
    let rate: u32 = 8_000;
    let samples = 2_000 + seed * 16;
    let data_len = samples * 2;
    let mut v = Vec::new();
    v.extend_from_slice(b"RIFF");
    v.extend_from_slice(&(36 + data_len).to_le_bytes());
    v.extend_from_slice(b"WAVEfmt ");
    v.extend_from_slice(&16_u32.to_le_bytes());
    v.extend_from_slice(&1_u16.to_le_bytes());
    v.extend_from_slice(&1_u16.to_le_bytes());
    v.extend_from_slice(&rate.to_le_bytes());
    v.extend_from_slice(&(rate * 2).to_le_bytes());
    v.extend_from_slice(&2_u16.to_le_bytes());
    v.extend_from_slice(&16_u16.to_le_bytes());
    v.extend_from_slice(b"data");
    v.extend_from_slice(&data_len.to_le_bytes());
    let step = 0.01 + f64::from(seed) * 0.003;
    for n in 0..samples {
        let x = (f64::from(n) * step).sin() * 12_000.0;
        #[allow(clippy::cast_possible_truncation)]
        v.extend_from_slice(&(x as i16).to_le_bytes());
    }
    v
}

/// Every file below `dir`, by its path below it with `/` between folders.
pub(super) fn files_below(dir: &Path) -> BTreeMap<String, Vec<u8>> {
    let mut out = BTreeMap::new();
    let mut stack = vec![PathBuf::new()];
    while let Some(rel) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(dir.join(&rel)) else {
            continue;
        };
        for entry in entries.flatten() {
            let child = rel.join(entry.file_name());
            if entry.file_type().is_ok_and(|t| t.is_dir()) {
                stack.push(child);
            } else {
                let key = child.to_string_lossy().replace('\\', "/");
                out.insert(key, std::fs::read(entry.path()).expect("read"));
            }
        }
    }
    out
}

fn system_time(at: i64) -> SystemTime {
    UNIX_EPOCH + Duration::from_secs(u64::try_from(at).expect("after 1970"))
}

/// Writes `bytes` at `path`, giving it the modification time `at`.
pub(super) fn write_at(path: &Path, bytes: &[u8], at: i64) {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).expect("folder");
    }
    std::fs::write(path, bytes).expect("write");
    std::fs::File::options()
        .write(true)
        .open(path)
        .and_then(|f| f.set_modified(system_time(at)))
        .expect("modified time");
}

/// One device: a data folder with its library and database, and a Backup destination on the
/// test server.
pub(super) struct Bench {
    pub(super) dir: PathBuf,
    pub(super) library: PathBuf,
    pub(super) db: Mutex<Connection>,
    pub(super) target: SyncTarget,
    pub(super) owner: Owner,
    pub(super) client: reqwest::Client,
    /// The backup folder on the server's disk.
    pub(super) folder: PathBuf,
    server_clock: ServerClock,
    /// How far this device's clock is ahead of the server's; `None` when the server does not say
    /// what time it is.
    ahead: Mutex<Option<i64>>,
}

impl Drop for Bench {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

/// What a Backup holds once a run settled, to compare two ways of getting there.
#[derive(Debug, PartialEq, Eq)]
struct Settled {
    /// Each song's path and the hash of its bytes.
    songs: BTreeMap<String, String>,
    /// The files in `.manplay/`, a database copy named only as one.
    manplay: Vec<String>,
    owner: String,
    kept: Vec<(String, u64)>,
}

impl Bench {
    /// `device` writes to `<server>/tn/box/Backups/<folder>`.
    pub(super) fn new(dav: &TestDav, device: &str, folder: &str) -> Self {
        // Each bench has its own target id: lock files in the temp folder are named by it.
        static NEXT: AtomicI64 = AtomicI64::new(1);
        let n = NEXT.fetch_add(1, Ordering::SeqCst);
        let dir =
            std::env::temp_dir().join(format!("manplay-test-backup-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let library = dir.join("Music");
        std::fs::create_dir_all(&library).expect("library");
        let conn = db::open(&dir.join("library.db")).expect("db");
        db::set_setting(&conn, crate::SETTING_ROOT, library.to_str()).expect("root");
        let target_id = 1_000 + n;
        let path = serde_json::to_string(&["Backups", folder]).expect("path");
        conn.execute(
            "INSERT INTO sync_targets (id, tailnet, machine, path, role)
             VALUES (?1, 'tn', 'box', ?2, 'backup')",
            params![target_id, path],
        )
        .expect("target");
        let target = db::get_targets(&conn, Some(&[target_id]))
            .expect("targets")
            .into_iter()
            .next()
            .expect("target");
        let folder = dav.disk(&["tn", "box", "Backups", folder]);
        std::fs::create_dir_all(&folder).expect("backup folder");
        Self {
            dir,
            library,
            db: Mutex::new(conn),
            target,
            owner: Owner {
                device: DeviceId(device.to_owned()),
                name: format!("{device}'s Mac"),
            },
            client: reqwest::Client::new(),
            folder,
            server_clock: dav.clock(),
            ahead: Mutex::new(Some(0)),
        }
    }

    pub(super) fn conn(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.db.lock().expect("db")
    }

    pub(super) fn add(&self, rel: &str, seed: u32) {
        write_at(&self.library.join(rel), &wav(seed), NOW - DAY);
    }

    /// Reads the library folder into the database, as Scan folder does for new and changed files.
    pub(super) fn scan(&self) {
        let found = crate::scan::scan(&self.library, HashMap::new());
        assert_eq!(found.errors, 0, "every file reads");
        db::upsert(&mut self.conn(), &found.tracks).expect("upsert");
    }

    /// The song's path as the scan writes it down, with this system's separators throughout.
    fn path_of(&self, rel: &str) -> String {
        rel.split('/')
            .fold(self.library.clone(), |path, name| path.join(name))
            .to_string_lossy()
            .into_owned()
    }

    pub(super) fn track_id(&self, rel: &str) -> i64 {
        self.conn()
            .query_row(
                "SELECT id FROM tracks WHERE path = ?1",
                [self.path_of(rel)],
                |r| r.get(0),
            )
            .expect("track")
    }

    /// The scan saw the file gone at `since`.
    fn missing(&self, rel: &str, since: i64) {
        let _ = std::fs::remove_file(self.library.join(rel));
        self.conn()
            .execute(
                "UPDATE tracks SET missing_since = ?2 WHERE path = ?1",
                params![self.path_of(rel), since],
            )
            .expect("missing");
    }

    /// The user deleted the song in the app (`fs_trash`).
    pub(super) fn delete_in_app(&self, rel: &str, now: i64) {
        let id = self.track_id(rel);
        self.missing(rel, now);
        super::deleted_here(&self.conn(), &[id]).expect("deleted");
    }

    /// The song moved in the library and the scan followed it, keeping its id.
    pub(super) fn move_song(&self, from: &str, to: &str) {
        let target = self.library.join(to);
        std::fs::create_dir_all(target.parent().expect("parent")).expect("folder");
        std::fs::rename(self.library.join(from), &target).expect("move");
        self.conn()
            .execute(
                "UPDATE tracks SET path = ?2 WHERE path = ?1",
                params![self.path_of(from), self.path_of(to)],
            )
            .expect("moved");
    }

    pub(super) async fn run_at(&self, now: i64) -> Option<LastRun> {
        self.run_with(now, &|| GiveWay::No, &|_| {}).await
    }

    /// Runs, asking `give_way` whether to stop and telling `progress` of each step.
    async fn run_with(
        &self,
        now: i64,
        give_way: &(dyn Fn() -> GiveWay + Sync),
        progress: &(dyn Fn(&Progress) + Sync),
    ) -> Option<LastRun> {
        self.run_as(now, false, give_way, progress).await
    }

    /// [`Self::run_with`], `pressed` when the user asked for the run.
    async fn run_as(
        &self,
        now: i64,
        pressed: bool,
        give_way: &(dyn Fn() -> GiveWay + Sync),
        progress: &(dyn Fn(&Progress) + Sync),
    ) -> Option<LastRun> {
        let ahead = *self.ahead.lock().expect("ahead");
        self.server_clock
            .set(ahead.map_or(ServerDate::Untold, |ahead| ServerDate::At(now - ahead)));
        let scratch = self.dir.join("scratch");
        run(&Run {
            clients: crate::sync::Clients {
                requests: &self.client,
                uploads: &reqwest::Client::new(),
            },
            db: &self.db,
            target: &self.target,
            owner: &self.owner,
            scratch: &scratch,
            now,
            pressed,
            progress,
            turn: Duration::ZERO,
            give_way,
        })
        .await
    }

    /// Runs, and checks the run went through.
    pub(super) async fn backed_up(&self, now: i64) -> LastRun {
        let run = self.run_at(now).await.expect("not stopped");
        assert_eq!(run.outcome, BackupStatus::UpToDate, "{run:?}");
        run
    }

    pub(super) fn library_files(&self) -> BTreeMap<String, Vec<u8>> {
        files_below(&self.library)
    }

    pub(super) fn songs_on_backup(&self) -> BTreeMap<String, Vec<u8>> {
        files_below(&self.folder)
            .into_iter()
            .filter(|(rel, _)| !rel.starts_with(".manplay/"))
            .collect()
    }

    pub(super) fn manplay(&self) -> BTreeMap<String, Vec<u8>> {
        files_below(&self.folder.join(".manplay"))
    }

    fn on_server(&self, rel: &str) -> PathBuf {
        self.folder.join(rel)
    }

    fn tracks(&self) -> Vec<(i64, String, i64, Option<i64>)> {
        let conn = self.conn();
        let mut stmt = conn
            .prepare("SELECT id, path, size, missing_since FROM tracks ORDER BY id")
            .expect("prepare");
        stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .expect("tracks")
            .collect::<Result<_, _>>()
            .expect("rows")
    }

    fn settled(&self) -> Settled {
        let manplay = self.manplay();
        let owner = manplay
            .get(claim::BACKUP_FILE)
            .and_then(|bytes| serde_json::from_slice::<claim::BackupFile>(bytes).ok())
            .map(|file| file.device_id.0)
            .unwrap_or_default();
        Settled {
            songs: self
                .songs_on_backup()
                .into_iter()
                .map(|(rel, bytes)| (rel, blake3::hash(&bytes).to_hex()[..12].to_owned()))
                .collect(),
            manplay: manplay
                .into_keys()
                .map(|name| {
                    if name.starts_with("database/") {
                        "database/<copy>".to_owned()
                    } else {
                        name
                    }
                })
                .collect(),
            owner,
            kept: store::kept_files(&self.conn(), self.target.id)
                .expect("kept")
                .into_iter()
                .map(|k| (k.rel.join("/"), k.size))
                .collect(),
        }
    }
}

fn is_song(rel: &str) -> bool {
    Path::new(rel).extension().is_some_and(|e| e == "wav")
}

/// Requests that wrote to a song's file (not `.manplay/`).
fn song_writes(dav: &TestDav, method: Method) -> Vec<String> {
    dav.writes()
        .into_iter()
        .filter(|r| r.method == method && !r.path.iter().any(|s| s == ".manplay"))
        .map(|r| r.joined())
        .collect()
}

pub(super) fn three_songs(b: &Bench) {
    b.add("Artist/Album/01 One.wav", 1);
    b.add("Artist/Album/02 Two.wav", 2);
    b.add("Other/03 Three.wav", 3);
    b.scan();
}

/// Safety rule 1: the library's file always wins, and nothing is read back into the library.
#[tokio::test]
async fn a_backup_copies_the_library_one_way_and_never_changes_it() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let b = Bench::new(&dav, "dev-a", "mine");
    three_songs(&b);
    let library = b.library_files();
    let tracks = b.tracks();

    let first = b.backed_up(NOW).await;
    assert_eq!(first.uploaded, 3, "{first:?}");
    assert_eq!(b.songs_on_backup(), library);
    let manplay = b.manplay();
    assert!(
        manplay.contains_key(claim::BACKUP_FILE),
        "{:?}",
        manplay.keys()
    );
    assert!(manplay.contains_key(".ignore"), "{:?}", manplay.keys());
    assert_eq!(
        manplay
            .keys()
            .filter(|k| k.starts_with("database/"))
            .count(),
        1
    );
    assert!(!manplay.contains_key("sync.lock"), "the lock is given back");
    b.backed_up(NOW + 60).await;

    // Someone edits two files on the server: one grows, the other keeps its size.
    let grown = b.on_server("Artist/Album/01 One.wav");
    let mut grown_bytes = std::fs::read(&grown).expect("read");
    grown_bytes.extend_from_slice(b"edited on the server");
    write_at(&grown, &grown_bytes, NOW - 10 * DAY);
    let same = b.on_server("Other/03 Three.wav");
    let mut same_bytes = std::fs::read(&same).expect("read");
    if let Some(last) = same_bytes.last_mut() {
        *last = last.wrapping_add(1);
    }
    write_at(&same, &same_bytes, NOW - 10 * DAY);

    let third = b.backed_up(NOW + 120).await;
    assert_eq!(third.replaced, 2, "{third:?}");
    assert_eq!(b.songs_on_backup(), library, "the library's files win");
    let day = keep::day_name(NOW + 120).expect("day");
    let manplay = b.manplay();
    assert_eq!(
        manplay.get(&format!("replaced/{day}/Artist/Album/01 One.wav")),
        Some(&grown_bytes)
    );
    assert_eq!(
        manplay.get(&format!("replaced/{day}/Other/03 Three.wav")),
        Some(&same_bytes)
    );
    assert_eq!(
        b.library_files(),
        library,
        "the library is byte for byte the same"
    );
    assert_eq!(b.tracks(), tracks, "and so are its songs");

    let view = super::view(&b.conn(), b.target.id, false).expect("view");
    assert_eq!(view.songs_held, 3);
    assert_eq!(
        view.bytes_held,
        library
            .values()
            .map(|bytes| bytes.len() as u64)
            .sum::<u64>()
    );
    assert_eq!(view.status, BackupStatus::UpToDate);
    // A Jellyfin server reading the Backup is told about the songs on it.
    let synced = db::synced_track_paths(&b.conn(), b.target.id).expect("synced");
    assert_eq!(synced.len(), 3);
}

/// Safety rule 2: only the device `backup.json` names writes to the folder.
#[tokio::test]
async fn a_folder_another_device_backs_up_to_gets_nothing_written() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let a = Bench::new(&dav, "dev-a", "shared");
    let b = Bench::new(&dav, "dev-b", "shared");
    three_songs(&a);
    b.add("B/04 Four.wav", 4);
    b.scan();
    a.backed_up(NOW).await;
    let before = files_below(&a.folder);

    dav.reset_log();
    let theirs = b.run_at(NOW + 60).await.expect("ran");
    assert_eq!(
        theirs.outcome,
        BackupStatus::ClaimedByAnotherDevice {
            device_name: "dev-a's Mac".to_owned()
        }
    );
    assert_eq!(dav.writes(), Vec::new(), "nothing written");
    assert_eq!(files_below(&a.folder), before);
    a.backed_up(NOW + 120).await;
}

/// Safety rule 2: two devices claiming a new folder at the same moment leave one owner, whose
/// songs alone are on it.
#[tokio::test]
async fn two_devices_claiming_one_folder_at_once_leave_one_owner() {
    for round in 0..4 {
        let dav = TestDav::start();
        let _here = dav.serve_here();
        let a = Bench::new(&dav, "dev-a", "race");
        let b = Bench::new(&dav, "dev-b", "race");
        three_songs(&a);
        b.add("B/04 Four.wav", 4);
        b.scan();
        // Each round starts the other first, for another interleaving.
        if round % 2 == 0 {
            tokio::join!(a.run_at(NOW), b.run_at(NOW));
        } else {
            tokio::join!(b.run_at(NOW), a.run_at(NOW));
        }
        let again_a = a.run_at(NOW + 60).await.expect("ran");
        let again_b = b.run_at(NOW + 60).await.expect("ran");
        let owner = a.settled().owner;
        let (winner, loser, lost) = if owner == "dev-a" {
            (&a, &b, again_b)
        } else {
            (&b, &a, again_a)
        };
        assert_eq!(
            lost.outcome,
            BackupStatus::ClaimedByAnotherDevice {
                device_name: format!("{}'s Mac", winner.owner.device.0)
            },
            "round {round}"
        );
        assert_eq!(
            winner.songs_on_backup(),
            winner.library_files(),
            "round {round}"
        );
        assert_eq!(
            store::kept_files(&loser.conn(), loser.target.id).expect("kept"),
            Vec::new(),
            "round {round}: the other device put nothing there"
        );
    }
}

/// The claim itself is made in one step on the server: of two at once, one wins.
#[tokio::test]
async fn of_two_claims_at_once_one_wins() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let a = Bench::new(&dav, "dev-a", "claim");
    let b = Bench::new(&dav, "dev-b", "claim");
    let backend = crate::sync::Backend::for_target(&a.client, &a.target).expect("backend");
    let base = crate::sync::base_of(&a.target);
    let (x, y) = tokio::join!(
        claim::take(&backend, &base, a.target.id, &a.owner, NOW),
        claim::take(&backend, &base, b.target.id, &b.owner, NOW),
    );
    let claims = [x.expect("a"), y.expect("b")];
    assert_eq!(
        claims.iter().filter(|c| **c == claim::Claim::Ours).count(),
        1,
        "{claims:?}"
    );
}

/// Safety rule 3: a folder holding a shared library gets nothing, not even a lock.
#[tokio::test]
async fn a_folder_holding_a_shared_library_gets_nothing_written() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let b = Bench::new(&dav, "dev-a", "library");
    three_songs(&b);
    write_at(
        &b.on_server(".manplay/library.json"),
        br#"{"format":2}"#,
        NOW - DAY,
    );
    let before = files_below(&b.folder);
    dav.reset_log();

    let run = b.run_at(NOW).await.expect("ran");
    assert_eq!(run.outcome, BackupStatus::HoldsSharedLibrary);
    assert_eq!(dav.writes(), Vec::new());
    assert!(
        !dav.requests()
            .iter()
            .any(|r| r.path.iter().any(|s| s.starts_with("sync.lock"))),
        "not even the lock is read"
    );
    assert_eq!(files_below(&b.folder), before);
    let backend = crate::sync::Backend::for_target(&b.client, &b.target).expect("backend");
    assert!(
        !claim::holds_backup(&backend, &crate::sync::base_of(&b.target))
            .await
            .expect("read")
    );
}

/// Safety rule 4: a missing file is not a removal until the grace period ends, or the user
/// deleted the song in the app.
#[tokio::test]
async fn missing_songs_stay_until_the_grace_period_ends() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let b = Bench::new(&dav, "dev-a", "missing");
    three_songs(&b);
    b.add("Other/04 Four.wav", 4);
    b.scan();
    let all = b.library_files();
    b.backed_up(NOW).await;
    b.backed_up(NOW + 60).await;

    // The library's drive is unplugged: no file can be read, none is gone.
    let away = b.dir.join("Music-away");
    std::fs::rename(&b.library, &away).expect("unplug");
    dav.reset_log();
    let unplugged = b.backed_up(NOW + 120).await;
    assert_eq!((unplugged.removed, unplugged.held), (0, 4), "{unplugged:?}");
    assert_eq!(dav.writes(), Vec::new());
    std::fs::rename(&away, &b.library).expect("plug back");

    b.missing("Artist/Album/01 One.wav", NOW);
    let in_grace = b.backed_up(NOW + 180).await;
    assert_eq!((in_grace.removed, in_grace.held), (0, 1), "{in_grace:?}");
    assert_eq!(b.songs_on_backup(), all);

    b.missing("Artist/Album/01 One.wav", NOW - 8 * DAY);
    let after_grace = b.backed_up(NOW + 240).await;
    assert_eq!(after_grace.removed, 1, "{after_grace:?}");
    assert!(!b.songs_on_backup().contains_key("Artist/Album/01 One.wav"));
    let day = keep::day_name(NOW + 240).expect("day");
    assert_eq!(
        b.manplay()
            .get(&format!("replaced/{day}/Artist/Album/01 One.wav")),
        all.get("Artist/Album/01 One.wav"),
        "set aside, not deleted"
    );

    b.delete_in_app("Other/04 Four.wav", NOW + 250);
    let deleted = b.backed_up(NOW + 300).await;
    assert_eq!(deleted.removed, 1, "{deleted:?}");
    assert_eq!(b.songs_on_backup(), b.library_files());
}

#[derive(Debug, Clone, Copy)]
enum Clock {
    Fine,
    /// Other devices of the shared library say it is wrong.
    SaidWrong,
    /// It stepped forward by days since the last look.
    Jumped,
}

/// Safety rule 7: nothing older than 30 days is removed while the clock may be wrong.
#[tokio::test]
async fn nothing_old_goes_while_the_clock_may_be_wrong() {
    let cases = [
        (Clock::Fine, true),
        (Clock::SaidWrong, false),
        (Clock::Jumped, false),
    ];
    for (clock, removed) in cases {
        let dav = TestDav::start();
        let _here = dav.serve_here();
        let b = Bench::new(&dav, "dev-a", "aging");
        three_songs(&b);
        let last_run = match clock {
            Clock::Fine | Clock::SaidWrong => NOW - DAY,
            Clock::Jumped => NOW - 3 * DAY,
        };
        b.backed_up(last_run).await;
        std::fs::remove_dir_all(b.folder.join(".manplay/database")).expect("its copy");
        if matches!(clock, Clock::SaidWrong) {
            crate::libsync::skew::set_clock_wrong(&b.conn(), true).expect("wrong");
        }
        let old_day = format!(
            "replaced/{}/Gone/old.wav",
            keep::day_name(NOW - 40 * DAY).expect("day")
        );
        let old_copies = [
            format!("database/{}", database::name(NOW - 40 * DAY).expect("name")),
            format!("database/{}", database::name(NOW - 35 * DAY).expect("name")),
        ];
        // The newest copy stays however old it is, so there is always one.
        let newest = format!("database/{}", database::name(NOW - 31 * DAY).expect("name"));
        for rel in std::iter::once(&old_day)
            .chain(&old_copies)
            .chain([&newest])
        {
            write_at(&b.folder.join(".manplay").join(rel), b"old", NOW - 40 * DAY);
        }

        let run = b.backed_up(NOW).await;
        let manplay = b.manplay();
        for rel in std::iter::once(&old_day).chain(&old_copies) {
            assert_eq!(
                !manplay.contains_key(rel),
                removed,
                "{clock:?}: {rel} ({run:?})"
            );
        }
        assert!(
            manplay.contains_key(&newest),
            "{clock:?}: the newest copy is kept"
        );
    }
}

/// A device whose clock is far ahead has nothing to notice it by on its first run, new or restored:
/// the server's time is what it goes by before anything is removed for good.
#[tokio::test]
async fn nothing_old_goes_when_the_backups_own_clock_says_another_time() {
    const HOUR: i64 = 60 * 60;
    let cases = [
        ("the same time", Some(0), true),
        ("23 hours ahead", Some(23 * HOUR), true),
        ("23 hours behind", Some(-23 * HOUR), true),
        ("25 hours ahead", Some(25 * HOUR), false),
        ("40 days ahead", Some(40 * DAY), false),
        ("25 hours behind", Some(-25 * HOUR), false),
        ("no time told", None, false),
    ];
    for (what, ahead, removed) in cases {
        let dav = TestDav::start();
        let _here = dav.serve_here();
        let b = Bench::new(&dav, "dev-a", "ahead");
        three_songs(&b);
        *b.ahead.lock().expect("ahead") = ahead;
        b.backed_up(NOW).await;
        let old = [
            format!(
                "replaced/{}/Gone/old.wav",
                keep::day_name(NOW - 40 * DAY).expect("day")
            ),
            format!("database/{}", database::name(NOW - 40 * DAY).expect("name")),
        ];
        for rel in &old {
            write_at(&b.folder.join(".manplay").join(rel), b"old", NOW - 40 * DAY);
        }
        crate::libsync::skew::forget_clock(&b.conn()).expect("a restored device");
        let run = b.backed_up(NOW + DAY).await;
        let manplay = b.manplay();
        for rel in &old {
            assert_eq!(
                !manplay.contains_key(rel),
                removed,
                "{what}: {rel} ({run:?})"
            );
        }
    }
}

/// A computer that started with its clock years behind files what it sets aside, and its database
/// copy, under the day it is: neither looks old once the clock is right.
#[tokio::test]
async fn what_is_set_aside_while_the_clock_is_behind_is_kept_for_thirty_days_all_the_same() {
    const HOUR: i64 = 60 * 60;
    const YEARS: i64 = 7 * 365 * DAY;
    let cases = [
        ("the Backup says its time", Some(-YEARS), None),
        (
            "another device said it, the Backup does not",
            None,
            Some((NOW + HOUR) * 1000),
        ),
    ];
    for (what, ahead, heard_ms) in cases {
        let dav = TestDav::start();
        let _here = dav.serve_here();
        let b = Bench::new(&dav, "dev-a", "behind");
        three_songs(&b);
        b.backed_up(NOW).await;
        let song = "Artist/Album/01 One.wav";
        let before = b.library_files().remove(song);
        b.add(song, 9);
        std::fs::File::options()
            .append(true)
            .open(b.library.join(song))
            .and_then(|mut file| std::io::Write::write_all(&mut file, b"another length"))
            .expect("edit");
        b.scan();
        if let Some(heard_ms) = heard_ms {
            let mut hlc = crate::libsync::clock::Hlc::default();
            hlc.tick(heard_ms);
            crate::libsync::clock::save(&b.conn(), hlc).expect("heard");
        }

        *b.ahead.lock().expect("ahead") = ahead;
        let run = b.backed_up(NOW + HOUR - YEARS).await;
        assert_eq!(run.replaced, 1, "{what}: {run:?}");
        let copies = || {
            let files = b.manplay().into_keys();
            files.filter(|rel| rel.starts_with("database/")).count()
        };
        assert_eq!(copies(), 2, "{what}");

        // The clock is put right, and after the day a step ahead holds everything, old things go.
        *b.ahead.lock().expect("ahead") = Some(0);
        for at in [2 * DAY, 2 * DAY + 23 * HOUR, 3 * DAY + 2 * HOUR] {
            b.backed_up(NOW + at).await;
        }
        let manplay = b.manplay();
        let kept = manplay
            .iter()
            .find(|(rel, _)| rel.starts_with("replaced/") && rel.ends_with(song));
        assert_eq!(kept.map(|(_, bytes)| bytes), before.as_ref(), "{what}");
        assert!(copies() >= 2, "{what}: {:?}", manplay.keys());
    }
}

/// More than 25 removals in one run wait for the user; everything else goes through.
#[tokio::test]
async fn more_than_25_removals_wait_for_the_user() {
    for (removals, held) in [
        (super::REMOVAL_LIMIT, false),
        (super::REMOVAL_LIMIT + 1, true),
    ] {
        let dav = TestDav::start();
        let _here = dav.serve_here();
        let b = Bench::new(&dav, "dev-a", "brake");
        let names: Vec<String> = (0..removals).map(|n| format!("Many/{n:02}.wav")).collect();
        for (n, name) in names.iter().enumerate() {
            b.add(name, u32::try_from(n).expect("small"));
        }
        b.scan();
        b.backed_up(NOW).await;
        for name in &names {
            b.delete_in_app(name, NOW + 30);
        }
        b.add("New/new.wav", 99);
        b.scan();

        let run = b.run_at(NOW + 60).await.expect("ran");
        assert_eq!(run.uploaded, 1, "{removals}: uploads go through ({run:?})");
        if !held {
            assert_eq!(run.outcome, BackupStatus::UpToDate, "{run:?}");
            assert_eq!(run.removed, removals);
            assert_eq!(b.songs_on_backup(), b.library_files());
            continue;
        }
        assert_eq!(
            run.outcome,
            BackupStatus::Held {
                removals,
                differing: 0
            }
        );
        assert_eq!(run.removed, 0);
        assert_eq!(b.songs_on_backup().len(), removals + 1);

        dav.reset_log();
        let still = b.run_at(NOW + 120).await.expect("ran");
        assert_eq!(
            still.outcome,
            BackupStatus::Held {
                removals,
                differing: 0
            }
        );
        assert_eq!(dav.writes(), Vec::new(), "held removals stay held");

        assert_eq!(
            super::allow_removals(&b.conn(), b.target.id).expect("allow"),
            removals
        );
        let let_through = b.backed_up(NOW + 180).await;
        assert_eq!(let_through.removed, removals);
        assert_eq!(b.songs_on_backup(), b.library_files());
        let day = keep::day_name(NOW + 180).expect("day");
        let aside = b
            .manplay()
            .keys()
            .filter(|k| k.starts_with(&format!("replaced/{day}/Many/")))
            .count();
        assert_eq!(aside, removals);
        assert_eq!(
            store::state(&b.conn(), b.target.id)
                .expect("state")
                .removals_allowed,
            0,
            "letting removals through counts once"
        );
    }
}

/// A run that stops at any request, or gives way at any step, then runs again, ends where a run
/// that was never stopped ends.
#[tokio::test]
async fn a_run_stopped_anywhere_and_run_again_ends_the_same() {
    fn library(b: &Bench) {
        three_songs(b);
        b.add("Other/04 Four.wav", 4);
        b.scan();
    }
    let (want, requests, checks) = {
        let dav = TestDav::start();
        let _here = dav.serve_here();
        let b = Bench::new(&dav, "dev-a", "stop");
        library(&b);
        let checks = AtomicUsize::new(0);
        let counted = || {
            checks.fetch_add(1, Ordering::SeqCst);
            GiveWay::No
        };
        b.run_with(NOW, &counted, &|_| {}).await.expect("ran");
        (b.settled(), dav.count(), checks.load(Ordering::SeqCst))
    };
    assert_eq!(want.songs.len(), 4);

    for n in 0..requests {
        let dav = TestDav::start();
        let _here = dav.serve_here();
        let b = Bench::new(&dav, "dev-a", "stop");
        library(&b);
        dav.stop_after(n);
        b.run_at(NOW).await;
        dav.clear_faults();
        // A database copy that failed rests for an hour.
        let again = b.run_at(NOW + 3_600).await.expect("ran");
        assert_eq!(
            again.outcome,
            BackupStatus::UpToDate,
            "after {n} requests: {again:?}"
        );
        assert_eq!(b.settled(), want, "after {n} requests");
        assert!(
            !files_below(&b.folder)
                .keys()
                .any(|k| crate::sync::is_unfinished_upload(std::slice::from_ref(k))),
            "after {n} requests: {:?}",
            files_below(&b.folder).keys()
        );
    }

    for k in 0..checks {
        let dav = TestDav::start();
        let _here = dav.serve_here();
        let b = Bench::new(&dav, "dev-a", "stop");
        library(&b);
        let seen = AtomicUsize::new(0);
        let give_way = || {
            if seen.fetch_add(1, Ordering::SeqCst) < k {
                GiveWay::No
            } else {
                GiveWay::Now
            }
        };
        assert_eq!(
            b.run_with(NOW, &give_way, &|_| {}).await,
            None,
            "gave way at check {k}"
        );
        b.backed_up(NOW + 60).await;
        assert_eq!(b.settled(), want, "gave way at check {k}");
    }
}

/// Files this device never put there are counted and left alone. One at a song's path is taken as
/// the song's file when it is the same; when not, it waits for the user.
#[tokio::test]
async fn files_it_did_not_put_there_are_left_alone() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let b = Bench::new(&dav, "dev-a", "foreign");
    three_songs(&b);
    let library = b.library_files();
    let theirs = wav(50);
    write_at(&b.on_server("Elsewhere/theirs.wav"), &theirs, NOW - DAY);
    write_at(&b.on_server("notes.txt"), b"notes", NOW - DAY);
    let same = library.get("Artist/Album/01 One.wav").expect("one");
    write_at(&b.on_server("Artist/Album/01 One.wav"), same, NOW - DAY);
    let different = edited_in_place(library.get("Artist/Album/02 Two.wav").expect("two"));
    write_at(
        &b.on_server("Artist/Album/02 Two.wav"),
        &different,
        NOW - DAY,
    );

    let run = b.run_at(NOW).await.expect("ran");
    let waits = BackupStatus::Held {
        removals: 0,
        differing: 1,
    };
    assert_eq!(run.outcome, waits, "{run:?}");
    assert_eq!((run.foreign, run.foreign_songs), (2, 1), "{run:?}");
    assert_eq!((run.uploaded, run.replaced), (1, 0), "{run:?}");
    assert!(
        !song_writes(&dav, Method::Put)
            .iter()
            .any(|p| p.contains("01 One.wav")),
        "the same file is not copied again"
    );
    let again = b.run_at(NOW + 60).await.expect("ran");
    assert_eq!(again.outcome, waits, "{again:?}");
    let on_backup = b.songs_on_backup();
    assert_eq!(on_backup.get("Artist/Album/02 Two.wav"), Some(&different));
    assert_eq!(on_backup.get("Elsewhere/theirs.wav"), Some(&theirs));
    assert_eq!(
        on_backup.get("notes.txt").map(Vec::as_slice),
        Some(&b"notes"[..])
    );
    assert_eq!(b.library_files(), library);
}

/// A file found there that is still as it was taken holds only what the song held before it was
/// edited here: the edit is backed up without a question, and the file it replaces is set aside.
#[tokio::test]
async fn a_file_it_found_there_follows_its_song_when_the_song_is_edited_here() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let b = Bench::new(&dav, "dev-a", "follows");
    three_songs(&b);
    let song = "Other/03 Three.wav";
    for (rel, bytes) in &b.library_files() {
        write_at(&b.on_server(rel), bytes, NOW - 2 * DAY);
    }
    let first = b.backed_up(NOW).await;
    assert!(!first.wrote_songs(), "taken as it was ({first:?})");

    b.add(song, 42);
    b.scan();
    b.run_at(NOW + 60).await.expect("ran");

    assert_eq!(
        files_below(&b.folder).get(song),
        b.library_files().get(song),
        "the edited song is there"
    );
    assert!(
        b.manplay().keys().any(|k| k.starts_with("replaced/")),
        "the file it replaced is set aside"
    );
    let view = super::view(&b.conn(), b.target.id, false).expect("view");
    assert!(
        !matches!(view.status, BackupStatus::Held { .. }),
        "nothing waits ({:?})",
        view.status
    );
}

/// How a file the Backup did not upload comes to differ from the song at its path.
#[derive(Debug, Clone, Copy)]
enum Differs {
    /// Put there by someone else, of another size.
    OtherSize,
    /// Put there by someone else, as long as the song but other bytes (tags edited in place).
    SameSizeOtherBytes,
    /// At the song's path but for the case of its letters, which a Mac or Windows share takes as
    /// the same path.
    OtherCase,
    /// The song's file, found there and taken as it was, then edited there.
    FoundThenEditedThere,
}

/// Bytes of the same length as `bytes`, but other ones.
fn edited_in_place(bytes: &[u8]) -> Vec<u8> {
    let mut edited = bytes.to_vec();
    if let Some(last) = edited.last_mut() {
        *last = last.wrapping_add(1);
    }
    edited
}

/// A file the Backup did not upload, which differs from the song at its path, may be the only copy
/// of an edit made elsewhere: it is left as it is, the song is not written there, and it waits for
/// the user, however few there are.
#[tokio::test]
async fn a_file_it_did_not_upload_that_differs_waits_for_the_user() {
    for case in [
        Differs::OtherSize,
        Differs::SameSizeOtherBytes,
        Differs::OtherCase,
        Differs::FoundThenEditedThere,
    ] {
        let dav = TestDav::start();
        let _here = dav.serve_here();
        let b = Bench::new(&dav, "dev-a", "differs");
        three_songs(&b);
        let song = "Other/03 Three.wav";
        let library = b.library_files();
        let mine = library.get(song).expect("song").clone();
        let mut now = NOW;
        let (there, theirs) = match case {
            Differs::OtherSize => (song, wav(50)),
            Differs::SameSizeOtherBytes => (song, edited_in_place(&mine)),
            Differs::OtherCase => ("other/03 three.wav", wav(50)),
            Differs::FoundThenEditedThere => {
                for (rel, bytes) in &library {
                    write_at(&b.on_server(rel), bytes, NOW - 2 * DAY);
                }
                let first = b.backed_up(now).await;
                assert!(
                    !first.wrote_songs(),
                    "{case:?}: taken as it was ({first:?})"
                );
                now += 60;
                let mut edited = mine.clone();
                edited.extend_from_slice(b"edited there");
                (song, edited)
            }
        };
        write_at(&b.on_server(there), &theirs, NOW - DAY);
        dav.reset_log();

        b.run_at(now).await.expect("ran");
        assert_eq!(
            files_below(&b.folder).get(there),
            Some(&theirs),
            "{case:?}: left as it is"
        );
        assert!(
            !b.manplay().keys().any(|k| k.starts_with("replaced/")),
            "{case:?}: nothing set aside"
        );
        assert!(
            !song_writes(&dav, Method::Put)
                .iter()
                .any(|p| p.to_lowercase().contains("03 three.wav")),
            "{case:?}: the song is not written there"
        );
        let waits = BackupStatus::Held {
            removals: 0,
            differing: 1,
        };
        let view = super::view(&b.conn(), b.target.id, false).expect("view");
        assert_eq!(view.status, waits, "{case:?}");
        assert_eq!(
            b.run_at(now + 60).await.map(|run| run.outcome),
            Some(waits),
            "{case:?}: it waits until the user says so"
        );

        assert_eq!(
            super::allow_replacing(&b.conn(), b.target.id).expect("allow"),
            1
        );
        let replaced = b.backed_up(now + 120).await;
        assert_eq!(replaced.replaced, 1, "{case:?}: {replaced:?}");
        let day = keep::day_name(now + 120).expect("day");
        assert_eq!(
            b.manplay().get(&format!("replaced/{day}/{there}")),
            Some(&theirs),
            "{case:?}: set aside for 30 days"
        );
        let on_backup = b.songs_on_backup();
        let at_song = on_backup
            .iter()
            .find(|(rel, _)| rel.to_lowercase() == song.to_lowercase());
        assert_eq!(
            at_song.map(|(_, bytes)| bytes),
            b.library_files().get(song),
            "{case:?}: the song is backed up"
        );
        assert_eq!(
            store::state(&b.conn(), b.target.id)
                .expect("state")
                .replacing_allowed,
            0,
            "{case:?}: letting them through counts once"
        );
    }
}

/// The user lets through the files that differ, as many as there were: one more found by the next
/// run, which the user has not seen, holds them all again.
#[tokio::test]
async fn files_that_differ_are_replaced_only_as_many_as_the_user_let_through() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let b = Bench::new(&dav, "dev-a", "let-through");
    three_songs(&b);
    write_at(&b.on_server("Other/03 Three.wav"), &wav(50), NOW - DAY);
    let first = b.run_at(NOW).await.expect("ran");
    assert_eq!(
        first.outcome,
        BackupStatus::Held {
            removals: 0,
            differing: 1
        }
    );
    assert_eq!(
        super::allow_replacing(&b.conn(), b.target.id).expect("allow"),
        1
    );
    b.add("New/04 Four.wav", 4);
    b.scan();
    write_at(&b.on_server("New/04 Four.wav"), &wav(51), NOW - DAY);
    let before = b.songs_on_backup();

    let run = b.run_at(NOW + 60).await.expect("ran");
    assert_eq!(
        run.outcome,
        BackupStatus::Held {
            removals: 0,
            differing: 2
        }
    );
    assert_eq!(run.replaced, 0, "{run:?}");
    assert_eq!(b.songs_on_backup(), before);
}

/// A file someone puts at a song's place while the run copies that song is not written over: it
/// waits for the user like any file that differs, instead of failing every run.
#[tokio::test]
async fn a_file_put_at_a_songs_place_while_it_is_copied_waits_for_the_user() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let b = Bench::new(&dav, "dev-a", "appears");
    three_songs(&b);
    let song = "Other/03 Three.wav";
    let theirs = wav(50);
    let there = b.on_server(song);
    let put_there = theirs.clone();
    dav.fail_when(move |_, method, path| {
        let copying = path.last().is_some_and(|name| name == "03 Three.wav.part");
        if method == Method::Put && copying && !there.exists() {
            write_at(&there, &put_there, NOW);
        }
        None
    });

    let run = b.run_at(NOW).await.expect("ran");
    let waits = BackupStatus::Held {
        removals: 0,
        differing: 1,
    };
    assert_eq!(run.outcome, waits, "{run:?}");
    assert_eq!((run.uploaded, run.failed), (2, 0), "{run:?}");
    let on_backup = b.songs_on_backup();
    assert_eq!(on_backup.get(song), Some(&theirs), "left as it is");
    #[expect(
        clippy::case_sensitive_file_extension_comparisons,
        reason = "the app writes this ending itself, always in lower case"
    )]
    let half_copied = on_backup.keys().any(|rel| rel.ends_with(".part"));
    assert!(!half_copied, "nothing half copied is left: {on_backup:?}");

    dav.clear_faults();
    let next = b.run_at(NOW + 60).await.expect("ran");
    assert_eq!(next.outcome, waits, "it still waits: {next:?}");
    assert_eq!(b.songs_on_backup().get(song), Some(&theirs));
}

/// What becomes of a song whose file the Backup found in the folder rather than copied.
#[derive(Debug, Clone, Copy)]
enum FoundThen {
    DeletedInApp,
    MissingPastTheGracePeriod,
    MovedAndEdited,
}

/// A file the Backup took as the song's without copying it (a folder that was in sync both ways
/// before it was a Backup) is someone else's, who may still need it: a run never sets it aside,
/// whatever becomes of the song. It only stops looking after it.
#[tokio::test]
async fn a_file_it_found_there_is_never_taken_away() {
    for then in [
        FoundThen::DeletedInApp,
        FoundThen::MissingPastTheGracePeriod,
        FoundThen::MovedAndEdited,
    ] {
        let dav = TestDav::start();
        let _here = dav.serve_here();
        let b = Bench::new(&dav, "dev-a", "found");
        three_songs(&b);
        for (rel, bytes) in b.library_files() {
            write_at(&b.on_server(&rel), &bytes, NOW - 2 * DAY);
        }
        let first = b.backed_up(NOW).await;
        assert!(
            !first.wrote_songs(),
            "{then:?}: taken as they are ({first:?})"
        );
        let song = "Artist/Album/01 One.wav";
        let found = b.songs_on_backup().remove(song).expect("there");
        match then {
            FoundThen::DeletedInApp => b.delete_in_app(song, NOW + 30),
            FoundThen::MissingPastTheGracePeriod => b.missing(song, NOW - 8 * DAY),
            FoundThen::MovedAndEdited => {
                let moved = "Artist/Best Of/01 One.wav";
                b.move_song(song, moved);
                write_at(&b.library.join(moved), &wav(41), NOW);
                b.scan();
            }
        }

        let run = b.backed_up(NOW + 60).await;
        assert_eq!((run.removed, run.replaced), (0, 0), "{then:?}: {run:?}");
        assert_eq!(
            b.songs_on_backup().get(song),
            Some(&found),
            "{then:?}: left as it was"
        );
        assert!(
            !b.manplay().keys().any(|k| k.starts_with("replaced/")),
            "{then:?}: nothing set aside"
        );
        let again = b.backed_up(NOW + 120).await;
        assert_eq!(
            again.foreign, 1,
            "{then:?}: no longer the Backup's ({again:?})"
        );
    }
}

/// A song that moved in the library moves on the Backup, in one request, also when the scan took
/// it for a new song.
#[tokio::test]
async fn a_moved_song_moves_on_the_backup() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let b = Bench::new(&dav, "dev-a", "moves");
    three_songs(&b);
    b.backed_up(NOW).await;
    b.backed_up(NOW + 60).await;

    b.move_song("Artist/Album/01 One.wav", "Artist/Best Of/01 One.wav");
    // A move the scan saw as one song gone and a new one found.
    let gone = b.track_id("Other/03 Three.wav");
    b.conn()
        .execute("DELETE FROM tracks WHERE id = ?1", [gone])
        .expect("gone");
    std::fs::create_dir_all(b.library.join("Elsewhere")).expect("folder");
    std::fs::rename(
        b.library.join("Other/03 Three.wav"),
        b.library.join("Elsewhere/03 Three.wav"),
    )
    .expect("move");
    b.scan();
    dav.reset_log();

    let run = b.backed_up(NOW + 120).await;
    assert_eq!((run.moved, run.uploaded, run.removed), (2, 0, 0), "{run:?}");
    assert_eq!(song_writes(&dav, Method::Move).len(), 2);
    assert_eq!(
        song_writes(&dav, Method::Put),
        Vec::<String>::new(),
        "no song is copied again"
    );
    assert_eq!(b.songs_on_backup(), b.library_files());
}

/// The database is copied once a day when it changed, without waveforms.
#[tokio::test]
async fn the_database_is_copied_once_a_day_when_it_changed() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let b = Bench::new(&dav, "dev-a", "db-copy");
    three_songs(&b);
    let copies = |b: &Bench| -> Vec<String> {
        b.manplay()
            .into_keys()
            .filter(|k| k.starts_with("database/"))
            .collect()
    };
    b.backed_up(NOW).await;
    b.backed_up(NOW + 3_600).await;
    assert_eq!(copies(&b).len(), 1, "not again the same day");

    dav.reset_log();
    b.backed_up(NOW + DAY + 1).await;
    assert_eq!(copies(&b).len(), 1, "not again when nothing changed");
    assert!(
        !dav.writes()
            .iter()
            .any(|r| r.path.iter().any(|s| s == database::DATABASE_DIR)),
        "{:?}",
        dav.writes()
    );

    b.conn()
        .execute(
            "UPDATE tracks SET title = 'Renamed' WHERE title = '01 One'",
            [],
        )
        .expect("rename");
    b.backed_up(NOW + 2 * DAY + 2).await;
    let names = copies(&b);
    assert_eq!(names.len(), 2, "{names:?}");
    let newest = names.last().expect("newest");
    let gz = b.manplay().remove(newest).expect("copy");
    let mut plain = Vec::new();
    std::io::Read::read_to_end(&mut flate2::read::GzDecoder::new(&gz[..]), &mut plain)
        .expect("gunzip");
    let restored = b.dir.join("restored.db");
    std::fs::write(&restored, plain).expect("write");
    let copy = Connection::open(&restored).expect("open");
    let renamed: i64 = copy
        .query_row(
            "SELECT COUNT(*) FROM tracks WHERE title = 'Renamed'",
            [],
            |r| r.get(0),
        )
        .expect("count");
    assert_eq!(renamed, 1);
}

/// Making a copy of a big library's database takes a while, and runs come every ten minutes: one
/// that failed is tried again after an hour, then two, and at least once a day. Back up now tries
/// at once.
#[tokio::test]
async fn a_database_copy_that_failed_rests_before_it_is_made_again() {
    const MINUTE: i64 = 60;
    const HOUR: i64 = 60 * MINUTE;
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let b = Bench::new(&dav, "dev-a", "db-copy-fails");
    three_songs(&b);
    dav.fail_requests(Method::Put, ".manplay/database/", 507);
    let scratch = b.dir.join("scratch");
    // (after the run before, whether the user pressed Back up now, whether a copy is made)
    let runs = [
        (0, false, true),
        (10 * MINUTE, false, false),
        (49 * MINUTE, false, false),
        (MINUTE, false, true),
        (HOUR, false, false),
        (HOUR, false, true),
        (4 * HOUR, false, true),
        (8 * HOUR, false, true),
        (16 * HOUR, false, true),
        (24 * HOUR - MINUTE, false, false),
        (MINUTE, false, true),
        (MINUTE, true, true),
    ];
    let mut now = NOW;
    for (n, (after, pressed, made)) in runs.into_iter().enumerate() {
        now += after;
        let _ = std::fs::remove_dir_all(&scratch);
        // The first gives way to something else: it failed all the same.
        let give_way = || match n {
            0 => GiveWay::AfterThisFile,
            _ => GiveWay::No,
        };
        let run = b.run_as(now, pressed, &give_way, &|_| {}).await;
        assert_eq!(scratch.exists(), made, "run {n}");
        if n > 0 {
            let outcome = run.map(|run| run.outcome);
            let failed = Some(BackupStatus::Incomplete { failed: 1 });
            assert_eq!(outcome, failed, "run {n} says that the copy is not there");
        }
    }
    assert_eq!(b.songs_on_backup(), b.library_files(), "the songs are");

    dav.clear_faults();
    b.run_as(now + MINUTE, true, &|| GiveWay::No, &|_| {})
        .await
        .expect("ran");
    b.backed_up(now + 2 * MINUTE).await;
    // One that fails after that rests an hour again.
    dav.fail_requests(Method::Put, ".manplay/database/", 507);
    b.conn()
        .execute("UPDATE tracks SET title = 'Renamed'", [])
        .expect("rename");
    now += 2 * DAY;
    for (after, made) in [(0, true), (59 * MINUTE, false), (MINUTE, true)] {
        now += after;
        let _ = std::fs::remove_dir_all(&scratch);
        b.run_at(now).await.expect("ran");
        assert_eq!(scratch.exists(), made, "{after} later");
    }
}

/// The library read again from nothing (Reset library) removes nothing: not while its songs are
/// away, and not when they come back as new records.
#[tokio::test]
async fn a_library_read_again_from_nothing_removes_nothing() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let b = Bench::new(&dav, "dev-a", "reset");
    three_songs(&b);
    b.backed_up(NOW).await;
    b.backed_up(NOW + 60).await;

    db::clear_tracks(&b.conn()).expect("reset");
    dav.reset_log();
    let empty = b.backed_up(NOW + 120).await;
    assert_eq!((empty.removed, empty.held), (0, 3), "{empty:?}");
    b.scan();
    let back = b.backed_up(NOW + 180).await;
    assert!(!back.wrote_songs(), "{back:?}");
    assert_eq!(dav.writes(), Vec::new());
    assert_eq!(
        super::view(&b.conn(), b.target.id, false)
            .expect("view")
            .songs_held,
        3
    );

    // A song whose record is gone for good is a removal once the grace period ended.
    b.conn()
        .execute("DELETE FROM tracks WHERE path LIKE '%03 Three.wav'", [])
        .expect("gone");
    std::fs::remove_file(b.library.join("Other/03 Three.wav")).expect("delete");
    b.backed_up(NOW + 240).await;
    assert_eq!(b.backed_up(NOW + 6 * DAY).await.removed, 0);
    assert_eq!(b.backed_up(NOW + 8 * DAY).await.removed, 1);
}

/// The first run over a destination that was kept in sync both ways ("Files only") takes the
/// files as they are: nothing is copied again, and what an earlier read knows is not read again.
#[tokio::test]
async fn a_files_only_destination_becomes_a_backup_without_copying_again() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let b = Bench::new(&dav, "dev-a", "files-only");
    three_songs(&b);
    for (rel, bytes) in b.library_files() {
        write_at(&b.on_server(&rel), &bytes, NOW - 2 * DAY);
    }
    let listed = crate::sync::list_remote(&b.client, &b.target)
        .await
        .expect("list");
    let version = |rel: &str| {
        let file = listed.iter().find(|f| f.rel.join("/") == rel);
        file.and_then(|f| f.version.clone()).expect("version")
    };
    // One song was synced both ways, another's file was read by a review, the third is unknown.
    let synced = "Artist/Album/01 One.wav";
    let synced_id = b.track_id(synced);
    b.conn()
        .execute(
            "INSERT INTO synced_files (target_id, track_id, size, synced_at) VALUES (?1, ?2, 1, 1)",
            params![b.target.id, synced_id],
        )
        .expect("synced");
    let base = db::Base {
        local_sig: "sig".to_owned(),
        remote_sig: "sig".to_owned(),
        tags: None,
        exact: Some(db::Exact {
            content: "content".to_owned(),
            local_modified: NOW - DAY,
            remote_version: Some(version(synced)),
        }),
    };
    db::store_bases(&mut b.conn(), b.target.id, &[(synced_id, base)]).expect("base");
    let read = "Artist/Album/02 Two.wav";
    let size = std::fs::metadata(b.library.join(read)).expect("size").len();
    let signature = crate::sync::local_signature(&b.library.join(read), size)
        .await
        .expect("signature");
    db::replace_remote_signatures(
        &mut b.conn(),
        b.target.id,
        &[crate::sync::RemoteSignature {
            path: read.to_owned(),
            size,
            version: version(read),
            signature,
        }],
    )
    .expect("signatures");
    dav.reset_log();

    let first = b.backed_up(NOW).await;
    assert!(!first.wrote_songs(), "{first:?}");
    for method in [Method::Put, Method::Move, Method::Delete] {
        assert_eq!(
            song_writes(&dav, method),
            Vec::<String>::new(),
            "{method:?}"
        );
    }
    let read_songs: Vec<String> = dav
        .requests()
        .into_iter()
        .filter(|r| r.method == Method::Get && is_song(&r.joined()))
        .map(|r| r.path.last().cloned().unwrap_or_default())
        .collect();
    assert!(
        read_songs.iter().all(|name| name == "03 Three.wav"),
        "{read_songs:?}"
    );
    let view = super::view(&b.conn(), b.target.id, false).expect("view");
    assert_eq!(view.songs_held, 3);
}

/// An upload may take longer than the destination may stay silent on a read.
#[tokio::test]
async fn a_slow_upload_goes_through() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let mut b = Bench::new(&dav, "dev-a", "slow");
    b.client = reqwest::Client::builder()
        .read_timeout(Duration::from_millis(400))
        .build()
        .expect("client");
    three_songs(&b);
    dav.fail_when(|_, method, path| {
        if method == Method::Put && path.iter().any(|s| s.contains("01 One")) {
            std::thread::sleep(Duration::from_millis(900));
        }
        None
    });
    let run = b.backed_up(NOW).await;
    assert_eq!((run.uploaded, run.failed), (3, 0), "{run:?}");
}

/// A sync the user starts need not wait for the file being copied; a background read does.
#[tokio::test]
async fn a_run_gives_way_at_once_or_after_the_file() {
    for (give_way, copied) in [
        (GiveWay::Now, 0),
        (GiveWay::AfterThisFile, 1),
        (GiveWay::AfterThisTurn, 1),
    ] {
        let dav = TestDav::start();
        let _here = dav.serve_here();
        let b = Bench::new(&dav, "dev-a", "give-way");
        three_songs(&b);
        dav.fail_when(|_, method, path| {
            if method == Method::Put && path.iter().any(|s| s.ends_with(".wav.part")) {
                std::thread::sleep(Duration::from_secs(1));
            }
            None
        });
        let copying = std::sync::atomic::AtomicBool::new(false);
        let asked = || {
            if copying.load(Ordering::SeqCst) {
                give_way
            } else {
                GiveWay::No
            }
        };
        let run = b
            .run_with(NOW, &asked, &|_| copying.store(true, Ordering::SeqCst))
            .await;
        // The first step is already past its check when it tells of itself.
        assert_eq!(run, None, "{give_way:?}");
        let whole = b.songs_on_backup().into_keys();
        assert_eq!(
            whole.filter(|rel| is_song(rel)).count(),
            copied,
            "{give_way:?}"
        );
        assert!(
            !b.manplay().contains_key("sync.lock"),
            "{give_way:?}: the lock is given back"
        );
        dav.clear_faults();
        // The server may still be writing what it got of the copy that was cut short.
        tokio::time::sleep(Duration::from_millis(1_200)).await;
        b.backed_up(NOW + 60).await;
        assert_eq!(b.songs_on_backup(), b.library_files(), "{give_way:?}");
    }
}

/// Background work that always waits (a read every ten minutes, songs syncing on their own) makes
/// a run give way, never start over: the listing is kept until it is used, and every run gets at
/// least one file further.
#[tokio::test]
async fn a_run_that_always_has_to_give_way_still_gets_further_each_time() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let b = Bench::new(&dav, "dev-a", "waited-for");
    three_songs(&b);
    for run in 1..=2 {
        let last = b
            .run_with(NOW + run, &|| GiveWay::AfterThisFile, &|_| {})
            .await;
        assert_eq!(last, None, "run {run} gives way");
        let there = b.songs_on_backup().len();
        assert_eq!(i64::try_from(there), Ok(run), "songs after run {run}");
    }
    let last = b
        .run_with(NOW + 3, &|| GiveWay::AfterThisFile, &|_| {})
        .await
        .expect("nothing is left to give way over");
    assert_eq!(last.outcome, BackupStatus::UpToDate, "{last:?}");
    assert_eq!(b.songs_on_backup(), b.library_files());
}

/// The library's drive going away in the middle of a run takes nothing off the Backup: the old
/// file is set aside only once the new one can be read.
#[tokio::test]
async fn a_drive_unplugged_during_a_run_takes_nothing_off_the_backup() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let b = Bench::new(&dav, "dev-a", "unplugged");
    three_songs(&b);
    b.backed_up(NOW).await;
    b.backed_up(NOW + 60).await;
    let before = b.songs_on_backup();
    b.add("Artist/Album/01 One.wav", 41);
    b.add("Artist/Album/02 Two.wav", 42);
    b.scan();

    let away = b.dir.join("Music-away");
    let unplug = |_: &Progress| {
        let _ = std::fs::rename(&b.library, &away);
    };
    let run = b
        .run_with(NOW + 120, &|| GiveWay::No, &unplug)
        .await
        .expect("ran");
    assert_eq!((run.replaced, run.failed), (0, 0), "{run:?}");
    assert_eq!(b.songs_on_backup(), before);

    std::fs::rename(&away, &b.library).expect("plug back");
    let again = b.backed_up(NOW + 180).await;
    assert_eq!(again.replaced, 2, "{again:?}");
    assert_eq!(b.songs_on_backup(), b.library_files());
}

/// The library's drive goes away while a Backup's files are compared with the library's: nothing
/// was compared, so nothing is taken as the same.
#[tokio::test]
async fn a_drive_unplugged_while_songs_are_compared_vouches_for_none_of_them() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let b = Bench::new(&dav, "dev-a", "compared");
    three_songs(&b);
    // As long as the library's, but another song.
    let differs = "Artist/Album/02 Two.wav";
    for (rel, mut bytes) in b.library_files() {
        if rel == differs {
            for byte in &mut bytes {
                *byte ^= 1;
            }
        }
        write_at(&b.on_server(&rel), &bytes, NOW - 2 * DAY);
    }

    let away = b.dir.join("Music-away");
    let unplug = |_: &Progress| {
        let _ = std::fs::rename(&b.library, &away);
    };
    let run = b
        .run_with(NOW, &|| GiveWay::No, &unplug)
        .await
        .expect("ran");
    assert_eq!(run.outcome, BackupStatus::Incomplete { failed: 3 });
    assert_eq!(
        super::store::kept_files(&b.conn(), b.target.id).expect("kept"),
        Vec::new(),
        "no song is said to be on the Backup"
    );

    std::fs::rename(&away, &b.library).expect("plug back");
    let again = b.run_at(NOW + 60).await.expect("ran");
    let waits = BackupStatus::Held {
        removals: 0,
        differing: 1,
    };
    assert_eq!(again.outcome, waits, "{again:?}");
    assert_eq!((again.replaced, again.uploaded), (0, 0), "{again:?}");
    assert_eq!(
        super::allow_replacing(&b.conn(), b.target.id).expect("allow"),
        1
    );
    let replaced = b.backed_up(NOW + 120).await;
    assert_eq!(replaced.replaced, 1, "{replaced:?}");
    assert_eq!(b.songs_on_backup(), b.library_files());
}

/// Someone starts a shared library in the Backup's folder while a run is listing it: the run sees
/// it under the lock and copies nothing.
#[tokio::test]
async fn a_library_started_in_the_folder_during_a_run_stops_it() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let b = Bench::new(&dav, "dev-a", "started");
    three_songs(&b);
    b.backed_up(NOW).await;
    b.add("New/new.wav", 9);
    b.scan();
    let library_json = b.on_server(".manplay/library.json");
    dav.reset_log();
    dav.fail_when(move |_, _, path| {
        if path.iter().any(|s| s.starts_with("sync.lock")) && !library_json.exists() {
            write_at(&library_json, b"{}", NOW);
        }
        None
    });

    let run = b.run_at(NOW + 60).await.expect("ran");
    assert_eq!(run.outcome, BackupStatus::HoldsSharedLibrary);
    assert_eq!(song_writes(&dav, Method::Put), Vec::<String>::new());
    assert!(
        !b.manplay().contains_key("sync.lock"),
        "the lock is given back"
    );
}

/// Another device takes the Backup over while a run of this one is listing it: the run sees it
/// under the lock and writes nothing more there.
#[tokio::test]
async fn a_backup_another_device_takes_over_during_a_run_is_left_to_it() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let b = Bench::new(&dav, "dev-a", "taken-over");
    three_songs(&b);
    b.backed_up(NOW).await;
    b.add("New/new.wav", 9);
    b.scan();
    let before = b.songs_on_backup();
    let backup_json = b.on_server(".manplay/backup.json");
    let theirs = serde_json::json!({
        "format": 1, "deviceId": "dev-b", "deviceName": "dev-b's Mac", "createdAt": NOW
    });
    dav.reset_log();
    dav.fail_when(move |_, _, path| {
        if path.iter().any(|s| s.starts_with("sync.lock")) {
            write_at(&backup_json, theirs.to_string().as_bytes(), NOW + 30);
        }
        None
    });

    let run = b.run_at(NOW + 60).await.expect("ran");
    let device_name = "dev-b's Mac".to_owned();
    assert_eq!(
        run.outcome,
        BackupStatus::ClaimedByAnotherDevice { device_name }
    );
    assert_eq!(b.songs_on_backup(), before);
    assert!(
        !b.manplay().contains_key("sync.lock"),
        "the lock is given back"
    );
}

/// A destination pointed at another folder starts over there, and leaves the old one as it is.
#[tokio::test]
async fn a_backup_moved_to_another_folder_starts_over_there() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let mut b = Bench::new(&dav, "dev-a", "before");
    three_songs(&b);
    b.backed_up(NOW).await;
    let before = files_below(&b.folder);

    let path = ["Backups".to_owned(), "after".to_owned()];
    db::set_target_path(&mut b.conn(), b.target.id, &path).expect("path");
    let target = db::get_targets(&b.conn(), Some(&[b.target.id])).expect("targets");
    b.target = target.into_iter().next().expect("target");
    assert!(b.target.is_backup(), "it stays a Backup");
    let old = std::mem::replace(&mut b.folder, dav.disk(&["tn", "box", "Backups", "after"]));
    std::fs::create_dir_all(&b.folder).expect("folder");

    let run = b.backed_up(NOW + 60).await;
    assert_eq!(run.uploaded, 3, "{run:?}");
    assert_eq!(b.songs_on_backup(), b.library_files());
    assert_eq!(files_below(&old), before);
}

/// A destination removed in the middle of a run: the run stops, gives its lock back and leaves
/// nothing about it in the database.
#[tokio::test]
async fn a_destination_removed_during_a_run_ends_it() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let b = Bench::new(&dav, "dev-a", "removed");
    three_songs(&b);
    let removed = std::sync::atomic::AtomicBool::new(false);
    let remove = |_: &Progress| {
        db::remove_target(&b.conn(), b.target.id).expect("remove");
        removed.store(true, Ordering::SeqCst);
    };
    let asked = || {
        if removed.load(Ordering::SeqCst) {
            GiveWay::Now
        } else {
            GiveWay::No
        }
    };
    b.run_with(NOW, &asked, &remove).await;
    assert!(
        !b.manplay().contains_key("sync.lock"),
        "the lock is given back"
    );
    let left: i64 = b
        .conn()
        .query_row(
            "SELECT (SELECT COUNT(*) FROM backup_files) + (SELECT COUNT(*) FROM backup_state)
                  + (SELECT COUNT(*) FROM sync_runs)",
            [],
            |r| r.get(0),
        )
        .expect("count");
    assert_eq!(left, 0);
}

/// The one request a Backup's run makes that the quick read of a destination does not: the look
/// into `.manplay/`, which says whose folder it is before anything is written.
const WHOSE_FOLDER: usize = 1;

/// A run with nothing to do writes nothing, takes no lock, and reads no more than the quick read
/// of a destination does, but for the look at whose folder it is.
#[tokio::test]
async fn a_run_with_nothing_to_do_reads_no_more_than_the_quick_read() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let b = Bench::new(&dav, "dev-a", "quiet");
    three_songs(&b);
    b.backed_up(NOW).await;
    b.backed_up(NOW + 60).await;

    dav.reset_log();
    b.backed_up(NOW + 120).await;
    let quiet = dav.requests();
    assert_eq!(dav.writes(), Vec::new());
    assert!(
        !quiet
            .iter()
            .any(|r| r.path.iter().any(|s| s.starts_with("sync.lock"))),
        "{quiet:?}"
    );
    dav.reset_log();
    crate::sync::list_remote(&b.client, &b.target)
        .await
        .expect("quick read");
    assert!(
        quiet.len() <= dav.count() + WHOSE_FOLDER,
        "{} > {}",
        quiet.len(),
        dav.count()
    );
}

/// A Backup of 20,000 songs in 2,000 folders with nothing to do, against the quick read of the
/// same folder: requests and seconds. `cargo test --release backup::tests::perf -- --ignored
/// --nocapture`.
#[tokio::test]
#[ignore = "takes minutes: run on its own"]
async fn perf_a_run_with_nothing_to_do_at_20000_songs() {
    const FOLDERS: usize = 2_000;
    const SONGS: usize = 20_000;
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let b = Bench::new(&dav, "dev-a", "perf");
    let mut tracks = Vec::with_capacity(SONGS);
    for n in 0..SONGS {
        let rel = format!("Artist {:04}/Album/{n:05}.mp3", n % FOLDERS);
        let path = b.library.join(&rel);
        let bytes = format!("song {n}");
        write_at(&path, bytes.as_bytes(), NOW - DAY);
        tracks.push(db::NewTrack {
            path: path.to_string_lossy().into_owned(),
            artist: "a".to_owned(),
            album: "b".to_owned(),
            title: format!("{n}"),
            size: i64::try_from(bytes.len()).expect("size"),
            fingerprint: Some(format!("fp-{n}")),
            ..db::NewTrack::default()
        });
    }
    db::upsert(&mut b.conn(), &tracks).expect("upsert");
    let started = std::time::Instant::now();
    let first = b.backed_up(NOW).await;
    eprintln!(
        "first run: {} songs, {} requests, {:.1}s",
        first.uploaded,
        dav.count(),
        started.elapsed().as_secs_f64()
    );
    b.backed_up(NOW + 60).await;

    dav.reset_log();
    let started = std::time::Instant::now();
    b.backed_up(NOW + 120).await;
    let (quiet, quiet_secs) = (dav.count(), started.elapsed().as_secs_f64());
    assert_eq!(dav.writes(), Vec::new());

    dav.reset_log();
    let started = std::time::Instant::now();
    crate::sync::list_remote(&b.client, &b.target)
        .await
        .expect("quick read");
    let (quick, quick_secs) = (dav.count(), started.elapsed().as_secs_f64());
    eprintln!(
        "nothing to do: {quiet} requests, {quiet_secs:.2}s; quick read: {quick} requests, {quick_secs:.2}s"
    );
    assert!(quiet <= quick + WHOSE_FOLDER, "{quiet} > {quick}");
}
