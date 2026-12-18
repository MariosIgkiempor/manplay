//! Removals carried out for real: two or three devices (a database and a library folder of real
//! audio files each) against a `WebDAV` server on this computer, through the functions the app's
//! workers and commands call. The system Trash is a folder in the temp folder (`recycle.rs`).
#![allow(clippy::expect_used)] // tests: panicking is the failure mode

use std::collections::BTreeMap;
use std::path::PathBuf;

use rusqlite::params;

use super::*;
use crate::libsync::cues::{CueEdit, Pad, PadCue};
use crate::libsync::membership::JoinChoice;
use crate::libsync::removals::WhyKept;
use crate::libsync::state as log_state;
use crate::libsync::streamed::NewSongs;
use crate::recycle::in_tests as system_trash;
use crate::sync::auto_files::NeedsYou;
use crate::sync::auto_files::tests::{
    Device, LIVE, SHARE, assert_identical, files_below, first_device, rel, second_device, server,
    settle, wav,
};
use crate::sync_ignore::{IgnoreRule, IgnoreScope, RemotePath};
use crate::test_dav::{Method, ServerDate, TestDav};

const DAY_MS: i64 = 24 * 60 * 60 * 1000;

impl Device {
    /// Deletes songs in the app.
    async fn delete(&self, paths: &[&str]) {
        let files: Vec<PathBuf> = paths.iter().map(|path| self.at(path)).collect();
        crate::delete_songs(&self.state, files)
            .await
            .expect("delete");
    }

    fn fp(&self, path: &str) -> String {
        crate::audioprint::audio_print_path(&self.at(path)).expect("audio")
    }

    /// The removals that wait for someone, by path.
    fn questions(&self) -> BTreeMap<String, WhyKept> {
        removals::questions(&self.conn(), &self.root)
            .expect("questions")
            .into_iter()
            .map(|question| (question.song.path, question.why))
            .collect()
    }

    /// What the buttons of a removal do, as the commands do it.
    async fn let_through(&self, audio_fps: &[String]) -> usize {
        let allowed = removals::allow(&self.conn(), &self.root, audio_fps).expect("allow");
        carry_out_here(&self.state, Which::Answered(audio_fps)).await;
        allowed
    }

    fn keep(&self, audio_fps: &[String]) -> usize {
        files::keep(&self.conn(), &self.root, audio_fps).expect("keep")
    }

    async fn restore(&self, audio_fps: &[String]) -> Restored {
        restore(&self.state, audio_fps).await.expect("restore")
    }

    fn has(&self, path: &str) -> bool {
        self.at(path).is_file()
    }

    /// What the library lists, by file name.
    fn listed(&self) -> Vec<String> {
        let conn = self.conn();
        let mut stmt = conn
            .prepare("SELECT path FROM tracks WHERE missing_since IS NULL ORDER BY path")
            .expect("query");
        let rows = stmt.query_map([], |r| r.get::<_, String>(0)).expect("rows");
        rows.map(|path| {
            let path = path.expect("path").replace('\\', "/");
            path.rsplit('/').next().unwrap_or(&path).to_owned()
        })
        .collect()
    }

    /// How many songs the log says are removed.
    fn removed(&self) -> usize {
        files::logged_removals(&self.conn())
            .expect("removals")
            .len()
    }

    fn track_id(&self, audio_fp: &str) -> i64 {
        self.conn()
            .query_row(
                "SELECT id FROM tracks WHERE audio_fp = ?1",
                params![audio_fp],
                |r| r.get(0),
            )
            .expect("track")
    }

    /// The songs of a playlist that are listed, by its name.
    fn playlist(&self, name: &str) -> i64 {
        self.conn()
            .query_row(
                "SELECT COUNT(*) FROM playlist_tracks pt
                 JOIN playlists p ON p.id = pt.playlist_id JOIN tracks t ON t.id = pt.track_id
                 WHERE p.name = ?1 AND t.missing_since IS NULL",
                params![name],
                |r| r.get(0),
            )
            .expect("playlist")
    }

    fn shared_field(&self, audio_fp: &str, field: &str) -> Option<serde_json::Value> {
        log_state::get(&self.conn(), files::E_FILE, audio_fp, field).expect("register")
    }

    /// Makes this device's edits of the last minutes look made `days` ago, before anyone else has
    /// heard of them.
    fn backdate(&self, audio_fp: &str, days: i64) {
        let conn = self.conn();
        let me = crate::libsync::write::device_id(&conn).expect("device");
        for table in ["op_state", "oplog"] {
            conn.execute(
                &format!(
                    "UPDATE {table}
                     SET clock = printf('%015d', CAST(substr(clock, 1, 15) AS INTEGER) - ?1)
                                 || substr(clock, 16)
                     WHERE id = ?2 AND e = 'file' AND f IN ('removed', 'present')
                       AND val IN ('true', 'false') AND clock LIKE '%' || ?3
                       AND CAST(substr(clock, 1, 15) AS INTEGER) > 1000000000000"
                ),
                params![days * DAY_MS, audio_fp, me],
            )
            .expect("backdate");
        }
    }

    /// Makes this device one that had its songs and carried removals out `days` ago already.
    fn long_updated(&self, days: i64) {
        let conn = self.conn();
        conn.execute(
            "UPDATE tracks SET added_at = added_at - ?1",
            params![days * DAY_MS / 1000],
        )
        .expect("added");
        let raw = db::get_setting(&conn, "libsync_removals")
            .expect("setting")
            .expect("a ledger");
        let mut ledger: serde_json::Value = serde_json::from_str(&raw).expect("json");
        ledger["since"] = (clock::now_ms() - days * DAY_MS).into();
        db::set_setting(&conn, "libsync_removals", Some(&ledger.to_string())).expect("setting");
    }
}

/// The same files with the same bytes; says which differ, not what is in them.
fn assert_same(now: &BTreeMap<String, Vec<u8>>, before: &BTreeMap<String, Vec<u8>>) {
    let names = now.keys().chain(before.keys());
    let differ: Vec<&String> = names
        .filter(|name| now.get(*name) != before.get(*name))
        .collect();
    assert_eq!(differ, Vec::<&String>::new());
}

