//! Restores against a `WebDAV` server on this computer, on real files and databases: a device
//! backs up with the code the app runs, and another gets its library back from that.
#![allow(clippy::expect_used)] // tests: panicking is the failure mode

use std::collections::BTreeMap;
use std::io::Read;
use std::net::{Shutdown, TcpListener, TcpStream};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

use super::super::tests::{Bench, DAY, NOW, files_below, three_songs, wav, write_at};
use super::super::{BackupStatus, view};
use super::*;
use crate::fsops::Took;
use crate::libsync::membership::JoinChoice;
use crate::sync::auto_files::NeedsYou;
use crate::sync::auto_files::tests as syncing;
use crate::sync::lock::Owner;
use crate::test_dav::{Method, TestDav};

/// A device that backed up before, as [`Bench`] has it: its database knows its id too.
fn device(dav: &TestDav, id: &str, folder: &str) -> Bench {
    let bench = Bench::new(dav, id, folder);
    db::set_setting(
        &bench.conn(),
        crate::libsync::write::SETTING_DEVICE_ID,
        Some(id),
    )
    .expect("device id");
    bench
}

/// Another computer, or the same one after its data was lost: an app with an empty data folder.
struct Computer {
    dir: PathBuf,
    root: PathBuf,
    db: Mutex<Connection>,
    client: Client,
}

impl Drop for Computer {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

impl Computer {
    fn new() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let n = NEXT.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!("manplay-restore-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let root = dir.join("My Music");
        std::fs::create_dir_all(&root).expect("library");
        let db = Mutex::new(db::open(&dir.join("library.db")).expect("db"));
        Self {
            dir,
            root,
            db,
            client: Client::new(),
        }
    }

    /// The computer a bench is, for restoring where the Backup came from. The bench is done with:
    /// the library is open once, as in the app.
    fn of(bench: &Bench) -> Self {
        *bench.conn() = Connection::open_in_memory().expect("mem");
        Self {
            dir: bench.dir.clone(),
            root: bench.library.clone(),
            db: Mutex::new(db::open(&bench.dir.join("library.db")).expect("db")),
            client: Client::new(),
        }
    }

    fn conn(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.db.lock().expect("db")
    }

    fn device_id(&self) -> String {
        crate::libsync::write::device_id(&self.conn()).expect("id")
    }

    fn owner(&self) -> Owner {
        Owner {
            device: DeviceId(self.device_id()),
            name: "New Mac".to_owned(),
        }
    }

    /// Adds the destination `target` is, as the user does in Add a destination.
    fn add_destination(&self, target: &SyncTarget) -> SyncTarget {
        let conn = self.conn();
        let id = db::add_target(
            &conn,
            &db::NewTarget {
                tailnet: target.tailnet.clone(),
                machine: target.machine.clone(),
                path: target.path.clone(),
            },
        )
        .expect("add");
        target_of(&conn, id).expect("target")
    }

    /// Files the restore put in the Trash are moved here instead.
    fn trash(&self) -> Trash {
        let dir = self.dir.join("Trash");
        Arc::new(move |path| {
            std::fs::create_dir_all(&dir)?;
            let n = std::fs::read_dir(&dir)?.count();
            let name = path.file_name().expect("name").to_string_lossy();
            Ok(std::fs::rename(path, dir.join(format!("{n} {name}")))?)
        })
    }

    fn trashed(&self) -> Vec<Vec<u8>> {
        files_below(&self.dir.join("Trash")).into_values().collect()
    }

    /// Starts restoring `copy` of `target`, as `start_library` writes it down.
    fn begin(&self, target: &SyncTarget, copy: &str) {
        Files::new(&self.dir)
            .write(&Marker {
                id: crate::libsync::write::new_uid(),
                restore: LibraryRestore {
                    target_id: target.id,
                    copy: copy.to_owned(),
                    root: self.root.clone(),
                },
                target: Destination::of(target),
                owner: Vec::new(),
                saved: false,
                ready: None,
                given_up: false,
            })
            .expect("marker");
    }

    async fn go_telling(&self, tell: &(dyn Fn(RestoreState) + Sync)) -> Result<Counts, Halt> {
        let mut marker = Files::new(&self.dir).read().expect("a restore is there");
        Job {
            client: &self.client,
            db: &self.db,
            data_dir: &self.dir,
            now: NOW + 2 * DAY,
            tell,
        }
        .run(&mut marker)
        .await
    }

    async fn go(&self) -> Result<Counts, Halt> {
        self.go_telling(&|_| {}).await
    }

    /// The user gives the restore up.
    fn stop(&self) {
        give_up(&Files::new(&self.dir)).expect("given up");
    }

    /// Quits the app and starts it again. Returns how the restore stands then.
    fn restart(&mut self) -> RestoreState {
        self.db = Mutex::new(Connection::open_in_memory().expect("mem"));
        let trash = self.trash();
        let session = at_launch(&self.dir, NOW + 2 * DAY, &|_, file| match trash(file) {
            Ok(()) => Took::Gone,
            Err(e) => Took::Refused(e.to_string()),
        });
        self.db = Mutex::new(db::open(&self.dir.join("library.db")).expect("reopen"));
        session.state()
    }

    fn library_files(&self) -> BTreeMap<String, Vec<u8>> {
        files_below(&self.root)
    }

    /// The songs that wait for the restart, by their places.
    fn waiting(&self) -> BTreeMap<String, Vec<u8>> {
        let marker = Files::new(&self.dir).read().expect("a restore is there");
        files_below(&self.root.join(".manplay-restoring").join(marker.id))
            .into_iter()
            .filter_map(|(path, bytes)| {
                let song = path.strip_prefix("songs/")?.strip_suffix('~')?;
                Some((song.to_owned(), bytes))
            })
            .collect()
    }

    /// Reads the library folder, as the scan at the start of the app does.
    fn scan(&self) {
        let found = crate::scan::scan(&self.root, HashMap::new());
        assert_eq!(found.errors, 0);
        let mut conn = self.conn();
        crate::detect_moves(&mut conn, &self.dir, &self.root, &found).expect("moves");
        db::upsert(&mut conn, &found.tracks).expect("upsert");
        crate::reconcile_missing(&mut conn, &self.dir, &found).expect("missing");
    }
}

/// How many rows of each kind a library has, and what they say.
#[derive(Debug, PartialEq, Eq)]
struct Library {
    songs: usize,
    playlists: Vec<String>,
    tags: Vec<String>,
    cues: Vec<String>,
    grids: Vec<String>,
}

fn rows(conn: &Connection, sql: &str) -> Vec<String> {
    conn.prepare(sql)
        .expect("prepare")
        .query_map([], |r| r.get::<_, String>(0))
        .expect("query")
        .collect::<Result<_, _>>()
        .expect("rows")
}

fn library(conn: &Connection) -> Library {
    Library {
        songs: rows(
            conn,
            "SELECT audio_fp FROM tracks WHERE missing_since IS NULL",
        )
        .len(),
        playlists: rows(
            conn,
            "SELECT p.name || ' ' || p.scope || ' ' || t.title || ' ' || t.audio_fp
             FROM playlists p JOIN playlist_tracks pt ON pt.playlist_id = p.id
             JOIN tracks t ON t.id = pt.track_id ORDER BY 1",
        ),
        tags: rows(
            conn,
            "SELECT g.name || ' ' || g.scope || ' ' || t.audio_fp FROM tags g
             JOIN track_tags tt ON tt.tag_id = g.id JOIN tracks t ON t.id = tt.track_id ORDER BY 1",
        ),
        cues: rows(
            conn,
            "SELECT audio_fp || ' ' || IFNULL(slot, 'memory') || ' ' || start || ' ' || name
             FROM cues ORDER BY 1",
        ),
        grids: rows(
            conn,
            "SELECT audio_fp || ' ' || IFNULL(bpm, '') || ' ' || IFNULL(musical_key, '') || ' '
                 || grid_edited || ' ' || IFNULL(grid_bpm, '') || ' ' || IFNULL(first_beat, '')
             FROM analysis ORDER BY 1",
        ),
    }
}

/// Playlists, shared and private tags, cues, and an analysis with a grid set by hand.
fn fill(bench: &Bench) {
    let one = bench.track_id("Artist/Album/01 One.wav");
    let two = bench.track_id("Artist/Album/02 Two.wav");
    let three = bench.track_id("Other/03 Three.wav");
    let mut conn = bench.conn();
    let friday = db::create_playlist(&conn, "Friday", None).expect("playlist");
    db::add_to_playlist(&mut conn, friday, &[two, one]).expect("add");
    let mine = db::create_playlist(&conn, "Only here", Some("local")).expect("playlist");
    db::add_to_playlist(&mut conn, mine, &[three]).expect("add");
    db::tag_tracks(&mut conn, "Peak", &[one, three]).expect("tag");
    db::create_tag(&mut conn, "Secret", Some("local")).expect("tag");
    db::tag_tracks(&mut conn, "Secret", &[two]).expect("tag");
    for (id, bpm) in [(one, 120.0), (two, 124.5), (three, 99.0)] {
        let fp = db::audio_fp_of(&conn, id).expect("fp").expect("printed");
        db::store_analysis(&conn, &fp, &Ok(analysed(bpm)), 1, false).expect("analysis");
        conn.execute(
            "INSERT INTO cues (audio_fp, slot, start, name) VALUES (?1, 0, ?2, 'Drop')",
            rusqlite::params![fp, bpm / 10.0],
        )
        .expect("cue");
        conn.execute(
            "UPDATE analysis SET cues_edited = 1 WHERE audio_fp = ?1",
            [&fp],
        )
        .expect("cues");
    }
    let fp = db::audio_fp_of(&conn, one).expect("fp").expect("printed");
    let mut grid = crate::anlz::load(&conn, &fp).expect("grid");
    grid.set_grid(Some(121.0), 0.31, 2);
    crate::anlz::save(&conn, &fp, &grid).expect("grid");
    db::mark_grid_edited(&conn, one).expect("grid");
}

fn analysed(bpm: f64) -> (crate::analysis::Analysis, crate::anlz::Stored) {
    (
        crate::analysis::Analysis {
            bpm: Some(bpm),
            key: Some("Am".to_owned()),
        },
        crate::anlz::Stored {
            grid_bpm: Some(bpm),
            first_beat: 0.1,
            bar_offset: 0,
            duration: 3.0,
            detail: vec![7; 450],
        },
    )
}

async fn newest_copy(computer: &Computer, target: &SyncTarget) -> CopyName {
    contents(&computer.client, target, &DeviceId(String::new()))
        .await
        .expect("contents")
        .copies
        .first()
        .expect("a copy")
        .name
        .clone()
}

/// Plan, PR 4, Live: back up device A, restore to an empty data folder, and compare.
#[tokio::test]
async fn a_new_computer_gets_the_whole_library_back() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let a = device(&dav, "dev-a", "whole");
    three_songs(&a);
    fill(&a);
    a.backed_up(NOW).await;
    let (want, files) = (library(&a.conn()), a.library_files());
    let on_backup = files_below(&a.folder);

