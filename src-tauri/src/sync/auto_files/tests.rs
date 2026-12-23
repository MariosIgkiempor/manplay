//! Songs that sync on their own: what is decided without asking, and real runs of two devices
//! (a database and a library folder of real audio files each) against a `WebDAV` server on this
//! computer, through the functions the app's workers call.
#![allow(clippy::expect_used)] // tests: panicking is the failure mode

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::AtomicU32;

use super::*;
use crate::libsync::membership::JoinChoice;
use crate::libsync::streamed::NewSongs;
use crate::sync::Remote;
use crate::sync_ignore::{IgnoreRule, IgnoreScope, RemotePath};
use crate::sync_scans::{MissingFile, PlanId, PullScan, ScanStore};
use crate::tags::{FieldMerge, Side};
use crate::test_dav::{Method, TestDav};

pub fn rel(path: &str) -> Vec<String> {
    path.split('/').map(str::to_owned).collect()
}

fn action(kind: Kind) -> Action {
    Action::new(1, kind, &rel("A/B/song.mp3"))
}

fn field(side: Option<Side>) -> FieldMerge {
    FieldMerge {
        field: "title".to_owned(),
        base: Some("was".to_owned()),
        mine: Some("mine".to_owned()),
        theirs: Some("theirs".to_owned()),
        side,
    }
}

// ---- what is decided without asking ------------------------------------------------------------

#[test]
#[expect(clippy::too_many_lines, reason = "a table: one row per kind of action")]
fn every_kind_of_action_is_automatic_or_needs_someone() {
    use Handling::{Automatic, LeftAlone, NeedsYou as Needs};
    use LogWord::{Elsewhere, Here, Leaving, Removed, Silent};
    use NeedsYou::{
        BringIn, ChangedOnBoth, Duplicate, NoEarlierSync, OtherPlace, RemovedFromLibrary,
        SameTagChanged, SystemFile,
    };
    use Since::{BothChanged, OneChanged, Unknown};

    let since = |kind, since| Action {
        since,
        ..action(kind)
    };
    let optional = |a: Action| Action {
        optional: true,
        ..a
    };
    let named = |a: Action, name: &str| Action {
        rel: rel(name),
        ..a
    };
    let merge = |sides: &[Option<Side>]| Action {
        merge: Some(sides.iter().map(|s| field(*s)).collect()),
        ..since(Kind::Merge, BothChanged)
    };
    let twin = |a: Action| Action {
        duplicate_of: Some(7),
        ..a
    };
    let one = optional(action(Kind::Delete));
    let cases = [
        ("new here", action(Kind::Upload), Silent, Automatic),
        (
            "new here, in the log",
            action(Kind::Upload),
            Here,
            Automatic,
        ),
        (
            "belongs elsewhere",
            action(Kind::Upload),
            Elsewhere,
            Needs(OtherPlace),
        ),
        (
            "upload, removed elsewhere",
            action(Kind::Upload),
            Removed,
            Needs(RemovedFromLibrary),
        ),
        (
            "an opt-in upload",
            optional(action(Kind::Upload)),
            Here,
            Needs(Duplicate),
        ),
        ("moved here", action(Kind::Move), Here, Automatic),
        (
            "moved, not in the log",
            action(Kind::Move),
            Silent,
            Automatic,
        ),
        (
            "moved by another device",
            action(Kind::Move),
            Elsewhere,
            Needs(OtherPlace),
        ),
        (
            "edited here",
            since(Kind::Replace, OneChanged),
            Here,
            Automatic,
        ),
        (
            "never synced",
            since(Kind::Replace, Unknown),
            Here,
            Needs(NoEarlierSync),
        ),
        (
            "never synced, same size",
            optional(since(Kind::Replace, Unknown)),
            Here,
            Needs(NoEarlierSync),
        ),
        (
            "both changed, tags unreadable",
            optional(since(Kind::Replace, BothChanged)),
            Here,
            Needs(ChangedOnBoth),
        ),
        (
            "edited there",
            since(Kind::Update, OneChanged),
            Here,
            Automatic,
        ),
        (
            "the same edit on both",
            since(Kind::Update, BothChanged),
            Here,
            Automatic,
        ),
        (
            "edited there, removed elsewhere",
            since(Kind::Update, OneChanged),
            Removed,
            Needs(RemovedFromLibrary),
        ),
        (
            "different tags changed",
            merge(&[Some(Side::Mine), Some(Side::Theirs)]),
            Here,
            Automatic,
        ),
        (
            "one tag changed on both",
            optional(merge(&[Some(Side::Mine), None])),
            Here,
            Needs(SameTagChanged),
        ),
        (
            "a merge without its fields",
            since(Kind::Merge, BothChanged),
            Here,
            Needs(SameTagChanged),
        ),
        (
            "audio changed on both",
            optional(action(Kind::Conflict)),
            Here,
            Needs(ChangedOnBoth),
        ),
        ("a song nobody has", one.clone(), Silent, Needs(BringIn)),
        ("a song on its way here", one.clone(), Here, LeftAlone),
        (
            "only at its old path",
            one.clone(),
            Elsewhere,
            Needs(BringIn),
        ),
        (
            "a song a device removed",
            one.clone(),
            Removed,
            Needs(RemovedFromLibrary),
        ),
        (
            "a song on its way to the trash",
            action(Kind::Delete),
            Leaving,
            LeftAlone,
        ),
        (
            "upload, on its way to the trash",
            action(Kind::Upload),
            Leaving,
            LeftAlone,
        ),
        (
            "a song that left the library here",
            action(Kind::Delete),
            Silent,
            Needs(RemovedFromLibrary),
        ),
        (
            "a second copy there",
            twin(one.clone()),
            Silent,
            Needs(Duplicate),
        ),
        (
            "an upload going on",
            named(action(Kind::Delete), "A/song.mp3.part"),
            Silent,
            LeftAlone,
        ),
        ("not a song", named(one, "A/cover.jpg"), Silent, LeftAlone),
        (
            "a file of macOS",
            action(Kind::Sidecar),
            Silent,
            Needs(SystemFile),
        ),
    ];
    for (name, action, log, expected) in &cases {
        assert_eq!(handling(action, *log, false), *expected, "{name}");
        assert_eq!(handling(action, *log, true), LeftAlone, "{name}, ignored");
    }
    // Nothing is ever deleted on its own, whatever the shared library says.
    for log in [Silent, Here, Elsewhere, Leaving, Removed] {
        for a in [
            action(Kind::Delete),
            optional(action(Kind::Delete)),
            twin(action(Kind::Delete)),
        ] {
            assert_ne!(handling(&a, log, false), Automatic, "a delete, {log:?}");
        }
    }
}

fn plan_of(actions: Vec<Action>) -> TargetPlan {
    let target = crate::db::SyncTarget {
        id: 1,
        tailnet: "tn".to_owned(),
        machine: "box".to_owned(),
        path: Vec::new(),
        service: crate::db::TargetService::parse("tn", "box"),
        synced_tracks: 0,
        role: Some(crate::db::TargetRole::RemoteLibrary),
        library_name: None,
    };
    let mut plan = TargetPlan::empty(&target);
    plan.actions = actions;
    plan
}

fn upload(id: u32, path: &str) -> Action {
    Action {
        id,
        track_id: Some(i64::from(id)),
        ..Action::new(1, Kind::Upload, &rel(path))
    }
}

#[test]
fn songs_wait_when_none_of_the_synced_ones_is_there_any_more() {
    let old_copy = |id: u32| Action {
        kind: Kind::Delete,
        ..upload(id, "old place.mp3")
    };
    let sends = |ids: &[u32]| -> Vec<Action> {
        ids.iter()
            .map(|id| upload(*id, &format!("{id}.mp3")))
            .collect()
    };
    let cases = [
        ("nothing was ever synced", vec![], sends(&[1, 2]), false),
        ("one of two is gone", vec![1, 2], sends(&[1]), false),
        ("both are gone", vec![1, 2], sends(&[1, 2]), true),
        (
            "both are gone and one is new",
            vec![1, 2],
            sends(&[1, 2, 3]),
            true,
        ),
        (
            "both moved here and are there at their old places",
            vec![1, 2],
            [sends(&[1, 2]), vec![old_copy(1), old_copy(2)]].concat(),
            false,
        ),
    ];
    for (name, synced, actions, waits) in cases {
        let said = SharedSongs {
            synced: synced.into_iter().collect(),
            ..SharedSongs::default()
        };
        let plan = plan_of(actions);
        let expected = if waits {
            Handling::NeedsYou(NeedsYou::Emptied)
        } else {
            Handling::Automatic
        };
        let handlings = said.handlings(&plan, &IgnoreList::default());
        for (action, handling) in plan.actions.iter().zip(handlings) {
            if action.kind == Kind::Upload {
                assert_eq!(handling, expected, "{name}");
            }
        }
    }
}