/// The files in the Remote Library's trash, below the day and the removal.
fn in_trash(dav: &TestDav) -> Vec<String> {
    let trash = dav.disk(&SHARE).join(DIR).join(TRASH);
    files_below(&trash)
        .into_keys()
        .map(|path| {
            path.splitn(3, '/')
                .nth(2)
                .expect("day/removal/path")
                .to_owned()
        })
        .collect()
}

fn on_server(dav: &TestDav, path: &str) -> bool {
    dav.disk(&SHARE).join(path).is_file()
}

fn paths(folder: &str, n: u32) -> Vec<String> {
    (1..=n).map(|i| format!("{folder}/{i:02}.wav")).collect()
}

fn refs(paths: &[String]) -> Vec<&str> {
    paths.iter().map(String::as_str).collect()
}

/// Two devices that both have `n` songs, as the server does.
async fn two_devices(dav: &TestDav, id: i64, n: u32) -> (Device, Device, Vec<String>) {
    let songs = paths("d", n);
    let with_audio: Vec<(&str, u32)> = refs(&songs).into_iter().zip(1..).collect();
    let mut a = first_device(id, &with_audio).await;
    let mut b = second_device(id + 1).await;
    settle(dav, &mut a, &mut b).await;
    assert_identical(dav, &[&a, &b]);
    (a, b, songs)
}

#[tokio::test]
async fn a_deleted_song_leaves_every_device_and_comes_back_everywhere_as_it_was() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let (mut a, mut b, _) = two_devices(&dav, 301, 3).await;
    let fp = a.fp("d/01.wav");
    let bytes = std::fs::read(a.at("d/01.wav")).expect("read");
    {
        let mut conn = a.conn();
        let id = conn
            .query_row("SELECT id FROM tracks WHERE audio_fp = ?1", [&fp], |r| {
                r.get(0)
            })
            .expect("id");
        let set = db::create_playlist(&conn, "Set", Some("shared")).expect("playlist");
        db::add_to_playlist(&mut conn, set, &[id]).expect("add");
        db::tag_tracks(&mut conn, "Energy/High", &[id]).expect("tag");
        let cue = CueEdit::Pad {
            pad: Pad::try_from(0).expect("pad"),
            cue: Some(PadCue {
                start: 1.5,
                name: "Drop".to_owned(),
                color: String::new(),
            }),
        };
        crate::libsync::cues::edit(&mut conn, &fp, &[cue]).expect("cue");
    }
    settle(&dav, &mut a, &mut b).await;
    // Only the second device knows about this one.
    {
        let id = b.track_id(&fp);
        let mut conn = b.conn();
        let own = db::create_playlist(&conn, "Only here", Some("local")).expect("playlist");
        db::add_to_playlist(&mut conn, own, &[id]).expect("add");
    }
    assert_eq!((b.playlist("Set"), b.playlist("Only here")), (1, 1));

    a.delete(&["d/01.wav"]).await;
    a.library_worker().await;
    assert!(!on_server(&dav, "d/01.wav"), "one sync after the delete");
    assert_eq!(in_trash(&dav), ["d/01.wav"]);
    b.library_worker().await;
    assert!(!b.has("d/01.wav"));
    assert_eq!(b.listed(), ["02.wav", "03.wav"]);
    settle(&dav, &mut a, &mut b).await;
    assert_identical(&dav, &[&a, &b]);
    for device in [&a, &b] {
        assert_eq!(device.needs(), BTreeMap::new());
        assert_eq!(device.questions(), BTreeMap::new());
        let gone = removals::recently_removed(&device.conn(), &device.root).expect("removed");
        assert_eq!(gone.len(), 1);
        assert_eq!(gone[0].song.title, "01.wav");
        assert!(gone[0].kept_until.is_some());
    }

    // The device that did not delete it takes it back.
    let restored = b.restore(std::slice::from_ref(&fp)).await;
    assert_eq!((restored.restored, restored.gone.len()), (1, 0));
    assert!(on_server(&dav, "d/01.wav"));
    assert_eq!(in_trash(&dav), Vec::<String>::new());
    settle(&dav, &mut a, &mut b).await;
    assert_identical(&dav, &[&a, &b]);
    for device in [&a, &b] {
        assert!(std::fs::read(device.at("d/01.wav")).expect("read") == bytes);
        assert_eq!(device.listed().len(), 3);
        assert_eq!(device.playlist("Set"), 1);
        assert_eq!(device.title("d/01.wav").as_deref(), Some("01.wav"));
        let conn = device.conn();
        let count = |sql: &str| -> i64 { conn.query_row(sql, [&fp], |r| r.get(0)).expect("count") };
        assert_eq!(
            count("SELECT COUNT(*) FROM cues WHERE audio_fp = ?1 AND name = 'Drop'"),
            1
        );
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM track_tags tt JOIN tracks t ON t.id = tt.track_id
                 WHERE t.audio_fp = ?1 AND t.missing_since IS NULL"
            ),
            1
        );
        let gone = removals::recently_removed(&conn, &device.root).expect("removed");
        assert_eq!(gone, []);
        let bookkeeping: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM edit_history WHERE e = 'file' AND f IN ('removed', 'trashed')",
                [],
                |r| r.get(0),
            )
            .expect("history");
        assert_eq!(
            bookkeeping, 0,
            "History says what happened, not how it is kept"
        );
    }
    assert_eq!(b.playlist("Only here"), 1, "what only one device had, too");
}

