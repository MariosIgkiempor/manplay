//! Folders of smart playlists (`smart_tree/store.rs`): the edits, what they refuse, and the same
//! tree on every device.

use std::sync::Mutex;

use rusqlite::{Connection, params};

use super::{
    Memory, delete_tag_named, device, local_device, row_id, run_both, safe_at, scopes, smart,
    started, tag, unjoined,
};
use crate::db;
use crate::error::Error;
use crate::labels::{self, ExportNames};
use crate::libsync::journal::{self, Standing};
use crate::libsync::membership::{self, JoinChoice, LeaveChoice};
use crate::libsync::{clock, share, snapshot};
use crate::smart::{Of, Rules, SmartSave};
use crate::smart_name::Naming;
use crate::smart_tree::store::{self, Place, SmartItem};
use crate::smart_tree::{FolderId, FolderKind, FolderName, ListId, TagPath, outline};
use crate::usb_export::Origin;

const TAGS: [&str; 6] = [
    "Genre/House",
    "Genre/Techno",
    "Genre/Techno/Dub",
    "Energy/Mellow",
    "Energy/Peak",
    "Vocals/Instrumental",
];

fn tree(db: &Mutex<Connection>) -> Vec<String> {
    outline(&store::tree(&db.lock().expect("lock")).expect("tree"))
}

fn name(text: &str) -> FolderName {
    FolderName::try_from(text.to_owned()).expect("a folder name")
}

fn grouped(by: &[&str]) -> FolderKind {
    FolderKind::Grouped { by: paths(by) }
}

fn paths(tags: &[&str]) -> Vec<TagPath> {
    tags.iter().map(|&t| TagPath(t.to_owned())).collect()
}

fn folder_in(
    db: &Mutex<Connection>,
    title: &str,
    parent: Option<&FolderId>,
    kind: &FolderKind,
) -> Result<FolderId, Error> {
    store::create_folder(&db.lock().expect("lock"), &name(title), parent, kind)
}

fn folder(db: &Mutex<Connection>, title: &str) -> FolderId {
    folder_in(db, title, None, &FolderKind::Hand).expect("folder")
}

fn group_by(db: &Mutex<Connection>, title: &str, by: &[&str]) -> FolderId {
    folder_in(db, title, None, &grouped(by)).expect("folder")
}

/// A smart playlist named after its tags.
fn made(db: &Mutex<Connection>, tags: &[&str]) -> SmartItem {
    let saved = db::save_smart_playlist(
        &db.lock().expect("lock"),
        &SmartSave {
            id: 0,
            name: String::new(),
            rules: Rules::tagged(Of::All, tags),
            naming: Naming::Generated { icons: false },
        },
    )
    .expect("save");
    SmartItem::List {
        id: ListId(saved.id),
    }
}

/// The playlist by that name on this device.
fn list(db: &Mutex<Connection>, name: &str) -> SmartItem {
    SmartItem::List {
        id: ListId(row_id(db, "smart_playlists", name)),
    }
}

fn put(
    db: &Mutex<Connection>,
    item: &SmartItem,
    parent: Option<&FolderId>,
    place: &Place,
) -> Result<(), Error> {
    store::move_item(&db.lock().expect("lock"), item, parent, place)
}

fn as_item(id: &FolderId) -> SmartItem {
    SmartItem::Folder { id: id.clone() }
}

fn tagged_device() -> Mutex<Connection> {
    let db = device(1);
    for t in TAGS {
        tag(&db, t, &[1]);
    }
    db
}

/// Two devices in one library that has [`TAGS`] and the smart playlists `House`, `Techno` and
/// `House + Peak`.
async fn pair(store: &Memory) -> (Mutex<Connection>, Mutex<Connection>) {
    let (a, _) = started(store).await;
    for t in TAGS {
        tag(&a, t, &[1]);
    }
    for tags in [
        &["Genre/House"][..],
        &["Genre/Techno"],
        &["Genre/House", "Energy/Peak"],
    ] {
        made(&a, tags);
    }
    let b = joined(store, JoinChoice::Merge).await;
    assert!(run_both(&a, &b, store).await);
    (a, b)
}