#[test]
fn a_file_that_was_tried_rests_longer_each_time_until_nothing_is_planned_for_it() {
    let plan = plan_of(vec![upload(1, "a.mp3"), upload(2, "b.mp3")]);
    let (said, ignored) = (SharedSongs::default(), IgnoreList::default());
    let start = Instant::now();
    let mut runs = Runs::default();
    let ready = |runs: &Runs, after: u64| {
        let now = start + Duration::from_secs(after);
        let mut ids: Vec<u32> = runs
            .ready(&plan, &said, &ignored, &HashSet::new(), now)
            .actions
            .into_iter()
            .collect();
        ids.sort_unstable();
        ids
    };
    assert_eq!(ready(&runs, 0), [1, 2]);
    runs.tried(&plan.actions[0], start);
    // The read right after the run plans the same again: no loop.
    runs.forget_settled(&plan);
    assert_eq!(ready(&runs, 1), [2]);
    assert_eq!(ready(&runs, 61), [1, 2]);
    runs.tried(&plan.actions[0], start + Duration::from_secs(61));
    assert_eq!(
        ready(&runs, 61 + 119),
        [2],
        "the second rest is twice as long"
    );
    assert_eq!(ready(&runs, 61 + 121), [1, 2]);
    // A read that has nothing to do for it: its next change goes at once.
    runs.forget_settled(&plan_of(vec![upload(2, "b.mp3")]));
    assert_eq!(ready(&runs, 62), [1, 2]);
}

#[test]
fn an_edit_goes_right_after_the_move_of_its_song_but_a_second_move_rests() {
    let now = Instant::now();
    let same_song = |kind| Action::new(1, kind, &rel("a.mp3"));
    let mut runs = Runs::default();
    runs.tried(&same_song(Kind::Move), now);
    assert_eq!(runs.rest(&same_song(Kind::Replace), now), None);
    assert!(runs.rest(&same_song(Kind::Move), now).is_some());
    runs.tried(&same_song(Kind::Replace), now);
    assert!(runs.rest(&same_song(Kind::Replace), now).is_some());
    assert!(runs.rest(&same_song(Kind::Move), now).is_some());
}