#[tokio::test]
async fn a_library_folder_that_goes_away_or_changes_removes_nothing_anywhere() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let (mut a, mut b, songs) = two_devices(&dav, 311, 4).await;
    let before = files_below(&dav.disk(&SHARE));

    // Renamed while the workers run.
    let away = b.dir.join("Music renamed");
    std::fs::rename(&b.root, &away).expect("rename");
    for _ in 0..3 {
        let depth = crate::ScanDepth::Changed;
        let _ = crate::scan_and_store(&b.state, b.root.clone(), depth).await;
        b.library_worker().await;
        a.turn().await;
    }
    assert_eq!(b.removed() + a.removed(), 0);
    assert_same(&files_below(&dav.disk(&SHARE)), &before);
    assert_eq!(files_below(&a.root).len(), songs.len());

    // An empty folder in its place, then another library, then the first one again.
    let set_root = |device: &Device, root: &Path| {
        db::set_setting(&device.conn(), crate::SETTING_ROOT, root.to_str()).expect("root");
    };
    std::fs::create_dir_all(&b.root).expect("empty folder");
    b.turn().await;
    let first_root = b.root.clone();
    b.root = b.dir.join("Another library");
    b.put("Other/new.wav", &wav(60));
    set_root(&b, &b.root);
    b.turn().await;
    a.turn().await;
    assert_eq!(b.removed() + a.removed(), 0);
    for path in &songs {
        assert!(a.has(path) && on_server(&dav, path), "{path}");
    }
    std::fs::remove_dir_all(&first_root).expect("the empty one");
    std::fs::rename(&away, &first_root).expect("back");
    b.root = first_root;
    set_root(&b, &b.root);

    // The same for a destination that is empty one day.
    let share = dav.disk(&SHARE);
    let elsewhere = share.with_extension("away");
    std::fs::rename(&share, &elsewhere).expect("unmount");
    std::fs::create_dir_all(&share).expect("another disk");
    for device in [&mut a, &mut b] {
        device.scan().await;
        let _ = device.sync_data().await;
        device.read(ReadDepth::Full).await;
        device.pass().await;
    }
    std::fs::remove_dir_all(&share).expect("unmount");
    std::fs::rename(&elsewhere, &share).expect("mount");
    settle(&dav, &mut a, &mut b).await;
    assert_eq!(b.removed() + a.removed(), 0);
    for path in &songs {
        assert!(
            a.has(path) && b.has(path) && on_server(&dav, path),
            "{path}"
        );
    }
    assert_eq!(in_trash(&dav), Vec::<String>::new());
}

#[tokio::test]
async fn taking_back_a_folder_the_app_made_removes_no_song_anywhere() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let (mut a, mut b, songs) = two_devices(&dav, 316, 2).await;
    crate::take_back_created(&a.state, vec![a.at("d")])
        .await
        .expect("undo");
    assert_eq!(files_below(&a.root).len(), 0);
    a.turn().await;
    b.turn().await;
    assert_eq!(b.removed() + a.removed(), 0);
    for path in &songs {
        assert!(b.has(path) && on_server(&dav, path), "{path}");
    }
    assert_eq!(in_trash(&dav), Vec::<String>::new());
}

#[tokio::test]
async fn a_song_that_was_only_missing_for_a_week_is_asked_about_and_stays() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let (mut a, mut b, _) = two_devices(&dav, 321, 3).await;
    std::fs::remove_file(a.at("d/01.wav")).expect("gone, nobody knows why");
    a.scan().await;
    a.conn()
        .execute(
            "UPDATE tracks SET missing_since = 5 WHERE missing_since IS NOT NULL",
            [],
        )
        .expect("a week later");
    a.turn().await;
    b.turn().await;
    a.turn().await;
    let fp = b.fp("d/01.wav");
    assert_eq!(a.shared_field(&fp, "present"), Some(false.into()));
    assert!(b.has("d/01.wav") && on_server(&dav, "d/01.wav"));
    assert_eq!(
        b.questions(),
        BTreeMap::from([("d/01.wav".to_owned(), WhyKept::MissingOnly)])
    );
    assert_eq!(in_trash(&dav), Vec::<String>::new());
}

#[tokio::test]
async fn twenty_five_go_and_twenty_six_stop_and_ask_on_both_sides() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let (mut a, mut b, songs) = two_devices(&dav, 331, 54).await;

    let some = &songs[..25];
    a.delete(&refs(some)).await;
    a.library_worker().await;
    b.library_worker().await;
    assert!(some.iter().all(|p| !b.has(p) && !on_server(&dav, p)));
    assert_eq!(in_trash(&dav).len(), 25);

    let many = &songs[25..51];
    let fps: Vec<String> = many.iter().map(|path| a.fp(path)).collect();
    a.delete(&refs(many)).await;
    b.put("New/song.wav", &wav(70));
    b.tag("New/song.wav", &[("title", "Still sent")]);
    for _ in 0..2 {
        a.turn().await;
        b.turn().await;
    }
    for device in [&a, &b] {
        let asked = device.questions();
        assert_eq!(asked.len(), 26, "device {}", device.target);
        assert!(
            asked
                .values()
                .all(|why| *why == WhyKept::TooMany { count: 26 })
        );
        assert_eq!(device.needs(), BTreeMap::new(), "asked about in one place");
    }
    let by: Vec<String> = removals::questions(&b.conn(), &b.root)
        .expect("questions")
        .into_iter()
        .map(|question| question.song.by)
        .collect();
    assert!(by.iter().all(|name| name == "Device 331"), "{by:?}");
    assert!(many.iter().all(|p| b.has(p) && on_server(&dav, p)));
    assert!(a.has("New/song.wav"), "other songs still sync");

    // One is taken back: the other 25 were never agreed to, and still wait.
    assert_eq!(b.keep(&fps[..1]), 1);
    a.turn().await;
    b.turn().await;
    a.turn().await;
    assert!(a.has(&many[0]) && b.has(&many[0]));
    assert_eq!((a.questions().len(), b.questions().len()), (25, 25));
    assert!(many.iter().all(|p| b.has(p) && on_server(&dav, p)));

    assert_eq!(b.let_through(&fps[1..]).await, 25);
    assert!(many[1..].iter().all(|p| !b.has(p)));
    b.library_worker().await;
    assert!(many[1..].iter().all(|p| !on_server(&dav, p)));
    a.turn().await;
    assert_eq!((a.questions().len(), b.questions().len()), (0, 0));
    settle(&dav, &mut a, &mut b).await;
    assert_identical(&dav, &[&a, &b]);
}

