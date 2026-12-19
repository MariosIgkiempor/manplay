//! Cues shared between devices (`cues.rs`): pads set apart from each other, and what happens to
//! the cues two devices had before they shared them.

use std::fmt::Write;
use std::sync::Mutex;

use rusqlite::{Connection, params};
use serde_json::{Value, json};

use super::{Memory, compacted, device, library, op, open, share, sync};
use crate::db;
use crate::libsync::cues::{self, CueEdit, Keep, Unchosen};
use crate::libsync::membership::{self, LeaveChoice};
use crate::libsync::{apply, clock, history, journal, remap, state};

fn edits(raw: Value) -> Vec<CueEdit> {
    serde_json::from_value(raw).expect("edits")
}

fn edit(db: &Mutex<Connection>, song: usize, raw: Value) {
    let fp = format!("fp{song}");
    cues::edit(&mut db.lock().expect("lock"), &fp, &edits(raw)).expect("edit");
}

/// Sets pad `pad` (0 is A) of a song.
fn set(db: &Mutex<Connection>, song: usize, pad: u8, start: f64) {
    let cue = json!({"start": start, "name": "", "color": ""});
    edit(db, song, json!([{"kind": "pad", "pad": pad, "cue": cue}]));
}

fn clear(db: &Mutex<Connection>, song: usize, pad: u8) {
    edit(db, song, json!([{"kind": "pad", "pad": pad, "cue": null}]));
}

fn set_start(db: &Mutex<Connection>, song: usize, start: f64) {
    let cue = json!({"start": start, "name": "", "color": "", "main": true});
    edit(db, song, json!([{"kind": "memory", "cues": [cue]}]));
}

fn words(cues: &[db::Cue]) -> String {
    let mut out = String::new();
    for cue in cues {
        let pad = cue.slot.map_or('*', |slot| char::from(b'A' + slot));
        write!(out, "{pad}{} ", cue.start).expect("write");
    }
    out.trim_end().to_owned()
}

/// A song's cues as `A1 C32.5 *0.3` (`*` is a memory cue), or `never set`.
fn shown(db: &Mutex<Connection>, song: usize) -> String {
    db::cues_of(&db.lock().expect("lock"), &format!("fp{song}"))
        .expect("cues")
        .map_or_else(|| "never set".to_owned(), |cues| words(&cues))
}

/// The songs offered, as `fp1: own / used`.
fn offered(db: &Mutex<Connection>) -> Vec<String> {
    cues::differing(&db.lock().expect("lock"))
        .expect("differing")
        .iter()
        .map(|d| format!("{}: {} / {}", d.audio_fp, words(&d.own), words(&d.used)))
        .collect()
}

fn copies(db: &Mutex<Connection>) -> i64 {
    db.lock()
        .expect("lock")
        .query_row("SELECT COUNT(*) FROM cues_unshared", [], |r| r.get(0))
        .expect("count")
}

/// A device whose songs have cues and which does not share its library yet: `starts` is the time
/// of pad A for each song, `None` for none.
fn unshared(starts: &[Option<f64>]) -> Mutex<Connection> {
    let conn = open();
    library(&conn, starts.len());
    let db = Mutex::new(conn);
    for (song, start) in (1..).zip(starts) {
        if let Some(start) = start {
            set(&db, song, 0, *start);
        }
    }
    db
}

/// [`unshared`], with sharing switched on afterwards.
fn with_cues(starts: &[Option<f64>]) -> Mutex<Connection> {
    let db = unshared(starts);
    share(&mut db.lock().expect("lock"));
    db
}

async fn rounds(a: &Mutex<Connection>, b: &Mutex<Connection>, store: &Memory, n: usize) {
    for _ in 0..n {
        sync(a, store).await;
        sync(b, store).await;
    }
}

