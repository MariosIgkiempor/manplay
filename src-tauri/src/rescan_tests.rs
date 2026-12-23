//! What a rescan tells the page about the songs it holds, and what the page's reads leave alone.
#![allow(clippy::expect_used)]

use std::path::Path;

use rusqlite::params;

use super::{AppState, ScanDepth, db, libsync, rescan, scan_and_store, smart, smart_tree};
use crate::libsync_worker_tests::install;
use crate::sync::auto_files::tests::wav;

/// What happens in the library between two scans.
type Between = fn(&AppState, &Path);

fn put(root: &Path, name: &str, seed: u32) {
    std::fs::write(root.join(name), wav(seed)).expect("write");
}

/// The page reads its songs, as `list_tracks` does.
fn page_reads(state: &AppState) {
    let conn = state.db.lock().expect("db");
    super::songs_for_page(state, &conn).expect("songs");
}

async fn songs_changed(state: &AppState) -> bool {
    let read = rescan(state, ScanDepth::Changed).await.expect("rescan");
    read.expect("a library folder").songs_changed
}

fn set_title(root: &Path, name: &str, title: &str) {
    let edits = [("title".to_owned(), title.to_owned())].into();
    let report = crate::tags::write(root, &[root.join(name)], &edits).expect("tags");
    assert_eq!(report.fixed, 1);
}

/// The song `a.wav` was tagged on another device, and the tag waits for a song with its audio.
fn leave_a_tag_waiting(state: &AppState, _: &Path) {
    let mut conn = state.db.lock().expect("db");
    let (id, audio): (i64, String) = conn
        .query_row(
            "SELECT id, audio_fp FROM tracks WHERE path LIKE '%a.wav'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .expect("song");
    db::tag_tracks(&mut conn, "House", &[id]).expect("tag");
    conn.execute("DELETE FROM track_tags", []).expect("untag");
    conn.execute(
        "INSERT OR REPLACE INTO op_state (e, id, f, clock, val, ref)
         SELECT 'track_tag', uid || '/' || ?1, 'present', '1', 'true', ?1 FROM tags",
        params![audio],
    )
    .expect("waiting");
}

#[tokio::test]
async fn a_rescan_says_whether_the_songs_the_page_holds_are_out_of_date() {
    let cases: [(&str, Between, bool); 8] = [
        ("nothing happened", |_, _| {}, false),
        ("a song came", |_, root| put(root, "c.wav", 3), true),
        (
            "a tag was edited in its file",
            |_, root| set_title(root, "a.wav", "Louder"),
            true,
        ),
        (
            "a song was renamed",
            |_, root| {
                std::fs::rename(root.join("a.wav"), root.join("z.wav")).expect("rename");
            },
            true,
        ),
        (
            "a song's file went",
            |_, root| std::fs::remove_file(root.join("a.wav")).expect("remove"),
            true,
        ),
        (
            "a song that was missing is back",
            |state, _| {
                let conn = state.db.lock().expect("db");
                conn.execute(
                    "UPDATE tracks SET missing_since = 5 WHERE path LIKE '%a.wav'",
                    [],
                )
                .expect("missing");
            },
            true,
        ),
        (
            "a shared tag waited for its song",
            leave_a_tag_waiting,
            true,
        ),
        (
            "a setting was written",
            |state, _| {
                let conn = state.db.lock().expect("db");
                db::set_setting(&conn, "ui.something", Some("1")).expect("setting");
            },
            false,
        ),
    ];
    for (n, (name, between, changed)) in cases.into_iter().enumerate() {
        for shared in [false, true] {
            let root = std::env::temp_dir().join(format!(
                "manplay-rescan-{}-{n}-{shared}",
                std::process::id()
            ));
            let _ = std::fs::remove_dir_all(&root);
            std::fs::create_dir_all(&root).expect("folder");
            put(&root, "a.wav", 1);
            put(&root, "b.wav", 2);
            let state = install(&root);
            if shared {
                let mut conn = state.db.lock().expect("db");
                conn.execute(
                    "INSERT INTO sync_targets (id, tailnet, machine, path, role)
                     VALUES (1, 't', 'm', '[]', 'backup')",
                    [],
                )
                .expect("target");
                db::set_target_role(&mut conn, 1, db::TargetRole::RemoteLibrary).expect("shared");
            }
            assert!(songs_changed(&state).await, "{name}: the first scan");
            page_reads(&state);
            between(&state, &root);
            assert_eq!(
                songs_changed(&state).await,
                changed,
                "{name}, shared library: {shared}"
            );
            let _ = std::fs::remove_dir_all(&root);
        }
    }
}

/// The app scans on its own too, and the page is not always told. Its own rescan then finds
/// nothing new, while the page still holds the songs from before.
#[tokio::test]
async fn a_rescan_tells_of_changes_an_earlier_scan_found_until_the_page_reads_them() {
    let root = std::env::temp_dir().join(format!("manplay-rescan-earlier-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).expect("folder");
    put(&root, "a.wav", 1);
    let state = install(&root);
    rescan(&state, ScanDepth::Changed).await.expect("first");
    page_reads(&state);

    put(&root, "b.wav", 2);
    let own = scan_and_store(&state, root.clone(), ScanDepth::Changed).await;
    assert!(own.expect("scan").changed);
    assert!(songs_changed(&state).await, "not read by the page yet");
    page_reads(&state);
    assert!(!songs_changed(&state).await, "read by the page");
    let _ = std::fs::remove_dir_all(&root);
}

/// The commands that run beside the ones that write (`command(async)`) only read: a database that
/// refuses every write answers them all.
#[test]
fn what_the_page_reads_beside_other_commands_writes_nothing() {
    let state = install(Path::new("/nowhere"));
    let mut conn = state.db.lock().expect("db");
    db::tag_tracks(&mut conn, "Genre/House", &[1]).expect("tag");
    let playlist = db::create_playlist(&conn, "P", None).expect("playlist");
    db::add_to_playlist(&mut conn, playlist, &[1]).expect("song");
    conn.pragma_update(None, "query_only", true)
        .expect("read only");
    assert!(db::set_setting(&conn, "ui.something", Some("1")).is_err());

    assert_eq!(
        super::songs_for_page(&state, &conn).expect("songs").len(),
        1
    );
    db::list_playlists(&conn).expect("list_playlists");
    db::playlist_tracks(&conn, playlist).expect("playlist_tracks");
    db::list_tags(&conn).expect("list_tags");
    db::smart_listing(&conn).expect("smart_playlists");
    smart_tree::store::tree(&conn, &smart_tree::TagOrder::default()).expect("smart_tree");
    smart::preview(
        &smart::Rules::default(),
        &db::list(&conn).expect("songs"),
        0,
    );
    libsync::membership::library_name(&conn).expect("libsync_home");
    libsync::membership::home(&conn).expect("libsync_home");
    super::root_setting(&conn).expect("libsync_home");
    libsync::carry::candidates(&conn).expect("list_carry_candidates");
    libsync::cues::differing(&conn).expect("list_differing_cues");
    libsync::streamed::count(&conn).expect("streamed_songs");
    libsync::streamed::streamed_from_home(&conn).expect("streamed_songs");
    db::missing_count(&conn).expect("library_status");
}