#[tokio::test]
async fn a_song_changed_after_its_removal_waits_with_both_choices() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let (mut a, mut b, _) = two_devices(&dav, 341, 4).await;
    let (first, second) = (a.fp("d/01.wav"), a.fp("d/02.wav"));
    a.delete(&["d/01.wav", "d/02.wav", "d/03.wav"]).await;
    // The other device has not heard of it: it changes the tags of one and moves another.
    tokio::time::sleep(Duration::from_millis(20)).await;
    b.tag("d/01.wav", &[("genre", "House")]);
    b.rename("d/02.wav", "Best/02.wav");
    b.scan().await;
    for device in [&a, &b, &a, &b] {
        device.library_worker().await;
        device.scan().await;
    }
    assert!(!b.has("d/03.wav"), "the one nobody changed went");
    assert!(b.has("d/01.wav") && b.has("Best/02.wav"));
    for path in ["d/01.wav", "Best/02.wav"] {
        let why = b.questions().remove(path);
        let by = match &why {
            Some(WhyKept::EditedAfter { by, .. }) => Some(by.as_str()),
            _ => None,
        };
        assert_eq!(by, Some("This device"), "{path}: {why:?}");
    }

    assert_eq!(b.keep(std::slice::from_ref(&first)), 1);
    assert_eq!(b.let_through(std::slice::from_ref(&second)).await, 1);
    assert!(!b.has("Best/02.wav"));
    settle(&dav, &mut a, &mut b).await;
    assert_identical(&dav, &[&a, &b]);
    let there: Vec<String> = files_below(&dav.disk(&SHARE)).into_keys().collect();
    assert_eq!(there, ["d/01.wav", "d/04.wav"]);
    for device in [&a, &b] {
        assert_eq!(device.questions(), BTreeMap::new());
        assert_eq!(device.needs(), BTreeMap::new());
    }
}

#[tokio::test]
async fn a_song_restored_before_a_device_hears_of_its_removal_never_leaves_that_device() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let (mut a, mut b, _) = two_devices(&dav, 351, 2).await;
    let mut c = second_device(353).await;
    settle(&dav, &mut a, &mut c).await;
    let fp = a.fp("d/01.wav");
    a.delete(&["d/01.wav"]).await;
    a.library_worker().await;
    b.library_worker().await;
    assert!(!b.has("d/01.wav"));
    b.restore(std::slice::from_ref(&fp)).await;
    let written = c.at("d/01.wav").metadata().expect("there").modified().ok();
    c.turn().await;
    assert_eq!(
        c.at("d/01.wav").metadata().expect("there").modified().ok(),
        written,
        "its file was not touched"
    );
    settle(&dav, &mut a, &mut b).await;
    settle(&dav, &mut a, &mut c).await;
    assert_identical(&dav, &[&a, &b, &c]);
    assert_eq!(files_below(&c.root).len(), 2);
}

#[tokio::test]
async fn a_song_put_back_into_the_library_after_its_removal_stays() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    for (n, synced_between) in [false, true].into_iter().enumerate() {
        let id = 361 + 2 * i64::try_from(n).expect("n");
        let dav_songs = dav.disk(&SHARE);
        let _ = std::fs::remove_dir_all(&dav_songs);
        std::fs::create_dir_all(&dav_songs).expect("share");
        let (mut a, mut b, _) = two_devices(&dav, id, 2).await;
        let bytes = std::fs::read(a.at("d/01.wav")).expect("read");
        a.delete(&["d/01.wav"]).await;
        if synced_between {
            a.library_worker().await;
            b.library_worker().await;
            assert!(!b.has("d/01.wav"));
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
        a.put("d/01.wav", &bytes);
        settle(&dav, &mut a, &mut b).await;
        assert_identical(&dav, &[&a, &b]);
        assert!(b.has("d/01.wav"), "synced between: {synced_between}");
        assert_eq!(a.removed() + b.removed(), 0);
        assert_eq!(a.questions().len() + b.questions().len(), 0);
    }
}

#[tokio::test]
async fn a_removal_made_offline_long_ago_goes_unless_the_song_was_changed_since() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let (a, mut b, _) = two_devices(&dav, 371, 3).await;
    for device in [&a, &b] {
        device.long_updated(90);
    }
    let fps = [a.fp("d/01.wav"), a.fp("d/02.wav")];
    a.delete(&["d/01.wav", "d/02.wav"]).await;
    for fp in &fps {
        a.backdate(fp, 40);
    }
    b.tag("d/02.wav", &[("genre", "Changed ten days ago")]);
    b.turn().await;
    a.library_worker().await;
    b.library_worker().await;
    assert!(!b.has("d/01.wav") && !on_server(&dav, "d/01.wav"));
    // Kept for 30 days from now on, not from when it was deleted.
    let until = removals::recently_removed(&a.conn(), &a.root).expect("removed")[0].kept_until;
    assert!(until.is_some_and(|until| until > crate::unix_now() + 30 * 24 * 60 * 60));
    assert!(b.has("d/02.wav") && on_server(&dav, "d/02.wav"));
    for device in [&a, &b] {
        let why = device.questions().remove("d/02.wav");
        assert!(matches!(why, Some(WhyKept::EditedAfter { .. })), "{why:?}");
    }
}

#[tokio::test]
async fn two_devices_deleting_the_same_song_end_with_one_copy_in_the_trash() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let (mut a, mut b, _) = two_devices(&dav, 381, 2).await;
    let fp = a.fp("d/01.wav");
    a.delete(&["d/01.wav"]).await;
    a.library_worker().await;
    b.delete(&["d/01.wav"]).await;
    settle(&dav, &mut a, &mut b).await;
    assert_identical(&dav, &[&a, &b]);
    assert_eq!(in_trash(&dav), ["d/01.wav"]);
    for device in [&a, &b] {
        assert_eq!(device.questions().len() + device.needs().len(), 0);
    }
    assert_eq!(a.restore(std::slice::from_ref(&fp)).await.restored, 1);
    settle(&dav, &mut a, &mut b).await;
    assert!(a.has("d/01.wav") && b.has("d/01.wav"));
    assert_identical(&dav, &[&a, &b]);
}

