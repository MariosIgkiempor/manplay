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
use crate::smart::{Of, Row, Rules, SmartSave};
use crate::smart_name::{Naming, text_of};
use crate::smart_tree::store::{self, Place, SmartItem};
use crate::smart_tree::{
    ComputedKey, FolderId, FolderKind, FolderName, ListId, PlacedPlaylist, TagOrder, TagPath,
    outline, placed_lists,
};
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
    outline(&store::tree(&db.lock().expect("lock"), &TagOrder::default()).expect("tree"))
}

fn name(text: &str) -> FolderName {
    FolderName::try_from(text.to_owned()).expect("a folder name")
}

fn grouped(by: &[&str]) -> FolderKind<TagPath> {
    FolderKind::Grouped { by: paths(by) }
}

fn paths(tags: &[&str]) -> Vec<TagPath> {
    tags.iter().map(|&t| TagPath(t.to_owned())).collect()
}

fn folder_in(
    db: &Mutex<Connection>,
    title: &str,
    parent: Option<&FolderId>,
    kind: &FolderKind<TagPath>,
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

/// The user's own smart playlists in the order of the tree: the folders each is in, its name and
/// its row.
fn own(db: &Mutex<Connection>) -> Vec<(String, String, ListId)> {
    placed_lists(&store::tree(&db.lock().expect("lock"), &TagOrder::default()).expect("tree"))
        .into_iter()
        .filter_map(|placed| match placed.playlist {
            PlacedPlaylist::Own(id) => Some((
                placed
                    .folders
                    .iter()
                    .map(|parts| text_of(parts))
                    .collect::<Vec<_>>()
                    .join("/"),
                text_of(&placed.label),
                id,
            )),
            PlacedPlaylist::Computed { .. } => None,
        })
        .collect()
}

/// The playlists the "Group by" folders work out, each by its groups and name, with its key and
/// rules.
fn computed(db: &Mutex<Connection>) -> Vec<(String, ComputedKey, Rules)> {
    placed_lists(&store::tree(&db.lock().expect("lock"), &TagOrder::default()).expect("tree"))
        .into_iter()
        .filter_map(|placed| match placed.playlist {
            PlacedPlaylist::Computed { key, rules } => {
                let mut names: Vec<String> =
                    placed.folders.iter().map(|parts| text_of(parts)).collect();
                names.push(text_of(&placed.label));
                Some((names[1..].join("/"), key, rules))
            }
            PlacedPlaylist::Own(_) => None,
        })
        .collect()
}

fn key_of(db: &Mutex<Connection>, name: &str) -> ComputedKey {
    let found = computed(db).into_iter().find(|(shown, ..)| shown == name);
    found.expect("a computed playlist").1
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
    let creates = |parent: Option<&FolderId>, kind: FolderKind<TagPath>| -> Edit<'_> {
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
        let now = outline(&store::tree(&conn, &TagOrder::default()).expect("tree"));
        assert_eq!(now, before, "{what}");
    }
}

/// A "Group by" folder never places, renames or hides a playlist the user made, whatever its rules
/// ask for.
#[test]
fn a_group_by_folder_leaves_the_users_playlists_as_they_are() {
    let db = tagged_device();
    made(&db, &["Genre/House", "Energy/Peak"]);
    let techno = made(&db, &["Genre/Techno"]);
    made(&db, &["Energy/Peak"]);
    let friday = folder(&db, "Friday");
    put(&db, &techno, Some(&friday), &Place::Last).expect("move");
    let house = made(&db, &["Genre/House"]);
    put(&db, &house, Some(&friday), &Place::First).expect("move");
    let before = own(&db);
    let places: Vec<(&str, &str)> = before.iter().map(|l| (&*l.0, &*l.1)).collect();
    assert_eq!(
        places,
        [
            ("", "House + Peak"),
            ("", "Peak"),
            ("Friday", "House"),
            ("Friday", "Techno"),
        ]
    );

    let by_genre = group_by(&db, "By genre", &["Genre"]);
    assert_eq!(own(&db), before, "made");
    put(&db, &as_item(&by_genre), None, &Place::First).expect("move");
    assert_eq!(own(&db), before, "put first");
    let set = |by: &[&str]| {
        store::set_group_by(&db.lock().expect("lock"), &by_genre, &paths(by)).expect("branches");
    };
    for by in [&["Energy", "Genre"][..], &["Vocals"], &["Genre/Techno"]] {
        set(by);
        assert!(!computed(&db).is_empty(), "{by:?}");
        assert_eq!(own(&db), before, "{by:?}");
    }
    store::delete_folder(&db.lock().expect("lock"), &by_genre).expect("delete");
    assert_eq!(own(&db), before, "deleted");
}