#[tokio::test]
async fn pads_set_on_two_devices_at_once_both_stay() {
    let store = Memory::default();
    let (a, b) = (device(2), device(2));
    set(&a, 1, 0, 1.0);
    rounds(&a, &b, &store, 1).await;
    assert_eq!(shown(&b, 1), "A1");
    assert_eq!(shown(&b, 2), "never set", "only songs with cues get any");

    set(&a, 1, 2, 30.0);
    set(&b, 1, 5, 60.0);
    set_start(&b, 1, 0.5);
    rounds(&a, &b, &store, 2).await;
    assert_eq!(shown(&a, 1), "A1 C30 F60 *0.5");
    assert_eq!(shown(&b, 1), shown(&a, 1));
}

#[tokio::test]
async fn the_newest_edit_of_one_pad_wins_on_both_devices() {
    for a_syncs_first in [true, false] {
        let store = Memory::default();
        let (a, b) = (device(1), device(1));
        set(&a, 1, 0, 1.0);
        std::thread::sleep(std::time::Duration::from_millis(3));
        set(&b, 1, 0, 2.0);
        if a_syncs_first {
            rounds(&a, &b, &store, 2).await;
        } else {
            rounds(&b, &a, &store, 2).await;
        }
        assert_eq!((shown(&a, 1), shown(&b, 1)), ("A2".into(), "A2".into()));
        assert_eq!(copies(&a) + copies(&b), 0, "an ordinary edit, not a clash");
    }
}

#[tokio::test]
async fn a_cleared_pad_is_cleared_everywhere_and_is_not_the_same_as_never_set() {
    let store = Memory::default();
    let (a, b) = (device(1), device(1));
    set(&a, 1, 0, 1.0);
    rounds(&a, &b, &store, 1).await;
    clear(&b, 1, 0);
    rounds(&b, &a, &store, 1).await;
    assert_eq!(
        shown(&a, 1),
        "",
        "set by hand to none: an export clears the drive's"
    );
}

#[tokio::test]
async fn cues_wait_for_their_song_and_do_not_keep_its_analysis_out() {
    let store = Memory::default();
    let (a, b) = (device(2), device(1));
    set(&a, 2, 3, 9.0);
    {
        let conn = a.lock().expect("lock");
        db::set_tempo_key(&conn, 2, Some(Some(128.0)), None).expect("tempo");
    }
    rounds(&a, &b, &store, 1).await;
    assert_eq!(shown(&b, 2), "never set");
    let mut conn = b.lock().expect("lock");
    conn.execute(
        "INSERT INTO tracks (path, artist, album, title, size, audio_fp, added_at)
         VALUES ('/music/2.mp3', 'a', 'b', 's2', 1, 'fp2', 0)",
        [],
    )
    .expect("track");
    apply::materialize_pending(&mut conn).expect("pending");
    let bpm: f64 = conn
        .query_row("SELECT bpm FROM analysis WHERE audio_fp = 'fp2'", [], |r| {
            r.get(0)
        })
        .expect("analysis");
    assert!((bpm - 128.0).abs() < 1e-9);
    drop(conn);
    assert_eq!(shown(&b, 2), "D9");
}