async fn joined(store: &Memory, choice: JoinChoice) -> Mutex<Connection> {
    let (db, id) = unjoined(3);
    let sum = membership::join(&db, membership::Home::Target(id), store, choice, "")
        .await
        .expect("join");
    assert!(sum.error.is_none(), "{:?}", sum.error);
    db
}

// ---- the edits ----------------------------------------------------------------------------------

#[test]
fn new_folders_and_playlists_go_last_and_can_be_put_anywhere() {
    let db = tagged_device();
    let house = made(&db, &["Genre/House"]);
    let friday = folder(&db, "Friday");
    let techno = made(&db, &["Genre/Techno"]);
    assert_eq!(tree(&db), ["House", "[Friday]", "Techno"]);

    let cases = [
        (
            &techno,
            None,
            Place::First,
            vec!["Techno", "House", "[Friday]"],
        ),
        (
            &house,
            None,
            Place::After {
                item: as_item(&friday),
            },
            vec!["Techno", "[Friday]", "House"],
        ),
        (
            &house,
            Some(&friday),
            Place::Last,
            vec!["Techno", "[Friday]", "  House"],
        ),
        (
            &techno,
            Some(&friday),
            Place::Before {
                item: house.clone(),
            },
            vec!["[Friday]", "  Techno", "  House"],
        ),
        (
            &techno,
            Some(&friday),
            Place::After {
                item: house.clone(),
            },
            vec!["[Friday]", "  House", "  Techno"],
        ),
        (
            &house,
            None,
            Place::Last,
            vec!["[Friday]", "  Techno", "House"],
        ),
    ];
    for (item, parent, place, want) in cases {
        put(&db, item, parent, &place).expect("move");
        assert_eq!(tree(&db), want, "{item:?} to {place:?}");
    }
}

#[test]
fn a_place_between_two_that_share_one_is_made() {
    let db = tagged_device();
    let house = made(&db, &["Genre/House"]);
    made(&db, &["Genre/Techno"]);
    let peak = made(&db, &["Energy/Peak"]);
    // As after two devices moved two lists to one spot, and with one never placed.
    db.lock()
        .expect("lock")
        .execute_batch(
            "UPDATE smart_playlists SET pos = 'V', uid = '1' WHERE name = 'House';
             UPDATE smart_playlists SET pos = 'V', uid = '2' WHERE name = 'Techno';
             UPDATE smart_playlists SET pos = NULL WHERE name = 'Peak';",
        )
        .expect("same place");
    assert_eq!(tree(&db), ["House", "Techno", "Peak"]);
    put(&db, &peak, None, &Place::After { item: house }).expect("move");
    assert_eq!(tree(&db), ["House", "Peak", "Techno"]);
}

#[test]
fn deleting_a_folder_leaves_what_it_held_where_it_was() {
    let db = tagged_device();
    let first = made(&db, &["Genre/House"]);
    let outer = folder(&db, "Outer");
    let last = made(&db, &["Vocals/Instrumental"]);
    let inner = folder_in(&db, "Inner", Some(&outer), &FolderKind::Hand).expect("folder");
    let peak = made(&db, &["Energy/Peak"]);
    put(&db, &peak, Some(&outer), &Place::Last).expect("move");
    let mellow = made(&db, &["Energy/Mellow"]);
    put(&db, &mellow, Some(&inner), &Place::Last).expect("move");
    assert_eq!(
        tree(&db),
        [
            "House",
            "[Outer]",
            "  [Inner]",
            "    Mellow",
            "  Peak",
            "Instrumental"
        ]
    );
    store::delete_folder(&db.lock().expect("lock"), &outer).expect("delete");
    assert_eq!(
        tree(&db),
        ["House", "[Inner]", "  Mellow", "Peak", "Instrumental"]
    );
    // A "Group by" folder gives what it claimed back to the places it had.
    let by_genre = group_by(&db, "By genre", &["Genre"]);
    assert_eq!(tree(&db)[0], "[Inner]");
    store::delete_folder(&db.lock().expect("lock"), &by_genre).expect("delete");
    assert_eq!(
        tree(&db),
        ["House", "[Inner]", "  Mellow", "Peak", "Instrumental"]
    );
    for item in [first, last] {
        put(&db, &item, Some(&inner), &Place::Last).expect("still there");
    }
}