/// v0.46.0 moved the playlists that ask for a folder's first branch into it, without writing that
/// down: they had no folder, and still have their places at the top.
#[test]
fn playlists_v0_46_0_showed_in_a_group_by_folder_are_back_at_the_top() {
    let db = tagged_device();
    made(&db, &["Genre/House", "Energy/Peak"]);
    made(&db, &["Genre/Techno"]);
    made(&db, &["Genre/House"]);
    {
        let conn = db.lock().expect("lock");
        conn.execute_batch(
            "UPDATE smart_playlists SET folder = NULL, pos = 'c' WHERE name = 'House + Peak';
             UPDATE smart_playlists SET folder = NULL, pos = 'a' WHERE name = 'Techno';
             UPDATE smart_playlists SET folder = NULL, pos = 'd' WHERE name = 'House';
             INSERT INTO smart_folders (uid, name, pos, group_by)
             SELECT 'by-genre', 'By genre', 'b', json_array(uid) FROM tags WHERE name = 'Genre';",
        )
        .expect("as v0.46.0 left it");
    }
    assert_eq!(
        tree(&db),
        [
            "Techno",
            "[By genre: Genre]",
            "  (House)",
            "  <Techno>",
            "    (Techno)",
            "    (No subtags)",
            "    (Dub)",
            "House + Peak",
            "House",
        ]
    );
}

#[test]
fn computed_playlists_follow_the_tags() {
    let db = tagged_device();
    group_by(&db, "By genre", &["Genre"]);
    let names = || -> Vec<String> { computed(&db).into_iter().map(|(name, ..)| name).collect() };
    let migrate = |from: &str, to: Option<&str>| {
        db::migrate_tags(&mut db.lock().expect("lock"), &[from.to_owned()], to).expect("tags");
    };
    assert_eq!(
        names(),
        ["House", "Techno/Techno", "Techno/No subtags", "Techno/Dub"]
    );

    // A new tag, with no song yet.
    db::create_tag(&mut db.lock().expect("lock"), "Genre/House/Deep", None).expect("tag");
    assert_eq!(
        names()[..3],
        ["House/House", "House/No subtags", "House/Deep"]
    );

    // Renamed: named and asking for the tag as it is now, and still chosen for an export.
    let chosen = |computed: Vec<ComputedKey>| db::ExportSelection {
        computed,
        ..db::ExportSelection::default()
    };
    let (deep, dub) = (key_of(&db, "House/Deep"), key_of(&db, "Techno/Dub"));
    db::set_export_selection(
        &db.lock().expect("lock"),
        "usb:drive",
        &chosen(vec![deep.clone(), dub.clone()]),
    )
    .expect("save");
    migrate("Genre/House/Deep", Some("Genre/House/Deep House"));
    let (_, renamed, rules) = computed(&db)
        .into_iter()
        .find(|(name, ..)| name == "House/Deep House")
        .expect("renamed");
    assert_eq!(rules, Rules::tagged(Of::All, &["Genre/House/Deep House"]));
    assert_eq!(renamed, deep, "a renamed tag is the same tag");
    assert_eq!(
        db::export_selection(&db.lock().expect("lock"), "usb:drive").expect("read"),
        Some(chosen(vec![renamed.clone(), dub]))
    );

    // Moved out of the branch.
    migrate("Genre/House/Deep House", Some("Mood/Deep House"));
    assert_eq!(names()[0], "House");
    assert!(computed(&db).iter().all(|(_, key, _)| *key != renamed));

    // Deleted, with the tag below it.
    migrate("Genre/Techno", None);
    assert_eq!(names(), ["House"]);

    // Hidden on this device, as in the sidebar.
    let house = row_id(&db, "tags", "Genre/House");
    share::set_hidden(&db.lock().expect("lock"), "tag", house, true).expect("hide");
    assert_eq!(names(), Vec::<String>::new());
}