#[test]
fn only_settled_songs_the_plan_still_describes_are_ready() {
    let dir = std::env::temp_dir().join(format!("manplay-auto-ready-{}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("folder");
    let file = |name: &str, age: u64| {
        let path = dir.join(name);
        std::fs::write(&path, "x").expect("write");
        set_age(&path, age);
        Some(path)
    };
    let plan = plan_of(vec![
        Action {
            local: file("settled.mp3", 60),
            ..upload(1, "settled.mp3")
        },
        Action {
            local: file("being-written.mp3", 5),
            ..upload(2, "being-written.mp3")
        },
        upload(3, "changed.mp3"),
        upload(4, "ignored/x.mp3"),
    ]);
    let rule = IgnoreRule {
        rel: RemotePath::try_from(rel("ignored")).expect("path"),
        scope: IgnoreScope::Folder,
    };
    let ready = Runs::default().ready(
        &plan,
        &SharedSongs::default(),
        &IgnoreList::new(vec![rule]),
        &HashSet::from([3]),
        Instant::now(),
    );
    assert_eq!(ready.actions, HashSet::from([1]));
    let wait = ready
        .wait
        .expect("the file being written is looked at again")
        .as_secs();
    assert!((20..=25).contains(&wait), "{wait}");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_marked_read_says_what_becomes_of_each_file() {
    let delete = |id, path: &str| Action {
        id,
        optional: true,
        ..Action::new(1, Kind::Delete, &rel(path))
    };
    let missing = |path: &str| MissingFile {
        file: Remote {
            rel: rel(path),
            size: 0,
            version: None,
        },
        other_format: None,
        handling: None,
    };
    let said = SharedSongs {
        files: HashMap::from([(
            "fp1".to_owned(),
            SharedPlace {
                path: Some(rel("x/coming.mp3")),
                present: true,
            },
        )]),
        at: HashMap::from([(rel("x/coming.mp3"), "fp1".to_owned())]),
        ..SharedSongs::default()
    };
    let plan = plan_of(vec![
        upload(1, "x/new.mp3"),
        delete(2, "x/coming.mp3"),
        delete(3, "x/unknown.mp3"),
    ]);
    assert_eq!(waiting(&plan, &said, &IgnoreList::default()), 1);
    let mut scan = TargetScan {
        target_id: 1,
        plan_id: PlanId("p".to_owned()),
        scanned_at: 0,
        plan,
        pull: PullScan {
            total: 4,
            missing: ["x/coming.mp3", "x/unknown.mp3", "x/held.mp3"]
                .map(missing)
                .into(),
            error: None,
        },
    };
    mark(&mut scan, &said, &IgnoreList::default());
    let bring_in = Handling::NeedsYou(NeedsYou::BringIn);
    let actions: Vec<_> = scan.plan.actions.iter().map(|a| a.handling).collect();
    assert_eq!(
        actions,
        [Handling::Automatic, Handling::LeftAlone, bring_in].map(Some)
    );
    let missing: Vec<_> = scan.pull.missing.iter().map(|m| m.handling).collect();
    assert_eq!(
        missing,
        [Handling::LeftAlone, bring_in, Handling::LeftAlone].map(Some)
    );
    assert_eq!(
        serde_json::to_value(bring_in).expect("json"),
        serde_json::json!({ "how": "needsYou", "why": "bringIn" }),
    );
}

// ---- two devices -------------------------------------------------------------------------------

/// The live tests share the app's own flags (what was asked for, whose tags to compare).
pub static LIVE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Where the app would tell its windows; keeps what it was told.
#[derive(Default)]
pub struct Told(Mutex<Vec<(String, serde_json::Value)>>);

impl Events for Told {
    fn emit<P: Serialize + Clone>(&self, event: &str, payload: P) -> tauri::Result<()> {
        let payload = serde_json::to_value(payload).expect("json");
        self.0
            .lock()
            .expect("told")
            .push((event.to_owned(), payload));
        Ok(())
    }
}

/// Makes the file look last written `secs` ago.
pub fn set_age(path: &Path, secs: u64) {
    std::fs::File::options()
        .write(true)
        .open(path)
        .and_then(|f| f.set_modified(SystemTime::now() - Duration::from_secs(secs)))
        .expect("modified time");
}

/// Every file below `dir` but for the shared library's own, by path.
pub fn files_below(dir: &Path) -> BTreeMap<String, Vec<u8>> {
    walkdir::WalkDir::new(dir)
        .into_iter()
        .filter_entry(|e| e.file_name() != ".manplay")
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_file())
        .map(|e| {
            let below = e.path().strip_prefix(dir).expect("below");
            let name = below.to_string_lossy().replace('\\', "/");
            (name, std::fs::read(e.path()).expect("read"))
        })
        .collect()
}

/// A short stereo WAV; each `seed` is its own audio.
pub fn wav(seed: u32) -> Vec<u8> {
    let rate: u32 = 8_000;
    let frames = 24_000 + seed * 160;
    let data_len = frames * 4;
    let mut v = Vec::new();
    v.extend_from_slice(b"RIFF");
    v.extend_from_slice(&(36 + data_len).to_le_bytes());
    v.extend_from_slice(b"WAVEfmt ");
    v.extend_from_slice(&16_u32.to_le_bytes());
    v.extend_from_slice(&1_u16.to_le_bytes());
    v.extend_from_slice(&2_u16.to_le_bytes());
    v.extend_from_slice(&rate.to_le_bytes());
    v.extend_from_slice(&(rate * 4).to_le_bytes());
    v.extend_from_slice(&4_u16.to_le_bytes());
    v.extend_from_slice(&16_u16.to_le_bytes());
    v.extend_from_slice(b"data");
    v.extend_from_slice(&data_len.to_le_bytes());
    let step = 0.02 + f64::from(seed) * 0.004;
    for n in 0..frames {
        let x = (f64::from(n) * step).sin() * 12_000.0;
        #[allow(clippy::cast_possible_truncation)]
        let sample = (x as i16).to_le_bytes();
        v.extend_from_slice(&sample);
        v.extend_from_slice(&sample);
    }
    v
}

/// One computer in the shared library.
pub struct Device {
    pub dir: PathBuf,
    pub root: PathBuf,
    pub state: AppState,
    pub target: TargetId,
    runs: Runs,
    told: Told,
}

impl Drop for Device {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

pub const SHARE: [&str; 3] = ["tn", "box", "Shared"];

impl Device {
    /// `n` keeps the devices of one test apart: its ids are never another's, as the app names
    /// files in the temp folder by them.
    pub fn new(n: i64) -> Self {
        let dir = std::env::temp_dir().join(format!("manplay-auto-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let root = dir.join("Music");
        std::fs::create_dir_all(&root).expect("library");
        let conn = crate::db::open(&dir.join("library.db")).expect("db");
        crate::db::set_setting(&conn, crate::SETTING_ROOT, root.to_str()).expect("root");
        conn.execute(
            "INSERT INTO sync_targets (id, tailnet, machine, path, role)
             VALUES (?1, 'tn', 'box', '[\"Shared\"]', 'backup')",
            [n],
        )
        .expect("target");
        conn.execute(
            "INSERT INTO tracks (id, path, artist, album, title, size, added_at, missing_since)
             VALUES (?1, '/elsewhere/x.mp3', '', '', '', 1, 0, ?2)",
            [n * 1_000, crate::unix_now()],
        )
        .expect("a first id");
        let name = format!("Device {n}");
        crate::libsync::membership::set_device_name(&conn, &name).expect("name");
        Self {
            state: state(conn, &dir),
            target: n,
            runs: Runs::default(),
            told: Told::default(),
            dir,
            root,
        }
    }

    pub fn conn(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.state.db.lock().expect("db")
    }

    pub fn the_target(&self) -> crate::db::SyncTarget {
        crate::db::get_targets(&self.conn(), Some(&[self.target]))
            .expect("targets")
            .remove(0)
    }

    pub async fn join(&self, choice: JoinChoice) {
        let target = self.the_target();
        let out = crate::sync::join_library(&self.state.http, &target, &self.state.db, choice)
            .await
            .expect("join");
        assert_eq!(out.error, None);
    }

    pub fn at(&self, path: &str) -> PathBuf {
        rel(path).iter().fold(self.root.clone(), |p, s| p.join(s))
    }

    /// Puts `bytes` at `path` in the library folder.
    pub fn put(&self, path: &str, bytes: &[u8]) {
        let file = self.at(path);
        std::fs::create_dir_all(file.parent().expect("folder")).expect("folder");
        std::fs::write(file, bytes).expect("write");
    }

    pub fn rename(&self, from: &str, to: &str) {
        let to = self.at(to);
        std::fs::create_dir_all(to.parent().expect("folder")).expect("folder");
        std::fs::rename(self.at(from), to).expect("rename");
    }

    pub fn tag(&self, path: &str, edits: &[(&str, &str)]) {
        let edits = edits
            .iter()
            .map(|(f, v)| ((*f).to_owned(), (*v).to_owned()))
            .collect();
        let report = crate::tags::write(&self.root, &[self.at(path)], &edits).expect("tags");
        assert_eq!(
            report.fixed,
            1,
            "{:?}",
            report.failed.first().map(|f| &f.error)
        );
    }

    pub fn title(&self, path: &str) -> Option<String> {
        crate::tags::file_fields(&self.at(path))?.remove("title")
    }

    /// The library as it is once nothing has been written to it for a while, scanned.
    pub async fn scan(&self) {
        for path in files_below(&self.root).keys() {
            let file = self.at(path);
            let modified = file
                .metadata()
                .and_then(|m| m.modified())
                .expect("modified");
            if modified.elapsed().is_ok_and(|age| age < SETTLED) {
                set_age(&file, 40);
            }
        }
        let depth = crate::ScanDepth::Changed;
        crate::scan_and_store(&self.state, self.root.clone(), depth)
            .await
            .expect("scan");
        *self.state.library_changed.lock().expect("changed") = None;
    }

    pub async fn sync_data(&self) -> Option<String> {
        let outcome = crate::exchange_library_data(&self.state, &self.the_target()).await;
        crate::SONG_TAGS_TO_COMPARE.store(true, Ordering::SeqCst);
        outcome.error
    }

    /// What `libsync_worker` does: the files' tags into the log, the log both ways, what it says
    /// into the files, and the songs other devices added.
    pub async fn library_worker(&self) {
        crate::SONG_TAGS_TO_COMPARE.store(true, Ordering::SeqCst);
        crate::keep_song_tags(&self.state).await.expect("tags");
        assert_eq!(self.sync_data().await, None);
        crate::keep_song_tags(&self.state).await.expect("tags");
        crate::fetch_added_songs(&self.told, &self.state, &self.the_target())
            .await
            .expect("fetch");
    }

    /// What `scan_worker` does when the destination is due: reads it.
    pub async fn read(&self, depth: ReadDepth) {
        {
            let mut scans = self.state.scans.lock().expect("scans");
            scans.enqueue(&[self.target], false, depth);
            scans.start_next();
        }
        let read = crate::scan_target(&self.told, &self.state, self.target, depth).await;
        assert!(read.is_ok());
        crate::keep_read(&self.state, self.target, read);
    }

    /// What `scan_worker` does after a read. Returns whether the library's data was synced, which
    /// it is only when there is something to carry out, and whether a file changed.
    pub async fn pass(&mut self) -> (bool, bool) {
        let mut runs = std::mem::take(&mut self.runs);
        let went = self.pass_with(&mut runs).await;
        self.runs = runs;
        went
    }

    /// [`Self::pass`], with something else going on in the app meanwhile.
    async fn pass_with(&self, runs: &mut Runs) -> (bool, bool) {
        let data = std::cell::Cell::new(false);
        let target = self.the_target();
        let (state, data_synced) = (&self.state, &data);
        let library_first = async || {
            data_synced.set(true);
            let outcome = crate::exchange_library_data(state, &target).await;
            crate::SONG_TAGS_TO_COMPARE.store(true, Ordering::SeqCst);
            LibraryFirst::after(&outcome)
        };
        let changed = pass(&self.told, state, runs, self.target, library_first)
            .await
            .expect("pass");
        (data.get(), changed)
    }

    /// One turn of every worker.
    pub async fn turn(&mut self) {
        self.scan().await;
        self.library_worker().await;
        self.scan().await;
        self.read(ReadDepth::Full).await;
        self.pass().await;
    }

    /// [`turn`](Self::turn), once every file it tried before has rested.
    pub async fn turn_after_a_rest(&mut self) {
        self.runs = Runs::default();
        self.turn().await;
    }

    /// The files waiting for a person in the latest read, by path.
    pub fn needs(&self) -> BTreeMap<String, NeedsYou> {
        self.handlings()
            .into_iter()
            .filter_map(|(path, handling)| match handling {
                Handling::NeedsYou(why) => Some((path, why)),
                Handling::Automatic | Handling::LeftAlone => None,
            })
            .collect()
    }

    /// What becomes of every file of the latest read, by path.
    pub fn handlings(&self) -> Vec<(String, Handling)> {
        let conn = self.conn();
        let said = SharedSongs::load(&conn, self.target).expect("shared");
        let ignored = crate::libsync::settings::ignores(&conn)
            .expect("ignores")
            .remove(&self.target)
            .unwrap_or_default();
        let scans = self.state.scans.lock().expect("scans");
        let plan = &scans.latest(self.target).expect("read").plan;
        assert_eq!(plan.error, None);
        plan.actions
            .iter()
            .map(|a| a.rel.join("/"))
            .zip(said.handlings(plan, &ignored))
            .collect()
    }
}

fn state(conn: Connection, data_dir: &Path) -> AppState {
    AppState {
        db: Mutex::new(conn),
        data_dir: data_dir.to_path_buf(),
        http: reqwest::Client::new(),
        scan_http: reqwest::Client::new(),
        syncing: AtomicBool::new(false),
        fixing: AtomicBool::new(false),
        analyzing: AtomicBool::new(false),
        usb_exporting: AtomicBool::new(false),
        usb_libraries: crate::usb_library_cache::UsbLibraryCache::default(),
        cancel_analysis: AtomicBool::new(false),
        lookup: crate::lookup::Session::default(),
        scans: Mutex::new(ScanStore::default()),
        backups: crate::backup::worker::Worker::default(),
        restore: crate::backup::restore::Session::default(),
        scan_wake: tokio::sync::Notify::new(),
        analysis_wake: tokio::sync::Notify::new(),
        import_wake: tokio::sync::Notify::new(),
        destination_io: tokio::sync::Mutex::new(()),
        next_action_id: AtomicU32::new(0),
        songs_unread: AtomicBool::new(false),
        library_changed: Mutex::new(None),
        wf_misses: crate::libsync::waveforms::Misses::default(),
        wf_filling: AtomicBool::new(false),
        wf_again: AtomicBool::new(false),
        jellyfin_plans: Mutex::new(HashMap::new()),
        jellyfin_pushing: tokio::sync::Mutex::new(()),
        libsync_io: tokio::sync::Mutex::new(()),
        libsync_wake: tokio::sync::Notify::new(),
        libsync_asked: AtomicBool::new(false),
        libsync_focused: AtomicBool::new(false),
        libsync_last: Mutex::new(None),
    }
}

/// The songs the server was asked to write, without the shared library's own files.
fn song_writes(dav: &TestDav) -> Vec<String> {
    dav.writes()
        .into_iter()
        .filter(|r| r.method != Method::Mkcol && !r.joined().contains(".manplay"))
        .map(|r| format!("{:?} {}", r.method, r.path[SHARE.len()..].join("/")))
        .collect()
}

/// A server with an empty share.
pub fn server() -> TestDav {
    let dav = TestDav::start();
    std::fs::create_dir_all(dav.disk(&SHARE)).expect("share");
    dav
}

/// A device with `songs` that started a library on the server, and downloads what others add.
pub async fn first_device(n: i64, songs: &[(&str, u32)]) -> Device {
    let a = Device::new(n);
    for (path, seed) in songs {
        a.put(path, &wav(*seed));
        let title = path.rsplit('/').next().unwrap_or(path);
        a.tag(path, &[("title", title), ("artist", "First")]);
    }
    a.scan().await;
    a.join(JoinChoice::Start).await;
    NewSongs::Download.set(&a.conn()).expect("setting");
    a
}

/// A device with an empty library that joined the first one's, and downloads what others add.
pub async fn second_device(n: i64) -> Device {
    let b = Device::new(n);
    b.join(JoinChoice::Merge).await;
    NewSongs::Download.set(&b.conn()).expect("setting");
    b
}

/// Every file name and whether its bytes are the same on both devices and the server.
pub fn assert_identical(dav: &TestDav, devices: &[&Device]) {
    let server = files_below(&dav.disk(&SHARE));
    for device in devices {
        let here = files_below(&device.root);
        let names = |files: &BTreeMap<String, Vec<u8>>| files.keys().cloned().collect::<Vec<_>>();
        assert_eq!(names(&here), names(&server), "device {}", device.target);
        for (name, bytes) in &here {
            assert!(
                server.get(name) == Some(bytes),
                "device {}: {name}",
                device.target
            );
        }
    }
}

/// Lets both devices take turns until a whole round writes no song to the server and nothing is
/// left to carry out, and returns how many rounds that took. What was tried has rested by the
/// next round.
#[expect(clippy::panic, reason = "tests: panicking is the failure mode")]
pub async fn settle(dav: &TestDav, a: &mut Device, b: &mut Device) -> usize {
    for round in 0..8 {
        dav.reset_log();
        for device in [&mut *a, &mut *b] {
            device.turn_after_a_rest().await;
        }
        let left = [&*a, &*b]
            .iter()
            .flat_map(|device| device.handlings())
            .any(|(_, handling)| handling == Handling::Automatic);
        if song_writes(dav).is_empty() && !left {
            return round;
        }
    }
    panic!("the devices never settle: {:?}", song_writes(dav));
}

#[tokio::test]
async fn a_song_added_on_one_device_arrives_on_the_other_with_no_press() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let mut a = first_device(101, &[("One/1.wav", 1), ("One/2.wav", 2)]).await;
    let mut b = second_device(102).await;
    a.turn().await;
    b.turn().await;
    assert_identical(&dav, &[&a, &b]);

    // Runs are told apart by the second they started in.
    tokio::time::sleep(Duration::from_millis(1100)).await;
    let started = Instant::now();
    a.put("New/song.wav", &wav(9));
    a.tag("New/song.wav", &[("title", "Song"), ("artist", "New")]);
    a.turn().await;
    b.library_worker().await;
    let took = started.elapsed();
    assert!(b.at("New/song.wav").is_file());
    let title: String = b
        .conn()
        .query_row(
            "SELECT title FROM tracks WHERE path LIKE '%song.wav' AND missing_since IS NULL",
            [],
            |r| r.get(0),
        )
        .expect("the song is in the other library");
    assert_eq!(title, "Song");
    println!("added on one device, in the library of the other after {took:?} of work");

    // The history shows the run like any other, and the window is told when it is over.
    let runs: i64 = a
        .conn()
        .query_row("SELECT COUNT(*) FROM sync_runs", [], |r| r.get(0))
        .expect("runs");
    assert_eq!(runs, 2, "one entry a run");
    let told = a.told.0.lock().expect("told");
    let last = told
        .iter()
        .rev()
        .find(|(event, _)| event == "sync-progress")
        .expect("progress");
    assert_eq!((&last.1["done"], &last.1["total"]), (&1.into(), &1.into()));
    assert_eq!(last.1["automatic"], true);
}

#[tokio::test]
async fn a_device_that_streams_others_songs_still_sends_its_own() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let mut a = first_device(105, &[("One/1.wav", 1)]).await;
    let mut b = second_device(106).await;
    NewSongs::Stream.set(&b.conn()).expect("setting");
    b.put("Two/2.wav", &wav(2));
    settle(&dav, &mut a, &mut b).await;
    assert_identical(&dav, &[&a]);
    assert_eq!(
        files_below(&b.root).into_keys().collect::<Vec<_>>(),
        ["Two/2.wav"]
    );
    let streamed: Vec<String> = b
        .conn()
        .prepare("SELECT title FROM tracks WHERE file_state <> 'here'")
        .expect("query")
        .query_map([], |r| r.get(0))
        .expect("rows")
        .collect::<Result<_, _>>()
        .expect("titles");
    assert_eq!(
        streamed,
        ["1.wav"],
        "the other's song is listed and plays from there"
    );
    assert_eq!(b.needs(), BTreeMap::new());
}

#[tokio::test]
async fn two_devices_changing_songs_at_once_end_identical() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let songs: Vec<(String, u32)> = (1..=8).map(|n| (format!("Mix/{n}.wav"), n)).collect();
    let songs: Vec<(&str, u32)> = songs.iter().map(|(path, n)| (path.as_str(), *n)).collect();
    let mut a = first_device(111, &songs).await;
    let mut b = second_device(112).await;
    settle(&dav, &mut a, &mut b).await;
    assert_identical(&dav, &[&a, &b]);

    // Both change the library before either has heard of the other's changes.
    a.put("A/new.wav", &wav(21));
    a.tag("A/new.wav", &[("title", "From A")]);
    b.put("B/new.wav", &wav(22));
    b.tag("B/new.wav", &[("title", "From B")]);
    a.tag("Mix/1.wav", &[("title", "Retagged by A")]);
    b.tag("Mix/2.wav", &[("title", "Retagged by B")]);
    a.rename("Mix/3.wav", "A/3 moved.wav");
    b.rename("Mix/4.wav", "B/4 moved.wav");
    a.rename("Mix/5.wav", "A/5 moved and retagged.wav");
    a.tag("A/5 moved and retagged.wav", &[("genre", "House")]);
    // One song, another tag on each device; and one song, the same tag on both.
    a.tag("Mix/6.wav", &[("genre", "Techno")]);
    b.tag("Mix/6.wav", &[("year", "2001")]);
    a.tag("Mix/7.wav", &[("title", "A says")]);
    b.tag("Mix/7.wav", &[("title", "B says")]);
    tokio::join!(a.turn(), b.turn());
    let rounds = settle(&dav, &mut a, &mut b).await;
    println!("identical after {rounds} more rounds");
    assert_identical(&dav, &[&a, &b]);
    assert_eq!(a.needs(), BTreeMap::new());
    assert_eq!(b.needs(), BTreeMap::new());

    assert_eq!(a.title("Mix/2.wav").as_deref(), Some("Retagged by B"));
    assert_eq!(b.title("Mix/1.wav").as_deref(), Some("Retagged by A"));
    let six = crate::tags::file_fields(&a.at("Mix/6.wav")).expect("fields");
    assert_eq!(six.get("genre").map(String::as_str), Some("Techno"));
    assert_eq!(six.get("year").map(String::as_str), Some("2001"));
    assert!(b.at("A/5 moved and retagged.wav").is_file());
    assert_eq!(
        files_below(&a.root).len(),
        10,
        "nothing was lost or doubled"
    );
}

#[tokio::test]
async fn audio_edited_on_both_devices_waits_and_neither_copy_is_touched() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let mut a = first_device(121, &[("x/song.wav", 1), ("x/other.wav", 2)]).await;
    let mut b = second_device(122).await;
    settle(&dav, &mut a, &mut b).await;
    a.put("x/song.wav", &wav(31));
    b.put("x/song.wav", &wav(32));
    for _ in 0..3 {
        a.turn().await;
        b.turn().await;
    }
    // The first to sync changed the only copy there; the other device's edit waits.
    assert_eq!(a.needs(), BTreeMap::new());
    assert_eq!(
        b.needs(),
        BTreeMap::from([("x/song.wav".to_owned(), NeedsYou::ChangedOnBoth)])
    );
    let audio = |path: &Path| crate::audioprint::audio_print_path(path);
    let there = dav.disk(&SHARE).join("x/song.wav");
    let fresh = a.dir.join("fresh.wav");
    std::fs::write(&fresh, wav(31)).expect("write");
    assert_eq!(audio(&a.at("x/song.wav")), audio(&fresh));
    assert_eq!(audio(&there), audio(&fresh));
    std::fs::write(&fresh, wav(32)).expect("write");
    assert_eq!(audio(&b.at("x/song.wav")), audio(&fresh));
}

#[tokio::test]
async fn a_run_cut_off_anywhere_is_finished_by_the_next_one() {
    let _live = LIVE.lock().await;
    let songs = [
        ("k/1.wav", 1),
        ("k/2.wav", 2),
        ("k/3.wav", 3),
        ("k/4.wav", 4),
    ];
    for (n, stop_after) in [1, 4, 9, 14, 20, 27, 35, 44].into_iter().enumerate() {
        let dav = server();
        let _here = dav.serve_here();
        let mut a = first_device(130 + i64::try_from(n).expect("n"), &songs).await;
        a.scan().await;
        a.read(ReadDepth::Full).await;
        assert_eq!(a.sync_data().await, None);
        dav.stop_after(stop_after);
        a.pass().await;
        dav.clear_faults();
        // What is there is whole: a song that was being sent is only a part file.
        for (name, bytes) in files_below(&dav.disk(&SHARE)) {
            #[expect(
                clippy::case_sensitive_file_extension_comparisons,
                reason = "the app writes this ending itself, always in lower case"
            )]
            let part_file = name.ends_with(".part");
            if !part_file {
                assert!(
                    std::fs::read(a.at(&name)).expect("read") == bytes,
                    "cut off after {stop_after}: {name}"
                );
            }
        }
        // The app was closed: the next start remembers nothing of the run.
        a.runs = Runs::default();
        a.turn().await;
        a.turn().await;
        assert_identical(&dav, &[&a]);
    }
}

