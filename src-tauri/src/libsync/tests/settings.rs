//! Library-wide settings (`settings.rs`): shared through the log inside a library, this device's
//! own outside one, seeded by the first device on format 3.

use std::sync::Mutex;

use rusqlite::Connection;
use serde_json::{Value, json};

use super::{
    DEV_B, Memory, device, library, op, open, rename_device, run_both, share, started, unjoined,
};
use crate::libsync::apply::apply_ops;
use crate::libsync::history::{self, Query};
use crate::libsync::journal;
use crate::libsync::membership::{self, Home, JoinChoice, LIBRARY_FORMAT, LeaveChoice};
use crate::libsync::settings::{
    self, E_LIBRARY_SETTING, F_VALUE, ItemScope, KeyFormat, LibrarySetting, Scalar,
};
use crate::libsync::{clock, state, write};
use crate::sync_ignore::{IgnoreRule, IgnoreScope, RemotePath};

/// A device already in the library on a destination, as a build from before shared settings
/// left it: its own key notation is `own`, and the log has no settings.
fn old_member(own: KeyFormat, library_id: &str) -> Mutex<Connection> {
    let mut conn = open();
    library(&conn, 3);
    settings::set(&conn, &LibrarySetting::KeyFormat(own)).expect("own");
    share(&mut conn);
    crate::db::set_setting(&conn, "library_id", Some(library_id)).expect("id");
    Mutex::new(conn)
}

fn key_format(db: &Mutex<Connection>) -> KeyFormat {
    settings::key_format(&db.lock().expect("lock")).expect("key format")
}

fn set(db: &Mutex<Connection>, setting: &LibrarySetting) {
    settings::set(&db.lock().expect("lock"), setting).expect("set");
}

fn library_json(store: &Memory) -> Value {
    let meta = store.meta.lock().expect("lock");
    serde_json::from_slice(meta.get("library.json").expect("library.json")).expect("json")
}

/// Puts `library.json` back to format 2, as a build from before shared settings wrote it, or as
/// a device that read it just before another raised it still sees it.
fn as_format_2(store: &Memory) {
    let mut file = library_json(store);
    file["format"] = json!(2);
    store.meta.lock().expect("lock").insert(
        "library.json".into(),
        serde_json::to_vec(&file).expect("bytes"),
    );
}

fn rule(path: &str, scope: IgnoreScope) -> IgnoreRule {
    IgnoreRule {
        rel: RemotePath::try_from(path.split('/').map(str::to_owned).collect::<Vec<_>>())
            .expect("path"),
        scope,
    }
}

fn ignored_on(db: &Mutex<Connection>, target: i64) -> Vec<IgnoreRule> {
    let all = settings::ignores(&db.lock().expect("lock")).expect("ignores");
    let mut rules = all
        .get(&target)
        .map(|list| list.rules().to_vec())
        .unwrap_or_default();
    rules.sort_by(|a, b| a.rel.segments().cmp(b.rel.segments()));
    rules
}

fn early_registers(db: &Mutex<Connection>) -> usize {
    let conn = db.lock().expect("lock");
    let clocks: Vec<String> = conn
        .prepare("SELECT clock FROM op_state WHERE e = 'library_setting'")
        .expect("stmt")
        .query_map([], |r| r.get(0))
        .expect("rows")
        .map(|r| r.expect("row"))
        .collect();
    clocks.iter().filter(|c| write::is_early(c)).count()
}

/// Two devices in one library on target `a_target` / `b_target`: `a` ("Studio") started it, `b`
/// ("Laptop") joined with `b_own` as its own key notation.
async fn pair(
    store: &Memory,
    b_own: KeyFormat,
) -> (Mutex<Connection>, i64, Mutex<Connection>, i64) {
    let (a, a_target) = started(store).await;
    let (b, b_target) = unjoined(3);
    rename_device(&b, "Laptop");
    set(&b, &LibrarySetting::KeyFormat(b_own));
    let sum = membership::join(&b, Home::Target(b_target), store, JoinChoice::Merge, "")
        .await
        .expect("join");
    assert!(sum.error.is_none(), "{:?}", sum.error);
    assert!(run_both(&a, &b, store).await);
    (a, a_target, b, b_target)
}