/// Forgets what a device wrote of `field` before anyone heard of it: the app was killed before
/// it wrote that.
fn never_wrote(device: &Device, audio_fp: &str, field: &str) {
    let conn = device.conn();
    for table in ["op_state", "oplog"] {
        conn.execute(
            &format!("DELETE FROM {table} WHERE e = 'file' AND id = ?1 AND f = ?2"),
            params![audio_fp, field],
        )
        .expect("forget");
    }
}

#[tokio::test]
async fn an_app_that_is_killed_between_two_steps_finishes_them_next_time() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let (mut a, mut b, _) = two_devices(&dav, 391, 3).await;
    let fp = a.fp("d/01.wav");

    // Between the move on the Remote Library and the log entry that says where it went.
    a.delete(&["d/01.wav"]).await;
    assert_eq!(a.sync_data().await, None);
    never_wrote(&a, &fp, "trashed");
    b.library_worker().await;
    let place = b.shared_field(&fp, "trashed").expect("found again");
    assert_eq!(
        place.as_array().expect("a place").last(),
        Some(&"01.wav".into())
    );
    assert_eq!(in_trash(&dav), ["d/01.wav"]);

    // Between the local Trash and the database.
    let second = a.fp("d/02.wav");
    removals::leaving(&b.conn(), std::slice::from_ref(&second)).expect("leaving");
    a.delete(&["d/02.wav"]).await;
    a.library_worker().await;
    std::fs::remove_file(b.at("d/02.wav")).expect("trashed");
    b.library_worker().await;
    assert_eq!(b.listed(), ["03.wav"]);
    assert_eq!(b.questions(), BTreeMap::new());

    // Between the move back and the log entry that says the song is back.
    let trashed = dav.disk(&SHARE).join(DIR).join(TRASH);
    let file = files_below(&trashed)
        .into_keys()
        .find(|path| path.ends_with("d/01.wav"))
        .expect("in the trash");
    removals::returning(&a.conn(), &fp).expect("returning");
    std::fs::rename(trashed.join(file), dav.disk(&SHARE).join("d/01.wav")).expect("moved back");
    b.library_worker().await;
    assert!(
        on_server(&dav, "d/01.wav"),
        "another device does not take it away again"
    );
    settle(&dav, &mut a, &mut b).await;
    assert!(a.has("d/01.wav") && b.has("d/01.wav"));
    assert_identical(&dav, &[&a, &b]);
}

#[tokio::test]
async fn a_server_that_goes_away_at_any_point_loses_no_song() {
    let _live = LIVE.lock().await;
    for (n, stop_after) in [3, 6, 8, 10, 12, 14, 17, 21, 26].into_iter().enumerate() {
        let dav = server();
        let _here = dav.serve_here();
        let id = 401 + 2 * i64::try_from(n).expect("n");
        let (mut a, mut b, songs) = two_devices(&dav, id, 4).await;
        let bytes: Vec<Vec<u8>> = songs
            .iter()
            .map(|path| std::fs::read(a.at(path)).expect("read"))
            .collect();
        a.delete(&refs(&songs[..3])).await;
        dav.reset_log();
        dav.stop_after(stop_after);
        let _ = a.sync_data().await;
        dav.clear_faults();
        let mut there = files_below(&dav.disk(&SHARE))
            .into_values()
            .collect::<Vec<_>>();
        there.extend(files_below(&dav.disk(&SHARE).join(DIR).join(TRASH)).into_values());
        for (path, bytes) in songs.iter().zip(&bytes) {
            let copies = there.iter().filter(|there| *there == bytes).count();
            assert_eq!(copies, 1, "{path} after {stop_after} requests");
        }
        // What was refused while the server was going away rests; a person does not wait for it.
        let refused: Vec<String> = songs[..3].iter().map(|path| b.fp(path)).collect();
        removals::allow(&a.conn(), &a.root, &refused).expect("again");
        settle(&dav, &mut a, &mut b).await;
        assert_identical(&dav, &[&a, &b]);
        assert_eq!(files_below(&b.root).len(), 1, "after {stop_after}");
        assert_eq!(in_trash(&dav).len(), 3, "after {stop_after}");
    }
}

#[tokio::test]
async fn a_trash_that_refuses_keeps_the_song_and_says_so_without_trying_all_the_time() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let (a, b, _) = two_devices(&dav, 421, 2).await;
    let fp = a.fp("d/01.wav");
    system_trash::refuse_below(&b.root);
    a.delete(&["d/01.wav"]).await;
    a.library_worker().await;
    b.library_worker().await;
    let refused = WhyKept::TrashRefused {
        said: system_trash::NO_TRASH.to_owned(),
    };
    let waits = BTreeMap::from([("d/01.wav".to_owned(), refused)]);
    assert!(b.has("d/01.wav"));
    assert_eq!(b.listed().len(), 2, "the song stays in the library too");
    assert_eq!(b.questions(), waits);

    system_trash::accept_below(&b.root);
    b.library_worker().await;
    assert!(b.has("d/01.wav"), "not tried again for an hour");
    assert_eq!(b.questions(), waits);
    assert_eq!(b.let_through(&[fp]).await, 1);
    assert!(!b.has("d/01.wav"));
    assert_eq!(b.questions(), BTreeMap::new());
}