    let mut b = Computer::new();
    let before = b.device_id();
    let target = b.add_destination(&a.target);
    let offer = contents(&b.client, &target, &DeviceId(before.clone()))
        .await
        .expect("contents");
    assert_eq!(
        offer.owner,
        BackupOwner::AnotherDevice {
            device_name: "dev-a's Mac".to_owned()
        }
    );
    assert_eq!(offer.copies.len(), 1);
    assert_eq!(offer.copies[0].at, NOW);

    b.begin(&target, &offer.copies[0].name);
    let states = Mutex::new(Vec::new());
    let counts = b
        .go_telling(&|state| states.lock().expect("states").push(state))
        .await
        .expect("restored");
    assert_eq!(
        counts,
        Counts {
            downloaded: 3,
            ..Counts::default()
        }
    );
    let states = states.into_inner().expect("states");
    assert_eq!(states.first(), Some(&RestoreState::Listing));
    assert!(matches!(
        states.last(),
        Some(RestoreState::Downloading {
            done: 3,
            total: 3,
            failed: 0,
            resumed: 0,
            ..
        })
    ));
    assert_eq!(b.waiting(), files, "every song, byte for byte");
    assert_eq!(b.library_files().len(), 3, "and nothing else is there");
    assert_eq!(
        library(&b.conn()).songs,
        0,
        "the library waits for the restart"
    );

    assert_eq!(b.restart(), RestoreState::None);
    assert_eq!(b.library_files(), files);
    assert_eq!(library(&b.conn()), want);
    assert!(!b.dir.join("restore").exists(), "nothing is left to do");
    let after = b.device_id();
    assert!(after != "dev-a" && after != before, "a device of its own");
    for path in rows(&b.conn(), "SELECT path FROM tracks") {
        assert!(Path::new(&path).starts_with(&b.root) && Path::new(&path).exists());
    }
    b.scan();
    assert_eq!(
        library(&b.conn()),
        want,
        "the scan finds every song in place"
    );
    assert_eq!(rows(&b.conn(), "SELECT path FROM tracks").len(), 3);

    // The waveforms are not in a copy. Analysis brings them back and leaves the rest.
    let jobs = db::analysis_jobs(&b.conn(), None, false).expect("jobs");
    assert_eq!(jobs.len(), 3);
    for job in jobs {
        db::store_analysis(&b.conn(), &job.audio_fp, &Ok(analysed(60.0)), 9, false).expect("store");
    }
    assert_eq!(library(&b.conn()), want, "BPM, key and grid stay");
    assert_eq!(
        db::analysis_jobs(&b.conn(), None, false)
            .expect("jobs")
            .len(),
        0
    );
    assert_eq!(
        files_below(&a.folder),
        on_backup,
        "a restore only reads the Backup"
    );
}

/// The Backup stays the old device's until the user says otherwise, as that one may still exist.
#[tokio::test]
async fn the_new_computer_takes_the_backup_over_only_when_told_to() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let a = device(&dav, "dev-a", "taken");
    three_songs(&a);
    a.backed_up(NOW).await;

    let mut b = Computer::new();
    let target = b.add_destination(&a.target);
    b.begin(&target, &newest_copy(&b, &target).await);
    b.go().await.expect("restored");
    b.restart();
    let target = {
        let targets = db::list_targets(&b.conn()).expect("targets");
        assert_eq!(targets.len(), 1);
        assert!(targets[0].is_backup());
        targets.into_iter().next().expect("target")
    };
    let owner = b.owner();
    let run = async || {
        super::super::run::run(&super::super::run::Run {
            clients: crate::sync::Clients {
                requests: &b.client,
                uploads: &b.client,
            },
            db: &b.db,
            target: &target,
            owner: &owner,
            scratch: &b.dir.join("scratch"),
            now: NOW + 3 * DAY,
            progress: &|_| {},
            pressed: false,
            turn: std::time::Duration::ZERO,
            give_way: &|| super::super::run::GiveWay::No,
        })
        .await
        .expect("ran")
    };
    dav.reset_log();
    assert_eq!(
        run().await.outcome,
        BackupStatus::ClaimedByAnotherDevice {
            device_name: "dev-a's Mac".to_owned()
        }
    );
    assert_eq!(dav.writes(), Vec::new());
    assert!(
        view(&b.conn(), target.id, false)
            .expect("view")
            .can_take_over
    );

    let stranger = [DeviceId("dev-z".to_owned())];
    assert!(
        take_over(&b.client, &target, &stranger, &owner)
            .await
            .is_err()
    );
    let from = devices_restored_from(&b.conn()).expect("from");
    take_over(&b.client, &target, &from, &owner)
        .await
        .expect("taken");
    let last = run().await;
    assert_eq!(last.outcome, BackupStatus::UpToDate, "{last:?}");
    assert_eq!((last.uploaded, last.replaced, last.removed), (0, 0, 0));
    assert!(
        !view(&b.conn(), target.id, false)
            .expect("view")
            .can_take_over
    );
    // The old device finds it taken and stops.
    let old = a.run_at(NOW + 3 * DAY).await.expect("ran");
    assert_eq!(
        old.outcome,
        BackupStatus::ClaimedByAnotherDevice {
            device_name: "New Mac".to_owned()
        }
    );
}