#[tokio::test]
async fn a_new_library_is_format_3_and_holds_the_settings_of_the_device_that_started_it() {
    let store = Memory::default();
    let (a, a_target) = unjoined(3);
    set(&a, &LibrarySetting::KeyFormat(KeyFormat::Camelot));
    set(&a, &LibrarySetting::DefaultScope(ItemScope::Local));
    membership::join(
        &a,
        Home::Target(a_target),
        &store,
        JoinChoice::Start,
        "Crates",
    )
    .await
    .expect("start");
    assert_eq!(library_json(&store)["format"], json!(LIBRARY_FORMAT));
    assert_eq!(LIBRARY_FORMAT, 3);
    // The seed is what the library simply has: early clocks, and not an edit in the history.
    assert_eq!(early_registers(&a), Scalar::ALL.len());
    let edits = history::list(
        &a.lock().expect("lock"),
        &Query {
            limit: 50,
            ..Query::default()
        },
    )
    .expect("history");
    assert_eq!(edits.len(), 0, "{edits:?}");
    assert_eq!(key_format(&a), KeyFormat::Camelot);
}

#[tokio::test]
async fn joining_adopts_the_librarys_values_and_keeps_the_devices_own_for_later() {
    let store = Memory::default();
    let (a, a_target) = unjoined(3);
    set(&a, &LibrarySetting::KeyFormat(KeyFormat::Camelot));
    membership::join(
        &a,
        Home::Target(a_target),
        &store,
        JoinChoice::Start,
        "Crates",
    )
    .await
    .expect("start");
    let (b, b_target) = unjoined(3);
    set(&b, &LibrarySetting::KeyFormat(KeyFormat::Musical));
    set(&b, &LibrarySetting::ReplaceEdits(true));
    membership::join(&b, Home::Target(b_target), &store, JoinChoice::Merge, "")
        .await
        .expect("join");
    assert_eq!(key_format(&b), KeyFormat::Camelot);
    assert!(!settings::replace_edits(&b.lock().expect("lock")).expect("replace"));
    // B's own values are where they were: the library's are read instead while B is in it.
    let own = crate::db::get_setting(&b.lock().expect("lock"), "analysis")
        .expect("setting")
        .expect("own");
    assert!(own.contains("musical") && own.contains("true"), "{own}");
    // B did not seed anything over the library's.
    assert_eq!(early_registers(&b), Scalar::ALL.len());
}

#[tokio::test]
async fn changing_a_setting_reaches_the_other_device_and_reads_in_the_history() {
    let store = Memory::default();
    let (a, _, b, _) = pair(&store, KeyFormat::Musical).await;
    assert_eq!(key_format(&b), KeyFormat::Musical);
    set(&a, &LibrarySetting::KeyFormat(KeyFormat::Camelot));
    assert!(run_both(&a, &b, &store).await);
    assert_eq!(key_format(&b), KeyFormat::Camelot);

    let entries = history::list(
        &b.lock().expect("lock"),
        &Query {
            limit: 50,
            ..Query::default()
        },
    )
    .expect("history");
    let line = entries
        .iter()
        .find(|e| e.kind == E_LIBRARY_SETTING)
        .expect("a history line");
    assert_eq!(line.device.name, "Studio");
    let words = line.setting.as_ref().expect("words");
    assert_eq!(
        (
            words.label.as_str(),
            words.from.as_deref(),
            words.to.as_deref()
        ),
        ("Key notation", Some("Musical"), Some("Camelot"))
    );

    // On B's History page, and Undo puts it back for everyone.
    let batches = journal::list(&b.lock().expect("lock"), clock::now_ms()).expect("batches");
    let batch = batches
        .iter()
        .find(|batch| batch.changes.iter().any(|c| c.kind == E_LIBRARY_SETTING))
        .expect("a batch with the setting");
    assert!(
        batch
            .changes
            .iter()
            .any(|c| c.kind == E_LIBRARY_SETTING && c.name == "Key notation")
    );
    let undone =
        journal::undo(&mut b.lock().expect("lock"), batch.id, clock::now_ms()).expect("undo");
    assert_eq!(undone.reverted, 1);
    assert!(run_both(&a, &b, &store).await);
    assert_eq!(key_format(&a), KeyFormat::Musical);
    assert_eq!(key_format(&b), KeyFormat::Musical);
}