#[test]
fn cues_that_arrive_before_the_analysis_leave_room_for_it() {
    let db = device(1);
    let conn = db.lock().expect("lock");
    let cue = json!({"start": 4.0, "name": "", "color": ""});
    let later = clock::now_ms();
    apply::apply_ops(&conn, &[op(later, "other", "cues", "fp1", "pad_0", cue)]).expect("cues");
    apply::apply_ops(
        &conn,
        &[
            op(later, "other", "analysis", "fp1", "version", json!(3)),
            op(later, "other", "analysis", "fp1", "bpm", json!(124.0)),
        ],
    )
    .expect("analysis");
    let (version, bpm): (i64, f64) = conn
        .query_row("SELECT version, bpm FROM analysis", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .expect("row");
    assert_eq!((version, bpm.round()), (3, 124.0));
    drop(conn);
    assert_eq!(shown(&db, 1), "A4");
}

#[test]
fn cues_an_older_version_read_show_once_it_is_updated() {
    let db = device(1);
    let mut conn = db.lock().expect("lock");
    // An older build stores ops it does not know and touches no rows.
    let cue = json!({"start": 4.0, "name": "", "color": ""});
    state::put(
        &conn,
        &op(clock::now_ms(), "other", "cues", "fp1", "pad_0", cue),
    )
    .expect("put");
    apply::materialize_pending(&mut conn).expect("pending");
    drop(conn);
    assert_eq!(shown(&db, 1), "A4");
}

#[test]
fn a_cue_at_no_sensible_time_is_refused_or_read_as_none() {
    let db = device(1);
    let at_minus_one = json!({"start": -1.0, "name": "", "color": ""});
    let bad = edits(json!([{"kind": "pad", "pad": 0, "cue": at_minus_one}]));
    assert!(cues::edit(&mut db.lock().expect("lock"), "fp1", &bad).is_err());
    assert_eq!(shown(&db, 1), "never set");
    let no_pad = json!([{"kind": "pad", "pad": 8, "cue": null}]);
    assert!(serde_json::from_value::<Vec<CueEdit>>(no_pad).is_err());
    let conn = db.lock().expect("lock");
    for (f, val) in [
        ("pad_0", at_minus_one),
        ("pad_1", json!("nonsense")),
        ("pad_2", json!({"start": 7.0})),
    ] {
        let op = op(clock::now_ms(), "other", "cues", "fp1", f, val);
        apply::apply_ops(&conn, &[op]).expect("apply");
    }
    drop(conn);
    assert_eq!(shown(&db, 1), "C7");
}

#[tokio::test]
async fn a_new_device_gets_cues_from_the_snapshot() {
    let store = Memory::default();
    let a = with_cues(&[Some(1.0), None]);
    rounds(&a, &a, &store, 1).await;
    set(&a, 2, 1, 5.0);
    sync(&a, &store).await;
    compacted(&a, &store, 0).await;
    let b = device(2);
    sync(&b, &store).await;
    assert_eq!((shown(&b, 1), shown(&b, 2)), ("A1".into(), "B5".into()));
}

#[tokio::test]
async fn a_new_fingerprint_takes_cues_and_waiting_copies_along() {
    let store = Memory::default();
    let a = with_cues(&[Some(1.0), Some(2.0)]);
    let pairs = [("fp1".to_owned(), "fp3".to_owned())];
    a.lock()
        .expect("lock")
        .execute(
            "UPDATE tracks SET audio_fp = 'fp3' WHERE audio_fp = 'fp1'",
            [],
        )
        .expect("reprint");
    remap::remap_tracks(&mut a.lock().expect("lock"), &pairs, 2).expect("remap");
    assert_eq!(
        (shown(&a, 1), shown(&a, 3)),
        ("never set".into(), "A1".into())
    );
    sync(&a, &store).await;
    sync(&a, &store).await;
    let held = state::get(&a.lock().expect("lock"), "cues", "fp3", "pad_0").expect("get");
    assert_eq!(held.expect("sent").get("start"), Some(&json!(1.0)));

    // And again, now that they are shared.
    let pairs = [("fp3".to_owned(), "fp4".to_owned())];
    a.lock()
        .expect("lock")
        .execute(
            "UPDATE tracks SET audio_fp = 'fp4' WHERE audio_fp = 'fp3'",
            [],
        )
        .expect("reprint");
    remap::remap_tracks(&mut a.lock().expect("lock"), &pairs, 3).expect("remap");
    assert_eq!(
        (shown(&a, 3), shown(&a, 4)),
        ("never set".into(), "A1".into())
    );
}

#[tokio::test]
async fn other_devices_cue_changes_are_listed_and_can_be_undone() {
    let store = Memory::default();
    let (a, b) = (device(1), device(1));
    set(&a, 1, 0, 1.0);
    rounds(&a, &b, &store, 1).await;
    set(&b, 1, 0, 2.0);
    set(&b, 1, 1, 3.0);
    clear(&b, 1, 0);
    set(&b, 1, 0, 4.0);
    rounds(&b, &a, &store, 1).await;
    assert_eq!(shown(&a, 1), "A4 B3");
    let batches = journal::list(&a.lock().expect("lock"), clock::now_ms()).expect("list");
    let change = batches[0]
        .changes
        .iter()
        .find(|c| c.kind == "cues")
        .expect("cues are listed");
    assert_eq!(change.count, 1);
    let of_song = history::Query {
        song: Some("fp1".into()),
        limit: 50,
        ..history::Query::default()
    };
    let listed = history::list(&a.lock().expect("lock"), &of_song).expect("history");
    assert!(listed.iter().all(|e| e.kind == "cues"));
    assert_eq!(
        listed.len(),
        3,
        "a's own edit, and b's last word on each pad"
    );
    journal::undo(&mut a.lock().expect("lock"), batches[0].id, clock::now_ms()).expect("undo");
    assert_eq!(shown(&a, 1), "A1");
    rounds(&a, &b, &store, 1).await;
    assert_eq!(shown(&b, 1), "A1");
}

// ---- cues from before they were shared --------------------------------------------

#[tokio::test]
async fn cues_from_before_sharing_are_sent_and_are_not_an_edit() {
    let store = Memory::default();
    let a = with_cues(&[Some(1.0)]);
    assert_eq!(copies(&a), 1);
    let b = device(1);
    rounds(&a, &b, &store, 2).await;
    assert_eq!(shown(&b, 1), "A1");
    assert_eq!(copies(&a) + copies(&b), 0);
    let conn = b.lock().expect("lock");
    let listed: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM op_journal WHERE e = 'cues'",
            [],
            |r| r.get(0),
        )
        .expect("count");
    assert_eq!(listed, 0);
    let edits: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM edit_history WHERE e = 'cues'",
            [],
            |r| r.get(0),
        )
        .expect("count");
    assert_eq!(edits, 0);
}