/// Restoring where the Backup came from: an older copy brings the songs back as they were then,
/// what is there now goes to the Trash, and the Backup goes on without a question.
#[tokio::test]
async fn an_older_copy_brings_back_the_library_of_its_day() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let a = device(&dav, "dev-a", "older");
    three_songs(&a);
    fill(&a);
    a.backed_up(NOW).await;
    let (then, files) = (library(&a.conn()), a.library_files());
    let old_copy = newest_copy(&Computer::new(), &a.target).await;

    // Since then: one song is another take, one is deleted, one moved, and a playlist is gone.
    a.add("Artist/Album/01 One.wav", 40);
    a.delete_in_app("Artist/Album/02 Two.wav", NOW + DAY);
    a.move_song("Other/03 Three.wav", "Elsewhere/03 Three.wav");
    a.add("New/04 Four.wav", 4);
    a.scan();
    a.conn()
        .execute("DELETE FROM playlists WHERE name = 'Friday'", [])
        .expect("delete");
    a.backed_up(NOW + DAY + 60).await;
    let now_there = std::fs::read(a.library.join("Artist/Album/01 One.wav")).expect("read");

    let mut b = Computer::of(&a);
    b.begin(&a.target, &old_copy);
    let counts = b.go().await.expect("restored");
    assert_eq!(
        (
            counts.downloaded,
            counts.already_here,
            counts.replaced,
            counts.missing
        ),
        (2, 2, 1, 0),
        "{counts:?}"
    );
    assert_eq!(b.trashed(), [] as [Vec<u8>; 0], "the library folder waits");

    assert_eq!(b.restart(), RestoreState::None);
    assert_eq!(b.trashed(), std::slice::from_ref(&now_there));
    let here = b.library_files();
    for song in ["Artist/Album/01 One.wav", "Artist/Album/02 Two.wav"] {
        assert_eq!(here.get(song), files.get(song), "{song}");
    }
    // The library that was there can still be had, as it was at the start and at the swap.
    let saved: Vec<PathBuf> = std::fs::read_dir(b.dir.join("backups"))
        .expect("backups")
        .map(|e| e.expect("entry").path())
        .collect();
    assert_eq!(saved.len(), 2, "{saved:?}");
    for copy in &saved {
        let old = Connection::open(copy).expect("open");
        assert_eq!(rows(&old, "SELECT name FROM playlists"), ["Only here"]);
    }

    b.scan();
    let mut after = library(&b.conn());
    assert_eq!(after.songs, 4, "with the song added since");
    after.songs = then.songs;
    assert_eq!(after, then);
    assert_ne!(b.device_id(), "dev-a");
    let owner = b.owner();
    let target = target_of(&b.conn(), a.target.id).expect("the destination keeps its id");
    let last = super::super::run::run(&super::super::run::Run {
        clients: crate::sync::Clients {
            requests: &b.client,
            uploads: &b.client,
        },
        db: &b.db,
        target: &target,
        owner: &owner,
        scratch: &b.dir.join("scratch"),
        now: NOW + 3 * DAY,
        progress: &|_| {},
        pressed: false,
        turn: std::time::Duration::ZERO,
        give_way: &|| super::super::run::GiveWay::No,
    })
    .await
    .expect("ran");
    // The Backup holds the newer take of a song, which the restored device did not upload: it
    // stays, and waits for the user, rather than give way to the older one.
    let newer = "Artist/Album/01 One.wav";
    assert_eq!(
        last.outcome,
        BackupStatus::Held {
            removals: 0,
            differing: 1
        },
        "{last:?}"
    );
    assert_eq!(files_below(&a.folder).get(newer), Some(&now_there));
}

/// What a shared library holds, as this device has it.
fn shared(conn: &Connection) -> Vec<String> {
    let mut all = rows(
        conn,
        "SELECT 'playlist ' || p.name || ' ' || IFNULL(t.audio_fp, '') FROM playlists p
         LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
         LEFT JOIN tracks t ON t.id = pt.track_id WHERE p.scope = 'shared' ORDER BY 1",
    );
    all.extend(rows(
        conn,
        "SELECT 'tag ' || g.name || ' ' || IFNULL(t.audio_fp, '') FROM tags g
         LEFT JOIN track_tags tt ON tt.tag_id = g.id
         LEFT JOIN tracks t ON t.id = tt.track_id WHERE g.scope = 'shared' ORDER BY 1",
    ));
    all.extend(rows(
        conn,
        "SELECT 'cue ' || audio_fp || ' ' || start FROM cues ORDER BY 1",
    ));
    all.extend(rows(
        conn,
        "SELECT 'bpm ' || audio_fp || ' ' || bpm FROM analysis ORDER BY 1",
    ));
    all
}
/// Held by a test that syncs shared libraries: a chunk on its way is a temporary file named by
/// process, device and number, and the tests are one process with the same devices.
static ONE_LIBRARY_AT_A_TIME: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// What the worker writes down of the files before each sync (`record_files`,
/// `keep_song_tags`).
fn look_at_files(conn: &Connection, root: &Path) {
    crate::libsync::files::record(conn, root, 0).expect("files");
    let unread = crate::libsync::song_tags::unread(conn, 100).expect("unread");
    let read: Vec<_> = unread
        .into_iter()
        .map(|file| {
            let fields = crate::libsync::song_tags::read_file(Path::new(&file.path));
            (file, fields)
        })
        .collect();
    crate::libsync::song_tags::store(conn, &read).expect("store");
    crate::libsync::song_tags::record(conn, root).expect("tags");
}

/// One sync of a shared library, with nothing to ask about.
async fn sync_now(client: &Client, target: &SyncTarget, db: &Mutex<Connection>) {
    let out = sync::run_library_data(client, target, db).await;
    assert_eq!(out.error, None);
    assert!(out.delete_hold.is_none());
}

/// A folder on the server for a shared library, as a destination of this database.
fn library_place(dav: &TestDav, conn: &Connection, folder: &str) -> SyncTarget {
    std::fs::create_dir_all(dav.disk(&["tn", "box", folder])).expect("library folder");
    let new = db::NewTarget {
        tailnet: "tn".to_owned(),
        machine: "box".to_owned(),
        path: vec![folder.to_owned()],
    };
    let id = db::add_target(conn, &new).expect("add");
    target_of(conn, id).expect("target")
}

/// Plan, PR 4, Live: both devices then edit the same library, and neither loses an edit. The copy
/// is older than what the old device did next, and the new one must not take that back.
#[tokio::test]
#[allow(clippy::too_many_lines)] // one story of two devices
async fn both_devices_edit_the_same_shared_library_without_losing_an_edit() {
    let _turn = ONE_LIBRARY_AT_A_TIME.lock().await;
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let a = device(&dav, "dev-a", "both");
    three_songs(&a);
    fill(&a);
    let home = library_place(&dav, &a.conn(), "Shared");
    let joined = sync::join_library(&a.client, &home, &a.db, JoinChoice::Start)
        .await
        .expect("start");
    assert_eq!(joined.error, None);
    look_at_files(&a.conn(), &a.library);
    sync_now(&a.client, &home, &a.db).await;
    a.backed_up(NOW).await;

    // What the old device does after the copy was made.
    let one = a.track_id("Artist/Album/01 One.wav");
    let two = a.track_id("Artist/Album/02 Two.wav");
    {
        let mut conn = a.conn();
        let friday: i64 = conn
            .query_row("SELECT id FROM playlists WHERE name = 'Friday'", [], |r| {
                r.get(0)
            })
            .expect("friday");
        db::rename_playlist(&conn, friday, "Saturday").expect("rename");
        db::remove_from_playlist(&conn, friday, two).expect("remove");
        db::untag_track(&conn, "Peak", one).expect("untag");
        db::tag_tracks(&mut conn, "Closing", &[two]).expect("tag");
        db::set_tempo_key(&conn, one, Some(Some(133.0)), None).expect("tempo");
    }
    sync_now(&a.client, &home, &a.db).await;
    let a_after_copy = shared(&a.conn());
    let log_of_a = || {
        files_below(&dav.disk(&["tn", "box", "Shared", ".manplay"]))
            .into_iter()
            .filter(|(path, _)| path.contains("dev-a") && path.starts_with("log/"))
            .collect::<BTreeMap<_, _>>()
    };
    let written_by_a = log_of_a();
    assert!(!written_by_a.is_empty());

    let mut b = Computer::new();
    let target = b.add_destination(&a.target);
    let copy = newest_copy(&b, &target).await;
    // The old device had tagged its files anew, and they had not reached the Backup yet.
    rewrite_copy(&a, &copy, |conn| {
        let seen = conn.execute(
            "UPDATE song_tags_local SET fields = '{\"title\":\"Newer\"}'",
            [],
        );
        assert_eq!(seen, Ok(3));
    });
    b.begin(&target, &copy);
    b.go().await.expect("restored");
    b.restart();
    b.scan();
    assert_eq!(
        membership::home(&b.conn()).expect("home"),
        None,
        "in no library"
    );
    let again = rejoin(&b.conn()).expect("rejoin").expect("was in one");
    let home_b = target_of(&b.conn(), again.target_id.expect("its destination")).expect("target");
    assert_eq!((home_b.role, &home_b.path), (None, &home.path));
    look_at_files(&b.conn(), &b.root);
    dav.reset_log();
    let out = sync::run_library_data(&b.client, &home_b, &b.db).await;
    assert_eq!(
        (out.error, dav.writes()),
        (None, Vec::new()),
        "sends nothing"
    );

    let joined = sync::join_library(&b.client, &home_b, &b.db, JoinChoice::Merge)
        .await
        .expect("rejoin");
    assert_eq!(joined.error, None);
    assert_eq!(rejoin(&b.conn()).expect("rejoin"), None);
    look_at_files(&b.conn(), &b.root);
    sync_now(&b.client, &home_b, &b.db).await;
    assert_eq!(
        shared(&b.conn()),
        a_after_copy,
        "caught up with the old device"
    );
    sync_now(&a.client, &home, &a.db).await;
    assert_eq!(shared(&a.conn()), a_after_copy, "which lost nothing by it");
    assert_eq!(
        log_of_a(),
        written_by_a,
        "its log files are as it left them"
    );

    let new_device = b.device_id();
    let of_its_files = b.conn().query_row(
        "SELECT COUNT(*) FROM oplog WHERE e = 'song_tags' AND dev = ?1",
        [new_device],
        |r| r.get::<_, i64>(0),
    );
    assert_eq!(of_its_files, Ok(0), "an older file is no edit of its tags");

    // Both edit, at the same time, and sync.
    let path_one = b.root.join("Artist").join("Album").join("01 One.wav");
    let one_b: i64 = b
        .conn()
        .query_row(
            "SELECT id FROM tracks WHERE path = ?1",
            [path_one.to_string_lossy()],
            |r| r.get(0),
        )
        .expect("track");
    db::tag_tracks(&mut b.conn(), "From the new", &[one_b]).expect("tag");
    db::create_playlist(&b.conn(), "New set", None).expect("playlist");
    db::tag_tracks(&mut a.conn(), "From the old", &[two]).expect("tag");
    db::create_playlist(&a.conn(), "Old set", None).expect("playlist");
    for _ in 0..2 {
        sync_now(&a.client, &home, &a.db).await;
        sync_now(&b.client, &home_b, &b.db).await;
    }
    let both = shared(&a.conn());
    assert_eq!(shared(&b.conn()), both);
    for edit in [
        "tag From the new",
        "tag From the old",
        "playlist New set",
        "playlist Old set",
    ] {
        assert!(
            both.iter().any(|row| row.starts_with(edit)),
            "{edit}: {both:?}"
        );
    }
    // Private items stayed private through all of it.
    assert!(
        !both
            .iter()
            .any(|row| row.contains("Secret") || row.contains("Only here"))
    );
    assert!(
        library(&b.conn())
            .tags
            .iter()
            .any(|t| t.starts_with("Secret local"))
    );
}

