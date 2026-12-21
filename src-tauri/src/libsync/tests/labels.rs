//! A tag's icon and an item's export name travel like its name (`labels.rs`).

use std::sync::Mutex;

use rusqlite::{Connection, params};

use super::{Memory, device, library, local_device, open, playlist, row_id, run, share, tag};
use crate::labels::{self, ExportName, TagIcon};
use crate::libsync::{seed, share as sharing};

fn flame() -> TagIcon {
    serde_json::from_str(r#"{"kind":"emoji","emoji":"🔥"}"#).expect("icon")
}

fn export_name(text: &str) -> ExportName {
    ExportName::try_from(text.to_owned()).expect("name")
}

/// `(icon, export_name)` of the row with this name, as stored.
fn labels_of(conn: &Connection, table: &str, name: &str) -> (Option<String>, Option<String>) {
    let icon = if table == "tags" { "icon" } else { "NULL" };
    conn.query_row(
        &format!("SELECT {icon}, export_name FROM {table} WHERE name = ?1"),
        params![name],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .expect("row")
}

fn labels_on(db: &Mutex<Connection>, table: &str, name: &str) -> (Option<String>, Option<String>) {
    labels_of(&db.lock().expect("lock"), table, name)
}

async fn sync(db: &Mutex<Connection>, store: &Memory) {
    let sum = run(db, store).await;
    assert!(sum.error.is_none(), "{:?}", sum.error);
}

#[tokio::test]
async fn an_icon_and_export_names_reach_another_device_and_so_does_taking_them_away() {
    let store = Memory::default();
    let a = device(2);
    let b = device(2);
    tag(&a, "Genre/House", &[1]);
    let list = playlist(&a, "Warmup", &[2]);
    let house = row_id(&a, "tags", "Genre/House");
    {
        let conn = a.lock().expect("lock");
        labels::set_tag_icon(&conn, house, Some(&flame())).expect("icon");
        labels::set_export_name(&conn, "tag", house, Some(&export_name("House"))).expect("tag");
        labels::set_export_name(&conn, "playlist", list, Some(&export_name("01 Warmup")))
            .expect("playlist");
    }
    sync(&a, &store).await;
    sync(&b, &store).await;
    assert_eq!(
        labels_on(&b, "tags", "Genre/House"),
        labels_on(&a, "tags", "Genre/House")
    );
    let (icon, name) = labels_on(&b, "tags", "Genre/House");
    assert_eq!(TagIcon::from_column(icon.as_deref()), Some(flame()));
    assert_eq!(name.as_deref(), Some("House"));
    assert_eq!(
        labels_on(&b, "playlists", "Warmup").1.as_deref(),
        Some("01 Warmup")
    );

    let house = row_id(&b, "tags", "Genre/House");
    {
        let conn = b.lock().expect("lock");
        labels::set_tag_icon(&conn, house, None).expect("clear icon");
        labels::set_export_name(&conn, "tag", house, None).expect("clear name");
    }
    sync(&b, &store).await;
    sync(&a, &store).await;
    assert_eq!(labels_on(&a, "tags", "Genre/House"), (None, None));
    assert_eq!(
        labels_on(&a, "playlists", "Warmup").1.as_deref(),
        Some("01 Warmup")
    );
}

#[tokio::test]
async fn a_local_tag_keeps_its_icon_to_itself_until_it_is_shared() {
    let store = Memory::default();
    let a = local_device(1);
    let b = device(1);
    tag(&a, "Mine", &[1]);
    let id = row_id(&a, "tags", "Mine");
    labels::set_tag_icon(&a.lock().expect("lock"), id, Some(&flame())).expect("icon");
    sync(&a, &store).await;
    sync(&b, &store).await;
    let has_mine: bool = b
        .lock()
        .expect("lock")
        .query_row(
            "SELECT EXISTS (SELECT 1 FROM tags WHERE name = 'Mine')",
            [],
            |r| r.get(0),
        )
        .expect("query");
    assert!(!has_mine);

    sharing::share(
        &a.lock().expect("lock"),
        "tag",
        id,
        &std::collections::BTreeMap::new(),
    )
    .expect("share");
    sync(&a, &store).await;
    sync(&b, &store).await;
    let (icon, _) = labels_on(&b, "tags", "Mine");
    assert_eq!(TagIcon::from_column(icon.as_deref()), Some(flame()));
}

#[test]
fn icons_and_export_names_set_before_sharing_go_out_when_it_starts() {
    let mut conn = open();
    library(&conn, 1);
    crate::db::tag_tracks(&mut conn, "Peak", &[1]).expect("tag");
    let id: i64 = conn
        .query_row("SELECT id FROM tags WHERE name = 'Peak'", [], |r| r.get(0))
        .expect("id");
    labels::set_tag_icon(&conn, id, Some(&flame())).expect("icon");
    labels::set_export_name(&conn, "tag", id, Some(&export_name("PEAK"))).expect("name");
    let fields = |conn: &Connection| -> Vec<String> {
        conn.prepare(
            "SELECT f FROM oplog WHERE e = 'tag' AND f IN ('icon', 'export_name') ORDER BY f",
        )
        .expect("query")
        .query_map([], |r| r.get(0))
        .expect("rows")
        .collect::<Result<_, _>>()
        .expect("read")
    };
    assert!(
        fields(&conn).is_empty(),
        "nothing is written while sharing is off"
    );
    share(&mut conn);
    seed::seed(&mut conn).expect("seed");
    assert_eq!(fields(&conn), ["export_name", "icon"]);
    seed::seed(&mut conn).expect("seed again");
    assert_eq!(
        fields(&conn).len(),
        2,
        "what the log already holds is not sent again"
    );
}

/// The tags song `n` has on this device, by name.
fn tags_of_song(db: &Mutex<Connection>, n: usize) -> Vec<String> {
    let id = super::track(db, n);
    db.lock()
        .expect("lock")
        .prepare(
            "SELECT g.name FROM track_tags tt JOIN tags g ON g.id = tt.tag_id
             WHERE tt.track_id = ?1 ORDER BY g.name",
        )
        .expect("query")
        .query_map(params![id], |r| r.get(0))
        .expect("rows")
        .collect::<Result<_, _>>()
        .expect("read")
}

fn one_of_on(db: &Mutex<Connection>, name: &str) -> bool {
    db.lock()
        .expect("lock")
        .query_row(
            "SELECT one_of FROM tags WHERE name = ?1",
            params![name],
            |r| r.get(0),
        )
        .expect("row")
}

#[tokio::test]
async fn a_one_of_tag_reaches_another_device_and_its_songs_swap_subtags_there() {
    let store = Memory::default();
    let a = device(2);
    let b = device(2);
    tag(&a, "Energy/Mid", &[1, 2]);
    let energy = row_id(&a, "tags", "Energy");
    labels::set_tag_one_of(&a.lock().expect("lock"), energy, true).expect("one of");
    sync(&a, &store).await;
    sync(&b, &store).await;
    assert!(one_of_on(&b, "Energy"));

    tag(&b, "Energy/Low", &[1]);
    assert_eq!(tags_of_song(&b, 1), ["Energy/Low"]);
    assert_eq!(
        tags_of_song(&b, 2),
        ["Energy/Mid"],
        "only the songs tagged change"
    );
    sync(&b, &store).await;
    sync(&a, &store).await;
    assert_eq!(tags_of_song(&a, 1), ["Energy/Low"]);

    let energy = row_id(&b, "tags", "Energy");
    labels::set_tag_one_of(&b.lock().expect("lock"), energy, false).expect("ordinary");
    sync(&b, &store).await;
    sync(&a, &store).await;
    assert!(!one_of_on(&a, "Energy"));
    tag(&a, "Energy/Mid", &[1]);
    assert_eq!(tags_of_song(&a, 1), ["Energy/Low", "Energy/Mid"]);
}

#[test]
fn a_song_keeps_only_the_subtag_on_the_new_tags_branch() {
    let mut conn = open();
    let song = library(&conn, 1)[0];
    for name in [
        "Energy",
        "Energy/Mid",
        "Energy/Mid/Plus",
        "Energy/Low/Soft",
        "Genre/House",
    ] {
        crate::db::tag_tracks(&mut conn, name, &[song]).expect("tag");
    }
    let energy: i64 = conn
        .query_row("SELECT id FROM tags WHERE name = 'Energy'", [], |r| {
            r.get(0)
        })
        .expect("id");
    labels::set_tag_one_of(&conn, energy, true).expect("one of");

    let taken = crate::db::tag_tracks(&mut conn, "Energy/Low", &[song]).expect("tag");
    let mut names: Vec<&str> = taken.iter().map(|t| t.name.as_str()).collect();
    names.sort_unstable();
    assert_eq!(names, ["Energy/Mid", "Energy/Mid/Plus"]);
    let left: Vec<String> = conn
        .prepare(
            "SELECT g.name FROM track_tags tt JOIN tags g ON g.id = tt.tag_id
             WHERE tt.track_id = ?1 ORDER BY g.name",
        )
        .expect("query")
        .query_map(params![song], |r| r.get(0))
        .expect("rows")
        .collect::<Result<_, _>>()
        .expect("read");
    assert_eq!(
        left,
        ["Energy", "Energy/Low", "Energy/Low/Soft", "Genre/House"]
    );

    let kept = crate::db::tag_tracks_as(&mut conn, "Energy/Mid", &[song], false).expect("put back");
    assert!(kept.is_empty(), "putting a tag back takes nothing off");
}