#[test]
fn hidden_playlists_are_not_in_the_tree_and_exports_have_them_last() {
    let db = tagged_device();
    let peak = made(&db, &["Genre/House", "Energy/Peak"]);
    made(&db, &["Genre/Techno"]);
    let friday = folder(&db, "Friday");
    put(&db, &peak, Some(&friday), &Place::Last).expect("move");
    group_by(&db, "By energy", &["Energy"]);
    let id = row_id(&db, "smart_playlists", "House + Peak");
    let conn = db.lock().expect("lock");
    let flat = |conn: &Connection| -> Vec<String> {
        store::export_places(
            conn,
            &ExportNames::load(conn).expect("names"),
            &TagOrder::default(),
        )
        .expect("places")
        .iter()
        .map(store::ExportPlace::flat_name)
        .collect()
    };
    let by_energy = ["By energy › Mellow", "By energy › Peak"];
    assert_eq!(
        flat(&conn),
        [
            "Techno",
            "Friday › House + Peak",
            by_energy[0],
            by_energy[1]
        ]
    );
    let export_name = labels::ExportName::try_from("Banger".to_owned()).expect("name");
    labels::set_export_name(&conn, "smart_playlist", id, Some(&export_name)).expect("name");
    assert_eq!(flat(&conn)[1], "Friday › Banger");
    share::set_hidden(&conn, "smart_playlist", id, true).expect("hide");
    assert_eq!(
        flat(&conn),
        ["Techno", by_energy[0], by_energy[1], "Banger"]
    );
}

/// What an export takes: the chosen ones in the order of the tree, each in its folders with the
/// songs it has now, and nothing for a chosen one that is gone.
#[test]
fn every_export_takes_the_chosen_ones_in_the_order_of_the_tree() {
    let db = device(4);
    for (path, songs) in [
        ("Genre/House", &[1, 2][..]),
        ("Genre/House/Deep", &[3]),
        ("Genre/Techno", &[4]),
        ("Energy/Peak", &[1, 3, 4]),
        ("Energy/Mellow", &[2]),
    ] {
        tag(&db, path, songs);
    }
    let own: Vec<i64> = [
        &["Genre/Techno"][..],
        &["Genre/House", "Energy/Peak"],
        &["Energy/Mellow"],
    ]
    .iter()
    .map(|tags| match made(&db, tags) {
        SmartItem::List { id } => id.0,
        SmartItem::Folder { .. } => 0,
    })
    .collect();
    group_by(&db, "By genre", &["Genre", "Energy"]);
    let friday = folder(&db, "Friday");
    put(&db, &list(&db, "Mellow"), Some(&friday), &Place::Last).expect("move");
    let gone = {
        let key = key_of(&db, "Techno/Peak").to_string();
        let (folder, _) = key.split_once('.').expect("a folder");
        ComputedKey::try_from(format!("{folder}.gone.gone")).expect("a key")
    };
    let selection = db::ExportSelection {
        smart: vec![own[2], own[0]],
        computed: vec![
            key_of(&db, "House/No subtags/Peak"),
            gone,
            key_of(&db, "House/House/Peak"),
            key_of(&db, "Techno/Peak"),
            key_of(&db, "Techno/Mellow"),
        ],
        ..db::ExportSelection::default()
    };
    let fps = |ids: &[i64]| -> Vec<String> {
        let conn = db.lock().expect("lock");
        let mut fps: Vec<String> = ids
            .iter()
            .map(|id| db::audio_fp_of(&conn, *id).expect("fp").unwrap_or_default())
            .collect();
        fps.sort();
        fps
    };
    let on_a_drive = crate::usb_playlists(
        &db.lock().expect("lock"),
        &[],
        &selection,
        &TagOrder::default(),
    );
    let on_a_drive: Vec<(String, String)> = on_a_drive
        .expect("playlists")
        .into_iter()
        .map(|p| {
            let place = [p.folders, vec![p.name]].concat().join("/");
            (place, fps(&p.track_ids).join(" "))
        })
        .collect();
    let row = |place: &str, songs: &str| (place.to_owned(), songs.to_owned());
    assert_eq!(
        on_a_drive,
        [
            row("Techno", "fp4"),
            row("By genre/House/House/Peak", "fp1 fp3"),
            row("By genre/House/No subtags/Peak", "fp1"),
            row("By genre/Techno/Peak", "fp4"),
            row("Friday/Mellow", "fp2"),
        ],
        "one with no songs is left out"
    );
    let on_jellyfin: Vec<(String, String)> =
        crate::jellyfin_wanted(&db.lock().expect("lock"), &selection, &TagOrder::default())
            .expect("playlists")
            .into_iter()
            .map(|p| (p.key.0, p.name))
            .collect();
    let key = |name: &str| format!("computed:{}", key_of(&db, name));
    assert_eq!(
        on_jellyfin[1..4],
        [
            row(&key("House/House/Peak"), "By genre › House › House › Peak"),
            row(
                &key("House/No subtags/Peak"),
                "By genre › House › No subtags › Peak"
            ),
            row(&key("Techno/Mellow"), "By genre › Techno › Mellow"),
        ]
    );
}