type Edit<'a> = Box<dyn Fn(&Connection) -> Result<(), Error> + 'a>;

/// What an edit cannot do, each with a word its message has to say.
#[test]
#[allow(clippy::too_many_lines)] // one line a refusal
fn edits_that_cannot_be_are_refused_and_change_nothing() {
    let db = tagged_device();
    let house = made(&db, &["Genre/House"]);
    let peak = made(&db, &["Energy/Peak"]);
    let friday = folder(&db, "Friday");
    let inner = folder_in(&db, "Inner", Some(&friday), &FolderKind::Hand).expect("folder");
    let by_genre = group_by(&db, "By genre", &["Genre", "Energy"]);
    let gone = FolderId("gone".to_owned());
    let gone_list = SmartItem::List { id: ListId(999) };
    let before = tree(&db);
    let last = Place::Last;
    let conn = db.lock().expect("lock");
    let moves = |item: &SmartItem, parent: Option<&FolderId>, place: &Place| -> Edit<'_> {
        let (item, parent, place) = (item.clone(), parent.cloned(), place.clone());
        Box::new(move |c| store::move_item(c, &item, parent.as_ref(), &place))
    };
    let creates = |parent: Option<&FolderId>, kind: FolderKind| -> Edit<'_> {
        let parent = parent.cloned();
        Box::new(move |c| store::create_folder(c, &name("New"), parent.as_ref(), &kind).map(|_| ()))
    };
    let cases: Vec<(&str, Edit<'_>, &str)> = vec![
        (
            "a list into a Group by",
            moves(&peak, Some(&by_genre), &last),
            "filled by its tags",
        ),
        (
            "a folder into a Group by",
            moves(&as_item(&friday), Some(&by_genre), &last),
            "filled by its tags",
        ),
        (
            "a claimed list to the top",
            moves(&house, None, &last),
            "By genre",
        ),
        (
            "a folder into itself",
            moves(&as_item(&friday), Some(&friday), &last),
            "inside itself",
        ),
        (
            "a folder into one below it",
            moves(&as_item(&friday), Some(&inner), &last),
            "inside itself",
        ),
        (
            "into a folder that is gone",
            moves(&peak, Some(&gone), &last),
            "no longer exists",
        ),
        (
            "a list that is gone",
            moves(&gone_list, None, &last),
            "no longer exists",
        ),
        (
            "a folder that is gone",
            moves(&as_item(&gone), None, &last),
            "no longer exists",
        ),
        (
            "beside something in another folder",
            moves(
                &peak,
                None,
                &Place::Before {
                    item: as_item(&inner),
                },
            ),
            "no longer there",
        ),
        (
            "beside itself",
            moves(&peak, None, &Place::After { item: peak.clone() }),
            "no longer there",
        ),
        (
            "a folder in a Group by",
            creates(Some(&by_genre), FolderKind::Hand),
            "filled by its tags",
        ),
        (
            "a folder in one that is gone",
            creates(Some(&gone), FolderKind::Hand),
            "no longer exists",
        ),
        (
            "grouping by nothing",
            creates(None, grouped(&[])),
            "at least one tag",
        ),
        (
            "grouping by a tag that is not there",
            creates(None, grouped(&["Mood"])),
            "no tag “Mood”",
        ),
        (
            "grouping by a tag twice",
            creates(None, grouped(&["Genre", "genre"])),
            "twice",
        ),
        (
            "branches for a folder made by hand",
            Box::new(|c| store::set_group_by(c, &friday, &paths(&["Genre"]))),
            "Only a “Group by” folder",
        ),
        (
            "no branches for a Group by",
            Box::new(|c| store::set_group_by(c, &by_genre, &[])),
            "at least one tag",
        ),
        (
            "renaming one that is gone",
            Box::new(|c| store::rename_folder(c, &gone, &name("New"))),
            "no longer exists",
        ),
        (
            "deleting one that is gone",
            Box::new(|c| store::delete_folder(c, &gone)),
            "no longer exists",
        ),
    ];
    for (what, edit, says) in &cases {
        let refused = edit(&conn).expect_err(what).to_string();
        assert!(refused.contains(says), "{what}: {refused}");
        let now = outline(&store::tree(&conn).expect("tree"));
        assert_eq!(now, before, "{what}");
    }
}