/// Every way to join a library with a restored one, which still holds what it knew of its own.
/// What a computer that joins after it gets is what the library holds.
#[tokio::test]
async fn a_restored_library_joins_its_own_library_or_another() {
    /// The folder joined, how, and the playlists that library then has.
    type Case = (&'static str, JoinChoice, &'static [&'static str]);
    let cases: [Case; 4] = [
        ("Own", JoinChoice::Merge, &["Friday", "Since the copy"]),
        ("Own", JoinChoice::KeepLocal, &["Friday", "Since the copy"]),
        ("Other", JoinChoice::Merge, &["Friday", "Theirs"]),
        ("Other", JoinChoice::KeepLocal, &["Theirs"]),
    ];
    let playlists = |conn: &Connection, scope: &str| {
        rows(
            conn,
            &format!("SELECT name FROM playlists WHERE scope = '{scope}' ORDER BY name"),
        )
    };
    let _turn = ONE_LIBRARY_AT_A_TIME.lock().await;
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let a = device(&dav, "dev-a", "joins");
    three_songs(&a);
    fill(&a);
    let own = library_place(&dav, &a.conn(), "Own");
    let joined = sync::join_library(&a.client, &own, &a.db, JoinChoice::Start).await;
    assert_eq!(joined.expect("start").error, None);
    a.backed_up(NOW).await;
    db::create_playlist(&a.conn(), "Since the copy", None).expect("playlist");
    sync_now(&a.client, &own, &a.db).await;

    let other = Computer::new();
    db::create_playlist(&other.conn(), "Theirs", None).expect("playlist");
    let place = library_place(&dav, &other.conn(), "Other");
    let joined = sync::join_library(&other.client, &place, &other.db, JoinChoice::Start).await;
    assert_eq!(joined.expect("start").error, None);

    for (folder, choice, want) in cases {
        let case = format!("{folder} {choice:?}");
        // Each case starts from the library as it is now.
        let copy = dav.disk(&["tn", "box", &format!("{folder} {choice:?}")]);
        for (path, bytes) in files_below(&dav.disk(&["tn", "box", folder])) {
            write_at(&copy.join(path), &bytes, NOW);
        }
        for (path, bytes) in files_below(&dav.disk(&["tn", "box", folder, ".manplay"])) {
            write_at(&copy.join(".manplay").join(path), &bytes, NOW);
        }
        let mut b = Computer::new();
        let target = b.add_destination(&a.target);
        b.begin(&target, &newest_copy(&b, &target).await);
        b.go().await.expect("restored");
        assert_eq!(b.restart(), RestoreState::None);
        let home = library_place(&dav, &b.conn(), &case);
        let joined = sync::join_library(&b.client, &home, &b.db, choice).await;
        assert_eq!(joined.expect("join").error, None, "{case}");
        sync_now(&b.client, &home, &b.db).await;
        // A shared playlist is told apart from one of this device with its name.
        let shared_here = playlists(&b.conn(), "shared")
            .join(",")
            .replace(" (shared)", "");
        assert_eq!(shared_here, want.join(","), "{case}");
        let mine = playlists(&b.conn(), "local");
        let kept = choice == JoinChoice::KeepLocal;
        assert_eq!(
            mine.contains(&"Friday".to_owned()),
            kept,
            "{case}: {mine:?}"
        );
        assert!(mine.contains(&"Only here".to_owned()), "{case}: {mine:?}");

        let c = Computer::new();
        let home = library_place(&dav, &c.conn(), &case);
        let joined = sync::join_library(&c.client, &home, &c.db, JoinChoice::Merge).await;
        assert_eq!(joined.expect("join").error, None, "{case}");
        assert_eq!(
            playlists(&c.conn(), "shared"),
            want,
            "{case}: a member after it"
        );
    }
}

/// A database copy on the Backup, changed by `edit`, in place of the one that is there.
fn rewrite_copy(bench: &Bench, name: &str, edit: impl FnOnce(&Connection)) {
    let packed = bench.folder.join(".manplay/database").join(name);
    let mut bytes = Vec::new();
    flate2::read::GzDecoder::new(std::fs::File::open(&packed).expect("copy"))
        .read_to_end(&mut bytes)
        .expect("unpack");
    let plain = bench.dir.join("edited.db");
    std::fs::write(&plain, bytes).expect("write");
    let conn = Connection::open(&plain).expect("open");
    edit(&conn);
    drop(conn);
    let mut gz = flate2::write::GzEncoder::new(
        std::fs::File::create(&packed).expect("create"),
        flate2::Compression::default(),
    );
    gz.write_all(&std::fs::read(&plain).expect("read"))
        .expect("pack");
    gz.finish().expect("pack");
}

/// A copy that cannot become this library is refused before any song comes down, and nothing
/// here changes.
#[tokio::test]
async fn a_copy_this_build_cannot_read_is_refused_before_any_song_comes_down() {
    type Edit = fn(&Bench, &str);
    let cases: [(&str, Edit, &str); 3] = [
        (
            "a newer layout",
            |bench, name| {
                rewrite_copy(bench, name, |conn| {
                    conn.pragma_update(None, "user_version", db::SCHEMA_VERSION.0 + 1)
                        .expect("version");
                });
            },
            "Update dubpl8",
        ),
        (
            "a file cut off on the Backup",
            |bench, name| {
                let path = bench.folder.join(".manplay/database").join(name);
                let bytes = std::fs::read(&path).expect("read");
                std::fs::write(&path, &bytes[..bytes.len() / 2]).expect("write");
            },
            "damaged",
        ),
        (
            "a copy deleted since it was listed",
            |bench, name| {
                std::fs::remove_file(bench.folder.join(".manplay/database").join(name))
                    .expect("remove");
            },
            "no longer has this copy",
        ),
    ];
    for (case, edit, said) in cases {
        let dav = TestDav::start();
        let _here = dav.serve_here();
        let a = device(&dav, "dev-a", "refused");
        three_songs(&a);
        a.backed_up(NOW).await;
        let mut b = Computer::new();
        let target = b.add_destination(&a.target);
        let name = newest_copy(&b, &target).await;
        edit(&a, &name);
        db::create_playlist(&b.conn(), "Mine", None).expect("playlist");

        b.begin(&target, &name);
        let halt = b.go().await.expect_err(case);
        assert_eq!(halt.at, Step::DatabaseCopy, "{case}");
        assert!(!halt.unreachable, "{case}: trying again changes nothing");
        assert!(
            halt.error.to_string().contains(said),
            "{case}: {}",
            halt.error
        );
        assert_eq!(b.library_files(), BTreeMap::new(), "{case}");
        assert_eq!(
            b.restart(),
            RestoreState::Listing,
            "{case}: still unfinished"
        );
        let mine = rows(&b.conn(), "SELECT name FROM playlists");
        assert_eq!(mine, ["Mine"], "{case}");
    }
}

#[tokio::test]
async fn a_copy_of_an_older_layout_is_brought_up_to_date() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let a = device(&dav, "dev-a", "layout");
    three_songs(&a);
    fill(&a);
    a.backed_up(NOW).await;
    let want = library(&a.conn());
    let mut b = Computer::new();
    let target = b.add_destination(&a.target);
    let name = newest_copy(&b, &target).await;
    rewrite_copy(&a, &name, |conn| {
        // Layout 8 had no tables for Backups, and smart playlists said nothing of their naming
        // and were in no folders, and no export took computed ones.
        conn.execute_batch(
            "DROP TABLE backup_files; DROP TABLE backup_state;
             ALTER TABLE smart_playlists DROP COLUMN naming;
             ALTER TABLE smart_playlists DROP COLUMN folder;
             ALTER TABLE smart_playlists DROP COLUMN pos;
             ALTER TABLE export_selections DROP COLUMN computed;
             DROP TABLE smart_folders; PRAGMA user_version = 8;",
        )
        .expect("older");
    });
    b.begin(&target, &name);
    b.go().await.expect("restored");
    assert_eq!(b.restart(), RestoreState::None);
    assert_eq!(library(&b.conn()), want);
}

/// What a restore that ended left: the files, and the library as it reads.
fn settled(b: &mut Computer) -> (BTreeMap<String, Vec<u8>>, Library, usize) {
    assert_eq!(b.restart(), RestoreState::None);
    assert!(!b.dir.join("restore").exists());
    let library = library(&b.conn());
    (b.library_files(), library, b.trashed().len())
}

/// Plan, PR 4, Unit: an interrupted restore resumes. The destination goes away at every request,
/// and the app quits at every step it tells of; the next go ends the same, without downloading
/// again what came before, and the file the user had there is in the Trash once.
#[tokio::test]
async fn a_restore_stopped_anywhere_and_gone_on_with_ends_the_same() {
    const THERE_BEFORE: &str = "Artist/Album/02 Two.wav";
    async fn begun(dav: &TestDav, a: &Bench) -> Computer {
        let b = Computer::new();
        write_at(&b.root.join("Other/03 Three.wav"), &wav(77), NOW);
        write_at(
            &b.root.join(THERE_BEFORE),
            &std::fs::read(a.library.join(THERE_BEFORE)).expect("read"),
            NOW,
        );
        let target = b.add_destination(&a.target);
        b.begin(&target, &newest_copy(&b, &target).await);
        dav.reset_log();
        b
    }
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let a = device(&dav, "dev-a", "stopped");
    three_songs(&a);
    a.add("Other/04 Four.wav", 4);
    a.add("Other/05 Five.wav", 5);
    a.scan();
    fill(&a);
    a.backed_up(NOW).await;

    let files = a.library_files();
    let tells = AtomicUsize::new(0);
    let (want, requests) = {
        let mut b = begun(&dav, &a).await;
        let counts = b
            .go_telling(&|_| {
                tells.fetch_add(1, Ordering::SeqCst);
            })
            .await
            .expect("restored");
        assert_eq!((counts.already_here, counts.replaced), (1, 1));
        let requests = dav.count();
        (settled(&mut b), requests)
    };
    assert_eq!(want.0, files);
    assert_eq!((want.1.songs, want.2), (5, 1));
    assert!(requests > 5 && tells.load(Ordering::SeqCst) > 5);

    for n in 0..requests {
        let mut b = begun(&dav, &a).await;
        dav.stop_after(n);
        // A go that lost a few songs near its end says so and ends; the next looks for them.
        let first = b.go().await;
        assert!(
            first.as_ref().map_or(true, |counts| counts.failed > 0),
            "{n} of {requests} requests cannot be enough: {first:?}"
        );
        dav.clear_faults();
        let brought: Vec<String> = b
            .waiting()
            .into_iter()
            .chain(b.library_files())
            .filter(|(path, bytes)| files.get(path) == Some(bytes))
            .map(|(path, _)| path)
            .collect();
        dav.reset_log();
        let counts = b.go().await.expect("goes on");
        assert_eq!(counts.failed, 0, "after {n} requests: {counts:?}");
        let fetched: Vec<String> = dav
            .requests()
            .iter()
            .filter(|r| r.method == Method::Get)
            .map(|r| r.path.join("/"))
            .collect();
        for song in brought {
            // Parts of a file the user had are read to compare it, when the first go did not.
            let came_down = fetched.iter().any(|path| path.ends_with(&song));
            assert!(
                !came_down || song == THERE_BEFORE,
                "after {n} requests: {song} again"
            );
        }
        assert_eq!(settled(&mut b), want, "after {n} requests");
    }

    for k in 1..=tells.load(Ordering::SeqCst) {
        let mut b = begun(&dav, &a).await;
        let quit = tokio::sync::Notify::new();
        let told = AtomicUsize::new(0);
        let tell = |_| {
            if told.fetch_add(1, Ordering::SeqCst) + 1 == k {
                quit.notify_one();
            }
        };
        let gone = tokio::select! {
            biased;
            () = quit.notified() => true,
            _ = b.go_telling(&tell) => false,
        };
        let state = b.restart();
        if gone || state != RestoreState::None {
            assert_eq!(
                state,
                RestoreState::Listing,
                "quit at step {k}: still unfinished"
            );
            assert_eq!(library(&b.conn()).songs, 0, "quit at step {k}");
            b.go().await.expect("goes on");
            assert_eq!(settled(&mut b), want, "quit at step {k}");
        }
    }
}

/// A library folder to the last file, folder and modified time.
fn everything_in(root: &Path) -> BTreeMap<PathBuf, Option<(Vec<u8>, std::time::SystemTime)>> {
    walkdir::WalkDir::new(root)
        .min_depth(1)
        .into_iter()
        .map(|entry| {
            let entry = entry.expect("entry");
            let file = entry.file_type().is_file().then(|| {
                let modified = entry.metadata().expect("meta").modified().expect("time");
                (std::fs::read(entry.path()).expect("read"), modified)
            });
            (entry.into_path(), file)
        })
        .collect()
}

/// Every row of every table.
fn everything_in_database(conn: &Connection) -> BTreeMap<String, Vec<String>> {
    rows(
        conn,
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
    )
    .into_iter()
    .map(|table| {
        let mut query = conn
            .prepare(&format!("SELECT * FROM \"{table}\""))
            .expect("prepare");
        let columns = query.column_count();
        let mut rows: Vec<String> = query
            .query_map([], |r| {
                let values: Result<Vec<rusqlite::types::Value>, _> =
                    (0..columns).map(|n| r.get(n)).collect();
                Ok(format!("{:?}", values?))
            })
            .expect("query")
            .collect::<Result<_, _>>()
            .expect("rows");
        rows.sort();
        (table, rows)
    })
    .collect()
}

/// What another device hears of this one's edits.
fn edits(conn: &Connection) -> Vec<String> {
    everything_in_database(conn).remove("oplog").expect("a log")
}

/// This computer's library, shared and edited since a copy of it was made: in `One` a tag
/// changed, `Two` was deleted, `Three` moved, and `Four` is new. Returns the copy.
async fn edited_since_its_copy(dav: &TestDav, folder: &str) -> (Bench, Computer, CopyName) {
    let a = device(dav, "dev-a", folder);
    three_songs(&a);
    fill(&a);
    let home = library_place(dav, &a.conn(), &format!("{folder} shared"));
    let joined = sync::join_library(&a.client, &home, &a.db, JoinChoice::Start).await;
    assert_eq!(joined.expect("start").error, None);
    let tag = |title: &str| {
        let edit = std::iter::once(("title".to_owned(), title.to_owned())).collect();
        let song = a.library.join("Artist/Album/01 One.wav");
        let report = crate::tags::write(&a.library, &[song], &edit).expect("tags");
        assert_eq!(report.fixed, 1);
        a.scan();
    };
    tag("As it was");
    look_at_files(&a.conn(), &a.library);
    a.backed_up(NOW).await;
    let copy = newest_copy(&Computer::new(), &a.target).await;

    tag("As it is now, and longer");
    a.delete_in_app("Artist/Album/02 Two.wav", NOW + DAY);
    a.move_song("Other/03 Three.wav", "Elsewhere/03 Three.wav");
    a.add("New/04 Four.wav", 4);
    // Where upper and lower case are the same, the old `Two` goes where this one is.
    a.add("Artist/Album/02 TWO.wav", 22);
    a.scan();
    look_at_files(&a.conn(), &a.library);
    let b = Computer::of(&a);
    b.scan();
    look_at_files(&b.conn(), &b.root);
    (a, b, copy)
}

/// How a computer was before its library was restored.
struct Before {
    folder: BTreeMap<PathBuf, Option<(Vec<u8>, std::time::SystemTime)>>,
    database: BTreeMap<String, Vec<String>>,
}

impl Before {
    fn of(b: &Computer) -> Self {
        // Any copy of the database first notes how late it is, which is no part of the library.
        db::safety_backup(&b.conn(), &b.dir.join("backups"), NOW + 2 * DAY).expect("noted");
        Self {
            folder: everything_in(&b.root),
            database: everything_in_database(&b.conn()),
        }
    }

    /// Nothing is left of the restore, and the next look at the files finds no edit in them.
    fn is_back(&self, b: &Computer, when: &str) {
        assert!(
            everything_in(&b.root) == self.folder,
            "the library folder, {when}: {:?}",
            everything_in(&b.root).keys()
        );
        for look_again in [false, true] {
            if look_again {
                b.scan();
                look_at_files(&b.conn(), &b.root);
            }
            let now = everything_in_database(&b.conn());
            for (table, rows) in &self.database {
                assert_eq!(now.get(table), Some(rows), "{table}, {when}, {look_again}");
            }
        }
    }
}

/// After Stop the library folder, the database and the shared library's log are as they were
/// before the restore, whatever step it was at.
#[tokio::test]
async fn a_restore_that_is_stopped_leaves_everything_as_it_was() {
    let _turn = ONE_LIBRARY_AT_A_TIME.lock().await;
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let (a, b, copy) = edited_since_its_copy(&dav, "undone").await;
    let before = Before::of(&b);
    for stop_at in 1.. {
        b.begin(&a.target, &copy);
        let stop = tokio::sync::Notify::new();
        let told = AtomicUsize::new(0);
        let tell = |_| {
            if told.fetch_add(1, Ordering::SeqCst) + 1 == stop_at {
                stop.notify_one();
            }
        };
        let stopped = tokio::select! {
            biased;
            () = stop.notified() => true,
            ended = b.go_telling(&tell) => {
                assert!(ended.expect("restored").replaced > 0);
                false
            }
        };
        b.stop();
        before.is_back(&b, &format!("stopped at step {stop_at}"));
        assert!(!b.dir.join("restore").exists());
        if !stopped {
            assert!(stop_at > 2, "waiting for the restart was the last");
            break;
        }
    }
}

/// The start that puts a restored library in place, when a file cannot be moved or the app goes
/// away at any of its moves: the library that was there is back, or the restore goes on.
#[tokio::test]
async fn songs_take_their_places_all_or_not_at_all() {
    let _turn = ONE_LIBRARY_AT_A_TIME.lock().await;
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let (a, mut b, copy) = edited_since_its_copy(&dav, "placed").await;
    let before = Before::of(&b);
    let failed = |state: &RestoreState| {
        matches!(
            state,
            RestoreState::Failed {
                at: Step::Swap,
                tries_again: false,
                ..
            }
        )
    };

    b.begin(&a.target, &copy);
    let replaced = b.go().await.expect("restored").replaced;
    let moves = b.waiting().len() + replaced;
    assert!(replaced > 0 && moves > 3, "{replaced} of {moves}");
    for n in 0..moves {
        let when = format!("move {n} of {moves}");
        waiting::in_tests::moves(n, 1);
        assert!(failed(&b.restart()), "{when} failed");
        let waits = b.waiting();
        b.stop();
        before.is_back(&b, &format!("{when} failed"));

        // Every move after it fails too, those back as well: what a start that was killed leaves.
        b.begin(&a.target, &copy);
        b.go().await.expect("restored");
        assert_eq!(b.waiting(), waits, "the songs waited again");
        waiting::in_tests::moves(n, 1_000);
        assert!(failed(&b.restart()), "{when} was the last");
        let half_placed = n > 0;
        assert_eq!(refuse_half_placed(&b.dir).is_err(), half_placed, "{when}");
        if half_placed {
            assert!(give_up(&Files::new(&b.dir)).is_err(), "{when}: not undone");
        }
        waiting::in_tests::moves(0, 0);
        if n % 2 == 0 {
            b.stop();
        } else {
            // It was given up: the next start finishes that, and not the restore.
            assert_eq!(b.restart(), RestoreState::None);
        }
        assert!(refuse_half_placed(&b.dir).is_ok());
        before.is_back(&b, &format!("killed at {when}"));
        assert!(!b.dir.join("restore").exists());

        b.begin(&a.target, &copy);
        b.go().await.expect("restored");
    }

    // A library that cannot be swapped once every song is in its place.
    let files = Files::new(&b.dir);
    let staged = files.staged(&files.read().expect("marker"));
    let whole = std::fs::read(&staged).expect("read");
    std::fs::write(&staged, b"no database, but long enough to be read as one").expect("write");
    assert!(failed(&b.restart()));
    std::fs::write(&staged, whole).expect("write");

    // Killed, and started again and again, it gets to its end.
    for n in 1..moves {
        waiting::in_tests::moves(1, 1_000);
        assert!(failed(&b.restart()), "start {n}");
    }
    waiting::in_tests::moves(0, 0);
    assert_eq!(b.restart(), RestoreState::None);
    assert_eq!(b.trashed().len(), replaced, "what was replaced, once");
    let old_songs = files_below(&a.folder.join(".manplay/replaced"));
    let here = b.library_files();
    assert!(
        old_songs
            .into_values()
            .all(|old| here.values().any(|song| *song == old)),
        "the songs are those of the copy: {:?}",
        here.keys()
    );
    assert!(here.keys().all(|path| !path.starts_with(".manplay-")));
    let edits_of_the_copy = edits(&b.conn());
    b.scan();
    look_at_files(&b.conn(), &b.root);
    assert_eq!(edits(&b.conn()), edits_of_the_copy);
}

/// On a disk without a Trash what a restore replaced stays, where no scan takes it for songs.
#[tokio::test]
async fn files_a_restore_replaced_are_never_deleted() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let a = device(&dav, "dev-a", "kept");
    three_songs(&a);
    a.backed_up(NOW).await;
    let mut b = Computer::new();
    let mine = wav(77);
    write_at(&b.root.join("Other/03 Three.wav"), &mine, NOW);
    let target = b.add_destination(&a.target);
    b.begin(&target, &newest_copy(&b, &target).await);
    b.go().await.expect("restored");
    // The Trash of the bench is a folder: with a file in its place it takes nothing.
    std::fs::write(b.dir.join("Trash"), "").expect("write");
    assert_eq!(b.restart(), RestoreState::None);
    let kept: Vec<_> = b
        .library_files()
        .into_iter()
        .filter(|(path, _)| path.starts_with(".manplay-"))
        .collect();
    assert_eq!(kept.len(), 1);
    assert!(kept[0].0.ends_with("/Other/03 Three.wav"), "{}", kept[0].0);
    assert_eq!(kept[0].1, mine);
    b.scan();
    assert_eq!(rows(&b.conn(), "SELECT path FROM tracks").len(), 3);
}