#[tokio::test]
async fn pausing_stops_the_songs_until_someone_asks() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let mut a = first_device(141, &[("p/1.wav", 1), ("p/2.wav", 2)]).await;
    crate::libsync::auto::set_enabled(&a.conn(), false).expect("pause");
    a.scan().await;
    a.read(ReadDepth::Full).await;
    dav.reset_log();
    assert_eq!(a.pass().await, (false, false));
    assert_eq!(dav.count(), 0);

    ask();
    assert_eq!(a.pass().await, (true, true), "Sync now sends them once");
    assert_identical(&dav, &[&a]);

    a.put("p/3.wav", &wav(3));
    a.scan().await;
    a.read(ReadDepth::Full).await;
    assert_eq!(a.pass().await, (false, false), "still paused");
    crate::libsync::auto::set_enabled(&a.conn(), true).expect("resume");
    assert_eq!(a.pass().await, (true, true));
    assert_identical(&dav, &[&a]);
}

#[tokio::test]
async fn pausing_during_a_run_ends_it_after_the_song_it_is_on() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let songs = [("p/1.wav", 1), ("p/2.wav", 2), ("p/3.wav", 3)];
    let mut a = first_device(142, &songs).await;
    a.scan().await;
    a.read(ReadDepth::Full).await;
    let db = a.dir.join("library.db");
    dav.fail_when(move |_, method, path| {
        if method == Method::Put && path.last().is_some_and(|n| n == "1.wav.part") {
            let conn = Connection::open(&db).expect("db");
            crate::libsync::auto::set_enabled(&conn, false).expect("pause");
        }
        None
    });
    assert_eq!(a.pass().await, (true, true));
    let there: Vec<String> = files_below(&dav.disk(&SHARE)).into_keys().collect();
    assert_eq!(there, ["p/1.wav"]);
}