#[test]
fn a_list_taken_out_of_a_folder_goes_back_to_the_group_by_that_claims_it() {
    let db = tagged_device();
    let house = made(&db, &["Genre/House"]);
    group_by(&db, "By genre", &["Genre"]);
    let friday = folder(&db, "Friday");
    put(&db, &house, Some(&friday), &Place::Last).expect("keep it out");
    assert_eq!(tree(&db), ["[By genre: Genre]", "[Friday]", "  House"]);
    put(&db, &house, None, &Place::Last).expect("give it back");
    assert_eq!(
        tree(&db),
        ["[By genre: Genre]", "  <House>", "    House", "[Friday]"]
    );
}

#[test]
fn hidden_playlists_are_not_in_the_tree_and_exports_have_them_last() {
    let db = tagged_device();
    made(&db, &["Genre/House", "Energy/Peak"]);
    made(&db, &["Genre/Techno"]);
    group_by(&db, "By genre", &["Genre"]);
    let id = row_id(&db, "smart_playlists", "House + Peak");
    let conn = db.lock().expect("lock");
    let flat = |conn: &Connection| -> Vec<String> {
        store::export_places(conn, &ExportNames::load(conn).expect("names"))
            .expect("places")
            .iter()
            .map(store::ExportPlace::flat_name)
            .collect()
    };
    assert_eq!(
        flat(&conn),
        ["By genre › House › Peak", "By genre › Techno › Techno"]
    );
    let export_name = labels::ExportName::try_from("Banger".to_owned()).expect("name");
    labels::set_export_name(&conn, "smart_playlist", id, Some(&export_name)).expect("name");
    assert_eq!(flat(&conn)[0], "By genre › House › Banger");
    share::set_hidden(&conn, "smart_playlist", id, true).expect("hide");
    assert_eq!(flat(&conn), ["By genre › Techno › Techno", "Banger"]);
    assert_eq!(
        outline(&store::tree(&conn).expect("tree")),
        ["[By genre: Genre]", "  <Techno>", "    Techno"]
    );
}

#[test]
fn every_export_takes_the_chosen_ones_in_the_order_of_the_tree() {
    let db = tagged_device();
    let ids: Vec<i64> = [
        &["Genre/Techno"][..],
        &["Genre/House", "Energy/Peak"],
        &["Energy/Mellow"],
        &["Genre/House", "Vocals/Instrumental"],
    ]
    .iter()
    .map(|tags| match made(&db, tags) {
        SmartItem::List { id } => id.0,
        SmartItem::Folder { .. } => 0,
    })
    .collect();
    group_by(&db, "By genre", &["Genre"]);
    let friday = folder(&db, "Friday");
    put(&db, &list(&db, "Mellow"), Some(&friday), &Place::Last).expect("move");
    let conn = db.lock().expect("lock");
    let selection = db::ExportSelection {
        smart: vec![ids[0], ids[2], ids[1]],
        ..db::ExportSelection::default()
    };
    let on_a_drive: Vec<(Vec<String>, String, String)> =
        crate::usb_playlists(&conn, &[], &selection)
            .expect("playlists")
            .into_iter()
            .map(|p| (p.folders, p.name, p.whole_name))
            .collect();
    let row = |folders: &[&str], name: &str, whole: &str| {
        let folders = folders.iter().map(|f| (*f).to_owned()).collect();
        (folders, name.to_owned(), whole.to_owned())
    };
    assert_eq!(
        on_a_drive,
        [
            row(&["By genre", "House"], "Peak", "House + Peak"),
            row(&["By genre", "Techno"], "Techno", "Techno"),
            row(&["Friday"], "Mellow", "Mellow"),
        ]
    );
    let on_jellyfin: Vec<String> = crate::jellyfin_wanted(&conn, &selection)
        .expect("playlists")
        .into_iter()
        .map(|p| p.name)
        .collect();
    assert_eq!(
        on_jellyfin,
        [
            "By genre › House › Peak",
            "By genre › Techno › Techno",
            "Friday › Mellow"
        ]
    );
}