#[test]
fn an_export_is_in_the_order_of_the_tags_it_was_sent() {
    let db = device(3);
    for (path, songs) in [
        ("Genre/House", &[1][..]),
        ("Genre/House/Deep", &[2]),
        ("Genre/House/Acid", &[3]),
        ("Genre/Techno", &[1]),
    ] {
        tag(&db, path, songs);
    }
    group_by(&db, "By genre", &["Genre"]);
    let selection = db::ExportSelection {
        tags: ["Genre/House", "Genre/Techno", "Genre/House/Acid"]
            .map(str::to_owned)
            .to_vec(),
        computed: computed(&db).into_iter().map(|(_, key, _)| key).collect(),
        ..db::ExportSelection::default()
    };
    // The names in the file, a folder's before those in it.
    let written = |sent: &[&str]| -> Vec<String> {
        let conn = db.lock().expect("lock");
        let order = TagOrder::from(paths(sent));
        let (tracks, _) = db::export_data(&conn).expect("songs");
        let tags = db::export_tag_playlists(&conn, &selection, &order).expect("tags");
        let smart: Vec<db::ExportPlaylist> = crate::chosen_smart(&conn, &selection, &order)
            .expect("smart playlists")
            .into_iter()
            .map(db::ExportPlaylist::from)
            .collect();
        let xml = crate::rekordbox::build_xml(&tracks, &[], &tags, &smart);
        crate::rekordbox::read_library(&xml)
            .expect("reads back")
            .playlists
            .into_iter()
            .map(|p| {
                [&p.folders[2.min(p.folders.len())..], &[p.name]]
                    .concat()
                    .join("/")
            })
            .collect()
    };
    for (sent, want) in [
        (
            &[][..],
            [
                "Genre › House",
                "Genre › Techno",
                "Genre › House › Acid",
                "By genre/House/House",
                "By genre/House/No subtags",
                "By genre/House/Acid",
                "By genre/House/Deep",
                "By genre/Techno",
            ],
        ),
        (
            &["Genre/Techno", "Genre/House", "Genre/House/Deep"],
            [
                "Genre › Techno",
                "Genre › House",
                "Genre › House › Acid",
                "By genre/Techno",
                "By genre/House/House",
                "By genre/House/No subtags",
                "By genre/House/Deep",
                "By genre/House/Acid",
            ],
        ),
    ] {
        assert_eq!(written(sent), want, "{sent:?}");
    }
}

#[test]
fn a_computed_playlist_picks_what_its_tags_say() {
    let db = tagged_device();
    group_by(&db, "By genre", &["Genre", "Energy"]);
    let rules = |name: &str| {
        let found = computed(&db).into_iter().find(|(shown, ..)| shown == name);
        found.expect("a computed playlist").2
    };
    let row = |tags: &[&str], tag_only: &[&str]| Rules {
        rows: vec![Row::Tags {
            of: Of::All,
            tags: tags.iter().map(|&t| t.to_owned()).collect(),
            tag_only: tag_only.iter().map(|&t| t.to_owned()).collect(),
        }],
        ..Rules::default()
    };
    assert_eq!(
        rules("Techno/Techno/Peak"),
        row(&["Genre/Techno", "Energy/Peak"], &[])
    );
    assert_eq!(
        rules("Techno/No subtags/Peak"),
        row(&["Genre/Techno", "Energy/Peak"], &["Genre/Techno"])
    );
}