/// Placing needs the drive of the library folder. Without it the library that was there stays,
/// and a restore given up meanwhile leaves nothing on it once it is back.
#[tokio::test]
async fn a_library_folder_that_is_away_waits() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let a = device(&dav, "dev-a", "away");
    three_songs(&a);
    a.backed_up(NOW).await;
    let mut b = Computer::new();
    write_at(&b.root.join("Mine.wav"), &wav(77), NOW);
    let target = b.add_destination(&a.target);
    let copy = newest_copy(&b, &target).await;
    let before = everything_in(&b.root);
    let away = b.dir.join("unplugged");
    for gives_up in [true, false] {
        b.begin(&target, &copy);
        b.go().await.expect("restored");
        std::fs::rename(&b.root, &away).expect("unplug");
        let state = b.restart();
        assert!(
            matches!(&state, RestoreState::Failed { error, .. } if error.contains("cannot be reached")),
            "{state:?}"
        );
        let halt = b.go().await.expect_err("nowhere to download to");
        assert!(halt.error.to_string().contains("cannot be reached"));
        assert!(!b.root.exists(), "no folder is made where the drive was");
        if gives_up {
            b.stop();
            assert_eq!(b.restart(), RestoreState::None);
        }
        std::fs::rename(&away, &b.root).expect("plug in");
        assert_eq!(b.restart(), RestoreState::None);
        assert!(!b.dir.join("restore").exists());
        if gives_up {
            let is_back = everything_in(&b.root) == before;
            assert!(is_back, "nothing of the restore is left");
        }
    }
    assert_eq!(library(&b.conn()).songs, 3);
}