#[tokio::test]
async fn name_templates_and_emoji_in_exports_reach_the_other_device() {
    let store = Memory::default();
    let (a, _, b, _) = pair(&store, KeyFormat::Musical).await;
    let club: crate::smart_name::NameTemplate = serde_json::from_value(json!({
        "id": "club", "name": "Club", "pieces": [{"tag": "uid-genre"}, {"text": " set"}]
    }))
    .expect("template");
    set(&a, &LibrarySetting::NameTemplates(vec![club.clone()]));
    set(&a, &LibrarySetting::ExportEmoji(true));
    assert!(run_both(&a, &b, &store).await);
    let conn = b.lock().expect("lock");
    assert_eq!(
        settings::name_templates(&conn).expect("templates"),
        vec![club]
    );
    assert!(settings::export_emoji(&conn).expect("emoji"));

    // Templates that do not read (one has no tag to fill in) are never applied.
    let unread = op(
        clock::now_ms() + 1000,
        DEV_B,
        E_LIBRARY_SETTING,
        "name_templates",
        F_VALUE,
        json!([{"id": "x", "name": "X", "pieces": [{"text": "no tag"}]}]),
    );
    apply_ops(&conn, &[unread]).expect("apply");
    assert_eq!(
        settings::name_templates(&conn).expect("templates"),
        Vec::new()
    );
}

#[tokio::test]
async fn two_devices_editing_one_setting_agree() {
    let store = Memory::default();
    let (a, _, b, _) = pair(&store, KeyFormat::Musical).await;
    // Unsynced, A picks Camelot; B picks Camelot too and then, later, Musical again.
    set(&a, &LibrarySetting::KeyFormat(KeyFormat::Camelot));
    set(&b, &LibrarySetting::DefaultScope(ItemScope::Local));
    set(&b, &LibrarySetting::KeyFormat(KeyFormat::Camelot));
    std::thread::sleep(std::time::Duration::from_millis(5));
    set(&b, &LibrarySetting::KeyFormat(KeyFormat::Musical));
    assert!(run_both(&a, &b, &store).await);
    // The newer edit wins on both; edits of different settings both stand.
    assert_eq!(key_format(&a), KeyFormat::Musical);
    assert_eq!(key_format(&b), KeyFormat::Musical);
    for db in [&a, &b] {
        assert_eq!(
            settings::default_scope(&db.lock().expect("lock")).expect("scope"),
            ItemScope::Local
        );
    }
}

#[tokio::test]
async fn ignored_paths_are_a_set_on_the_remote_library_and_stay_local_on_a_backup() {
    let store = Memory::default();
    let (a, a_target, b, b_target) = pair(&store, KeyFormat::Musical).await;
    let live = rule("Them/Live", IgnoreScope::Folder);
    let demo = rule("Us/demo.mp3", IgnoreScope::File);
    settings::ignore(
        &mut a.lock().expect("lock"),
        a_target,
        std::slice::from_ref(&live),
        true,
        1,
    )
    .expect("ignore");
    settings::ignore(
        &mut b.lock().expect("lock"),
        b_target,
        std::slice::from_ref(&demo),
        true,
        1,
    )
    .expect("ignore");
    assert!(run_both(&a, &b, &store).await);
    // Both paths are ignored on both: one device's addition did not replace the other's.
    let both = vec![live.clone(), demo.clone()];
    let mut both_sorted = both.clone();
    both_sorted.sort_by(|x, y| x.rel.segments().cmp(y.rel.segments()));
    assert_eq!(ignored_on(&a, a_target), both_sorted);
    assert_eq!(ignored_on(&b, b_target), both_sorted);

    settings::ignore(
        &mut b.lock().expect("lock"),
        b_target,
        std::slice::from_ref(&live),
        false,
        2,
    )
    .expect("unignore");
    assert!(run_both(&a, &b, &store).await);
    assert_eq!(ignored_on(&a, a_target), vec![demo.clone()]);

    // A Backup's ignored paths stay on this device: no op is written.
    let backup = {
        let conn = a.lock().expect("lock");
        conn.execute(
            "INSERT INTO sync_targets (tailnet, machine, path, role) VALUES ('t', 'b', '[]', 'backup')",
            [],
        )
        .expect("target");
        conn.last_insert_rowid()
    };
    let before = super::count_ops(&a.lock().expect("lock"));
    settings::ignore(
        &mut a.lock().expect("lock"),
        backup,
        std::slice::from_ref(&live),
        true,
        3,
    )
    .expect("ignore");
    assert_eq!(super::count_ops(&a.lock().expect("lock")), before);
    assert_eq!(ignored_on(&a, backup), vec![live]);
    assert!(run_both(&a, &b, &store).await);
    assert!(ignored_on(&b, b_target).iter().all(|r| *r == demo));
}