#[tokio::test]
async fn a_file_the_remote_library_will_not_move_is_asked_about() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let (a, _b, _) = two_devices(&dav, 431, 2).await;
    let fp = a.fp("d/01.wav");
    a.delete(&["d/01.wav"]).await;
    dav.fail_requests(Method::Move, "d/01.wav", 403);
    a.library_worker().await;
    assert!(on_server(&dav, "d/01.wav"));
    let why = a.questions().remove("d/01.wav");
    assert!(
        matches!(why, Some(WhyKept::RemoteRefused { .. })),
        "{why:?}"
    );
    dav.clear_faults();
    assert_eq!(a.let_through(&[fp]).await, 1);
    a.library_worker().await;
    assert!(!on_server(&dav, "d/01.wav"));
    assert_eq!(a.questions(), BTreeMap::new());
}

#[tokio::test]
async fn removals_that_waited_for_this_version_are_held_for_a_person_once() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let (mut a, b, _) = two_devices(&dav, 441, 3).await;
    let fp = a.fp("d/01.wav");
    a.delete(&["d/01.wav"]).await;
    a.library_worker().await;
    // The other device gets this version only now.
    tokio::time::sleep(Duration::from_millis(20)).await;
    db::set_setting(&b.conn(), "libsync_removals", None).expect("setting");
    removals::begin(&b.conn()).expect("first launch");
    b.library_worker().await;
    assert!(b.has("d/01.wav"));
    assert_eq!(
        b.questions(),
        BTreeMap::from([("d/01.wav".to_owned(), WhyKept::AlreadyWaiting)])
    );
    // From then on removals go.
    tokio::time::sleep(Duration::from_millis(20)).await;
    a.delete(&["d/02.wav"]).await;
    a.library_worker().await;
    b.library_worker().await;
    assert!(b.has("d/01.wav") && !b.has("d/02.wav"));
    assert_eq!(b.let_through(&[fp]).await, 1);
    assert!(!b.has("d/01.wav"));
    a.turn().await;
    assert_eq!(b.questions(), BTreeMap::new());
}

/// Writes what v0.39.0 wrote of a song whose file was gone from a device, deleted in the app or
/// missing for long: `present: false` alone, with no `removed` before it, made `days` ago.
fn marked_gone_by_v0_39(device: &Device, audio_fp: &str, days: i64) {
    let mark = crate::libsync::write::Field {
        e: files::E_FILE.to_owned(),
        id: audio_fp.to_owned(),
        f: "present".to_owned(),
        val: false.into(),
    };
    crate::libsync::write::stamp(&device.conn(), &[mark]).expect("mark");
    if days > 0 {
        device.backdate(audio_fp, days);
    }
}

/// The first launch of this version: removals made until now wait for a person.
fn updated_to_this_version(device: &Device) {
    db::set_setting(&device.conn(), "libsync_removals", None).expect("setting");
    removals::begin(&device.conn()).expect("first launch");
}

#[tokio::test]
async fn songs_an_older_version_marked_gone_move_nowhere_and_wait_for_a_person_everywhere() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let (mut a, mut b, _) = two_devices(&dav, 501, 5).await;
    // Both had the songs long before any was marked gone.
    for device in [&a, &b] {
        device.long_updated(90);
    }
    // Marked gone by the first device or the second, some days before both were updated.
    let marks = [
        ("d/01.wav", true, 40),
        ("d/02.wav", true, 2),
        ("d/03.wav", false, 40),
        ("d/04.wav", false, 2),
    ];
    for (path, by_first, days) in marks {
        let by = if by_first { &a } else { &b };
        marked_gone_by_v0_39(by, &by.fp(path), days);
    }
    updated_to_this_version(&a);
    // The other device marks one more while it still runs v0.39.0, and is updated after.
    tokio::time::sleep(Duration::from_millis(20)).await;
    marked_gone_by_v0_39(&b, &b.fp("d/05.wav"), 0);
    tokio::time::sleep(Duration::from_millis(20)).await;
    updated_to_this_version(&b);
    let share = dav.disk(&SHARE);
    let (on_a, on_b, there) = (
        files_below(&a.root),
        files_below(&b.root),
        files_below(&share),
    );

    for _ in 0..2 {
        a.turn().await;
        b.turn().await;
    }
    assert_eq!(
        (a.removed(), b.removed()),
        (5, 5),
        "every mark reached both"
    );
    assert_same(&files_below(&share), &there);
    assert_eq!(in_trash(&dav), Vec::<String>::new());
    // The system Trash takes a file only by moving it out of the library folder.
    assert_same(&files_below(&a.root), &on_a);
    assert_same(&files_below(&b.root), &on_b);
    let waiting = |last: WhyKept| -> BTreeMap<String, WhyKept> {
        let marked = marks
            .iter()
            .map(|(path, ..)| (*path, WhyKept::AlreadyWaiting));
        marked
            .chain([("d/05.wav", last)])
            .map(|(path, why)| (path.to_owned(), why))
            .collect()
    };
    // Removed after this device was updated, by a version that did not say it was on purpose.
    assert_eq!(a.questions(), waiting(WhyKept::MissingOnly));
    assert_eq!(b.questions(), waiting(WhyKept::AlreadyWaiting));
    for device in [&a, &b] {
        assert_eq!(device.listed().len(), 5, "device {}", device.target);
    }
}

#[tokio::test]
async fn a_song_the_remote_library_has_no_copy_of_is_asked_about_before_its_last_file_goes() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let (mut a, mut b, _) = two_devices(&dav, 446, 2).await;
    let fp = a.fp("d/01.wav");
    std::fs::remove_file(dav.disk(&SHARE).join("d/01.wav")).expect("gone there");
    a.delete(&["d/01.wav"]).await;
    a.library_worker().await;
    b.turn().await;
    assert!(b.has("d/01.wav"));
    assert_eq!(
        b.questions(),
        BTreeMap::from([("d/01.wav".to_owned(), WhyKept::NoCopyKept)])
    );
    assert_eq!(b.keep(&[fp]), 1);
    settle(&dav, &mut a, &mut b).await;
    assert!(a.has("d/01.wav") && b.has("d/01.wav") && on_server(&dav, "d/01.wav"));
}