/// The songs of `share` there are on the server, whole.
fn songs_in(dav: &TestDav, share: &[&str]) -> usize {
    files_below(&dav.disk(share))
        .keys()
        .filter(|name| !name.ends_with(crate::sync::PART_SUFFIX))
        .count()
}

/// A first Backup can take hours: songs reach the other devices meanwhile, and the Backup still
/// gets to its end.
#[tokio::test]
async fn songs_and_a_long_backup_take_turns() {
    const BACKUP: [&str; 3] = ["tn", "box", "Copy"];
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    std::fs::create_dir_all(dav.disk(&BACKUP)).expect("folder");
    let songs: Vec<(String, u32)> = (1..=6).map(|n| (format!("Mix/{n}.wav"), n)).collect();
    let songs: Vec<(&str, u32)> = songs.iter().map(|(path, n)| (path.as_str(), *n)).collect();
    let mut a = first_device(221, &songs).await;
    a.state.backups = crate::backup::worker::Worker::taking_turns_of(Duration::ZERO);
    let backup: TargetId = 2_210;
    a.conn()
        .execute(
            "INSERT INTO sync_targets (id, tailnet, machine, path, role)
             VALUES (?1, 'tn', 'box', '[\"Copy\"]', 'backup')",
            [backup],
        )
        .expect("backup");
    a.scan().await;
    a.read(ReadDepth::Full).await;
    // The Backup's first song goes up until the Remote Library's songs wait for it.
    let copying = std::sync::Arc::new(AtomicBool::new(false));
    let copied = std::sync::Arc::new(AtomicBool::new(false));
    let (began, may_end) = (copying.clone(), copied.clone());
    dav.fail_when(move |_, method, path| {
        if method == Method::Put && path.last().is_some_and(|name| name.ends_with(".wav.part")) {
            began.store(true, Ordering::SeqCst);
            while !may_end.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(5));
            }
        }
        None
    });

    let backs_up = async {
        crate::backup::worker::run_one(&a.told, &a.state, backup).await;
        // It gave way, and goes on as soon as it can.
        while a.state.backups.is_running(backup) {
            crate::backup::worker::run_one(&a.told, &a.state, backup).await;
        }
    };
    let goes_up = async {
        while !a.state.backups.songs_are_waiting() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        copied.store(true, Ordering::SeqCst);
    };
    let syncs = async {
        while !copying.load(Ordering::SeqCst) {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        a.pass_with(&mut Runs::default()).await;
        let backed_up = songs_in(&dav, &BACKUP);
        assert_eq!(songs_in(&dav, &SHARE), 6, "every song is on its way");
        // The read that follows a pass.
        a.read(ReadDepth::Full).await;
        backed_up
    };
    let ((), (), backed_up) = tokio::join!(backs_up, goes_up, syncs);
    assert!(
        backed_up < 6,
        "the songs waited for the whole Backup ({backed_up} songs)"
    );
    assert_eq!(songs_in(&dav, &BACKUP), 6, "the Backup went on to its end");
}

/// What a pass carries out is what the library and the destination are once it may write, however
/// long it waited for that.
#[tokio::test]
async fn a_pass_goes_by_the_library_as_it_is_after_the_wait() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let a = first_device(223, &[("w/1.wav", 1), ("w/2.wav", 2)]).await;
    a.scan().await;
    a.read(ReadDepth::Full).await;
    let taken = a.state.destination_io.lock().await;
    let meanwhile = async {
        while !a.state.backups.songs_are_waiting() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        a.tag("w/1.wav", &[("title", "Edited while it waited")]);
        a.put("w/3.wav", &wav(3));
        a.scan().await;
        dav.reset_log();
        drop(taken);
    };
    let mut runs = Runs::default();
    let (went, ()) = tokio::join!(a.pass_with(&mut runs), meanwhile);
    assert_eq!(went, (true, true));
    assert_eq!(songs_in(&dav, &SHARE), 1, "{:?}", song_writes(&dav));
    let failed: i64 = a
        .conn()
        .query_row("SELECT COALESCE(SUM(failed), 0) FROM sync_runs", [], |r| {
            r.get(0)
        })
        .expect("runs");
    assert_eq!(failed, 0, "a song that changed is not tried as it was");
}