#[test]
fn two_that_say_the_same_in_a_folder_are_exported_by_their_whole_names() {
    let db = tagged_device();
    made(&db, &["Genre/House", "Energy/Peak"]);
    let by_hand = SmartSave {
        id: 0,
        name: "Peak".to_owned(),
        rules: Rules::tagged(Of::All, &["Genre/House", "Vocals/Instrumental"]),
        naming: Naming::ByHand,
    };
    db::save_smart_playlist(&db.lock().expect("lock"), &by_hand).expect("save");
    group_by(&db, "By genre", &["Genre"]);
    let conn = db.lock().expect("lock");
    let mut names: Vec<String> =
        store::export_places(&conn, &ExportNames::load(&conn).expect("names"))
            .expect("places")
            .iter()
            .map(store::ExportPlace::flat_name)
            .collect();
    names.sort();
    assert_eq!(
        names,
        ["By genre › House › House + Peak", "By genre › House › Peak"]
    );
}

#[test]
fn exports_put_a_groups_emoji_in_place_of_its_words() {
    let db = tagged_device();
    made(&db, &["Genre/House", "Energy/Peak"]);
    group_by(&db, "By genre", &["Genre"]);
    let conn = db.lock().expect("lock");
    let words = |conn: &Connection| -> Vec<String> {
        let id = crate::db::smart_playlists(conn).expect("smart")[0].id;
        labels::word_tags(conn, &[Origin::Smart { id }])
            .expect("word tags")
            .into_iter()
            .map(|w| w.path)
            .collect()
    };
    assert_eq!(words(&conn), ["Genre/House"], "named by its folder");
    let house = conn
        .query_row("SELECT id FROM tags WHERE name = 'Genre/House'", [], |r| {
            r.get(0)
        })
        .expect("tag");
    let icon =
        serde_json::from_value(serde_json::json!({"kind": "emoji", "emoji": "🏠"})).expect("icon");
    labels::set_tag_icon(&conn, house, Some(&icon)).expect("icon");
    crate::libsync::settings::set(
        &conn,
        &crate::libsync::settings::LibrarySetting::ExportEmoji(true),
    )
    .expect("setting");
    assert_eq!(words(&conn), [""; 0]);
    let places =
        store::export_places(&conn, &ExportNames::load(&conn).expect("names")).expect("places");
    // The group is made from the tag, so it goes by its emoji; the label's naming has icons off.
    assert_eq!(places[0].flat_name(), "By genre › 🏠 › Peak");
}

// ---- between devices ----------------------------------------------------------------------------

#[tokio::test]
async fn every_edit_reaches_another_device() {
    let store = Memory::default();
    let (a, b) = pair(&store).await;
    let same = async |want: &[&str]| {
        assert!(run_both(&a, &b, &store).await);
        assert_eq!(tree(&a), want);
        assert_eq!(tree(&b), want);
    };
    same(&["House", "Techno", "House + Peak"]).await;

    let friday = folder(&a, "Friday");
    put(&a, &list(&a, "Techno"), Some(&friday), &Place::Last).expect("move");
    put(&a, &as_item(&friday), None, &Place::First).expect("move");
    same(&["[Friday]", "  Techno", "House", "House + Peak"]).await;

    let by_genre = group_by(&b, "By genre", &["Genre"]);
    same(&[
        "[Friday]",
        "  Techno",
        "[By genre: Genre]",
        "  <House>",
        "    House",
        "    Peak",
    ])
    .await;

    {
        let conn = b.lock().expect("lock");
        store::rename_folder(&conn, &friday, &name("Saturday")).expect("rename");
        store::set_group_by(&conn, &by_genre, &paths(&["Energy", "Genre"])).expect("branches");
    }
    same(&[
        "[Saturday]",
        "  Techno",
        "House",
        "[By genre: Energy, Genre]",
        "  <Peak>",
        "    <House>",
        "      House + Peak",
    ])
    .await;

    store::delete_folder(&a.lock().expect("lock"), &friday).expect("delete");
    store::delete_folder(&a.lock().expect("lock"), &by_genre).expect("delete");
    same(&["Techno", "House", "House + Peak"]).await;
}

