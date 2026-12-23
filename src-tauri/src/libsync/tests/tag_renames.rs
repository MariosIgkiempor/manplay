//! A renamed tag stays the same tag (`db::migrate_tags`): its row, its uid and what names it, here
//! and on every device. Only a name another tag has merges two.

use std::sync::Mutex;

use rusqlite::{Connection, params};

use super::{
    Memory, clashes, device, local_device, row_id, run_both_shared, shown, smart, smart_shown, tag,
    uid_of,
};
use crate::db;
use crate::labels::{self, ExportName, TagIcon};
use crate::libsync::history;
use crate::libsync::journal::{self, Change, Standing};
use crate::libsync::{clock, share, state};
use crate::smart_tree::store;
use crate::smart_tree::{FolderKind, FolderName, TagOrder, TagPath, outline};

fn rename(db: &Mutex<Connection>, from: &[&str], to: &str) {
    let from: Vec<String> = from.iter().map(|&name| name.to_owned()).collect();
    db::migrate_tags(&mut db.lock().expect("lock"), &from, Some(to)).expect("rename");
}

/// Every tag as `name scope`, in the order of the names.
fn tags(db: &Mutex<Connection>) -> Vec<String> {
    db.lock()
        .expect("lock")
        .prepare("SELECT name || ' ' || scope FROM tags ORDER BY name")
        .expect("tags")
        .query_map([], |r| r.get(0))
        .expect("rows")
        .collect::<Result<_, _>>()
        .expect("row")
}

/// The songs tagged with exactly this tag, by audio.
fn songs(db: &Mutex<Connection>, name: &str) -> Vec<String> {
    db.lock()
        .expect("lock")
        .prepare(
            "SELECT t.audio_fp FROM track_tags tt JOIN tags g ON g.id = tt.tag_id
             JOIN tracks t ON t.id = tt.track_id WHERE g.name = ?1 ORDER BY t.audio_fp",
        )
        .expect("songs")
        .query_map(params![name], |r| r.get(0))
        .expect("rows")
        .collect::<Result<_, _>>()
        .expect("row")
}

/// Pairs of a tag and its other name, or who has it.
type Names = &'static [(&'static str, &'static str)];

/// What makes a tag the one it is: its row id and its uid.
fn identity(db: &Mutex<Connection>, name: &str) -> (i64, String) {
    (row_id(db, "tags", name), uid_of(db, "tags", name))
}

/// Everything a tag's row holds besides its name.
#[derive(Debug, PartialEq)]
struct Kept {
    id: i64,
    uid: String,
    scope: String,
    hidden: bool,
    icon: Option<String>,
    export_name: Option<String>,
    one_of: bool,
}

fn kept(db: &Mutex<Connection>, name: &str) -> Kept {
    db.lock()
        .expect("lock")
        .query_row(
            "SELECT id, uid, scope, hidden, icon, export_name, one_of FROM tags WHERE name = ?1",
            params![name],
            |r| {
                Ok(Kept {
                    id: r.get(0)?,
                    uid: r.get(1)?,
                    scope: r.get(2)?,
                    hidden: r.get(3)?,
                    icon: r.get(4)?,
                    export_name: r.get(5)?,
                    one_of: r.get(6)?,
                })
            },
        )
        .expect("the tag")
}