#[tokio::test]
async fn the_first_cues_shared_are_used_and_the_others_offered() {
    let store = Memory::default();
    let a = with_cues(&[Some(1.0), Some(2.0), None]);
    sync(&a, &store).await;
    sync(&a, &store).await;
    let b = unshared(&[Some(9.0), Some(2.0), Some(3.0)]);
    set_start(&b, 1, 0.5);
    share(&mut b.lock().expect("lock"));
    rounds(&b, &a, &store, 2).await;
    assert_eq!(shown(&b, 1), "A1", "never mixed pad by pad");
    assert_eq!(shown(&a, 3), "A3", "songs only one has cues for are shared");
    assert_eq!(offered(&b), ["fp1: A9 *0.5 / A1"]);
    assert_eq!(offered(&a), Vec::<String>::new());

    // Using them is an edit everyone gets, and nobody is asked again.
    let choose = |keep| {
        cues::choose(&mut b.lock().expect("lock"), &["fp1".to_owned()], keep).expect("choose");
    };
    choose(Keep::Own);
    assert_eq!(offered(&b), Vec::<String>::new());
    rounds(&b, &a, &store, 2).await;
    assert_eq!(
        (shown(&a, 1), shown(&b, 1)),
        ("A9 *0.5".into(), "A9 *0.5".into())
    );
    assert_eq!(offered(&a), Vec::<String>::new());

    // Undo puts both the cues and the question back.
    let song: Unchosen = serde_json::from_value(json!({
        "audioFp": "fp1",
        "own": [{"slot": 0, "start": 9.0, "name": "", "color": "", "main": false}],
        "used": [{"slot": 0, "start": 1.0, "name": "", "color": "", "main": false}],
    }))
    .expect("song");
    cues::unchoose(&mut b.lock().expect("lock"), &[song]).expect("undo");
    assert_eq!(offered(&b), ["fp1: A9 / A1"]);
    choose(Keep::Used);
    assert_eq!((copies(&b), shown(&b, 1)), (0, "A1".into()));
}

