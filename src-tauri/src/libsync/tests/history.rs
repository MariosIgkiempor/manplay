//! The edit history (`history.rs`): this device's edits and other devices', with what each
//! field held before, and nothing for what a library simply had when it was shared.

use std::sync::Mutex;

use rusqlite::Connection;
use serde_json::json;

use super::{Memory, rename_device, run_both, started, tag, unjoined, untag};
use crate::libsync::history::{self, Entry, Query};
use crate::libsync::membership::{self, JoinChoice};

/// Two devices in one library: `a` ("Studio") started it with the tags `House` and `Peak`, `b`
/// is "Laptop".
async fn pair(store: &Memory) -> (Mutex<Connection>, Mutex<Connection>) {
    let (a, _) = started(store).await;
    let (b, id) = unjoined(3);
    rename_device(&b, "Laptop");
    let sum = membership::join(
        &b,
        membership::Home::Target(id),
        store,
        JoinChoice::Merge,
        "",
    )
    .await
    .expect("join");
    assert!(sum.error.is_none(), "{:?}", sum.error);
    assert!(run_both(&a, &b, store).await);
    (a, b)
}

fn entries(db: &Mutex<Connection>, query: &Query) -> Vec<Entry> {
    history::list(&db.lock().expect("lock"), query).expect("history")
}

fn all(db: &Mutex<Connection>) -> Vec<Entry> {
    entries(
        db,
        &Query {
            limit: 500,
            ..Query::default()
        },
    )
}

fn membership_of<'a>(list: &'a [Entry], tag: &str, fp: &str) -> Option<&'a Entry> {
    list.iter().find(|e| {
        e.kind == "track_tag"
            && e.item_name.as_deref() == Some(tag)
            && e.song.as_ref().is_some_and(|s| s.audio_fp == fp)
    })
}

/// The device that shares its library lists nothing for what the library had. A device joining
/// gets it as the first device's edits, as the list of changes shows it too.
#[tokio::test]
async fn what_a_library_had_when_it_was_shared_is_not_an_edit_there() {
    let store = Memory::default();
    let (a, _b) = pair(&store).await;
    let list = all(&a);
    assert!(
        membership_of(&list, "House", "fp1").is_none(),
        "the library's first tags are listed as edits: {list:?}"
    );
}

#[tokio::test]
async fn an_edit_is_listed_here_and_on_the_device_it_reaches_with_who_made_it() {
    let store = Memory::default();
    let (a, b) = pair(&store).await;
    tag(&b, "Deep", &[3]);
    assert!(run_both(&a, &b, &store).await);

    let mine = all(&b);
    let made = membership_of(&mine, "Deep", "fp3").expect("b lists its own edit");
    assert!(made.device.here);
    assert_eq!(made.device.name, "Laptop");
    assert_eq!(made.batch, None);
    assert_eq!(
        made.song.as_ref().and_then(|s| s.title.as_deref()),
        Some("s3")
    );

    let theirs = all(&a);
    let came = membership_of(&theirs, "Deep", "fp3").expect("a lists b's edit");
    assert!(!came.device.here);
    assert_eq!(came.device.name, "Laptop");
    assert!(came.batch.is_some(), "it came in with a sync");
    assert_eq!(came.value, made.value);
}

#[tokio::test]
async fn an_edit_keeps_what_the_field_held_before() {
    let store = Memory::default();
    let (a, b) = pair(&store).await;
    untag(&b, "House", 1);
    assert!(run_both(&a, &b, &store).await);

    for (name, list) in [("b", all(&b)), ("a", all(&a))] {
        let gone = list
            .iter()
            .find(|e| {
                e.kind == "track_tag"
                    && e.field == "present"
                    && e.value == json!(false)
                    && e.song.as_ref().is_some_and(|s| s.audio_fp == "fp1")
            })
            .expect("the untagging is listed");
        assert_eq!(gone.previous, Some(json!(true)), "{name}");
    }
}

#[tokio::test]
async fn the_history_narrows_to_a_song_a_device_and_pages_back() {
    let store = Memory::default();
    let (a, b) = pair(&store).await;
    tag(&b, "Deep", &[3]);
    tag(&a, "Late", &[2, 3]);
    assert!(run_both(&a, &b, &store).await);

    let song = entries(
        &a,
        &Query {
            song: Some("fp3".to_owned()),
            limit: 500,
            ..Query::default()
        },
    );
    assert_ne!(song.len(), 0);
    assert!(
        song.iter()
            .all(|e| e.song.as_ref().is_some_and(|s| s.audio_fp == "fp3"))
    );

    let laptop = all(&a)
        .into_iter()
        .find(|e| !e.device.here)
        .expect("an edit from b");
    let from_b = entries(
        &a,
        &Query {
            device: Some(laptop.device.id.clone()),
            limit: 500,
            ..Query::default()
        },
    );
    assert!(from_b.iter().all(|e| e.device.id == laptop.device.id));

    let newest = all(&a);
    let first = entries(
        &a,
        &Query {
            limit: 1,
            ..Query::default()
        },
    );
    let next = entries(
        &a,
        &Query {
            before: Some(first[0].n),
            limit: 1,
            ..Query::default()
        },
    );
    assert_eq!([first[0].n, next[0].n], [newest[0].n, newest[1].n]);
}

#[tokio::test]
async fn edits_older_than_the_keeping_time_are_forgotten() {
    let store = Memory::default();
    let (a, b) = pair(&store).await;
    tag(&a, "Late", &[2]);
    let conn = a.lock().expect("lock");
    let newest = history::list(
        &conn,
        &Query {
            limit: 1,
            ..Query::default()
        },
    )
    .expect("list")[0]
        .at;
    history::prune(&conn, newest + history::KEEP_SECONDS).expect("prune");
    assert_eq!(
        history::list(
            &conn,
            &Query {
                limit: 1,
                ..Query::default()
            }
        )
        .expect("list")[0]
            .at,
        newest,
        "an edit exactly at the limit stays"
    );
    history::prune(&conn, newest + history::KEEP_SECONDS + 1).expect("prune");
    let left = history::list(
        &conn,
        &Query {
            limit: 1,
            ..Query::default()
        },
    )
    .expect("list");
    assert_eq!(left.len(), 0);
    drop(conn);
    drop(b);
}