/// Gives the tag an icon, an export name, one subtag per song, and hides it.
fn dress(db: &Mutex<Connection>, name: &str) {
    let id = row_id(db, "tags", name);
    let conn = db.lock().expect("lock");
    let flame: TagIcon = serde_json::from_str(r#"{"kind":"emoji","emoji":"🔥"}"#).expect("icon");
    labels::set_tag_icon(&conn, id, Some(&flame)).expect("icon");
    let export_name = ExportName::try_from("01 House".to_owned()).expect("name");
    labels::set_export_name(&conn, "tag", id, Some(&export_name)).expect("export name");
    labels::set_tag_one_of(&conn, id, true).expect("one of");
    share::set_hidden(&conn, "tag", id, true).expect("hidden");
}

fn group_by(db: &Mutex<Connection>, title: &str, by: &str) {
    let title = FolderName::try_from(title.to_owned()).expect("a folder name");
    let by = vec![TagPath(by.to_owned())];
    store::create_folder(
        &db.lock().expect("lock"),
        &title,
        None,
        &FolderKind::Grouped { by },
    )
    .expect("folder");
}

fn tree(db: &Mutex<Connection>) -> Vec<String> {
    outline(&store::tree(&db.lock().expect("lock"), &TagOrder::default()).expect("tree"))
}

/// The changes the last sync brought to this device.
fn last_changes(db: &Mutex<Connection>) -> Vec<Change> {
    journal::list(&db.lock().expect("lock"), clock::now_ms())
        .expect("list")
        .into_iter()
        .next()
        .expect("a sync")
        .changes
}

#[test]
fn a_renamed_tag_keeps_its_row_and_everything_that_names_it() {
    // (the tag, its new name): another word, another branch, the top level.
    let cases = [
        ("Genre/House", "Genre/Deep House"),
        ("Genre/House", "Mood/House"),
        ("Genre/House", "House"),
        ("Genre/House", "Genre/house"),
    ];
    for (from, to) in cases {
        let a = device(3);
        tag(&a, from, &[1, 2]);
        tag(&a, "Genre/House/Dub", &[3]);
        dress(&a, from);
        smart(&a, "Rule", &[from]);
        group_by(&a, "By house", from);
        let before = kept(&a, from);

        rename(&a, &[from], to);

        assert_eq!(kept(&a, to), before, "{from} to {to}");
        assert_eq!(songs(&a, to), ["fp1", "fp2"], "{from} to {to}");
        assert_eq!(
            smart_shown(&a),
            format!("Rule [\"{to}\"] -> [\"fp1\", \"fp2\", \"fp3\"]")
        );
        assert!(
            tree(&a)
                .iter()
                .any(|line| line.starts_with(&format!("[By house: {to}"))),
            "{:?}",
            tree(&a)
        );
    }
}

#[tokio::test]
async fn every_tag_below_a_renamed_one_stays_itself_on_both_devices() {
    // (the tag renamed, its new name, each tag before and after). The last two move a tag onto a
    // name another tag of the same move has.
    let cases: [(&str, &str, Names); 4] = [
        (
            "Genre",
            "Style",
            &[
                ("Genre", "Style"),
                ("Genre/House", "Style/House"),
                ("Genre/House/Deep", "Style/House/Deep"),
            ],
        ),
        (
            "Genre/House",
            "Mood/House",
            &[
                ("Genre", "Genre"),
                ("Genre/House", "Mood/House"),
                ("Genre/House/Deep", "Mood/House/Deep"),
            ],
        ),
        (
            "Genre",
            "Genre/House",
            &[
                ("Genre", "Genre/House"),
                ("Genre/House", "Genre/House/House"),
                ("Genre/House/Deep", "Genre/House/House/Deep"),
            ],
        ),
        (
            "Genre/House",
            "Genre/House/Deep",
            &[
                ("Genre/House", "Genre/House/Deep"),
                ("Genre/House/Deep", "Genre/House/Deep/Deep"),
            ],
        ),
    ];
    for (from, to, moved) in cases {
        let store = Memory::default();
        let (a, b) = (device(3), device(3));
        tag(&a, "Genre/House/Deep", &[1]);
        tag(&a, "Genre/House", &[2]);
        tag(&a, "Genre", &[3]);
        run_both_shared(&a, &b, &store).await;
        let before = [&a, &b].map(|db| {
            let tags = moved.iter().map(|(old, _)| identity(db, old));
            tags.collect::<Vec<_>>()
        });

        rename(&a, &[from], to);
        run_both_shared(&a, &b, &store).await;

        for (db, before) in [&a, &b].into_iter().zip(before) {
            let after: Vec<_> = moved.iter().map(|(_, new)| identity(db, new)).collect();
            assert_eq!(after, before, "{from} to {to}");
        }
        assert_eq!(shown(&a), shown(&b), "{from} to {to}");
        assert_eq!(clashes::count(&b.lock().expect("lock")).expect("count"), 0);
    }
}

#[test]
fn a_name_another_tag_has_still_merges() {
    let a = device(3);
    tag(&a, "Genre/House/Deep", &[1]);
    tag(&a, "Genre/House", &[2]);
    tag(&a, "Style/House", &[3]);
    let target = identity(&a, "Style/House");
    let gone = uid_of(&a, "tags", "Genre/House");
    let moved = identity(&a, "Genre/House/Deep");

    rename(&a, &["Genre/House"], "style/HOUSE");

    assert_eq!(identity(&a, "Style/House"), target);
    assert_eq!(songs(&a, "Style/House"), ["fp2", "fp3"]);
    assert_eq!(
        state::merge_target(&a.lock().expect("lock"), "tag", &gone).expect("merge"),
        target.1
    );
    // Only the name that was taken merged: the tag below it is still itself.
    assert_eq!(identity(&a, "Style/House/Deep"), moved);
}

#[test]
fn several_tags_moved_to_one_new_name_become_the_first() {
    let a = device(3);
    tag(&a, "Hard", &[1]);
    tag(&a, "Fast", &[2]);
    let first = identity(&a, "Hard");
    rename(&a, &["Hard", "Fast"], "Peak");
    assert_eq!(tags(&a), ["Peak shared"]);
    assert_eq!(identity(&a, "Peak"), first);
    assert_eq!(songs(&a, "Peak"), ["fp1", "fp2"]);
}

#[test]
fn a_rename_leaves_who_sees_a_tag_as_it_was_unless_it_goes_under_a_private_one() {
    // (what holds, tags already there and who has them, the tag renamed, its new name, the tags after it)
    let cases: [(&str, Names, &str, &str, &[&str]); 5] = [
        (
            "a private tag is not shared by its new name",
            &[("Mine", "local")],
            "Mine",
            "Sets/Mine",
            &["Sets local", "Sets/Mine local"],
        ),
        (
            "nor by a shared tag above it",
            &[("Mine", "local"), ("Sets", "shared")],
            "Mine",
            "Sets/Mine",
            &["Sets shared", "Sets/Mine local"],
        ),
        (
            "a shared tag stays shared, with the new level above it",
            &[("House", "shared")],
            "House",
            "Genre/House",
            &["Genre shared", "Genre/House shared"],
        ),
        (
            "under a private tag it is private: others never get the level above it",
            &[("House/Deep", "shared"), ("Mine", "local")],
            "House",
            "Mine/House",
            &["Mine local", "Mine/House local", "Mine/House/Deep local"],
        ),
        (
            "the level a tag leaves for one below it is there for the same people",
            &[("House", "shared")],
            "House",
            "House/Deep",
            &["House shared", "House/Deep shared"],
        ),
    ];
    for (what, there, from, to, after) in cases {
        let a = device(1);
        for (name, scope) in there {
            db::create_tag(&mut a.lock().expect("lock"), name, Some(scope)).expect("tag");
        }
        let id = row_id(&a, "tags", from);
        rename(&a, &[from], to);
        assert_eq!(tags(&a), after, "{what}");
        assert_eq!(row_id(&a, "tags", to), id, "{what}");
    }
}

#[test]
fn a_shared_tag_below_a_private_one_that_is_renamed_stays_shared() {
    let a = local_device(1);
    tag(&a, "Genre", &[]);
    a.lock()
        .expect("lock")
        .execute(
            "INSERT INTO tags (name, uid, scope) VALUES ('Genre/House', 'house', 'shared')",
            [],
        )
        .expect("a shared tag whose parent is only here");
    rename(&a, &["Genre"], "Style");
    assert_eq!(tags(&a), ["Style local", "Style/House shared"]);
}

#[test]
fn a_private_and_a_shared_tag_moved_to_one_new_name_stay_with_everyone() {
    let a = device(2);
    db::create_tag(&mut a.lock().expect("lock"), "Mine", Some("local")).expect("tag");
    tag(&a, "Mine", &[1]);
    tag(&a, "Ours", &[2]);
    let ours = identity(&a, "Ours");
    rename(&a, &["Mine", "Ours"], "Peak");
    assert_eq!(tags(&a), ["Peak shared"]);
    assert_eq!(identity(&a, "Peak"), ours);
    assert_eq!(songs(&a, "Peak"), ["fp1", "fp2"]);
}

#[tokio::test]
async fn a_rename_reaches_another_device_as_the_same_tag() {
    let store = Memory::default();
    let (a, b) = (device(3), device(3));
    tag(&a, "Genre/House/Deep", &[1]);
    tag(&a, "Genre/House", &[2]);
    dress(&a, "Genre/House");
    run_both_shared(&a, &b, &store).await;
    smart(&b, "Rule", &["Genre/House"]);
    let before: Vec<_> = ["Genre", "Genre/House", "Genre/House/Deep"]
        .map(|name| identity(&b, name))
        .into();
    let icon = kept(&b, "Genre/House").icon;
    assert!(icon.is_some());

    rename(&a, &["Genre"], "Style");
    // B tags a song before it has heard of the new name.
    tag(&b, "Genre/House", &[3]);
    run_both_shared(&a, &b, &store).await;

    assert_eq!(shown(&a), shown(&b));
    for (name, before) in ["Style", "Style/House", "Style/House/Deep"]
        .into_iter()
        .zip(before)
    {
        assert_eq!(identity(&b, name), before, "{name} on B");
        assert_eq!(uid_of(&a, "tags", name), before.1, "{name} on A");
    }
    assert_eq!(songs(&a, "Style/House"), ["fp2", "fp3"]);
    assert_eq!(songs(&b, "Style/House"), ["fp2", "fp3"]);
    assert_eq!(kept(&b, "Style/House").icon, icon);
    assert_eq!(
        smart_shown(&b),
        "Rule [\"Style/House\"] -> [\"fp1\", \"fp2\", \"fp3\"]"
    );
    assert_eq!(tags(&b).len(), 3, "{:?}", tags(&b));
}

#[tokio::test]
async fn two_devices_renaming_one_tag_agree_on_one_name() {
    let store = Memory::default();
    let (a, b) = (device(2), device(2));
    tag(&a, "Peak", &[1, 2]);
    run_both_shared(&a, &b, &store).await;
    let uid = uid_of(&a, "tags", "Peak");

    rename(&a, &["Peak"], "Banger");
    rename(&b, &["Peak"], "Anthem");
    run_both_shared(&a, &b, &store).await;

    assert_eq!(shown(&a), shown(&b));
    assert_eq!(tags(&a).len(), 1, "{:?}", tags(&a));
    // The later rename stands.
    assert_eq!(uid_of(&a, "tags", "Anthem"), uid);
    assert_eq!(songs(&a, "Anthem"), ["fp1", "fp2"]);
}

/// The new tag keeps the path it was made with, so it is no longer below the renamed one: both
/// devices show `Genre/House/Deep` as a tag of its own beside `Style/House`, with no tag at the
/// levels above it, and the user moves it if they want it there.
#[tokio::test]
async fn a_tag_added_below_the_old_name_meanwhile_keeps_the_old_path() {
    let store = Memory::default();
    let (a, b) = (device(2), device(2));
    tag(&a, "Genre/House", &[1]);
    run_both_shared(&a, &b, &store).await;
    let house = uid_of(&a, "tags", "Genre/House");

    rename(&a, &["Genre"], "Style");
    tag(&b, "Genre/House/Deep", &[2]);
    let deep = uid_of(&b, "tags", "Genre/House/Deep");
    run_both_shared(&a, &b, &store).await;

    assert_eq!(shown(&a), shown(&b));
    for db in [&a, &b] {
        assert_eq!(
            tags(db),
            [
                "Genre/House/Deep shared",
                "Style shared",
                "Style/House shared"
            ]
        );
        assert_eq!(uid_of(db, "tags", "Style/House"), house);
        assert_eq!(uid_of(db, "tags", "Genre/House/Deep"), deep);
        assert_eq!(songs(db, "Genre/House/Deep"), ["fp2"]);
    }
    // Moved below the new name, it is the same tag still.
    rename(&b, &["Genre/House/Deep"], "Style/House/Deep");
    run_both_shared(&a, &b, &store).await;
    assert_eq!(shown(&a), shown(&b));
    assert_eq!(uid_of(&a, "tags", "Style/House/Deep"), deep);
}

#[tokio::test]
async fn an_empty_level_made_here_gives_way_to_a_shared_tag_renamed_onto_it() {
    let store = Memory::default();
    let (a, b) = (device(2), device(2));
    tag(&a, "Old", &[1]);
    run_both_shared(&a, &b, &store).await;
    // Levels B made for itself, as `restore_tag_parents` does: nothing private is in them.
    db::create_tag(&mut b.lock().expect("lock"), "New/Sub", Some("local")).expect("tag");
    tag(&a, "Old/Sub", &[2]);
    rename(&a, &["Old"], "New");
    run_both_shared(&a, &b, &store).await;

    assert_eq!(
        clashes::count(&b.lock().expect("lock")).expect("count"),
        0,
        "no clash to settle"
    );
    assert_eq!(shown(&a), shown(&b));
    assert_eq!(tags(&b), ["New shared", "New/Sub shared"]);
}

#[tokio::test]
async fn a_rename_reads_as_one_on_the_changes_and_history_pages() {
    let store = Memory::default();
    let (a, b) = (device(2), device(2));
    tag(&a, "Genre/House", &[1]);
    run_both_shared(&a, &b, &store).await;

    rename(&a, &["Genre/House"], "Mood/House");
    run_both_shared(&a, &b, &store).await;

    let changes = last_changes(&b);
    let said: Vec<_> = changes
        .iter()
        .map(|c| {
            (
                c.name.as_str(),
                c.standing,
                c.renamed_from.as_deref(),
                c.merged_into.as_deref(),
                c.songs_added,
            )
        })
        .collect();
    assert_eq!(
        said,
        [
            (
                "Mood/House",
                Standing::Existing,
                Some("Genre/House"),
                None,
                0
            ),
            ("Mood", Standing::Created, None, None, 0),
        ]
    );

    for db in [&a, &b] {
        let query = history::Query {
            kinds: vec!["tag".to_owned()],
            limit: 2,
            ..history::Query::default()
        };
        let edits = history::list(&db.lock().expect("lock"), &query).expect("history");
        let renamed = edits
            .iter()
            .find(|e| e.previous.is_some())
            .expect("the rename is listed");
        assert_eq!(renamed.field, "name");
        assert_eq!(renamed.previous, Some("Genre/House".into()));
        assert_eq!(renamed.value, "Mood/House");
        assert_eq!(renamed.item_name.as_deref(), Some("Mood/House"));
    }
}