/// The swap as the app starts: cut off after its last step it is done, and one that cannot be
/// done leaves the library that was there.
#[tokio::test]
async fn a_swap_that_is_cut_off_or_fails_leaves_a_library_that_works() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let a = device(&dav, "dev-a", "swap");
    three_songs(&a);
    a.backed_up(NOW).await;
    let ready = async || {
        let b = Computer::new();
        db::create_playlist(&b.conn(), "Mine", None).expect("playlist");
        let target = b.add_destination(&a.target);
        b.begin(&target, &newest_copy(&b, &target).await);
        b.go().await.expect("restored");
        b
    };

    let mut cut_off = ready().await;
    let files = Files::new(&cut_off.dir);
    let marker = files.read().expect("marker");
    cut_off.restart();
    let id = cut_off.device_id();
    // The app went away between the rename and the end of the restore.
    files.write(&marker).expect("marker");
    assert_eq!(cut_off.restart(), RestoreState::None);
    assert_eq!(cut_off.device_id(), id, "settled once");
    assert_eq!(library(&cut_off.conn()).songs, 3);

    // It went away after the copy was made this device's own, and before the rename.
    let mut between = ready().await;
    let files = Files::new(&between.dir);
    let marker = files.read().expect("marker");
    let mut copy = db::open(&files.staged(&marker)).expect("copy");
    let install = settle::Install::read(&between.conn()).expect("install");
    let counts = Counts::default();
    settle::settle(&mut copy, &marker, &counts, &install, NOW).expect("settled");
    let id = crate::libsync::write::device_id(&copy).expect("id");
    drop(copy);
    assert_eq!(between.restart(), RestoreState::None);
    assert_eq!(between.device_id(), id, "settled once");

    let mut broken = ready().await;
    let files = Files::new(&broken.dir);
    let staged = files.staged(&files.read().expect("marker"));
    std::fs::write(
        staged,
        b"not a database at all, but long enough to be read as one",
    )
    .expect("write");
    assert!(matches!(
        broken.restart(),
        RestoreState::Failed {
            at: Step::Swap,
            tries_again: false,
            ..
        }
    ));
    assert_eq!(rows(&broken.conn(), "SELECT name FROM playlists"), ["Mine"]);
    assert!(files.read().is_some(), "the user may try again or stop");
}