/// What a library from a newer dubpl8 is like is not known here, so nothing is written into it:
/// not by a sync the user starts either, nor by any button that changes the Remote Library.
#[tokio::test]
#[allow(clippy::too_many_lines)] // one library, and every way to write into it
async fn a_library_set_up_by_a_newer_manplay_gets_nothing_written() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let mut a = first_device(231, &[("n/1.wav", 1), ("n/2.wav", 2)]).await;
    a.turn().await;
    a.put("n/3.wav", &wav(3));
    a.scan().await;
    a.read(ReadDepth::Full).await;
    let fp = crate::audioprint::audio_print_path(&a.at("n/1.wav")).expect("audio");
    // A waveform to send, and a cover someone asks for that is there by now.
    a.conn()
        .execute(
            "INSERT INTO analysis (audio_fp, version, analyzed_at, waveform)
             VALUES (?1, 1, 1, zeroblob(100))
             ON CONFLICT (audio_fp) DO UPDATE SET waveform = excluded.waveform, wf_pushed = 0",
            [&fp],
        )
        .expect("waveform");
    let picture = crate::tags::tests::picture(10);
    let name = crate::tags::CoverBackupName::of_image(&picture).expect("name");
    let cover = a.dir.join("cover.png");
    std::fs::write(&cover, &picture).expect("cover");
    for dir in ["covers", "covers-wanted"] {
        let dir = dav.disk(&SHARE).join(".manplay").join(dir);
        std::fs::create_dir_all(&dir).expect("folder");
        std::fs::write(dir.join(name.as_str()), &picture).expect("cover");
    }
    // Set up by a version whose library.json is not even shaped like this one's.
    std::fs::write(
        dav.disk(&SHARE).join(".manplay/library.json"),
        br#"{ "format": 4, "name": "Ours", "createdAt": "2027-01-01" }"#,
    )
    .expect("library.json");
    dav.reset_log();

    let (state, target) = (&a.state, a.the_target());
    let plan = state
        .scans
        .lock()
        .expect("scans")
        .latest_plan(a.target, crate::unix_now())
        .cloned()
        .expect("plan");
    let selected: HashSet<u32> = plan.plan.actions.iter().map(|action| action.id).collect();
    assert_eq!(selected.len(), 1, "a new song to send");
    let confirmed = crate::Confirmed {
        selected: &selected,
        resolutions: &HashMap::new(),
    };
    let plans = std::slice::from_ref(&plan);
    let batch = crate::unix_now();
    let synced = crate::apply_plans(&a.told, state, plans, &confirmed, Run::Person, batch)
        .await
        .expect("applied");
    let said = |e: Option<crate::error::Error>| e.map(|e| e.to_string());
    let song = crate::sync::transfer::Item {
        rel: rel("n/1.wav"),
        is_dir: false,
    };
    let new_song = [(a.at("n/3.wav"), rel("n/3.wav"))];
    let place = crate::libsync::files::RelPath::below(&a.root, &a.at("n/cover.png"));
    let answers = [
        ("Sync", synced[0].failed.first().cloned()),
        (
            "files dragged there",
            said(
                crate::upload_to(&a.told, state, &target, &new_song)
                    .await
                    .err(),
            ),
        ),
        (
            "files moved there",
            said(
                crate::move_on(state, &target, &[song], &rel("other"))
                    .await
                    .err(),
            ),
        ),
        (
            "Restore for everyone",
            said(crate::sync::trash::restore(state, &[fp]).await.err()),
        ),
        (
            "cover pictures",
            said(
                crate::sync::transfer_covers(&state.http, &target, &state.db, &a.root, &a.dir)
                    .await
                    .err(),
            ),
        ),
        (
            "waveforms",
            said(
                crate::sync::transfer_waveforms(
                    &state.http,
                    &target,
                    &state.db,
                    &state.wf_misses,
                    crate::libsync::waveforms::Wanted::All,
                    |_| {},
                )
                .await
                .err(),
            ),
        ),
        (
            "a folder's cover",
            said(
                crate::put_folder_cover(state, &target, &place.expect("place"), &cover)
                    .await
                    .err(),
            ),
        ),
    ];
    for (what, answer) in answers {
        assert_eq!(
            answer.as_deref(),
            Some(
                "The shared library “Ours” was set up by a newer version of dubpl8. Update \
                 dubpl8 to use it."
            ),
            "{what}"
        );
    }
    let written: Vec<String> = dav
        .writes()
        .into_iter()
        .filter(|r| r.method != Method::Mkcol && !r.joined().contains("sync.lock"))
        .map(|r| format!("{:?} {}", r.method, r.joined()))
        .collect();
    assert_eq!(written, Vec::<String>::new());
    assert!(
        !dav.disk(&SHARE).join(".manplay/sync.lock").exists(),
        "the lock is given back"
    );
}

/// Has the server take in the first upload of a song and never answer, until told or for longer
/// than any of these tests runs. Returns whether that upload began, and what ends it.
fn hang_on_the_first_song(dav: &TestDav) -> [std::sync::Arc<AtomicBool>; 2] {
    let flags = [(); 2].map(|()| std::sync::Arc::new(AtomicBool::new(false)));
    let [began, over] = flags.clone();
    dav.fail_when(move |_, method, path| {
        if method == Method::Put && path.last().is_some_and(|name| name.ends_with(".wav.part")) {
            began.store(true, Ordering::SeqCst);
            let asked = Instant::now();
            while !over.load(Ordering::SeqCst) && asked.elapsed() < Duration::from_secs(30) {
                std::thread::sleep(Duration::from_millis(5));
            }
        }
        None
    });
    flags
}

async fn until(flag: &AtomicBool) {
    while !flag.load(Ordering::SeqCst) {
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
}

fn locks_are_free(device: &Device, dav: &TestDav) -> bool {
    device.state.destination_io.try_lock().is_ok()
        && device.state.libsync_io.try_lock().is_ok()
        && !dav.disk(&SHARE).join(".manplay/sync.lock").exists()
}

/// A sync the user starts does not wait for a song that goes up on its own, least of all to a
/// destination that stopped answering.
#[tokio::test]
async fn a_sync_someone_starts_cuts_an_upload_short() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let mut a = first_device(241, &[("h/1.wav", 1)]).await;
    a.scan().await;
    a.read(ReadDepth::Full).await;
    let [began, over] = hang_on_the_first_song(&dav);
    let someone = async {
        until(&began).await;
        a.state.syncing.store(true, Ordering::SeqCst);
    };
    let mut runs = Runs::default();
    let both = async { tokio::join!(a.pass_with(&mut runs), someone) };
    let (went, ()) = tokio::time::timeout(Duration::from_secs(15), both)
        .await
        .expect("the pass ends without the upload");
    assert_eq!(went, (true, false));
    assert!(locks_are_free(&a, &dav));
    let failed: i64 = a
        .conn()
        .query_row("SELECT COALESCE(SUM(failed), 0) FROM sync_runs", [], |r| {
            r.get(0)
        })
        .expect("runs");
    assert_eq!(failed, 0, "a song that waits is no failure");

    // It goes right after that sync, without resting first.
    over.store(true, Ordering::SeqCst);
    dav.clear_faults();
    a.state.syncing.store(false, Ordering::SeqCst);
    assert_eq!(a.pass().await, (true, true));
    assert_eq!(songs_in(&dav, &SHARE), 1);
}

/// A destination that stops taking a file is given up after a while, whoever sends it, and the
/// songs after it are not tried one by one: each would take as long.
#[tokio::test]
async fn an_upload_that_hangs_ends_the_run_and_frees_the_destination() {
    const STALLED: &str = "the destination stopped taking the file";
    let _live = LIVE.lock().await;
    for (n, who) in ["the app", "Sync", "files dragged there"]
        .into_iter()
        .enumerate()
    {
        let dav = server();
        let _here = dav.serve_here();
        let id = 243 + i64::try_from(n).expect("n");
        let a = first_device(id, &[("h/1.wav", 1), ("h/2.wav", 2)]).await;
        a.scan().await;
        a.read(ReadDepth::Full).await;
        let [began, over] = hang_on_the_first_song(&dav);
        // From here on the clock jumps to whatever is waited for.
        let time_flies = async {
            until(&began).await;
            tokio::time::pause();
        };
        let mut runs = Runs::default();
        let sends = async {
            match who {
                "the app" => {
                    a.pass_with(&mut runs).await;
                    a.conn()
                        .query_row("SELECT first_error FROM sync_runs", [], |r| r.get(0))
                        .expect("run")
                }
                "Sync" => {
                    let plan = {
                        let scans = a.state.scans.lock().expect("scans");
                        let plan = scans.latest_plan(a.target, crate::unix_now());
                        plan.cloned().expect("plan")
                    };
                    let confirmed = crate::Confirmed {
                        selected: &plan.plan.actions.iter().map(|action| action.id).collect(),
                        resolutions: &HashMap::new(),
                    };
                    let plans = std::slice::from_ref(&plan);
                    let (run, batch) = (Run::Person, crate::unix_now());
                    crate::apply_plans(&a.told, &a.state, plans, &confirmed, run, batch)
                        .await
                        .expect("applied")[0]
                        .failed
                        .first()
                        .cloned()
                }
                _ => {
                    let files = ["h/1.wav", "h/2.wav"].map(|path| (a.at(path), rel(path)));
                    crate::upload_to(&a.told, &a.state, &a.the_target(), &files)
                        .await
                        .expect("uploaded")
                        .failed
                        .first()
                        .cloned()
                }
            }
        };
        let (error, ()): (Option<String>, ()) = tokio::join!(sends, time_flies);
        tokio::time::resume();
        let error = error.expect("it failed");
        assert!(error.contains(STALLED), "{who}: {error}");
        assert!(locks_are_free(&a, &dav), "{who}");
        over.store(true, Ordering::SeqCst);
        let sent = song_writes(&dav)
            .into_iter()
            .filter(|write| write.starts_with("Put"));
        assert!(sent.count() <= 1, "{who}: {:?}", song_writes(&dav));
    }
}

