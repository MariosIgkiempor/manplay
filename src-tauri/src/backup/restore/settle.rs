//! Makes a database copy this device's own, and puts it in place of the library database when the
//! app starts, before anything opens it.

use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use super::super::{RelPath, UnixSeconds};
use super::choose::CopySong;
use super::{Counts, Marker, TargetId};
use crate::db::{self, SyncTarget, TargetRole};
use crate::error::Error;
use crate::libsync::{brake, identity, membership, skew, snapshot, write};
use crate::sync::lock::DeviceId;

/// JSON of [`Record`]: the restore this library came from.
const SETTING_RESTORED: &str = "restored_library";
/// JSON list of the ids this device had before its library was restored, newest last. Backups it
/// made under one of them are still its own.
const SETTING_FORMER_DEVICES: &str = "former_device_ids";

/// Settings that say something of this computer, not of the library: they stay as they are here.
const OF_THIS_COMPUTER: [&str; 3] = [
    crate::SETTING_RB_PATH,
    crate::SETTING_RB_LAST,
    crate::SETTING_VIRTUALDJ_COMPUTER,
];
/// What the old device was in the middle of with its shared library.
const OF_THE_OLD_SYNC: [&str; 4] = [
    membership::SETTING_IN_FOLDER,
    identity::SETTING_SENT,
    brake::SETTING_HOLD,
    brake::SETTING_DECISION,
];

/// The restore a library came from, kept in its settings.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    /// [`Marker::id`], so a swap that was cut off settles the copy once.
    id: String,
    pub target_id: TargetId,
    pub copy_at: UnixSeconds,
    pub restored_at: UnixSeconds,
    pub counts: Counts,
    /// The device the copy came from, and the one the Backup named.
    devices: Vec<DeviceId>,
    /// The destination of the shared library the old device was in.
    pub rejoin_target: Option<TargetId>,
    /// The user has read that the library was restored.
    pub dismissed: bool,
}

pub fn record(conn: &Connection) -> Result<Option<Record>, Error> {
    Ok(db::get_setting(conn, SETTING_RESTORED)?.and_then(|raw| serde_json::from_str(&raw).ok()))
}

fn set_json<T: Serialize>(conn: &Connection, key: &str, value: &T) -> Result<(), Error> {
    let raw = serde_json::to_string(value).map_err(|e| Error::Msg(e.to_string()))?;
    db::set_setting(conn, key, Some(&raw))
}

pub fn dismiss(conn: &Connection) -> Result<(), Error> {
    if let Some(record) = record(conn)? {
        set_json(
            conn,
            SETTING_RESTORED,
            &Record {
                dismissed: true,
                ..record
            },
        )?;
    }
    Ok(())
}

/// The ids this device had before a restore gave it a new one.
pub fn former_devices(conn: &Connection) -> Result<Vec<DeviceId>, Error> {
    Ok(db::get_setting(conn, SETTING_FORMER_DEVICES)?
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default())
}

/// The devices this device's library was restored from.
pub fn devices_restored_from(conn: &Connection) -> Result<Vec<DeviceId>, Error> {
    Ok(record(conn)?.map_or_else(Vec::new, |record| record.devices))
}

// ---- the library folder of the old device -------------------------------------------------------

/// The library folder as the old device named it, which may have run another system.
struct OldRoot {
    path: String,
    windows: bool,
}

impl OldRoot {
    fn new(path: &str) -> Self {
        let windows = path.contains('\\') || path.as_bytes().get(1) == Some(&b':');
        let end: &[char] = if windows { &['/', '\\'] } else { &['/'] };
        Self {
            path: path.trim_end_matches(end).to_owned(),
            windows,
        }
    }

    fn is_separator(&self, c: char) -> bool {
        c == '/' || (self.windows && c == '\\')
    }

    /// `path` below the folder, `None` when it is elsewhere.
    fn rel(&self, path: &str) -> Option<RelPath> {
        let below = path.strip_prefix(&self.path)?;
        let below = below.strip_prefix(|c| self.is_separator(c))?;
        Some(
            below
                .split(|c| self.is_separator(c))
                .filter(|name| !name.is_empty())
                .map(str::to_owned)
                .collect(),
        )
    }
}

fn old_root(conn: &Connection) -> Result<Option<OldRoot>, Error> {
    Ok(db::get_setting(conn, crate::SETTING_ROOT)?.map(|root| OldRoot::new(&root)))
}