#[tokio::test]
async fn an_answer_about_one_song_moves_no_other_before_a_sync_heard_everything() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let (a, b, _) = two_devices(&dav, 448, 3).await;
    a.delete(&["d/01.wav", "d/02.wav"]).await;
    a.library_worker().await;
    // What a sync does that could not read everything: the log comes in, nothing is carried out.
    let target = b.the_target();
    let heard = crate::sync::run_library_data(&b.state.http, &target, &b.state.db).await;
    assert_eq!(heard.error, None);
    assert_eq!(b.let_through(&[b.fp("d/03.wav")]).await, 0);
    assert!(b.has("d/01.wav") && b.has("d/02.wav"));
    b.library_worker().await;
    assert!(!b.has("d/01.wav") && !b.has("d/02.wav") && b.has("d/03.wav"));
}

#[tokio::test]
async fn files_the_library_does_not_know_are_never_moved() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let (mut a, mut b, _) = two_devices(&dav, 451, 4).await;
    let share = dav.disk(&SHARE);
    // A song nobody has, another song where the removed one was, and a song at an ignored path.
    std::fs::create_dir_all(share.join("stray")).expect("folder");
    std::fs::write(share.join("stray/found.wav"), wav(81)).expect("write");
    let rule = IgnoreRule {
        rel: RemotePath::try_from(rel("d/03.wav")).expect("path"),
        scope: IgnoreScope::File,
    };
    settings::ignore(&mut a.conn(), a.target, &[rule], true, crate::unix_now()).expect("ignore");
    a.delete(&["d/01.wav", "d/02.wav", "d/03.wav"]).await;
    std::fs::write(share.join("d/01.wav"), wav(82)).expect("write");
    std::fs::write(share.join("d/02.wav"), b"no audio").expect("write");
    let before = files_below(&share);
    a.library_worker().await;
    b.library_worker().await;
    assert_same(&files_below(&share), &before);
    assert_eq!(in_trash(&dav), Vec::<String>::new());
    a.read(ReadDepth::Full).await;
    let needs = a.needs();
    assert_eq!(needs.get("stray/found.wav"), Some(&NeedsYou::BringIn));
    b.turn().await;
    a.turn().await;
    assert_same(&files_below(&share), &before);
}

#[tokio::test]
async fn a_song_is_filed_under_the_day_the_remote_library_says_when_the_clock_here_is_behind() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let (a, _b, _) = two_devices(&dav, 456, 2).await;
    let there = crate::unix_now() + 3 * 24 * 60 * 60;
    dav.clock().set(ServerDate::At(there));
    a.delete(&["d/01.wav"]).await;
    a.library_worker().await;
    let days = std::fs::read_dir(dav.disk(&SHARE).join(DIR).join(TRASH)).expect("trash");
    let days: Vec<_> = days.map(|day| day.expect("day").file_name()).collect();
    let day = jiff::Timestamp::from_second(there).expect("time");
    assert_eq!(days, [day.strftime("%Y-%m-%d").to_string().as_str()]);
}

#[tokio::test]
async fn the_trash_keeps_files_for_thirty_days_and_then_says_they_are_gone() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let (mut a, b, _) = two_devices(&dav, 461, 3).await;
    let fps = [a.fp("d/01.wav"), a.fp("d/02.wav")];
    a.delete(&["d/01.wav"]).await;
    a.library_worker().await;
    b.library_worker().await;
    let trash = dav.disk(&SHARE).join(DIR).join(TRASH);
    let days = || -> Vec<String> {
        let mut days: Vec<String> = std::fs::read_dir(&trash)
            .expect("trash")
            .filter_map(|e| e.ok()?.file_name().into_string().ok())
            .collect();
        days.sort();
        days
    };
    let today = jiff::Timestamp::now()
        .to_zoned(jiff::tz::TimeZone::UTC)
        .date();
    let ago = |n: i64| {
        let day = today.checked_sub(jiff::Span::new().days(n)).expect("day");
        day.to_string()
    };
    // Where the song would be had it been removed 31 days ago, and what must stay.
    let moved = trash.join(ago(31));
    std::fs::rename(trash.join(ago(0)), &moved).expect("age it");
    std::fs::create_dir_all(trash.join(ago(30)).join("x")).expect("a day that is not over");
    std::fs::create_dir_all(trash.join("2001-01-01 mine")).expect("not the app's");
    let place = serde_json::to_string(&{
        let mut parts = a.shared_field(&fps[0], "trashed").expect("place");
        parts[0] = ago(31).into();
        parts
    })
    .expect("json");
    for device in [&a, &b] {
        device
            .conn()
            .execute(
                "UPDATE op_state SET val = ?1 WHERE id = ?2 AND f = 'trashed'",
                params![place, fps[0]],
            )
            .expect("age it");
    }
    let look_again = |device: &Device| {
        let conn = device.conn();
        let raw = db::get_setting(&conn, "libsync_removals")
            .expect("setting")
            .expect("a ledger");
        let mut ledger: serde_json::Value = serde_json::from_str(&raw).expect("json");
        ledger["pruned_at"] = 0.into();
        ledger["prunedAt"] = 0.into();
        db::set_setting(&conn, "libsync_removals", Some(&ledger.to_string())).expect("set");
    };

    crate::libsync::skew::set_clock_wrong(&a.conn(), true).expect("clock");
    look_again(&a);
    let held = {
        let owner = crate::lock_owner(&a.state).expect("owner");
        lock::acquire(&a.state.http, &a.the_target(), &owner)
            .await
            .expect("lock")
    };
    let went = prune(&a.state, &a.the_target(), &held)
        .await
        .expect("prune");
    assert_eq!(went, 0, "not while the clock may be wrong");
    crate::libsync::skew::set_clock_wrong(&a.conn(), false).expect("clock");
    // Nobody has noticed yet, but the destination's time is another: here its clock is right and
    // this device's is 40 days ahead.
    let in_days = |n: i64| ServerDate::At(crate::unix_now() + n * 24 * 60 * 60);
    for there in [in_days(-40), in_days(2), ServerDate::Untold] {
        dav.clock().set(there);
        let went = prune(&a.state, &a.the_target(), &held)
            .await
            .expect("prune");
        assert_eq!(went, 0, "{there:?}");
    }
    dav.clock().set(ServerDate::Now);
    let went = prune(&a.state, &a.the_target(), &held)
        .await
        .expect("prune");
    assert_eq!(went, 1);
    assert_eq!(days(), ["2001-01-01 mine".to_owned(), ago(30)]);
    let went = prune(&a.state, &a.the_target(), &held)
        .await
        .expect("prune");
    assert_eq!(went, 0, "once a day");
    held.release().await;

    let listed = removals::recently_removed(&a.conn(), &a.root).expect("removed");
    assert_eq!(listed[0].kept_until, None);
    let restored = a.restore(&fps[..1]).await;
    assert_eq!(restored.restored, 0);
    assert_eq!(restored.gone, ["01.wav"]);
    assert_eq!(a.removed(), 1, "it stays removed");

    // A song that is still here somewhere is kept even so.
    a.delete(&["d/02.wav"]).await;
    assert_eq!(a.sync_data().await, None);
    std::fs::remove_dir_all(trash.join(ago(0))).expect("lost");
    let restored = b.restore(&fps[1..]).await;
    assert_eq!((restored.restored, restored.gone.len()), (1, 0));
    a.turn().await;
    assert!(b.has("d/02.wav"));
}