#[tokio::test]
async fn leaving_keeps_the_librarys_last_values_as_the_devices_own() {
    let store = Memory::default();
    let (a, a_target, b, _) = pair(&store, KeyFormat::Musical).await;
    set(&b, &LibrarySetting::KeyFormat(KeyFormat::Camelot));
    set(&b, &LibrarySetting::ReplaceEdits(true));
    set(&b, &LibrarySetting::DefaultScope(ItemScope::Local));
    let live = rule("Them/Live", IgnoreScope::Folder);
    settings::ignore(
        &mut a.lock().expect("lock"),
        a_target,
        std::slice::from_ref(&live),
        true,
        1,
    )
    .expect("ignore");
    assert!(run_both(&a, &b, &store).await);

    membership::leave(&a, &store, LeaveChoice::KeepCopy, true)
        .await
        .expect("leave");
    assert!(!write::active(&a.lock().expect("lock")).expect("active"));
    let conn = a.lock().expect("lock");
    assert_eq!(
        settings::key_format(&conn).expect("key"),
        KeyFormat::Camelot
    );
    assert!(settings::replace_edits(&conn).expect("replace"));
    assert_eq!(
        settings::default_scope(&conn).expect("scope"),
        ItemScope::Local
    );
    // The destination stays as a Backup, with the library's ignored paths as its own.
    drop(conn);
    assert_eq!(ignored_on(&a, a_target), vec![live]);
}

#[test]
fn a_value_that_does_not_parse_is_ignored_and_the_devices_own_answers() {
    let db = device(1);
    set(&db, &LibrarySetting::KeyFormat(KeyFormat::Camelot));
    let conn = db.lock().expect("lock");
    let newer = op(
        clock::now_ms() + 1000,
        DEV_B,
        E_LIBRARY_SETTING,
        "key_format",
        F_VALUE,
        json!("openKey"),
    );
    apply_ops(&conn, &[newer]).expect("apply");
    // It won the register, so it is what the library holds…
    assert_eq!(
        state::get(&conn, E_LIBRARY_SETTING, "key_format", F_VALUE).expect("get"),
        Some(json!("openKey"))
    );
    // …but it is never applied: the device's own value answers instead.
    assert_eq!(
        settings::key_format(&conn).expect("key"),
        KeyFormat::Musical
    );
    // An ignored path that is not a safe path is left out.
    let unsafe_path = op(
        clock::now_ms() + 1000,
        DEV_B,
        E_LIBRARY_SETTING,
        "ignored/folder/../../etc",
        "present",
        json!(true),
    );
    apply_ops(&conn, &[unsafe_path]).expect("apply");
    let target: i64 = conn
        .query_row("SELECT id FROM sync_targets", [], |r| r.get(0))
        .expect("target");
    assert!(
        settings::ignores(&conn)
            .expect("ignores")
            .get(&target)
            .is_none_or(|l| l.rules().is_empty())
    );
}