#[tokio::test]
async fn a_file_that_changes_during_the_run_is_left_alone() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let mut a = first_device(151, &[("c/1.wav", 1), ("c/2.wav", 2), ("c/3.wav", 3)]).await;
    a.scan().await;
    a.read(ReadDepth::Full).await;
    // One changes after the read, another while it is being sent.
    a.tag("c/1.wav", &[("title", "Edited after the read")]);
    let being_sent = a.at("c/2.wav");
    dav.fail_when(move |_, method, path| {
        if method == Method::Put && path.last().is_some_and(|n| n == "2.wav.part") {
            let mut bytes = std::fs::read(&being_sent).expect("read");
            bytes.extend_from_slice(b"more");
            std::fs::write(&being_sent, bytes).expect("write");
        }
        None
    });
    a.pass().await;
    let there: Vec<String> = files_below(&dav.disk(&SHARE)).into_keys().collect();
    assert_eq!(
        there,
        ["c/3.wav"],
        "no half of a file is there, not even as a part"
    );
    dav.clear_faults();
    // Both go with a later run, as they are then.
    a.runs = Runs::default();
    a.turn().await;
    assert_identical(&dav, &[&a]);
}

#[tokio::test]
async fn a_song_the_server_refuses_rests_and_a_run_with_nothing_to_do_asks_for_nothing() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let mut a = first_device(161, &[("r/bad.wav", 1), ("r/good.wav", 2)]).await;
    a.scan().await;
    dav.fail_requests(Method::Put, "bad.wav", 507);
    a.read(ReadDepth::Full).await;
    assert_eq!(a.pass().await, (true, true));
    let there: Vec<String> = files_below(&dav.disk(&SHARE)).into_keys().collect();
    assert_eq!(there, ["r/good.wav"]);
    // The read that follows a run plans the song again: it rests, and nothing else is asked.
    a.read(ReadDepth::Full).await;
    dav.reset_log();
    assert_eq!(a.pass().await, (false, false));
    assert_eq!(dav.count(), 0);
    let wait = a.runs.look_again().expect("it is looked at again");
    assert!(wait <= Instant::now() + Duration::from_secs(60));

    dav.clear_faults();
    a.runs = Runs::default();
    a.read(ReadDepth::Full).await;
    assert_eq!(a.pass().await, (true, true));
    a.read(ReadDepth::Full).await;
    dav.reset_log();
    assert_eq!(
        a.pass().await,
        (false, false),
        "a run that left nothing starts no other"
    );
    assert_eq!(dav.count(), 0);
}

#[tokio::test]
async fn a_song_nobody_has_is_offered_and_not_fetched() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let mut a = first_device(171, &[("s/1.wav", 1)]).await;
    a.turn().await;
    let stray = dav.disk(&SHARE).join("stray");
    std::fs::create_dir_all(&stray).expect("folder");
    std::fs::write(stray.join("found.wav"), wav(40)).expect("write");
    a.turn().await;
    a.turn().await;
    assert!(!a.at("stray/found.wav").exists());
    assert_eq!(
        a.needs(),
        BTreeMap::from([("stray/found.wav".to_owned(), NeedsYou::BringIn)])
    );
    let rule = IgnoreRule {
        rel: RemotePath::try_from(rel("stray")).expect("path"),
        scope: IgnoreScope::Folder,
    };
    {
        let mut conn = a.conn();
        let now = crate::unix_now();
        crate::libsync::settings::ignore(&mut conn, a.target, &[rule], true, now).expect("ignore");
    }
    assert_eq!(a.needs(), BTreeMap::new());
}

#[tokio::test]
async fn a_song_that_waits_to_be_removed_is_not_sent_back() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let mut a = first_device(181, &[("d/1.wav", 1), ("d/2.wav", 2)]).await;
    let mut b = second_device(182).await;
    settle(&dav, &mut a, &mut b).await;
    // Missing for so long that the library took it out, and deleted on the server by hand.
    std::fs::remove_file(a.at("d/1.wav")).expect("remove");
    a.scan().await;
    a.conn()
        .execute(
            "UPDATE tracks SET missing_since = 5 WHERE missing_since IS NOT NULL",
            [],
        )
        .expect("a week later");
    a.turn().await;
    b.turn().await;
    assert!(
        dav.disk(&SHARE).join("d/1.wav").is_file(),
        "no run of the app's deletes it"
    );
    std::fs::remove_file(dav.disk(&SHARE).join("d/1.wav")).expect("remove");
    b.turn().await;
    assert!(
        !dav.disk(&SHARE).join("d/1.wav").exists(),
        "it is not sent back"
    );
    assert!(
        b.at("d/1.wav").is_file(),
        "and stays here until someone decides"
    );
    assert_eq!(b.needs(), BTreeMap::new(), "which the removal asks about");
}

#[tokio::test]
async fn a_song_two_devices_keep_in_two_places_does_not_go_back_and_forth() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let mut a = first_device(191, &[("m/1.wav", 1), ("m/2.wav", 2)]).await;
    let mut b = second_device(192).await;
    settle(&dav, &mut a, &mut b).await;
    // Where the first device moves the song, the second has another file.
    b.put("m/taken.wav", b"not a song");
    a.rename("m/1.wav", "m/taken.wav");
    let rounds = settle(&dav, &mut a, &mut b).await;
    assert!(rounds <= 2, "{rounds}");
    assert!(b.at("m/1.wav").is_file());
    assert!(dav.disk(&SHARE).join("m/taken.wav").is_file());
    assert!(!dav.disk(&SHARE).join("m/1.wav").exists());
    assert!(b.needs().contains_key("m/1.wav"), "{:?}", b.needs());
}

#[tokio::test]
async fn an_emptied_destination_is_not_filled_again() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let mut a = first_device(201, &[("e/1.wav", 1)]).await;
    a.turn().await;
    a.read(ReadDepth::Full).await;
    a.pass().await;
    // Another disk is mounted where the library was.
    std::fs::remove_dir_all(dav.disk(&SHARE)).expect("remove");
    std::fs::create_dir_all(dav.disk(&SHARE)).expect("share");
    a.read(ReadDepth::Full).await;
    assert_eq!(a.pass().await, (false, false));
    assert_eq!(files_below(&dav.disk(&SHARE)), BTreeMap::new());
    assert_eq!(
        a.needs(),
        BTreeMap::from([("e/1.wav".to_owned(), NeedsYou::Emptied)])
    );
}

#[tokio::test]
async fn a_run_gives_way_to_a_sync_someone_started() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let mut a = first_device(211, &[("g/1.wav", 1), ("g/2.wav", 2)]).await;
    a.scan().await;
    a.read(ReadDepth::Full).await;
    a.state.syncing.store(true, Ordering::SeqCst);
    assert_eq!(a.pass().await, (true, false));
    assert_eq!(files_below(&dav.disk(&SHARE)), BTreeMap::new());
    a.state.syncing.store(false, Ordering::SeqCst);
    assert_eq!(a.pass().await, (true, true));
    // The review on screen keeps what the run did not do.
    let scans = a.state.scans.lock().expect("scans");
    let left = scans.latest(a.target).map(|s| s.plan.actions.len());
    assert_eq!(left, Some(0));
}

/// What another device wrote last, as it arrives here: the removal of the song, and something
/// that keeps part of the log from being taken in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Arrives {
    Nothing,
    TheRemoval,
    /// With more deletions than go without a person's word.
    WithManyDeletions,
    /// From a device whose clock is a day ahead.
    FromTheFuture,
    /// In a line that cannot be read.
    Garbled,
}