/// The songs a copy has that were files on the device it was made on.
pub fn songs_of(copy: &Connection) -> Result<Vec<CopySong>, Error> {
    let Some(root) = old_root(copy)? else {
        return Ok(Vec::new());
    };
    let rows: Vec<(String, i64)> = copy
        .prepare(
            "SELECT path, size FROM tracks
             WHERE missing_since IS NULL AND file_state = 'here' ORDER BY path",
        )?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    Ok(rows
        .into_iter()
        .filter_map(|(path, size)| {
            Some(CopySong {
                rel: root.rel(&path)?,
                size: u64::try_from(size).ok()?,
            })
        })
        .collect())
}

fn path_below(root: &Path, rel: &[String]) -> PathBuf {
    rel.iter()
        .fold(root.to_path_buf(), |path, name| path.join(name))
}

/// Names the library's files below `root`. A song whose file is not there counts as missing from
/// now, so nothing takes it for a song with a file until a scan finds it, perhaps where it moved.
fn move_to_root(tx: &Connection, root: &Path, now: UnixSeconds) -> Result<(), Error> {
    if let Some(old) = old_root(tx)? {
        for (table, column) in [("tracks", "path"), ("itunes_imported", "dest")] {
            let paths: Vec<(i64, String)> = tx
                .prepare(&format!("SELECT rowid, {column} FROM {table}"))?
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<Result<_, _>>()?;
            let mut update = tx.prepare(&format!(
                "UPDATE {table} SET {column} = ?2 WHERE rowid = ?1"
            ))?;
            for (row, path) in paths {
                if let Some(rel) = old.rel(&path) {
                    update.execute(params![row, path_below(root, &rel).to_string_lossy()])?;
                }
            }
        }
    }
    db::set_setting(tx, crate::SETTING_ROOT, root.to_str())?;
    // A folder that cannot be reached now (its drive is unplugged) says nothing of its songs.
    if root.is_dir() {
        let here: Vec<(i64, String)> = tx
            .prepare(
                "SELECT id, path FROM tracks
                 WHERE missing_since IS NULL AND file_state = 'here'",
            )?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<_, _>>()?;
        let mut missing = tx.prepare("UPDATE tracks SET missing_since = ?2 WHERE id = ?1")?;
        for (id, path) in here {
            if !Path::new(&path).exists() {
                missing.execute(params![id, now])?;
            }
        }
    }
    Ok(())
}

// ---- destinations -------------------------------------------------------------------------------

/// What this install keeps when its library is replaced.
pub struct Install {
    device: DeviceId,
    device_name: Option<String>,
    former: Vec<DeviceId>,
    targets: Vec<SyncTarget>,
    settings: Vec<(&'static str, String)>,
}

impl Install {
    pub fn read(conn: &Connection) -> Result<Self, Error> {
        let mut settings = Vec::new();
        for key in OF_THIS_COMPUTER {
            if let Some(value) = db::get_setting(conn, key)? {
                settings.push((key, value));
            }
        }
        Ok(Self {
            device: DeviceId(write::device_id(conn)?),
            device_name: db::get_setting(conn, membership::SETTING_DEVICE_NAME)?,
            former: former_devices(conn)?,
            targets: db::list_targets(conn)?,
            settings,
        })
    }
}

/// Gives the copy's destinations ids that mean the same here. Credentials are in this computer's
/// keychain under a destination's id: a destination this install has keeps its id here, and so
/// its credentials; any other gets an id neither has used, so it never finds another's.
fn adopt_targets(
    tx: &Connection,
    install: &Install,
    from: &Destination,
) -> Result<TargetId, Error> {
    let copied = db::list_targets(tx)?;
    let ids = copied.iter().chain(&install.targets).map(|t| t.id);
    let mut next = ids.max().unwrap_or(0);
    let tables: Vec<String> = tx
        .prepare(
            "SELECT m.name FROM sqlite_master m JOIN pragma_table_info(m.name) c
             WHERE m.type = 'table' AND c.name = 'target_id'",
        )?
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    // Through negative ids, as one destination's new id may be another's old one.
    for target in &copied {
        let here = install.targets.iter().find(|t| {
            (&t.tailnet, &t.machine, &t.path) == (&target.tailnet, &target.machine, &target.path)
        });
        let id = here.map_or_else(
            || {
                next += 1;
                next
            },
            |t| t.id,
        );
        tx.execute(
            "UPDATE sync_targets SET id = -?2 WHERE id = ?1",
            params![target.id, id],
        )?;
        for table in &tables {
            tx.execute(
                &format!("UPDATE \"{table}\" SET target_id = -?2 WHERE target_id = ?1"),
                params![target.id, id],
            )?;
        }
        tx.execute(
            "UPDATE export_selections SET destination = ?2 WHERE destination = ?1",
            params![
                crate::jellyfin_destination(target.id),
                crate::jellyfin_destination(-id)
            ],
        )?;
    }
    tx.execute("UPDATE sync_targets SET id = -id WHERE id < 0", [])?;
    for table in &tables {
        tx.execute(
            &format!("UPDATE \"{table}\" SET target_id = -target_id WHERE target_id < 0"),
            [],
        )?;
    }
    for target in db::list_targets(tx)? {
        tx.execute(
            "UPDATE export_selections SET destination = ?2 WHERE destination = ?1",
            params![
                crate::jellyfin_destination(-target.id),
                crate::jellyfin_destination(target.id)
            ],
        )?;
    }
    // Destinations added here since the copy was made. Which library one shares is left to ask.
    for target in &install.targets {
        let role = target.role.filter(|role| *role == TargetRole::Backup);
        insert_target(tx, &Destination::of(target), role)?;
    }
    // It may have been removed here while the restore went on, and its id given to another.
    insert_target(
        tx,
        &Destination {
            id: next + 1,
            ..from.clone()
        },
        Some(TargetRole::Backup),
    )?;
    let id = tx.query_row(
        "SELECT id FROM sync_targets WHERE tailnet = ?1 AND machine = ?2 AND path = ?3",
        params![from.tailnet, from.machine, from.path_json()?],
        |r| r.get(0),
    )?;
    tx.execute(
        "UPDATE sync_targets SET role = ?2 WHERE id = ?1",
        params![id, TargetRole::Backup],
    )?;
    Ok(id)
}

fn insert_target(
    tx: &Connection,
    target: &Destination,
    role: Option<TargetRole>,
) -> Result<(), Error> {
    tx.execute(
        "INSERT INTO sync_targets (id, tailnet, machine, path, role)
         SELECT ?1, ?2, ?3, ?4, ?5 WHERE NOT EXISTS
             (SELECT 1 FROM sync_targets WHERE tailnet = ?2 AND machine = ?3 AND path = ?4)",
        params![
            target.id,
            target.tailnet,
            target.machine,
            target.path_json()?,
            role
        ],
    )?;
    Ok(())
}

/// Where a Backup is, kept in the marker: the destination may be removed before the restore ends.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Destination {
    id: TargetId,
    tailnet: String,
    machine: String,
    path: Vec<String>,
}

