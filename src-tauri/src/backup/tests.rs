//! Backups against a `WebDAV` server on this computer, on real files: a library folder of small WAV
//! files scanned into a real database, backed up by the code the app runs.
#![allow(clippy::expect_used)] // tests: panicking is the failure mode

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicI64, AtomicUsize, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rusqlite::{Connection, params};

use super::{BackupStatus, LastRun, Progress, Run, claim, database, keep, store};
use crate::db::{self, SyncTarget};
use crate::sync::lock::{DeviceId, Owner};
use crate::test_dav::{Method, TestDav};

const DAY: i64 = 24 * 60 * 60;
/// 2026-12-17 10:15:00 UTC.
const NOW: i64 = 1_797_502_500;

/// A short mono WAV whose samples and length depend on `seed`, so each song is its own file.
fn wav(seed: u32) -> Vec<u8> {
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
fn files_below(dir: &Path) -> BTreeMap<String, Vec<u8>> {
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
fn write_at(path: &Path, bytes: &[u8], at: i64) {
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
struct Bench {
    dir: PathBuf,
    library: PathBuf,
    db: Mutex<Connection>,
    target: SyncTarget,
    owner: Owner,
    client: reqwest::Client,
    /// The backup folder on the server's disk.
    folder: PathBuf,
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
    fn new(dav: &TestDav, device: &str, folder: &str) -> Self {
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
        }
    }

    fn conn(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.db.lock().expect("db")
    }

    fn add(&self, rel: &str, seed: u32) {
        write_at(&self.library.join(rel), &wav(seed), NOW - DAY);
    }

    /// Reads the library folder into the database, as Scan folder does for new and changed files.
    fn scan(&self) {
        let found = crate::scan::scan(&self.library, HashMap::new());
        assert_eq!(found.errors, 0, "every file reads");
        db::upsert(&mut self.conn(), &found.tracks).expect("upsert");
    }

    fn path_of(&self, rel: &str) -> String {
        self.library.join(rel).to_string_lossy().into_owned()
    }

    fn track_id(&self, rel: &str) -> i64 {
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
    fn delete_in_app(&self, rel: &str, now: i64) {
        let id = self.track_id(rel);
        self.missing(rel, now);
        super::deleted_here(&self.conn(), &[id]).expect("deleted");
    }

    /// The song moved in the library and the scan followed it, keeping its id.
    fn move_song(&self, from: &str, to: &str) {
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

    async fn run_at(&self, now: i64) -> Option<LastRun> {
        self.run_with(now, &|| false).await
    }

    async fn run_with(&self, now: i64, stop: &(dyn Fn() -> bool + Sync)) -> Option<LastRun> {
        let scratch = self.dir.join("scratch");
        super::run(&Run {
            client: &self.client,
            db: &self.db,
            target: &self.target,
            owner: &self.owner,
            scratch: &scratch,
            now,
            progress: &|_: &Progress| {},
            stop,
        })
        .await
    }

    /// Runs, and checks the run went through.
    async fn backed_up(&self, now: i64) -> LastRun {
        let run = self.run_at(now).await.expect("not stopped");
        assert_eq!(run.outcome, BackupStatus::UpToDate, "{run:?}");
        run
    }

    fn library_files(&self) -> BTreeMap<String, Vec<u8>> {
        files_below(&self.library)
    }

    fn songs_on_backup(&self) -> BTreeMap<String, Vec<u8>> {
        files_below(&self.folder)
            .into_iter()
            .filter(|(rel, _)| !rel.starts_with(".manplay/"))
            .collect()
    }

    fn manplay(&self) -> BTreeMap<String, Vec<u8>> {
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

/// Requests that wrote to a song's file (not `.manplay/`).
fn song_writes(dav: &TestDav, method: Method) -> Vec<String> {
    dav.writes()
        .into_iter()
        .filter(|r| r.method == method && !r.path.iter().any(|s| s == ".manplay"))
        .map(|r| r.joined())
        .collect()
}

fn three_songs(b: &Bench) {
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
        match clock {
            Clock::Fine => {}
            Clock::SaidWrong => {
                crate::libsync::skew::set_clock_wrong(&b.conn(), true).expect("wrong");
            }
            Clock::Jumped => {
                b.backed_up(NOW - 3 * DAY).await;
            }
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
            BackupStatus::HeldForRemovals { count: removals }
        );
        assert_eq!(run.removed, 0);
        assert_eq!(b.songs_on_backup().len(), removals + 1);

        dav.reset_log();
        let still = b.run_at(NOW + 120).await.expect("ran");
        assert_eq!(
            still.outcome,
            BackupStatus::HeldForRemovals { count: removals }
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
            false
        };
        b.run_with(NOW, &counted).await.expect("ran");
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
        let again = b.run_at(NOW + 60).await.expect("ran");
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
        let give_way = || seen.fetch_add(1, Ordering::SeqCst) >= k;
        assert_eq!(
            b.run_with(NOW, &give_way).await,
            None,
            "gave way at check {k}"
        );
        b.backed_up(NOW + 60).await;
        assert_eq!(b.settled(), want, "gave way at check {k}");
    }
}

/// Files this device never put there are counted and left alone, unless one sits at a song's
/// path: then it is taken as the song's file when it is the same, and set aside when not.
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
    let mut different = library.get("Artist/Album/02 Two.wav").expect("two").clone();
    if let Some(last) = different.last_mut() {
        *last = last.wrapping_add(1);
    }
    write_at(
        &b.on_server("Artist/Album/02 Two.wav"),
        &different,
        NOW - DAY,
    );

    let run = b.backed_up(NOW).await;
    assert_eq!(
        (run.foreign, run.foreign_bytes),
        (2, theirs.len() as u64 + 5),
        "{run:?}"
    );
    assert_eq!((run.uploaded, run.replaced), (1, 1), "{run:?}");
    assert!(
        !song_writes(&dav, Method::Put)
            .iter()
            .any(|p| p.contains("01 One.wav")),
        "the same file is not copied again"
    );
    let day = keep::day_name(NOW).expect("day");
    assert_eq!(
        b.manplay()
            .get(&format!("replaced/{day}/Artist/Album/02 Two.wav")),
        Some(&different)
    );
    b.backed_up(NOW + 60).await;
    let on_backup = b.songs_on_backup();
    assert_eq!(on_backup.get("Elsewhere/theirs.wav"), Some(&theirs));
    assert_eq!(
        on_backup.get("notes.txt").map(Vec::as_slice),
        Some(&b"notes"[..])
    );
    assert_eq!(b.library_files(), library);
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

/// A run with nothing to do writes nothing, takes no lock, and reads no more than the quick read
/// of a destination does.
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
        quiet.len() <= dav.count(),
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
    assert!(quiet <= quick, "{quiet} > {quick}");
}