#[tokio::test]
async fn the_first_updated_device_raises_the_format_and_seeds_its_values() {
    // A library from before shared settings: format 2, nothing about settings in the log.
    let old = Memory::default();
    old.meta.lock().expect("lock").insert(
        "library.json".into(),
        serde_json::to_vec(&json!({
            "format": 2,
            "libraryId": "lib",
            "name": "Crates",
            "createdAt": 0,
            "audioFpVersion": i64::from(crate::audioprint::VERSION),
        }))
        .expect("bytes"),
    );
    let first = old_member(KeyFormat::Camelot, "lib");
    let second = old_member(KeyFormat::Musical, "lib");

    // The first to update seeds Camelot and raises the format, in that order.
    assert!(
        membership::run_joined(&first, &old, "x")
            .await
            .error
            .is_none()
    );
    assert_eq!(library_json(&old)["format"], json!(3));
    // The second read format 2 at the same moment (the file is put back to show it): it seeds
    // its own values too.
    as_format_2(&old);
    assert!(
        membership::run_joined(&second, &old, "x")
            .await
            .error
            .is_none()
    );
    assert!(run_both(&first, &second, &old).await);
    // Two seeds at once: both devices agree on one of them.
    assert_eq!(key_format(&first), key_format(&second));

    // An edit wins over any seed, even one written after it.
    set(&second, &LibrarySetting::ReplaceEdits(true));
    assert!(run_both(&first, &second, &old).await);
    let late = old_member(KeyFormat::Musical, "lib");
    as_format_2(&old);
    assert!(
        membership::run_joined(&late, &old, "x")
            .await
            .error
            .is_none()
    );
    assert!(run_both(&first, &late, &old).await);
    assert!(run_both(&second, &late, &old).await);
    for db in [&first, &second, &late] {
        assert!(settings::replace_edits(&db.lock().expect("lock")).expect("replace"));
    }
    assert_eq!(key_format(&first), key_format(&late));
}

#[tokio::test]
async fn a_stop_between_seeding_and_raising_the_format_heals_at_the_next_sync() {
    let old = Memory::default();
    old.meta.lock().expect("lock").insert(
        "library.json".into(),
        serde_json::to_vec(&json!({
            "format": 2,
            "libraryId": "lib",
            "name": "Crates",
            "createdAt": 0,
            "audioFpVersion": i64::from(crate::audioprint::VERSION),
        }))
        .expect("bytes"),
    );
    let a = old_member(KeyFormat::Camelot, "lib");

    // Stopped after the seed, before the format went up.
    assert_eq!(
        settings::seed(&a.lock().expect("lock")).expect("seed"),
        Scalar::ALL.len()
    );
    assert_eq!(library_json(&old)["format"], json!(2));
    assert!(membership::run_joined(&a, &old, "x").await.error.is_none());
    assert_eq!(library_json(&old)["format"], json!(3));
    // Nothing was seeded twice.
    assert_eq!(early_registers(&a), Scalar::ALL.len());
    assert_eq!(
        settings::seed(&a.lock().expect("lock")).expect("seed again"),
        0
    );

    // Stopped after the format went up, before any seed: the next sync seeds.
    let raised = Memory::default();
    let mut file = library_json(&old);
    file["libraryId"] = json!("other");
    raised.meta.lock().expect("lock").insert(
        "library.json".into(),
        serde_json::to_vec(&file).expect("bytes"),
    );
    let b = old_member(KeyFormat::Camelot, "other");
    assert!(
        membership::run_joined(&b, &raised, "x")
            .await
            .error
            .is_none()
    );
    assert_eq!(early_registers(&b), Scalar::ALL.len());
    // The seed went out in that same sync: the next device to join adopts it.
    let (c, c_target) = unjoined(3);
    membership::join(&c, Home::Target(c_target), &raised, JoinChoice::Merge, "")
        .await
        .expect("join");
    assert_eq!(key_format(&c), KeyFormat::Camelot);
    assert_eq!(early_registers(&c), Scalar::ALL.len());
}

#[tokio::test]
async fn renaming_the_library_reaches_the_other_members() {
    let store = Memory::default();
    let (a, _, b, _) = pair(&store, KeyFormat::Musical).await;
    let name = membership::rename(&a, &store, "  Booth crates ")
        .await
        .expect("rename");
    assert_eq!(name, "Booth crates");
    assert_eq!(library_json(&store)["name"], json!("Booth crates"));
    assert_eq!(
        membership::library_name(&a.lock().expect("lock")).expect("name"),
        Some("Booth crates".into())
    );
    assert!(run_both(&a, &b, &store).await);
    assert_eq!(
        membership::library_name(&b.lock().expect("lock")).expect("name"),
        Some("Booth crates".into())
    );
    assert!(membership::rename(&a, &store, "   ").await.is_err());
}