#[tokio::test]
async fn a_new_device_gets_the_tree() {
    let store = Memory::default();
    let (a, b) = pair(&store).await;
    let friday = folder(&a, "Friday");
    let inner = folder_in(&a, "Inner", Some(&friday), &grouped(&["Genre"])).expect("folder");
    put(&a, &list(&a, "Techno"), Some(&friday), &Place::First).expect("move");
    assert!(run_both(&a, &b, &store).await);
    let want = tree(&a);
    assert_eq!(want.len(), 6, "{want:?}");

    // From the log, and from a snapshot that aged the tombstones out: `Inner` is gone from it.
    let c = joined(&store, JoinChoice::Merge).await;
    assert_eq!(tree(&c), want);
    store::delete_folder(&a.lock().expect("lock"), &friday).expect("delete");
    assert!(run_both(&a, &b, &store).await);
    let at = clock::now_ms() + snapshot::TOMBSTONE_MS + 1000;
    let safe = safe_at(at).await;
    let ops = snapshot::draft(&mut a.lock().expect("lock"), Some(&safe))
        .expect("draft")
        .ops;
    assert!(!ops.iter().any(|op| op.id == friday.0), "{ops:?}");
    assert!(ops.iter().any(|op| op.id == inner.0));
    let fresh = device(1);
    crate::libsync::apply::apply_ops(&fresh.lock().expect("lock"), &ops).expect("apply");
    assert_eq!(tree(&fresh), tree(&a));
}

#[tokio::test]
async fn what_is_put_in_a_folder_another_device_deletes_is_where_the_folder_was() {
    let store = Memory::default();
    let (a, b) = pair(&store).await;
    let outer = folder(&a, "Outer");
    let inner = folder_in(&a, "Inner", Some(&outer), &FolderKind::Hand).expect("folder");
    assert!(run_both(&a, &b, &store).await);

    store::delete_folder(&a.lock().expect("lock"), &inner).expect("delete");
    put(&b, &list(&b, "Techno"), Some(&inner), &Place::Last).expect("move");
    assert!(run_both(&a, &b, &store).await);
    assert_eq!(tree(&a), ["House", "House + Peak", "[Outer]", "  Techno"]);
    assert_eq!(tree(&b), tree(&a));
}

#[tokio::test]
async fn folders_moved_into_each_other_at_once_end_the_same_everywhere() {
    let store = Memory::default();
    let (a, b) = pair(&store).await;
    let first = folder(&a, "First");
    let second = folder(&a, "Second");
    assert!(run_both(&a, &b, &store).await);
    put(&a, &as_item(&first), Some(&second), &Place::Last).expect("move");
    put(&b, &as_item(&second), Some(&first), &Place::Last).expect("move");
    assert!(run_both(&a, &b, &store).await);
    assert_eq!(tree(&a), tree(&b));
    let both: Vec<String> = tree(&a)
        .into_iter()
        .filter(|line| line.contains('['))
        .collect();
    assert_eq!(both, ["[First]", "  [Second]"]);
    // And the loop can be taken apart from either device.
    put(&b, &as_item(&second), None, &Place::Last).expect("move");
    assert!(run_both(&a, &b, &store).await);
    assert_eq!(tree(&a), tree(&b));
    assert!(tree(&a).contains(&"[Second]".to_owned()), "{:?}", tree(&a));
}