#[tokio::test]
async fn one_song_comes_back_and_never_writes_over_another() {
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let a = device(&dav, "dev-a", "song");
    three_songs(&a);
    a.backed_up(NOW).await;
    let song = "Artist/Album/01 One.wav";
    let first_take = std::fs::read(a.library.join(song)).expect("read");
    a.add(song, 60);
    a.scan();
    a.backed_up(NOW + 60).await;

    let b = Computer::new();
    let me = DeviceId("dev-a".to_owned());
    let offer = contents(&b.client, &a.target, &me).await.expect("contents");
    assert_eq!(offer.owner, BackupOwner::ThisDevice);
    assert_eq!(offer.aside.len(), 1);
    let aside = &offer.aside[0];
    assert_eq!(aside.path.join("/"), song);
    assert_eq!(aside.size, first_take.len() as u64);
    assert_eq!(aside.folder, "2026-12-17");

    let restore = |folder: String, path: RelPath| {
        let b = &b;
        let target = &a.target;
        async move { restore_song(&b.client, target, &b.root, b.trash(), &folder, &path).await }
    };
    let there = b.root.join(song);
    let cases = [
        (
            "nothing there",
            None,
            Started::SongBack { replaced: false },
            0,
        ),
        (
            "the same file",
            Some(first_take.clone()),
            Started::SongAlreadyThere,
            0,
        ),
        (
            "another take",
            Some(wav(60)),
            Started::SongBack { replaced: true },
            1,
        ),
    ];
    for (case, before, want, trashed) in cases {
        let _ = std::fs::remove_file(&there);
        if let Some(bytes) = &before {
            write_at(&there, bytes, NOW);
        }
        let started = restore(aside.folder.clone(), aside.path.clone())
            .await
            .expect(case);
        assert_eq!(started, want, "{case}");
        assert_eq!(std::fs::read(&there).expect("read"), first_take, "{case}");
        assert_eq!(b.trashed().len(), trashed, "{case}");
    }
    assert_eq!(b.trashed(), [wav(60)]);
    assert_eq!(b.library_files().len(), 1, "no download is left behind");

    // Only what a Backup set aside can be named.
    let path = |text: &str| text.split('/').map(str::to_owned).collect::<RelPath>();
    for (folder, rel) in [
        ("..", "x.wav"),
        ("2026-12-17/..", "x.wav"),
        ("database", "x.wav"),
        ("2026-12-17", "../x.wav"),
        ("2026-12-17", "notes.txt"),
        ("2026-12-17", ""),
        ("2026-12-17", "Artist/Album/09 Not there.wav"),
    ] {
        assert!(
            restore(folder.to_owned(), path(rel)).await.is_err(),
            "{folder} {rel}"
        );
    }
    assert_eq!(b.library_files().len(), 1);
}

/// `restoreStateSchema`, `startedRestoreSchema` and `restoreSchema` in `api.ts` read these.
#[test]
fn the_window_reads_and_writes_these_shapes() {
    use serde_json::json;
    let counts = Counts {
        downloaded: 3,
        missing: 1,
        ..Counts::default()
    };
    let states = [
        (RestoreState::None, json!({ "kind": "none" })),
        (RestoreState::Listing, json!({ "kind": "listing" })),
        (
            RestoreState::Downloading {
                done: 2,
                total: 5,
                failed: 1,
                resumed: 1,
                current: "a/b.mp3".to_owned(),
            },
            json!({
                "kind": "downloading", "done": 2, "total": 5, "failed": 1, "resumed": 1,
                "current": "a/b.mp3"
            }),
        ),
        (
            RestoreState::WaitingForRestart { counts },
            json!({ "kind": "waitingForRestart", "counts": {
                "downloaded": 3, "alreadyHere": 0, "replaced": 0, "failed": 0, "errors": [],
                "missing": 1
            } }),
        ),
        (
            RestoreState::Failed {
                at: Step::DatabaseCopy,
                error: "gone".to_owned(),
                tries_again: true,
            },
            json!({
                "kind": "failed", "at": "databaseCopy", "error": "gone", "triesAgain": true
            }),
        ),
    ];
    for (state, want) in states {
        assert_eq!(serde_json::to_value(&state).ok(), Some(want));
    }
    assert_eq!(
        serde_json::to_value(Started::SongBack { replaced: true }).ok(),
        Some(json!({ "kind": "songBack", "replaced": true }))
    );
    let song = json!({
        "kind": "song", "targetId": 2, "folder": "2026-12-17", "path": ["a", "b.mp3"]
    });
    assert_eq!(
        serde_json::from_value::<Restore>(song).ok(),
        Some(Restore::Song {
            target_id: 2,
            folder: "2026-12-17".to_owned(),
            path: vec!["a".to_owned(), "b.mp3".to_owned()],
        })
    );
    let library = json!({
        "kind": "library", "targetId": 2, "copy": "2026-12-17T101500Z.db.gz", "root": "/m"
    });
    assert_eq!(
        serde_json::from_value::<Restore>(library).ok(),
        Some(Restore::Library(LibraryRestore {
            target_id: 2,
            copy: "2026-12-17T101500Z.db.gz".to_owned(),
            root: "/m".into(),
        }))
    );
}

/// A way to the test server with the limits of a gigabit network: this computer reaches the
/// server faster than any link, where a restore is only as fast as the processor.
fn gigabit_link_to(dav: &TestDav) -> String {
    const BYTES_PER_SECOND: f64 = 125_000_000.0;
    const ROUND_TRIP: Duration = Duration::from_millis(5);
    /// Idle time the link makes up for, as a sleep may end late. It favours the plain download,
    /// which waits a round trip between two songs.
    const QUEUED: Duration = Duration::from_millis(20);

    let server = dav.base().trim_start_matches("http://").to_owned();
    let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind");
    let base = format!("http://{}", listener.local_addr().expect("address"));
    let sent_until = Arc::new(Mutex::new(Instant::now()));
    std::thread::spawn(move || {
        for here in listener.incoming().map_while(Result::ok) {
            let Ok(there) = TcpStream::connect(&server) else {
                return;
            };
            for end in [&here, &there] {
                end.set_nodelay(true).expect("no delay");
            }
            let asks = (
                here.try_clone().expect("clone"),
                there.try_clone().expect("clone"),
            );
            std::thread::spawn(move || {
                pass_on(asks.0, asks.1, |_| std::thread::sleep(ROUND_TRIP));
            });
            let sent_until = Arc::clone(&sent_until);
            std::thread::spawn(move || {
                pass_on(there, here, |bytes| {
                    let wait = {
                        let mut until = sent_until.lock().expect("link");
                        let takes = f64::from(bytes) / BYTES_PER_SECOND;
                        let now = Instant::now();
                        *until = (*until).max(now.checked_sub(QUEUED).expect("uptime"))
                            + Duration::from_secs_f64(takes);
                        until.saturating_duration_since(now)
                    };
                    std::thread::sleep(wait);
                });
            });
        }
    });
    base
}

/// Copies what comes from `from` to `to`, calling `before` with the size of each part.
fn pass_on(mut from: TcpStream, mut to: TcpStream, before: impl Fn(u32)) {
    let mut part = vec![0; 64 * 1024];
    while let Ok(read @ 1..) = from.read(&mut part) {
        before(u32::try_from(read).expect("size"));
        if to.write_all(&part[..read]).is_err() {
            break;
        }
    }
    let _ = to.shutdown(Shutdown::Write);
}