#[tokio::test]
async fn two_devices_sending_their_first_cues_at_once_lose_neither_set() {
    let store = Memory::default();
    let a = with_cues(&[Some(1.0)]);
    let b = unshared(&[Some(9.0)]);
    set_start(&b, 1, 0.5);
    share(&mut b.lock().expect("lock"));
    // Both find nothing, both send, and each meets the other's after its own went out.
    rounds(&a, &b, &store, 3).await;
    assert_eq!(shown(&a, 1), shown(&b, 1), "one set, the same on both");
    let mut found = offered(&a);
    found.extend(offered(&b));
    let expected = if shown(&a, 1) == "A1" {
        "fp1: A9 *0.5 / A1"
    } else {
        "fp1: A1 / A9 *0.5"
    };
    assert_eq!(
        found,
        [expected],
        "the set that is not used is offered once"
    );
}

#[tokio::test]
async fn cues_edited_before_the_first_sync_go_as_one_set() {
    let store = Memory::default();
    let a = with_cues(&[Some(1.0)]);
    let b = with_cues(&[Some(9.0)]);
    sync(&a, &store).await;
    // B has not synced since sharing was switched on: its edit takes its whole set along.
    set(&b, 1, 1, 10.0);
    assert_eq!(copies(&b), 0);
    rounds(&a, &b, &store, 3).await;
    assert_eq!(
        (shown(&a, 1), shown(&b, 1)),
        ("A9 B10".into(), "A9 B10".into())
    );
    assert_eq!(offered(&a), ["fp1: A1 / A9 B10"]);
}

#[tokio::test]
async fn an_edit_after_the_first_cues_were_shared_asks_nothing() {
    let store = Memory::default();
    let a = with_cues(&[Some(1.0)]);
    let b = device(1);
    rounds(&a, &b, &store, 2).await;
    set(&b, 1, 0, 2.0);
    rounds(&b, &a, &store, 2).await;
    assert_eq!(shown(&a, 1), "A2");
    assert_eq!(copies(&a) + copies(&b), 0);
}

#[tokio::test]
async fn a_sync_that_cannot_reach_the_library_settles_nothing() {
    let store = Memory::default();
    let a = with_cues(&[Some(1.0)]);
    set(&a, 1, 0, 1.0);
    sync(&a, &store).await;
    let b = with_cues(&[Some(9.0)]);
    let chunk = store
        .chunks
        .lock()
        .expect("lock")
        .iter_mut()
        .next()
        .map(|(_, bytes)| std::mem::replace(bytes, vec![1, 2, 3]))
        .expect("a's chunk");
    let failed = super::run(&b, &store).await;
    assert!(failed.error.is_some());
    assert_eq!((copies(&b), shown(&b, 1)), (1, "A9".into()));
    for bytes in store.chunks.lock().expect("lock").values_mut() {
        bytes.clone_from(&chunk);
    }
    sync(&b, &store).await;
    assert_eq!(offered(&b), ["fp1: A9 / A1"]);
}

#[tokio::test]
async fn leaving_keeps_the_cues_and_joining_again_asks_nothing_new() {
    let store = Memory::default();
    let a = with_cues(&[Some(1.0)]);
    let b = with_cues(&[Some(9.0)]);
    sync(&a, &store).await;
    sync(&a, &store).await;
    sync(&b, &store).await;
    assert_eq!(offered(&b), ["fp1: A9 / A1"]);
    membership::leave_local(&b.lock().expect("lock"), LeaveChoice::KeepCopy).expect("leave");
    assert_eq!(shown(&b, 1), "A1");
    assert_eq!(offered(&b), ["fp1: A9 / A1"], "still there to pick");
    cues::choose(
        &mut b.lock().expect("lock"),
        &["fp1".to_owned()],
        Keep::Used,
    )
    .expect("keep");
    let id: i64 = b
        .lock()
        .expect("lock")
        .query_row("SELECT id FROM sync_targets", params![], |r| r.get(0))
        .expect("target");
    db::set_target_role(
        &mut b.lock().expect("lock"),
        id,
        db::TargetRole::RemoteLibrary,
    )
    .expect("join again");
    sync(&b, &store).await;
    assert_eq!(copies(&b), 0);
}