#[tokio::test]
async fn group_by_follows_its_tags() {
    let store = Memory::default();
    let (a, b) = pair(&store).await;
    group_by(&a, "By genre", &["Genre", "Energy"]);
    assert!(run_both(&a, &b, &store).await);
    let grouped_as = async |want: &str| {
        assert!(run_both(&a, &b, &store).await);
        for device in [&a, &b] {
            let tree = tree(device);
            let line = tree.iter().find(|l| l.starts_with("[By genre"));
            assert_eq!(line.map(String::as_str), Some(want));
        }
    };

    // Renamed on one device.
    db::migrate_tags(
        &mut b.lock().expect("lock"),
        &["Energy".to_owned()],
        Some("Mood"),
    )
    .expect("rename");
    grouped_as("[By genre: Genre, Mood]").await;

    // Merged into the other branch: grouped by it once.
    db::migrate_tags(
        &mut a.lock().expect("lock"),
        &["Mood".to_owned()],
        Some("Genre"),
    )
    .expect("merge");
    grouped_as("[By genre: Genre]").await;

    // Deleted, it groups by nothing, and nothing is lost.
    delete_tag_named(&a, "Genre");
    grouped_as("[By genre: ]").await;
}

#[tokio::test]
async fn a_tag_made_private_leaves_shared_folders() {
    let store = Memory::default();
    let (a, b) = pair(&store).await;
    group_by(&a, "By vocals", &["Vocals", "Genre"]);
    assert!(run_both(&a, &b, &store).await);
    let vocals = row_id(&a, "tags", "Vocals");
    share::make_private(&a.lock().expect("lock"), "tag", vocals, true).expect("private");
    assert!(run_both(&a, &b, &store).await);
    for db in [&a, &b] {
        assert!(
            tree(db).contains(&"[By vocals: Genre]".to_owned()),
            "{:?}",
            tree(db)
        );
    }
}

#[tokio::test]
async fn a_folder_only_here_is_shared_once_something_shared_is_in_it() {
    let store = Memory::default();
    let a = local_device(1);
    let b = device(1);
    tag(&a, "Mine", &[1]);
    let outer = folder(&a, "Outer");
    let inner = folder_in(&a, "Inner", Some(&outer), &FolderKind::Hand).expect("folder");
    let mine = smart(&a, "Mine", &["Mine"]);
    let item = SmartItem::List { id: ListId(mine) };
    put(&a, &item, Some(&inner), &Place::Last).expect("move");
    let sync = async || {
        for db in [&a, &b] {
            let sum = crate::libsync::run(db, &store).await;
            assert!(sum.error.is_none(), "{:?}", sum.error);
        }
    };
    sync().await;
    assert_eq!(tree(&b), Vec::<String>::new());

    let choices = [("Mine".to_owned(), share::TagChoice::Share)].into();
    share::share(&a.lock().expect("lock"), "smart_playlist", mine, &choices).expect("share");
    sync().await;
    assert_eq!(scopes(&a, "smart_folders"), "Inner:shared,Outer:shared");
    assert_eq!(tree(&b), ["[Outer]", "  [Inner]", "    Mine"]);

    // A shared folder cannot group by a tag the others do not have.
    db::set_setting(&a.lock().expect("lock"), "default_scope", Some("shared")).expect("scope");
    db::create_tag(&mut a.lock().expect("lock"), "Private", Some("local")).expect("tag");
    let refused = folder_in(&a, "By private", None, &grouped(&["Private"]))
        .expect_err("refused")
        .to_string();
    assert!(refused.contains("only this device has"), "{refused}");
}

#[tokio::test]
async fn joining_and_leaving_keep_the_tree_that_stays() {
    let store = Memory::default();
    let (a, b) = pair(&store).await;
    let friday = folder(&a, "Friday");
    put(&a, &list(&a, "Techno"), Some(&friday), &Place::Last).expect("move");
    group_by(&a, "By genre", &["Genre"]);
    assert!(run_both(&a, &b, &store).await);
    let want = tree(&a);

    membership::leave_local(&a.lock().expect("lock"), LeaveChoice::KeepCopy).expect("leave");
    assert_eq!(tree(&a), want);
    assert_eq!(scopes(&a, "smart_folders"), "By genre:local,Friday:local");
    membership::leave_local(&b.lock().expect("lock"), LeaveChoice::KeepLocal).expect("leave");
    assert_eq!(tree(&b), Vec::<String>::new());
}