/// Plan, PR 4, Perf: a whole restore of 1,000 songs against a plain download of the same files.
/// `cargo test --release restore::tests::perf -- --ignored --nocapture`.
#[tokio::test]
#[ignore = "writes 40 GB: run on its own"]
async fn perf_a_whole_restore_of_1000_songs_against_a_plain_download() {
    const SONGS: usize = 1_000;
    const SIZE: usize = 2 * 1024 * 1024;
    /// Odd, so one is the median: a single round says more of what else the disk does.
    const ROUNDS: usize = 5;
    let dav = TestDav::start();
    let _here = dav.serve_here();
    let a = device(&dav, "dev-a", "perf");
    let mut tracks = Vec::with_capacity(SONGS);
    for n in 0..SONGS {
        let rel = format!("Artist {:03}/Album/{n:04}.mp3", n % 100);
        let mut bytes = vec![u8::try_from(n % 251).expect("byte"); SIZE];
        bytes[..8].copy_from_slice(&n.to_le_bytes());
        write_at(&a.library.join(&rel), &bytes, NOW - DAY);
        write_at(&a.folder.join(&rel), &bytes, NOW - DAY);
        tracks.push(db::NewTrack {
            path: a.library.join(&rel).to_string_lossy().into_owned(),
            title: format!("{n}"),
            size: i64::try_from(SIZE).expect("size"),
            fingerprint: Some(format!("fp-{n}")),
            ..db::NewTrack::default()
        });
    }
    db::upsert(&mut a.conn(), &tracks).expect("upsert");
    a.backed_up(NOW).await;

    #[allow(clippy::cast_precision_loss)]
    let speed = |secs: f64| (SONGS * SIZE) as f64 / 1_000_000.0 / secs;
    let b = Computer::new();
    let base = sync::base_of(&a.target);
    let backend = Backend::for_target(&b.client, &a.target).expect("backend");
    let listed = backend.list(&base).await.expect("list");
    let songs: Vec<_> = listed
        .iter()
        .filter(|f| sync::is_audio_name(&f.rel))
        .collect();
    assert_eq!(songs.len(), SONGS);
    let plain_to = b.dir.join("plain");
    let copy = newest_copy(&b, &a.target).await;
    let plain = async || {
        std::fs::create_dir_all(&plain_to).expect("folder");
        let started = Instant::now();
        for (n, file) in songs.iter().enumerate() {
            let src = sync::dest_of(&base, &file.rel);
            backend
                .get(&src, &plain_to.join(n.to_string()), None)
                .await
                .expect("get");
        }
        let speed = speed(started.elapsed().as_secs_f64());
        std::fs::remove_dir_all(&plain_to).expect("clean");
        speed
    };
    let restored = async || {
        b.begin(&a.target, &copy);
        let started = Instant::now();
        let counts = b.go().await.expect("restored");
        let speed = speed(started.elapsed().as_secs_f64());
        assert_eq!(counts.downloaded, SONGS);
        Files::new(&b.dir).clear().expect("clear");
        std::fs::remove_dir_all(&b.root).expect("clean");
        std::fs::create_dir_all(&b.root).expect("library");
        speed
    };
    for (way, base, at_least) in [
        ("this computer", dav.base().to_owned(), None),
        ("a gigabit link", gigabit_link_to(&dav), Some(80.0)),
    ] {
        crate::webdav::set_test_base(Some(base));
        let mut shares = Vec::with_capacity(ROUNDS);
        for round in 0..ROUNDS {
            // In turns, as the second one also waits for the disk to finish what the first wrote.
            let (plain, restored) = if round % 2 == 0 {
                let plain = plain().await;
                (plain, restored().await)
            } else {
                let restored = restored().await;
                (plain().await, restored)
            };
            eprintln!("{way}: plain {plain:.0} MB/s, restore {restored:.0} MB/s");
            shares.push(restored / plain * 100.0);
        }
        shares.sort_by(f64::total_cmp);
        let share = shares[ROUNDS / 2];
        eprintln!(
            "{way}: restore at {share:.0}% of a plain download, the median of {:.0}% to {:.0}%",
            shares[0],
            shares[ROUNDS - 1]
        );
        assert!(at_least.is_none_or(|least| share >= least), "{share:.0}%");
    }
}

/// Before the restore, the old device had synced a newer file than the one its Backup holds: the
/// run was cut off after the database copy and before the song. The restored device was never at
/// that sync, so the two files differ and nobody knows which is newer.
#[tokio::test]
#[expect(
    clippy::too_many_lines,
    reason = "one story of two devices, told in order"
)]
async fn an_older_song_from_a_backup_waits_instead_of_replacing_a_newer_one() {
    /// The same song with another last chunk, of the same length.
    fn song(edit: u8) -> Vec<u8> {
        let mut bytes = syncing::wav(1);
        bytes.extend_from_slice(b"junk");
        bytes.extend_from_slice(&8_u32.to_le_bytes());
        bytes.extend_from_slice(&[edit; 8]);
        let riff = u32::try_from(bytes.len() - 8).expect("size").to_le_bytes();
        bytes[4..8].copy_from_slice(&riff);
        bytes
    }
    /// A run of the Backup at `target`, on a device of the shared library.
    async fn back_up(device: &syncing::Device, target: &SyncTarget, now: UnixSeconds) {
        let owner = Owner {
            device: DeviceId("dev-a".to_owned()),
            name: "Old Mac".to_owned(),
        };
        crate::backup::run::run(&crate::backup::run::Run {
            clients: crate::sync::Clients {
                requests: &device.state.http,
                uploads: &device.state.http,
            },
            db: &device.state.db,
            target,
            owner: &owner,
            scratch: &device.dir.join("scratch"),
            now,
            progress: &|_| {},
            pressed: false,
            turn: Duration::ZERO,
            give_way: &|| crate::backup::run::GiveWay::No,
        })
        .await;
        let after = view(&device.conn(), target.id, false).expect("view");
        assert_eq!(after.status, BackupStatus::UpToDate);
    }

    let _live = syncing::LIVE.lock().await;
    let dav = syncing::server();
    let _here = dav.serve_here();
    let now = crate::unix_now();
    let mut a = syncing::Device::new(471);
    a.put("One/1.wav", &song(1));
    a.scan().await;
    a.join(JoinChoice::Start).await;
    a.turn().await;
    let backup = library_place(&dav, &a.conn(), "Backup");
    db::choose_backup(&a.conn(), backup.id).expect("role");
    let backup = target_of(&a.conn(), backup.id).expect("target");
    back_up(&a, &backup, now).await;
    // A server tells two versions of a file apart by the second they were written in.
    tokio::time::sleep(Duration::from_millis(1100)).await;
    a.put("One/1.wav", &song(2));
    a.turn_after_a_rest().await;
    let in_library = dav.disk(&syncing::SHARE).join("One/1.wav");
    assert_eq!(std::fs::read(&in_library).expect("there"), song(2));
    back_up(&a, &backup, now + DAY).await;
    let on_backup = dav.disk(&["tn", "box", "Backup", "One/1.wav"]);
    std::fs::write(on_backup, song(1)).expect("cut off");

    let mut b = syncing::Device::new(472);
    let target = library_place(&dav, &b.conn(), "Backup");
    let copies = contents(&b.state.http, &target, &DeviceId(String::new()))
        .await
        .expect("contents")
        .copies;
    let restore = LibraryRestore {
        target_id: target.id,
        copy: copies[0].name.clone(),
        root: b.root.clone(),
    };
    let mut marker = Marker {
        id: crate::libsync::write::new_uid(),
        restore,
        target: Destination::of(&target),
        owner: Vec::new(),
        saved: false,
        ready: None,
        given_up: false,
    };
    Files::new(&b.dir).write(&marker).expect("marker");
    Job {
        client: &b.state.http,
        db: &b.state.db,
        data_dir: &b.dir,
        now,
        tell: &|_| {},
    }
    .run(&mut marker)
    .await
    .expect("restored");
    *b.conn() = Connection::open_in_memory().expect("mem");
    at_launch(&b.dir, now, &|_, _| Took::Gone);
    *b.conn() = db::open(&b.dir.join("library.db")).expect("reopen");
    assert_eq!(std::fs::read(b.at("One/1.wav")).expect("song"), song(1));

    let again = rejoin(&b.conn()).expect("rejoin").expect("was in one");
    b.target = again.target_id.expect("its destination");
    b.join(JoinChoice::Merge).await;
    b.turn().await;
    assert_eq!(
        std::fs::read(&in_library).expect("there"),
        song(2),
        "the newer file stays"
    );
    assert_eq!(
        b.needs(),
        BTreeMap::from([("One/1.wav".to_owned(), NeedsYou::NoEarlierSync)])
    );
}