impl Destination {
    pub fn of(target: &SyncTarget) -> Self {
        Self {
            id: target.id,
            tailnet: target.tailnet.clone(),
            machine: target.machine.clone(),
            path: target.path.clone(),
        }
    }

    pub fn target(&self) -> SyncTarget {
        SyncTarget {
            id: self.id,
            service: db::TargetService::parse(&self.tailnet, &self.machine),
            tailnet: self.tailnet.clone(),
            machine: self.machine.clone(),
            path: self.path.clone(),
            synced_tracks: 0,
            role: None,
            library_name: None,
        }
    }

    fn path_json(&self) -> Result<String, Error> {
        serde_json::to_string(&self.path).map_err(|e| Error::Msg(e.to_string()))
    }
}

// ---- the copy -----------------------------------------------------------------------------------

/// Makes the copy this device's library:
///
/// - It gets a new device id, so its log files never continue the old device's, which may still
///   exist and edit.
/// - It is in no shared library until it joins again. What it knows of the library stays, so
///   joining replays what it missed (`membership::join`).
/// - Its songs are named below `marker.restore.root`.
/// - What the old device had seen of its files is forgotten: the restored files may be older than
///   the library's tags, and a difference must not read as an edit made here.
pub fn settle(
    conn: &mut Connection,
    marker: &Marker,
    counts: &Counts,
    install: &Install,
    now: UnixSeconds,
) -> Result<(), Error> {
    if record(conn)?.is_some_and(|record| record.id == marker.id) {
        return Ok(());
    }
    // Rows follow their destination to its new id by hand, as the schema has no cascade for it.
    conn.pragma_update(None, "foreign_keys", false)?;
    let tx = conn.transaction()?;
    let home = membership::home(&tx)?;
    let old_device: Option<String> = db::get_setting(&tx, write::SETTING_DEVICE_ID)?;
    tx.execute(
        "UPDATE sync_targets SET role = NULL WHERE role = ?1",
        [TargetRole::RemoteLibrary],
    )?;
    let home_place: Option<(String, String, String)> = match home {
        Some(membership::Home::Target(id)) => tx
            .query_row(
                "SELECT tailnet, machine, path FROM sync_targets WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?,
        Some(membership::Home::Folder) | None => None,
    };
    let target_id = adopt_targets(&tx, install, &marker.target)?;
    let rejoin_target = home_place
        .map(|(tailnet, machine, path)| {
            tx.query_row(
                "SELECT id FROM sync_targets WHERE tailnet = ?1 AND machine = ?2 AND path = ?3",
                params![tailnet, machine, path],
                |r| r.get(0),
            )
        })
        .transpose()?;
    for key in OF_THE_OLD_SYNC {
        db::set_setting(&tx, key, None)?;
    }
    skew::forget_clock(&tx)?;
    snapshot::forget(&tx)?;

    db::set_setting(&tx, write::SETTING_DEVICE_ID, Some(&write::new_uid()))?;
    db::set_setting(
        &tx,
        membership::SETTING_DEVICE_NAME,
        install.device_name.as_deref(),
    )?;
    let mut former = install.former.clone();
    former.push(install.device.clone());
    set_json(&tx, SETTING_FORMER_DEVICES, &former)?;

    let rekordbox_folder_is_here = db::get_setting(&tx, crate::SETTING_RB_PATH)?
        .is_some_and(|path| Path::new(&path).parent().is_some_and(Path::is_dir));
    if !rekordbox_folder_is_here {
        db::set_setting(&tx, crate::SETTING_RB_PATH, None)?;
        db::set_setting(&tx, crate::SETTING_RB_LAST, None)?;
    }
    for (key, value) in &install.settings {
        db::set_setting(&tx, key, Some(value))?;
    }

    move_to_root(&tx, &marker.restore.root, now)?;
    // A song may have come back older than the last sync the old device had of it: with that sync
    // remembered it would pass for an edit, and replace the newer file. `remote_signatures` stays,
    // as each holds for one version of a destination's file only; `remote_prints` know no version.
    tx.execute_batch(
        "DELETE FROM synced_files;
         DELETE FROM remote_prints;
         DELETE FROM file_local;
         DELETE FROM song_tags_local;
         DELETE FROM tags_read;
         DELETE FROM stale_remote;
         DELETE FROM backup_files;
         DELETE FROM backup_state;",
    )?;

    let mut devices = marker.owner.clone();
    devices.extend(
        old_device
            .map(DeviceId)
            .filter(|d| !marker.owner.contains(d)),
    );
    set_json(
        &tx,
        SETTING_RESTORED,
        &Record {
            id: marker.id.clone(),
            target_id,
            copy_at: marker.restore.copy_at()?,
            restored_at: now,
            counts: counts.clone(),
            devices,
            rejoin_target,
            dismissed: false,
        },
    )?;
    tx.commit()?;
    conn.pragma_update(None, "foreign_keys", true)?;
    Ok(())
}

fn beside(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

/// Writes everything a database has into its one file, and closes it.
fn into_one_file(conn: Connection) -> Result<(), Error> {
    conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")?;
    let mode: String = conn.query_row("PRAGMA journal_mode = DELETE", [], |r| r.get(0))?;
    if mode != "delete" {
        return Err(Error::Msg(
            "the library database is open elsewhere: quit every other manplay and start again"
                .to_owned(),
        ));
    }
    conn.close().map_err(|(_, e)| e.into())
}

/// Puts the copy at `staged` in place of the library database, which is saved to `backups` first
/// and works on if anything fails before the last step. Nothing may have either open.
pub fn swap(
    library: &Path,
    staged: &Path,
    backups: &Path,
    marker: &Marker,
    counts: &Counts,
    now: UnixSeconds,
) -> Result<(), Error> {
    let current = db::open(library)?;
    let install = Install::read(&current)?;
    let mut copy = db::open(staged)?;
    settle(&mut copy, marker, counts, &install, now)?;
    into_one_file(copy)?;
    db::safety_backup(&current, backups, now)?;
    into_one_file(current)?;
    // Left beside the new database, the old one's journal would be taken for its own.
    for suffix in ["-wal", "-shm", "-journal"] {
        match std::fs::remove_file(beside(library, suffix)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
            _ => {}
        }
    }
    std::fs::rename(staged, library)?;
    Ok(())
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use super::*;

    #[test]
    fn paths_of_another_system_are_read_below_its_library_folder() {
        let cases = [
            (
                "/Users/dj/Music",
                "/Users/dj/Music/A/x.mp3",
                Some("A|x.mp3"),
            ),
            (
                "/Users/dj/Music/",
                "/Users/dj/Music/A/x.mp3",
                Some("A|x.mp3"),
            ),
            ("/Users/dj/Music", "/Users/dj/Music2/A/x.mp3", None),
            ("/Users/dj/Music", "/Volumes/x.mp3", None),
            // A backslash is part of a name anywhere but on Windows.
            ("/home/dj", "/home/dj/a\\b.mp3", Some("a\\b.mp3")),
            (
                "C:\\Users\\dj\\Music",
                "C:\\Users\\dj\\Music\\A\\x.mp3",
                Some("A|x.mp3"),
            ),
            ("D:\\", "D:\\A\\x.mp3", Some("A|x.mp3")),
            ("C:/Music", "C:/Music/A/x.mp3", Some("A|x.mp3")),
            (
                "\\\\nas\\music",
                "\\\\nas\\music\\A\\x.mp3",
                Some("A|x.mp3"),
            ),
        ];
        for (root, path, want) in cases {
            let rel = OldRoot::new(root).rel(path);
            assert_eq!(
                rel.map(|r| r.join("|")).as_deref(),
                want,
                "{path} below {root}"
            );
        }
    }

    /// A folder on a machine, as one name.
    fn target(conn: &Connection, id: TargetId, folder: &str, role: Option<TargetRole>) {
        conn.execute(
            "INSERT INTO sync_targets (id, tailnet, machine, path, role)
             VALUES (?1, 'r2', 'acc', ?2, ?3)",
            params![id, format!("[\"{folder}\"]"), role],
        )
        .expect("target");
    }

    fn database(targets: &[(TargetId, &str)]) -> Connection {
        let conn = db::open(Path::new(":memory:")).expect("db");
        for (id, folder) in targets {
            target(&conn, *id, folder, Some(TargetRole::Backup));
            conn.execute(
                "INSERT INTO sync_runs (target_id, started_at, finished_at, uploaded, skipped,
                     failed, first_error)
                 VALUES (?1, 0, 0, 0, 0, 0, '[\"' || ?2 || '\"]')",
                params![id, folder],
            )
            .expect("run");
        }
        conn
    }

    /// Credentials are in the keychain under a destination's id: the id of a destination here
    /// must come to name no other, and rows about a destination go with it.
    #[test]
    fn the_destinations_of_a_copy_never_take_the_credentials_of_another() {
        type Targets = &'static [(TargetId, &'static str)];
        // Those of the copy, those here, and those after; `b` is the Backup restored from.
        let cases: [(Targets, Targets, Targets); 5] = [
            (&[(1, "b")], &[(1, "b")], &[(1, "b")]),
            // Two that swapped ids.
            (
                &[(1, "b"), (2, "x")],
                &[(1, "x"), (2, "b")],
                &[(1, "x"), (2, "b")],
            ),
            // A new computer: what it lacks gets an id nobody used.
            (
                &[(1, "x"), (2, "y"), (3, "b")],
                &[(1, "b")],
                &[(1, "b"), (4, "x"), (5, "y")],
            ),
            // Added here since the copy was made.
            (
                &[(1, "b")],
                &[(1, "b"), (2, "new")],
                &[(1, "b"), (2, "new")],
            ),
            // The Backup was not in the copy, and was removed here meanwhile.
            (&[(1, "x")], &[], &[(2, "x"), (3, "b")]),
        ];
        for (copied, here, want) in cases {
            let case = format!("{copied:?} onto {here:?}");
            let mut conn = database(copied);
            let current = database(here);
            let install = Install::read(&current).expect("install");
            let from = Destination {
                id: here.iter().find(|t| t.1 == "b").map_or(9, |t| t.0),
                tailnet: "r2".to_owned(),
                machine: "acc".to_owned(),
                path: vec!["b".to_owned()],
            };
            conn.pragma_update(None, "foreign_keys", false)
                .expect("off");
            let tx = conn.transaction().expect("tx");
            let id = adopt_targets(&tx, &install, &from).expect("adopt");
            tx.commit().expect("commit");
            let got: Vec<(TargetId, String)> = db::list_targets(&conn)
                .expect("targets")
                .into_iter()
                .map(|t| (t.id, t.path.join("/")))
                .collect::<std::collections::BTreeSet<_>>()
                .into_iter()
                .collect();
            let want: Vec<_> = want.iter().map(|(id, p)| (*id, (*p).to_owned())).collect();
            assert_eq!(got, want, "{case}");
            assert!(want.contains(&(id, "b".to_owned())), "{case}");
            let broken: i64 = conn
                .query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |r| {
                    r.get(0)
                })
                .expect("check");
            assert_eq!(broken, 0, "{case}");
            let astray: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM sync_runs r JOIN sync_targets t ON t.id = r.target_id
                     WHERE t.path <> r.first_error",
                    [],
                    |r| r.get(0),
                )
                .expect("rows");
            assert_eq!(astray, 0, "{case}");
        }
    }
}