#[tokio::test]
async fn a_synced_edit_is_listed_and_can_be_taken_back() {
    let store = Memory::default();
    let (a, b) = pair(&store).await;
    let kept = folder(&a, "Kept");
    let doomed = folder(&a, "Doomed");
    put(&a, &list(&a, "House"), Some(&doomed), &Place::Last).expect("move");
    assert!(run_both(&a, &b, &store).await);
    let before = tree(&b);

    let sunday = folder(&a, "Sunday");
    put(&a, &list(&a, "Techno"), Some(&sunday), &Place::Last).expect("move");
    {
        let conn = a.lock().expect("lock");
        store::rename_folder(&conn, &kept, &name("Renamed")).expect("rename");
        store::delete_folder(&conn, &doomed).expect("delete");
    }
    assert!(run_both(&a, &b, &store).await);
    assert_ne!(tree(&b), before);

    let batch = journal::list(&b.lock().expect("lock"), clock::now_ms())
        .expect("list")
        .remove(0);
    let change = |kind: &str, name: &str| {
        batch
            .changes
            .iter()
            .find(|c| c.kind == kind && c.name == name)
            .expect("the sync lists it")
    };
    assert_eq!(change("smart_folder", "Sunday").standing, Standing::Created);
    assert_eq!(change("smart_folder", "Doomed").standing, Standing::Deleted);
    assert_eq!(
        change("smart_folder", "Renamed").renamed_from.as_deref(),
        Some("Kept")
    );
    assert!(change("smart_playlist", "Techno").moved);

    journal::undo(&mut b.lock().expect("lock"), batch.id, clock::now_ms()).expect("undo");
    assert_eq!(tree(&b), before);
    assert!(run_both(&a, &b, &store).await);
    assert_eq!(tree(&a), before);
}

// ---- a database from before folders -------------------------------------------------------------

#[tokio::test]
async fn playlists_from_before_folders_keep_their_order_on_every_device() {
    let store = Memory::default();
    let (a, b) = pair(&store).await;
    for db in [&a, &b] {
        db.lock()
            .expect("lock")
            .execute_batch(
                "UPDATE smart_playlists SET pos = NULL;
                 DELETE FROM op_state WHERE f = 'pos' AND e = 'smart_playlist';
                 DELETE FROM oplog WHERE f = 'pos' AND e = 'smart_playlist';",
            )
            .expect("before folders");
    }
    let listed = ["House", "House + Peak", "Techno"];
    store::place_by_name(&a.lock().expect("lock")).expect("place");
    assert_eq!(tree(&a), listed);
    // The other device moved one before it heard: that wins over the places everything was given.
    store::place_by_name(&b.lock().expect("lock")).expect("place");
    put(&b, &list(&b, "Techno"), None, &Place::First).expect("move");
    let batches = journal::list(&a.lock().expect("lock"), clock::now_ms())
        .expect("list")
        .len();
    assert!(run_both(&a, &b, &store).await);
    assert_eq!(tree(&a), ["Techno", "House", "House + Peak"]);
    assert_eq!(tree(&b), tree(&a));
    let after = journal::list(&a.lock().expect("lock"), clock::now_ms()).expect("list");
    assert_eq!(after.len(), batches + 1);
    let named: Vec<&str> = after[0].changes.iter().map(|c| c.name.as_str()).collect();
    assert_eq!(named, ["Techno"], "only the move is a change");
}

#[test]
fn hand_written_rows_the_page_never_makes_still_read() {
    let db = tagged_device();
    db.lock()
        .expect("lock")
        .execute(
            "INSERT INTO smart_folders (uid, name, group_by) VALUES ('g', 'Odd', ?1)",
            params!["{\"not\":\"a list\"}"],
        )
        .expect("row");
    assert_eq!(tree(&db), ["[Odd]"]);
}