/// A whole restore holds the library for as long as it runs and waits for its restart: what
/// someone asks for meanwhile is refused, not left waiting.
#[tokio::test]
async fn songs_are_not_restored_for_everyone_while_the_library_is_being_restored() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let a = first_device(601, &[("w/1.wav", 1)]).await;
    let fp = a.fp("w/1.wav");
    assert!(
        a.state
            .restore
            .begin(crate::backup::restore::LibraryRestore {
                target_id: 1,
                copy: "2026-12-17T101500Z.db.gz".to_owned(),
                root: a.root.clone(),
            })
    );
    let _held_by_the_restore = a.state.libsync_io.lock().await;
    dav.reset_log();
    let answer = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        restore(&a.state, std::slice::from_ref(&fp)),
    )
    .await
    .expect("it is answered at once");
    let refusal = crate::backup::restore::refusal().to_string();
    assert_eq!(answer.err().map(|e| e.to_string()), Some(refusal));
    assert_eq!(dav.count(), 0);
}

#[tokio::test]
async fn a_device_that_streams_stops_listing_a_removed_song_and_lists_it_again() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let mut a = first_device(471, &[("s/1.wav", 1), ("s/2.wav", 2)]).await;
    a.turn().await;
    a.turn().await;
    let b = Device::new(472);
    b.join(JoinChoice::Merge).await;
    NewSongs::Stream.set(&b.conn()).expect("setting");
    b.library_worker().await;
    assert_eq!(b.listed(), ["1.wav", "2.wav"]);
    let fp = a.fp("s/1.wav");
    a.delete(&["s/1.wav"]).await;
    a.library_worker().await;
    b.library_worker().await;
    assert_eq!(b.listed(), ["2.wav"]);
    assert_eq!(b.restore(&[fp]).await.restored, 1);
    b.library_worker().await;
    assert_eq!(b.listed(), ["1.wav", "2.wav"]);
    assert_eq!(files_below(&b.root).len(), 0, "still streamed");
    a.turn().await;
    assert!(
        a.has("s/1.wav"),
        "the device that had the file has it again"
    );
}

#[tokio::test]
async fn a_restored_song_whose_place_is_taken_comes_back_beside_it() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    let (mut a, mut b, _) = two_devices(&dav, 481, 2).await;
    let fp = a.fp("d/01.wav");
    a.delete(&["d/01.wav"]).await;
    a.library_worker().await;
    a.put("d/01.wav", &wav(90));
    settle(&dav, &mut a, &mut b).await;
    assert_eq!(b.restore(std::slice::from_ref(&fp)).await.restored, 1);
    settle(&dav, &mut a, &mut b).await;
    assert_identical(&dav, &[&a, &b]);
    assert_eq!(a.fp("d/01 (2).wav"), fp);
    // Removed again, both are in the trash under the one path they had in turn.
    a.delete(&["d/01 (2).wav"]).await;
    a.delete(&["d/01.wav"]).await;
    settle(&dav, &mut a, &mut b).await;
    assert_eq!(in_trash(&dav), ["d/01 (2).wav", "d/01.wav"]);
}

/// The plan's bar for a removal of 25 songs.
const REQUESTS_PER_SONG: usize = 6;

#[tokio::test]
async fn removing_songs_takes_few_requests() {
    let _live = LIVE.lock().await;
    let dav = server();
    let _here = dav.serve_here();
    // A folder for each song is the most there is to make in the trash.
    let songs: Vec<String> = (1..=25)
        .map(|n| format!("Artist {n}/Album/{n}.wav"))
        .collect();
    let with_audio: Vec<(&str, u32)> = refs(&songs).into_iter().zip(1..).collect();
    let mut a = first_device(491, &with_audio).await;
    let mut b = second_device(492).await;
    settle(&dav, &mut a, &mut b).await;
    dav.reset_log();
    assert_eq!(a.sync_data().await, None);
    let idle = dav.count();
    a.delete(&refs(&songs)).await;
    dav.reset_log();
    let started = Instant::now();
    assert_eq!(a.sync_data().await, None);
    let removing = dav.count() - idle;
    assert_eq!(in_trash(&dav).len(), songs.len());
    println!(
        "removing {} songs: {removing} requests more than a sync with nothing to do ({idle}), in {:?}",
        songs.len(),
        started.elapsed()
    );
    assert!(removing <= REQUESTS_PER_SONG * songs.len(), "{removing}");
    dav.reset_log();
    assert_eq!(b.sync_data().await, None);
    assert_eq!(files_below(&b.root).len(), 0);
    println!("the other device: {} requests", dav.count());
}