impl Arrives {
    /// The chunk of a third device, as it is on the server.
    fn chunk(self, removed_fp: &str, tags: &[String]) -> Vec<u8> {
        use crate::libsync::{clock, ops, remote};
        const DEVICE: &str = "cccccccc";
        let now = clock::now_ms();
        let op = |at: i64, n: usize, e: &str, id: &str, f: &str, val: bool| ops::Op {
            v: ops::FORMAT,
            clock: clock::format(at, u32::try_from(n).expect("count"), DEVICE),
            dev: DEVICE.to_owned(),
            e: e.to_owned(),
            id: id.to_owned(),
            f: f.to_owned(),
            val: serde_json::json!(val),
        };
        let removal = |at: i64| {
            [
                op(at, 100, "file", removed_fp, "present", false),
                op(at, 101, "file", removed_fp, "removed", true),
            ]
        };
        match self {
            Self::Nothing => remote::encode(&[]),
            Self::TheRemoval => remote::encode(&removal(now)),
            Self::FromTheFuture => remote::encode(&removal(now + 24 * 60 * 60 * 1000)),
            Self::WithManyDeletions => {
                let deletions = tags.iter().enumerate();
                let deletions =
                    deletions.map(|(n, uid)| op(now, n, "tag", uid, ops::F_DELETE, true));
                remote::encode(&deletions.chain(removal(now)).collect::<Vec<_>>())
            }
            Self::Garbled => {
                use std::io::Write;
                let gz = flate2::Compression::default();
                let mut gz = flate2::write::GzEncoder::new(Vec::new(), gz);
                gz.write_all(b"{\"v\":1,\"clock\"").expect("write");
                Ok(gz.finish().expect("gzip"))
            }
        }
        .expect("chunk")
    }
}

/// Its file is gone from the server because another device removed the song. Only the log says so,
/// and no file goes there on a word that is not whole.
#[tokio::test]
async fn no_song_goes_out_while_part_of_the_log_is_kept_back() {
    let _live = LIVE.lock().await;
    let cases = [
        (Arrives::Nothing, true),
        (Arrives::TheRemoval, false),
        (Arrives::WithManyDeletions, false),
        (Arrives::FromTheFuture, false),
        (Arrives::Garbled, false),
    ];
    for (n, (arrives, goes_back)) in (221..).zip(cases) {
        let dav = server();
        let _here = dav.serve_here();
        let mut b = first_device(n, &[("h/1.wav", 1), ("h/2.wav", 2)]).await;
        let tags: Vec<String> = {
            let mut conn = b.conn();
            for tag in 0..=crate::libsync::brake::LIMIT {
                crate::db::create_tag(&mut conn, &format!("T{tag}"), Some("shared")).expect("tag");
            }
            let mut stmt = conn
                .prepare("SELECT uid FROM tags WHERE name LIKE 'T%'")
                .expect("query");
            let uids = stmt.query_map([], |r| r.get(0)).expect("tags");
            uids.collect::<Result<_, _>>().expect("uids")
        };
        b.turn().await;
        let there = dav.disk(&SHARE).join("h/1.wav");
        assert!(there.is_file(), "{arrives:?}");

        let removed = crate::audioprint::audio_print_path(&b.at("h/1.wav")).expect("audio");
        std::fs::remove_file(&there).expect("to the trash");
        let log = dav.disk(&SHARE).join(".manplay/log/cccccccc");
        std::fs::create_dir_all(&log).expect("log");
        let chunk = log.join(crate::libsync::remote::chunk_name(1));
        std::fs::write(chunk, arrives.chunk(&removed, &tags)).expect("chunk");

        b.runs = Runs::default();
        b.read(ReadDepth::Full).await;
        let planned = b.handlings();
        assert_eq!(
            planned,
            [("h/1.wav".to_owned(), Handling::Automatic)],
            "{arrives:?}: what it looks like before the log is read"
        );
        assert_eq!(b.pass().await, (true, goes_back), "{arrives:?}");
        assert_eq!(there.is_file(), goes_back, "{arrives:?}");
    }
}

#[test]
fn files_follow_only_a_sync_that_left_nothing_out() {
    let dir = std::env::temp_dir().join(format!("manplay-auto-first-{}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("folder");
    let conn = crate::db::open(&dir.join("library.db")).expect("db");
    let place = crate::db::NewTarget {
        tailnet: "tn".to_owned(),
        machine: "box".to_owned(),
        path: vec!["Shared".to_owned()],
    };
    let id = crate::db::add_target(&conn, &place).expect("add");
    let target = crate::db::get_targets(&conn, Some(&[id]))
        .expect("read")
        .remove(0);
    let synced = || LibraryOutcome {
        error: None,
        ..LibraryOutcome::failed(&target, String::new())
    };
    let hold = crate::libsync::brake::Hold {
        count: 26,
        by: Vec::new(),
        names: Vec::new(),
        at: 0,
    };
    let cases = [
        (synced(), LibraryFirst::Synced, None),
        (
            LibraryOutcome::failed(&target, "offline".to_owned()),
            LibraryFirst::Failed,
            None,
        ),
        (
            LibraryOutcome {
                delete_hold: Some(hold),
                ..synced()
            },
            LibraryFirst::Incomplete,
            Some("26 deletions from another device are waiting"),
        ),
        (
            LibraryOutcome {
                held: 3,
                ..synced()
            },
            LibraryFirst::Incomplete,
            Some("3 edits held back"),
        ),
        (
            LibraryOutcome {
                unreadable: 2,
                ..synced()
            },
            LibraryFirst::Incomplete,
            Some("2 edits from other devices could not be read"),
        ),
    ];
    for (outcome, want, says) in cases {
        assert_eq!(LibraryFirst::after(&outcome), want, "{outcome:?}");
        let said = outcome.kept_back();
        assert_eq!(said.is_some(), says.is_some(), "{outcome:?}");
        assert!(
            said.unwrap_or_default()
                .starts_with(says.unwrap_or_default())
        );
    }
    let _ = std::fs::remove_dir_all(&dir);
}

/// Nothing is read from a destination or written to it before the user said what it is for, not
/// even when they did not choose because they left the library there.
#[tokio::test]
async fn nothing_happens_on_a_destination_nobody_chose_a_use_for() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let a = first_device(231, &[("i/1.wav", 1)]).await;
    a.scan().await;
    a.read(ReadDepth::Full).await;
    let (plans, selected) = {
        let mut scans = a.state.scans.lock().expect("scans");
        let plan = scans.latest(a.target).expect("read").plan_id.clone();
        let plans = scans.take(&[plan], crate::unix_now()).expect("plan");
        let ids: HashSet<u32> = plans[0].plan.actions.iter().map(|a| a.id).collect();
        (plans, ids)
    };
    assert_eq!(selected.len(), 1);
    a.conn()
        .execute("UPDATE sync_targets SET role = NULL", [])
        .expect("undecided");
    dav.reset_log();

    let review = crate::Confirmed {
        selected: &selected,
        resolutions: &HashMap::new(),
    };
    let now = crate::unix_now();
    let out = crate::apply_plans(&a.told, &a.state, &plans, &review, Run::Person, now)
        .await
        .expect("apply");
    let asks = "What is Shared for? Nothing is copied until you choose.";
    assert_eq!(out[0].failed, [asks]);
    let read = crate::scan_target(&a.told, &a.state, a.target, ReadDepth::Full).await;
    assert!(matches!(read, Ok(crate::DestinationRead::Gone)));
    let by_hand = crate::find_decided_target(&a.state, a.target);
    assert_eq!(by_hand.err().map(|e| e.to_string()).as_deref(), Some(asks));
    assert_eq!(dav.requests().len(), 0, "{:?}", dav.requests());
}

/// A library folder that a restore left half changed is not read: what is in it would go out to
/// every device as edits made here.
#[tokio::test]
async fn nothing_in_a_half_restored_library_folder_is_taken_for_an_edit() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let a = first_device(621, &[("h/1.wav", 1)]).await;
    crate::keep_song_tags(&a.state).await.expect("tags");
    let edits = || {
        let count = "SELECT COUNT(*) FROM oplog";
        a.conn()
            .query_row(count, [], |r| r.get::<_, i64>(0))
            .expect("log")
    };
    let before = edits();
    let placing = a.state.data_dir.join("restore").join("placing.json");
    std::fs::create_dir_all(placing.parent().expect("folder")).expect("folder");
    std::fs::write(&placing, r#"{"new_folders":[]}"#).expect("placing");
    assert!(
        a.state
            .restore
            .begin(crate::backup::restore::LibraryRestore {
                target_id: 1,
                copy: "2026-12-17T101500Z.db.gz".to_owned(),
                root: a.root.clone(),
            })
    );

    a.tag("h/1.wav", &[("title", "An older one, with a longer title")]);
    let look = async || {
        let depth = crate::ScanDepth::Changed;
        let read = crate::scan_and_store(&a.state, a.root.clone(), depth).await;
        crate::SONG_TAGS_TO_COMPARE.store(true, Ordering::SeqCst);
        crate::keep_song_tags(&a.state).await.expect("tags");
        read.is_ok()
    };
    assert!(!look().await, "not read");
    assert_eq!(edits(), before);

    // The same file once no restore is there: the edit it would have passed for.
    std::fs::remove_file(&placing).expect("placing");
    a.state.restore.end();
    assert!(look().await);
    assert!(edits() > before);
}