#[test]
fn a_chosen_computed_playlist_is_kept_with_the_choice() {
    let db = tagged_device();
    group_by(&db, "By genre", &["Genre"]);
    let selection = db::ExportSelection {
        computed: vec![key_of(&db, "Techno/No subtags"), key_of(&db, "House")],
        ..db::ExportSelection::default()
    };
    let conn = db.lock().expect("lock");
    db::set_export_selection(&conn, "usb:drive", &selection).expect("save");
    assert_eq!(
        db::export_selection(&conn, "usb:drive").expect("read"),
        Some(selection)
    );
}

#[test]
fn exports_put_a_groups_emoji_in_place_of_its_words() {
    let db = tagged_device();
    group_by(&db, "By genre", &["Genre", "Energy"]);
    let key = key_of(&db, "House/Peak");
    let conn = db.lock().expect("lock");
    let words = |conn: &Connection| -> Vec<String> {
        labels::word_tags(conn, &[Origin::Computed { key: key.clone() }])
            .expect("word tags")
            .into_iter()
            .map(|w| w.path)
            .collect()
    };
    assert_eq!(words(&conn), ["Genre/House", "Energy/Peak"]);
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
    assert_eq!(words(&conn), ["Energy/Peak"]);
    let places = store::export_places(
        &conn,
        &ExportNames::load(&conn).expect("names"),
        &TagOrder::default(),
    )
    .expect("places");
    let shown: Vec<String> = places.iter().map(store::ExportPlace::flat_name).collect();
    assert_eq!(
        shown[..2],
        ["By genre › 🏠 › Mellow", "By genre › 🏠 › Peak"]
    );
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

    let by_genre = group_by(&b, "By genre", &["Genre/Techno"]);
    same(&[
        "[Friday]",
        "  Techno",
        "House",
        "House + Peak",
        "[By genre: Genre/Techno]",
        "  (Dub)",
    ])
    .await;

    {
        let conn = b.lock().expect("lock");
        store::rename_folder(&conn, &friday, &name("Saturday")).expect("rename");
        store::set_group_by(&conn, &by_genre, &paths(&["Energy", "Vocals"])).expect("branches");
    }
    same(&[
        "[Saturday]",
        "  Techno",
        "House",
        "House + Peak",
        "[By genre: Energy, Vocals]",
        "  <Mellow>",
        "    (Instrumental)",
        "  <Peak>",
        "    (Instrumental)",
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
    assert_eq!(
        want,
        [
            "House",
            "House + Peak",
            "[Friday]",
            "  Techno",
            "  [Inner: Genre]",
            "    (House)",
            "    <Techno>",
            "      (Techno)",
            "      (No subtags)",
            "      (Dub)",
        ]
    );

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

fn folder_named(db: &Mutex<Connection>, title: &str) -> FolderId {
    let uid = db
        .lock()
        .expect("lock")
        .query_row(
            "SELECT uid FROM smart_folders WHERE name = ?1",
            params![title],
            |r| r.get(0),
        )
        .expect("folder");
    FolderId(uid)
}

#[tokio::test]
async fn a_group_by_folder_only_here_is_shared_when_asked() {
    let store = Memory::default();
    let a = local_device(1);
    let b = device(1);
    tag(&a, "Genre/House", &[1]);
    tag(&a, "Energy/Peak", &[1]);
    let by_genre = group_by(&a, "By genre", &["Genre", "Energy"]);
    let sync = async || {
        for db in [&a, &b, &a, &b] {
            let sum = crate::libsync::run(db, &store).await;
            assert!(sum.error.is_none(), "{:?}", sum.error);
        }
    };
    sync().await;
    assert_eq!(tree(&b), Vec::<String>::new());

    // Its tags are only here too: each is shared along or no longer grouped by.
    let preview = store::share_preview(&a.lock().expect("lock"), &by_genre).expect("preview");
    let local: Vec<&str> = preview.local_tags.iter().map(|t| t.tag.as_str()).collect();
    assert_eq!(local, ["Genre", "Energy"]);
    let share = |choices: &[(&str, share::TagChoice)]| {
        let choices = choices.iter().map(|(t, c)| ((*t).to_owned(), *c)).collect();
        store::share(&a.lock().expect("lock"), &by_genre, &choices)
    };
    let unanswered = share(&[]).expect_err("refused").to_string();
    assert!(unanswered.contains("Choose what to do"), "{unanswered}");
    let none_left = share(&[
        ("Genre", share::TagChoice::Remove),
        ("Energy", share::TagChoice::Remove),
    ])
    .expect_err("refused")
    .to_string();
    assert!(none_left.contains("needs a tag"), "{none_left}");
    assert_eq!(scopes(&a, "smart_folders"), "By genre:local");

    share(&[
        ("Genre", share::TagChoice::Share),
        ("Energy", share::TagChoice::Remove),
    ])
    .expect("share");
    sync().await;
    assert_eq!(scopes(&a, "smart_folders"), "By genre:shared");
    for db in [&a, &b] {
        assert_eq!(tree(db)[0], "[By genre: Genre]", "{:?}", tree(db));
    }
}

#[tokio::test]
async fn a_folder_made_private_leaves_the_others_and_what_is_shared_leaves_it() {
    let store = Memory::default();
    let (a, b) = pair(&store).await;
    let friday = folder(&a, "Friday");
    put(&a, &list(&a, "Techno"), Some(&friday), &Place::Last).expect("move");
    crate::libsync::write::set_default_scope(&a.lock().expect("lock"), "local").expect("scope");
    let mine = SmartItem::List {
        id: ListId(smart(&a, "Mine", &["Genre/House"])),
    };
    put(&a, &mine, Some(&friday), &Place::Last).expect("move");
    let by_genre = group_by(&a, "By genre", &["Genre"]);
    store::share(&a.lock().expect("lock"), &by_genre, &[].into()).expect("share");
    assert!(run_both(&a, &b, &store).await);
    assert!(tree(&b).contains(&"[Friday]".to_owned()), "{:?}", tree(&b));
    assert!(
        tree(&b).contains(&"[By genre: Genre]".to_owned()),
        "{:?}",
        tree(&b)
    );

    let preview = store::private_preview(&a.lock().expect("lock"), &friday).expect("preview");
    assert_eq!(preview.moves_out, ["Techno"]);
    store::make_private(&a.lock().expect("lock"), &friday).expect("private");
    assert!(run_both(&a, &b, &store).await);
    assert_eq!(scopes(&a, "smart_folders"), "By genre:shared,Friday:local");
    let here = tree(&a);
    let at = here.iter().position(|l| l == "[Friday]").expect("kept");
    assert_eq!(here[at + 1..at + 3], ["  Mine", "Techno"], "{here:?}");
    let there = tree(&b);
    assert!(!there.contains(&"[Friday]".to_owned()), "{there:?}");
    assert!(there.contains(&"Techno".to_owned()), "{there:?}");

    store::make_private(&a.lock().expect("lock"), &by_genre).expect("private");
    assert!(run_both(&a, &b, &store).await);
    assert!(
        tree(&a).contains(&"[By genre: Genre]".to_owned()),
        "{:?}",
        tree(&a)
    );
    assert!(
        !tree(&b).iter().any(|l| l.starts_with("[By genre")),
        "{:?}",
        tree(&b)
    );

    // Shared again, it is back for the others, without what only this device has.
    let friday = folder_named(&a, "Friday");
    store::share(&a.lock().expect("lock"), &friday, &[].into()).expect("share");
    assert!(run_both(&a, &b, &store).await);
    let there = tree(&b);
    let at = there.iter().position(|l| l == "[Friday]").expect("back");
    assert!(
        there.get(at + 1).is_none_or(|l| !l.starts_with(' ')),
        "{there:?}"
    );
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
