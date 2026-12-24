use std::collections::HashMap;
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;

use crate::error::Error;
use crate::smart_tree::{ComputedKey, TagOrder};
use crate::sync::{RemoteSignature, SignatureCache};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: i64,
    pub path: String,
    pub artist: String,
    pub album: String,
    pub title: String,
    pub size: i64,
    pub tags: Vec<String>,
    /// Number of sync targets that currently hold an up-to-date copy.
    pub synced_count: i64,
    pub duration_ms: Option<i64>,
    pub bitrate: Option<i64>,
    pub sample_rate: Option<i64>,
    /// Detected tempo, else the one in the file's tags.
    pub bpm: Option<f64>,
    /// Detected key in rekordbox spelling (`Am`, `F#`), else the one in the file's tags.
    pub key: Option<String>,
    /// The audio has been through BPM and key detection (whether or not it found them).
    pub analyzed: bool,
    /// Tag values shown in lists (BPM, key, genre, label, ...), as stored in the file.
    pub fields: std::collections::BTreeMap<String, String>,
    /// Which of BPM, key and beat grid were set by hand.
    pub edited: Edited,
    /// Unix seconds the song came into the library.
    pub added_at: i64,
    /// Whether its file is here or the song is streamed.
    pub file_state: FileState,
    /// Whether this device keeps the song's file: one in the library folder, or on a device
    /// without one, a streamed song whose file is among the kept ones (`lib.rs` fills that in).
    pub kept: bool,
}

#[derive(Default, Clone, PartialEq)]
pub struct NewTrack {
    pub path: String,
    pub artist: String,
    pub album: String,
    pub title: String,
    pub size: i64,
    /// See `scan::fingerprint`; `None` when the file could not be sampled.
    pub fingerprint: Option<String>,
    /// See `audioprint`; an empty string when the audio could not be fingerprinted, `None` when
    /// it was not tried.
    pub audio_fp: Option<String>,
    pub duration_ms: Option<i64>,
    pub bitrate: Option<i64>,
    pub sample_rate: Option<i64>,
    /// BPM and key as written in the file's tags.
    pub tag_bpm: Option<f64>,
    pub tag_key: Option<String>,
    /// JSON object of the list fields (see `tags::LISTED`); `None` when the tag was unreadable.
    pub fields: Option<String>,
    /// When the file was last modified, in Unix milliseconds. With the size it tells a scan
    /// whether the file has to be read again; `None` when the file system would not say.
    pub mtime_ms: Option<i64>,
}

// ---- export selections -------------------------------------------------------

/// What a destination gets: library playlists by id, and tags that become playlists. Saved when
/// the destination is exported to, so it is what the destination holds.
#[derive(Serialize, serde::Deserialize, Default, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct ExportSelection {
    pub playlists: Vec<i64>,
    pub tags: Vec<String>,
    /// Entries of `tags` exported without the songs of the tags below them.
    pub tag_only: Vec<String>,
    /// Smart playlists (see `smart_playlists`), by id.
    pub smart: Vec<i64>,
    /// Playlists the "Group by" folders work out. One that names nothing now is not exported.
    pub computed: Vec<ComputedKey>,
    /// USB drives: what happens to the playlists and songs already there.
    pub usb_mode: crate::usb_export::Mode,
    /// USB drives: the formats written onto the drive.
    pub usb_outputs: crate::usb_export::Outputs,
    /// USB drives: how songs in playlist folders are named.
    pub usb_folder_file_names: crate::playlist_folders::FileNameTemplate,
}

fn mode_text(mode: crate::usb_export::Mode) -> String {
    serde_json::to_value(mode)
        .ok()
        .and_then(|v| v.as_str().map(str::to_owned))
        .unwrap_or_default()
}

fn mode_from(text: &str) -> crate::usb_export::Mode {
    serde_json::from_value(serde_json::Value::String(text.to_owned())).unwrap_or_default()
}

/// The destination key of the rekordbox XML file. USB drives are `usb:<volume id>`.
pub const RB_DESTINATION: &str = "rekordbox";

/// Every library playlist's id.
pub fn playlist_ids(conn: &Connection) -> Result<Vec<i64>, Error> {
    let mut stmt = conn.prepare("SELECT id FROM playlists ORDER BY id")?;
    let ids = stmt
        .query_map([], |r| r.get(0))?
        .collect::<Result<Vec<i64>, _>>()?;
    Ok(ids)
}

/// What was last exported to a destination; `None` before its first export.
pub fn export_selection(
    conn: &Connection,
    destination: &str,
) -> Result<Option<ExportSelection>, Error> {
    type Row = (
        String,
        String,
        String,
        String,
        crate::usb_export::Outputs,
        String,
        String,
        String,
    );
    let row: Option<Row> = conn
        .query_row(
            "SELECT playlists, tags, smart, usb_mode, usb_serato, usb_gemini,
                    usb_playlist_folders, usb_rekordbox, usb_virtualdj, usb_folder_file_names,
                    usb_rekordbox_device_library, usb_rekordbox_one_library, tag_only,
                    computed
             FROM export_selections WHERE destination = ?1",
            params![destination],
            |r| {
                let extras = crate::usb_export::Outputs {
                    rekordbox: r.get(7)?,
                    serato: r.get(4)?,
                    virtual_dj: r.get(8)?,
                    gemini: r.get(5)?,
                    playlist_folders: r.get(6)?,
                    rekordbox_formats: crate::usb_export::RekordboxFormats {
                        device_library: r.get(10)?,
                        one_library: r.get(11)?,
                    },
                };
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    extras,
                    r.get(9)?,
                    r.get(12)?,
                    r.get(13)?,
                ))
            },
        )
        .optional()?;
    let Some((playlists, tags, smart, usb_mode, usb_outputs, file_names, tag_only, computed)) = row
    else {
        return Ok(None);
    };
    Ok(Some(ExportSelection {
        playlists: ids_from_stored(conn, "playlists", &playlists)?,
        tags: serde_json::from_str(&tags).unwrap_or_default(),
        tag_only: serde_json::from_str(&tag_only).unwrap_or_default(),
        smart: ids_from_stored(conn, "smart_playlists", &smart)?,
        computed: serde_json::from_str(&computed).unwrap_or_default(),
        usb_mode: mode_from(&usb_mode),
        usb_outputs,
        // A template that no longer reads (or none yet) falls back to the file names.
        usb_folder_file_names: serde_json::from_str(&file_names).unwrap_or_default(),
    }))
}

/// Selections keep playlists by uid, so a choice survives the ids being different on another
/// install (restored backup, joined library). Callers see this device's row ids.
fn ids_from_stored(conn: &Connection, table: &str, raw: &str) -> Result<Vec<i64>, Error> {
    let entries: Vec<serde_json::Value> = serde_json::from_str(raw).unwrap_or_default();
    let mut ids = Vec::new();
    for entry in entries {
        let id: Option<i64> = match &entry {
            serde_json::Value::String(uid) => conn
                .query_row(
                    &format!("SELECT id FROM {table} WHERE uid = ?1"),
                    params![uid],
                    |r| r.get(0),
                )
                .optional()?,
            _ => None,
        };
        if let Some(id) = id {
            ids.push(id);
        }
    }
    Ok(ids)
}

/// The uids of the rows with these ids; a row that is gone is left out.
fn uids_for(conn: &Connection, table: &str, ids: &[i64]) -> Result<Vec<String>, Error> {
    let mut uids = Vec::new();
    for id in ids {
        let uid: Option<String> = conn
            .query_row(
                &format!("SELECT uid FROM {table} WHERE id = ?1"),
                params![id],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(uid) = uid {
            uids.push(uid);
        }
    }
    Ok(uids)
}

pub fn remove_export_selection(conn: &Connection, destination: &str) -> Result<(), Error> {
    conn.execute(
        "DELETE FROM export_selections WHERE destination = ?1",
        params![destination],
    )?;
    Ok(())
}

pub fn set_export_selection(
    conn: &Connection,
    destination: &str,
    selection: &ExportSelection,
) -> Result<(), Error> {
    let playlists = serde_json::to_string(&uids_for(conn, "playlists", &selection.playlists)?)
        .map_err(|e| Error::Msg(e.to_string()))?;
    let tags = serde_json::to_string(&selection.tags).map_err(|e| Error::Msg(e.to_string()))?;
    let tag_only =
        serde_json::to_string(&selection.tag_only).map_err(|e| Error::Msg(e.to_string()))?;
    let smart = serde_json::to_string(&uids_for(conn, "smart_playlists", &selection.smart)?)
        .map_err(|e| Error::Msg(e.to_string()))?;
    let computed =
        serde_json::to_string(&selection.computed).map_err(|e| Error::Msg(e.to_string()))?;
    let file_names = serde_json::to_string(&selection.usb_folder_file_names)
        .map_err(|e| Error::Msg(e.to_string()))?;
    conn.execute(
        "INSERT INTO export_selections
             (destination, playlists, tags, smart, usb_mode, usb_serato, usb_gemini,
              usb_playlist_folders, usb_rekordbox, usb_virtualdj, usb_folder_file_names,
              usb_rekordbox_device_library, usb_rekordbox_one_library, tag_only, computed)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
         ON CONFLICT(destination) DO UPDATE SET
             playlists = excluded.playlists, tags = excluded.tags, smart = excluded.smart,
             usb_mode = excluded.usb_mode, usb_serato = excluded.usb_serato,
             usb_gemini = excluded.usb_gemini,
             usb_playlist_folders = excluded.usb_playlist_folders,
             usb_rekordbox = excluded.usb_rekordbox,
             usb_virtualdj = excluded.usb_virtualdj,
             usb_folder_file_names = excluded.usb_folder_file_names,
             usb_rekordbox_device_library = excluded.usb_rekordbox_device_library,
             usb_rekordbox_one_library = excluded.usb_rekordbox_one_library,
             tag_only = excluded.tag_only, computed = excluded.computed",
        params![
            destination,
            playlists,
            tags,
            smart,
            mode_text(selection.usb_mode),
            selection.usb_outputs.serato,
            selection.usb_outputs.gemini,
            selection.usb_outputs.playlist_folders,
            selection.usb_outputs.rekordbox,
            selection.usb_outputs.virtual_dj,
            file_names,
            selection.usb_outputs.rekordbox_formats.device_library,
            selection.usb_outputs.rekordbox_formats.one_library,
            tag_only,
            computed
        ],
    )?;
    Ok(())
}

/// Rules as the editor sees them (tag names) turned into what is stored and shared (tag uids).
/// A name that is no tag here is refused; an unknown-tag marker goes back to its uid.
pub(crate) fn rules_to_stored(
    conn: &Connection,
    rules: &crate::smart::Rules,
) -> Result<crate::smart::Rules, Error> {
    let mut failure = None;
    let out = rules.map_tags(|entry| {
        if let Some(uid) = entry.strip_prefix(crate::smart::UNKNOWN_PREFIX)
            && crate::smart::is_uid(uid)
        {
            return uid.to_owned();
        }
        if crate::smart::is_uid(entry) {
            return entry.to_owned();
        }
        match conn
            .query_row(
                "SELECT uid FROM tags WHERE name = ?1",
                params![entry],
                |r| r.get::<_, String>(0),
            )
            .optional()
        {
            Ok(Some(uid)) => uid,
            Ok(None) => {
                failure.get_or_insert_with(|| {
                    Error::Msg(format!(
                        "The tag “{entry}” no longer exists; choose the tags again."
                    ))
                });
                entry.to_owned()
            }
            Err(e) => {
                failure.get_or_insert_with(|| e.into());
                entry.to_owned()
            }
        }
    });
    failure.map_or(Ok(out), Err)
}

/// Stored rules turned into tag names for the editor and for working out songs. A uid this
/// device has no tag for (a tag that is local to another device, or was deleted) comes back as
/// `?<uid>`, which matches no song and is saved back as the same uid.
pub(crate) fn rules_from_stored(
    conn: &Connection,
    rules: &crate::smart::Rules,
) -> Result<crate::smart::Rules, Error> {
    let mut failure = None;
    let out = rules.map_tags(|entry| {
        match conn
            .query_row(
                "SELECT name FROM tags WHERE uid = ?1",
                params![entry],
                |r| r.get::<_, String>(0),
            )
            .optional()
        {
            Ok(name) => name.unwrap_or_else(|| format!("{}{entry}", crate::smart::UNKNOWN_PREFIX)),
            Err(e) => {
                failure = Some(e);
                entry.to_owned()
            }
        }
    });
    failure.map_or(Ok(out), |e| Err(e.into()))
}

pub(crate) fn rules_json(rules: &crate::smart::Rules) -> Result<serde_json::Value, Error> {
    serde_json::to_value(rules).map_err(|e| Error::Msg(e.to_string()))
}

/// Every smart playlist, by its stored name, with its name as its naming makes it now. A held
/// playlist (its name clashes with a shared one) goes by its held name until that is settled.
pub fn smart_playlists(conn: &Connection) -> Result<Vec<crate::smart::SmartPlaylist>, Error> {
    use crate::smart_name::{self, NamePart, Naming};
    let mut stmt = conn.prepare(
        "SELECT id, uid, scope, name, rules, naming,
             EXISTS (SELECT 1 FROM clashes c WHERE c.kind = 'smart_playlist' AND c.held = uid)
         FROM smart_playlists ORDER BY name COLLATE NOCASE",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, Option<String>>(5)?,
                r.get::<_, bool>(6)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    drop(stmt);
    let templates = smart_name::templates(conn)?;
    let mut out = Vec::new();
    for (id, uid, scope, name, rules, naming, held) in rows {
        let stored: crate::smart::Rules = serde_json::from_str(&rules).unwrap_or_default();
        let rules = rules_from_stored(conn, &stored)?;
        let renamed_since = scope == "shared" && smart_name::renamed_since(conn, &uid)?;
        let naming = smart_name::effective(
            Naming::from_column(naming.as_deref()),
            renamed_since,
            &name,
            &rules,
            &templates,
        );
        let made = if held {
            None
        } else {
            smart_name::name_parts(&rules, &naming, &templates)
        };
        let (name, name_parts) = match made {
            Some(parts) => (smart_name::text_of(&parts), parts),
            None => (name.clone(), vec![NamePart::Text { text: name }]),
        };
        out.push(crate::smart::SmartPlaylist {
            id,
            name,
            rules,
            naming,
            name_parts,
        });
    }
    Ok(out)
}

/// A smart playlist as the sidebar lists it, with where it is shared and whether it is hidden or
/// held under another name.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SmartListing {
    #[serde(flatten)]
    pub playlist: crate::smart::SmartPlaylist,
    pub scope: String,
    pub hidden: bool,
    pub held: bool,
    /// The name it is exported as, when not its own.
    pub export_name: Option<crate::labels::ExportName>,
}

pub fn smart_listing(conn: &Connection) -> Result<Vec<SmartListing>, Error> {
    let mut out = Vec::new();
    for playlist in smart_playlists(conn)? {
        let (scope, hidden, held, export_name): (String, bool, bool, Option<String>) = conn
            .query_row(
                "SELECT scope, hidden,
                    EXISTS (SELECT 1 FROM clashes c WHERE c.kind = 'smart_playlist' AND c.held = uid),
                    export_name
                 FROM smart_playlists WHERE id = ?1",
                params![playlist.id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )?;
        out.push(SmartListing {
            playlist,
            scope,
            hidden,
            held,
            export_name: crate::labels::ExportName::from_column(export_name),
        });
    }
    Ok(out)
}

/// The name a smart playlist is exported as, when not its own.
pub fn smart_export_name(
    conn: &Connection,
    id: i64,
) -> Result<Option<crate::labels::ExportName>, Error> {
    let stored: Option<Option<String>> = conn
        .query_row(
            "SELECT export_name FROM smart_playlists WHERE id = ?1",
            params![id],
            |r| r.get(0),
        )
        .optional()?;
    Ok(crate::labels::ExportName::from_column(stored.flatten()))
}

/// Adds a smart playlist (`id` 0) or changes one; returns it as the app lists it. Its name is
/// the one its naming makes, unless the naming is by hand. Shared ones also write their ops.
pub fn save_smart_playlist(
    conn: &Connection,
    playlist: &crate::smart::SmartSave,
) -> Result<crate::smart::SmartPlaylist, Error> {
    use crate::smart_name;
    let tx = conn.unchecked_transaction()?;
    let stored = rules_to_stored(&tx, &playlist.rules)?;
    let value = rules_json(&stored)?;
    let rules = value.to_string();
    let templates = smart_name::templates(&tx)?;
    let name = smart_name::name_parts(&playlist.rules, &playlist.naming, &templates).map_or_else(
        || playlist.name.clone(),
        |parts| smart_name::text_of(&parts),
    );
    let naming = playlist.naming.to_column()?;
    let mut ops = crate::libsync::Batch::new(&tx)?;
    let id = if playlist.id == 0 {
        let uid = crate::libsync::new_uid();
        let scope = crate::libsync::default_scope(&tx)?;
        if scope == "shared" {
            crate::libsync::share::refuse_local_tags(&tx, &stored)?;
        }
        tx.execute(
            "INSERT INTO smart_playlists (name, rules, uid, scope, naming, pos)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                name,
                rules,
                uid,
                scope,
                naming,
                crate::smart_tree::store::last_place(&tx)?
            ],
        )?;
        if scope == "shared" {
            ops.smart_playlist_rules(&uid, &value);
            smart_name::stamp_name(&mut ops, &uid, &name, &playlist.naming)?;
            crate::smart_tree::store::publish_place(&tx, &uid, &mut ops)?;
        }
        tx.last_insert_rowid()
    } else {
        let old: Option<(String, String, String, String, Option<String>)> = tx
            .query_row(
                "SELECT uid, scope, name, rules, naming FROM smart_playlists WHERE id = ?1",
                params![playlist.id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()?;
        let Some((uid, scope, old_name, old_rules, old_naming)) = old else {
            return Err(Error::Msg("That smart playlist no longer exists.".into()));
        };
        if scope == "shared" {
            crate::libsync::share::refuse_local_tags(&tx, &stored)?;
        }
        tx.execute(
            "UPDATE smart_playlists SET name = ?2, rules = ?3, naming = ?4 WHERE id = ?1",
            params![playlist.id, name, rules, naming],
        )?;
        if scope == "shared" {
            if serde_json::from_str::<serde_json::Value>(&old_rules)
                .ok()
                .as_ref()
                != Some(&value)
            {
                ops.smart_playlist_rules(&uid, &value);
            }
            if old_name != name {
                smart_name::stamp_name(&mut ops, &uid, &name, &playlist.naming)?;
            } else if smart_name::Naming::from_column(old_naming.as_deref()).as_ref()
                != Some(&playlist.naming)
            {
                ops.label(
                    crate::libsync::apply::SMARTS.entity,
                    &uid,
                    crate::libsync::ops::F_NAMING,
                    playlist.naming.to_value()?,
                );
            }
        }
        playlist.id
    };
    ops.commit(&tx)?;
    crate::libsync::clashes::refresh(&tx)?;
    tx.commit()?;
    smart_playlists(conn)?
        .into_iter()
        .find(|p| p.id == id)
        .ok_or_else(|| Error::Msg("That smart playlist no longer exists.".into()))
}

pub fn delete_smart_playlist(conn: &Connection, id: i64) -> Result<(), Error> {
    let tx = conn.unchecked_transaction()?;
    let ident: Option<(String, String)> = tx
        .query_row(
            "SELECT uid, scope FROM smart_playlists WHERE id = ?1",
            params![id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    tx.execute("DELETE FROM smart_playlists WHERE id = ?1", params![id])?;
    if let Some((uid, scope)) = ident
        && scope == "shared"
    {
        let mut ops = crate::libsync::Batch::new(&tx)?;
        ops.smart_playlist_deleted(&uid);
        ops.commit(&tx)?;
    }
    crate::libsync::clashes::refresh(&tx)?;
    tx.commit()?;
    Ok(())
}

/// A tag has another uid now (it was merged into another tag, or made private): smart playlists
/// that used its uid use the new one, so the rules keep working. "Group by" folders follow the
/// same way.
pub(crate) fn repoint_smart_rules(
    conn: &Connection,
    from: &str,
    to: &str,
    ops: &mut crate::libsync::Batch,
) -> Result<(), Error> {
    if from.is_empty() || to.is_empty() || from == to {
        return Ok(());
    }
    crate::smart_tree::store::repoint_tag(conn, from, to, Some(ops))?;
    let rows: Vec<(i64, String, String, String)> = conn
        .prepare(
            "SELECT id, uid, scope, rules FROM smart_playlists
             WHERE instr(rules, ?1) > 0",
        )?
        .query_map(params![from], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })?
        .collect::<Result<_, _>>()?;
    for (id, uid, scope, rules) in rows {
        let rules: crate::smart::Rules = serde_json::from_str(&rules).unwrap_or_default();
        let moved = rules.map_tags(|t| {
            if t == from {
                to.to_owned()
            } else {
                t.to_owned()
            }
        });
        if moved == rules {
            continue;
        }
        let value = rules_json(&moved)?;
        conn.execute(
            "UPDATE smart_playlists SET rules = ?2 WHERE id = ?1",
            params![id, value.to_string()],
        )?;
        if scope == "shared" {
            ops.smart_playlist_rules(&uid, &value);
        }
    }
    Ok(())
}

/// A tag was deleted: smart playlists on this device stop asking for it (it can never match
/// again), instead of showing an unknown tag for good. No op is written: the deletion itself is
/// shared, and every device drops the tag from the rules the same way, so Restore can bring the
/// rule back.
fn drop_smart_rule_tag(conn: &Connection, tag_uid: &str) -> Result<(), Error> {
    if tag_uid.is_empty() {
        return Ok(());
    }
    let rows: Vec<(i64, String)> = conn
        .prepare("SELECT id, rules FROM smart_playlists WHERE instr(rules, ?1) > 0")?
        .query_map(params![tag_uid], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    for (id, rules) in rows {
        let rules: crate::smart::Rules = serde_json::from_str(&rules).unwrap_or_default();
        let kept = rules.without_tag(tag_uid);
        if kept != rules {
            conn.execute(
                "UPDATE smart_playlists SET rules = ?2 WHERE id = ?1",
                params![id, rules_json(&kept)?.to_string()],
            )?;
        }
    }
    Ok(())
}

/// The layout of the database, kept in SQLite's `user_version`. Raised when a change would let an
/// older dubpl8 harm what it finds: a song this one streams has no file, and an older one would
/// take it as removed and tell every device in the shared library so.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(transparent)]
pub struct SchemaVersion(pub i64);

impl std::fmt::Display for SchemaVersion {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        self.0.fmt(f)
    }
}

/// The newest layout this dubpl8 reads and writes. 2: songs can be streamed (`FileState`).
/// 3: an export can leave out the songs of a chosen tag's subtags (`export_selections.tag_only`).
/// 4: every edit to the shared library's data is kept for a while (`edit_history`), and every
/// file a sync touched (`sync_run_files`).
/// 5: tags have icons and items have export names (`labels.rs`).
/// 6: a tag's subtags can be one-of (`tags.one_of`).
/// 7: cues are shared; this device's from before that are kept aside (`cues_unshared`).
/// 8: every destination has a role (`sync_targets.role`) in place of `libsync`.
/// 9: a destination can be without a role until one is chosen, and Backups keep their files
/// (`backup_files`) and how they stand (`backup_state`).
/// 10: a smart playlist says how it is named (`smart_playlists.naming`, `smart_name.rs`).
/// 11: smart playlists are in folders (`smart_folders`, `smart_playlists.folder` and `pos`,
/// `smart_tree.rs`).
/// 12: an export can take playlists the "Group by" folders work out (`export_selections.computed`).
/// 13: the edits not yet sent are found without reading the whole log (`oplog_unsent`).
pub const SCHEMA_VERSION: SchemaVersion = SchemaVersion(13);

/// Where a song's audio is for this device.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FileState {
    /// The file is in the library folder, at the song's `path`.
    #[default]
    Here,
    /// The file is only on the shared library's destination and plays from there; `path` is
    /// where it would go in the library folder. No file here does not mean the song was removed.
    Streamed,
}

impl FileState {
    const HERE: &'static str = "here";
    const STREAMED: &'static str = "streamed";

    fn as_sql(self) -> &'static str {
        match self {
            Self::Here => Self::HERE,
            Self::Streamed => Self::STREAMED,
        }
    }
}

impl rusqlite::types::ToSql for FileState {
    fn to_sql(&self) -> rusqlite::Result<rusqlite::types::ToSqlOutput<'_>> {
        Ok(self.as_sql().into())
    }
}

impl rusqlite::types::FromSql for FileState {
    fn column_result(value: rusqlite::types::ValueRef<'_>) -> rusqlite::types::FromSqlResult<Self> {
        match value.as_str()? {
            Self::HERE => Ok(Self::Here),
            Self::STREAMED => Ok(Self::Streamed),
            _ => Err(rusqlite::types::FromSqlError::InvalidType),
        }
    }
}

/// A database a newer dubpl8 set up, which this one leaves untouched.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewerLibrary {
    pub found: SchemaVersion,
    pub supported: SchemaVersion,
}

fn schema_version(conn: &Connection) -> Result<SchemaVersion, Error> {
    Ok(SchemaVersion(conn.pragma_query_value(
        None,
        "user_version",
        |r| r.get(0),
    )?))
}

/// Refuses a database of a newer layout before anything writes to it.
fn check_schema_version(conn: &Connection) -> Result<(), Error> {
    let found = schema_version(conn)?;
    if found > SCHEMA_VERSION {
        return Err(Error::NewerLibrary(NewerLibrary {
            found,
            supported: SCHEMA_VERSION,
        }));
    }
    Ok(())
}

/// Every table and index of the library database at [`SCHEMA_VERSION`] (`schema.sql`).
const SCHEMA: &str = include_str!("schema.sql");

/// The oldest layout migrations start from; a database older than this cannot be opened.
const FIRST_LAYOUT: SchemaVersion = SchemaVersion(2);

/// One step from the layout before it to `to`.
struct Migration {
    to: SchemaVersion,
    run: fn(&Connection) -> Result<(), Error>,
}

/// The steps from [`FIRST_LAYOUT`] to [`SCHEMA_VERSION`], in order, one layout each. A new step
/// raises `SCHEMA_VERSION` and changes `schema.sql` to match what it leaves behind.
const MIGRATIONS: &[Migration] = &[
    Migration {
        to: SchemaVersion(3),
        run: add_export_tag_only,
    },
    Migration {
        to: SchemaVersion(4),
        run: add_histories,
    },
    Migration {
        to: SchemaVersion(5),
        run: add_labels,
    },
    Migration {
        to: SchemaVersion(6),
        run: add_one_of,
    },
    Migration {
        to: SchemaVersion(7),
        run: add_cues_unshared,
    },
    Migration {
        to: SchemaVersion(8),
        run: add_target_roles,
    },
    Migration {
        to: SchemaVersion(9),
        run: add_backups,
    },
    Migration {
        to: SchemaVersion(10),
        run: add_smart_naming,
    },
    Migration {
        to: SchemaVersion(11),
        run: add_smart_folders,
    },
    Migration {
        to: SchemaVersion(12),
        run: add_export_computed,
    },
    Migration {
        to: SchemaVersion(13),
        run: add_unsent_index,
    },
];

fn add_unsent_index(conn: &Connection) -> Result<(), Error> {
    conn.execute_batch(
        "CREATE INDEX IF NOT EXISTS oplog_unsent ON oplog(clock) WHERE uploaded = 0;",
    )?;
    Ok(())
}

fn add_export_computed(conn: &Connection) -> Result<(), Error> {
    conn.execute_batch(
        "ALTER TABLE export_selections ADD COLUMN computed TEXT NOT NULL DEFAULT '[]';",
    )?;
    Ok(())
}

/// Smart playlists can be in folders. Each gets a place at the top in the order they were listed
/// in, so nothing moves.
fn add_smart_folders(conn: &Connection) -> Result<(), Error> {
    conn.execute_batch(
        "ALTER TABLE smart_playlists ADD COLUMN folder TEXT;
         ALTER TABLE smart_playlists ADD COLUMN pos TEXT;
         CREATE TABLE smart_folders (
    uid      TEXT PRIMARY KEY NOT NULL,
    name     TEXT NOT NULL,
    parent   TEXT,
    pos      TEXT,
    group_by TEXT,
    scope    TEXT NOT NULL DEFAULT 'shared'
);",
    )?;
    crate::smart_tree::store::place_by_name(conn)
}

/// Says how each smart playlist is named: generated when its name is the one its rules generate,
/// else by hand (`smart_name::infer`), as the name was chosen before.
fn add_smart_naming(conn: &Connection) -> Result<(), Error> {
    conn.execute_batch("ALTER TABLE smart_playlists ADD COLUMN naming TEXT;")?;
    let rows: Vec<(i64, String, String)> = conn
        .prepare("SELECT id, name, rules FROM smart_playlists")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<Result<_, _>>()?;
    for (id, name, rules) in rows {
        let stored: crate::smart::Rules = serde_json::from_str(&rules).unwrap_or_default();
        let naming = crate::smart_name::infer(&name, &rules_from_stored(conn, &stored)?);
        conn.execute(
            "UPDATE smart_playlists SET naming = ?2 WHERE id = ?1",
            params![id, naming.to_column()?],
        )?;
    }
    Ok(())
}

/// Lets a destination be without a role (`role` NULL) until the user chooses one, and adds the
/// tables a Backup keeps (`backup.rs`). Every destination keeps its role: the ones that were
/// "Files only" stay Backups, as chosen when roles came in. The table is rebuilt with foreign keys
/// off ([`migrate`]), so what other tables keep per destination stays.
fn add_backups(conn: &Connection) -> Result<(), Error> {
    conn.execute_batch(
        "CREATE TABLE sync_targets_chosen (
    id      INTEGER PRIMARY KEY,
    tailnet TEXT NOT NULL,
    machine TEXT NOT NULL,
    path    TEXT NOT NULL,
    role    TEXT CHECK (role IN ('remoteLibrary', 'backup')),
    UNIQUE (tailnet, machine, path)
);

INSERT INTO sync_targets_chosen (id, tailnet, machine, path, role)
SELECT id, tailnet, machine, path, role FROM sync_targets;

DROP TABLE sync_targets;

ALTER TABLE sync_targets_chosen RENAME TO sync_targets;

CREATE UNIQUE INDEX IF NOT EXISTS sync_targets_one_remote_library
    ON sync_targets(role) WHERE role = 'remoteLibrary';

CREATE TABLE IF NOT EXISTS backup_files (
    target_id      INTEGER NOT NULL REFERENCES sync_targets(id) ON DELETE CASCADE,
    rel            TEXT NOT NULL,
    track_id       INTEGER REFERENCES tracks(id) ON DELETE SET NULL,
    identity       TEXT,
    size           INTEGER NOT NULL,
    local_modified INTEGER NOT NULL,
    version        TEXT,
    gone_since     INTEGER,
    uploaded       INTEGER NOT NULL,
    PRIMARY KEY (target_id, rel)
);

CREATE INDEX IF NOT EXISTS backup_files_track ON backup_files(track_id);

CREATE TABLE IF NOT EXISTS backup_state (
    target_id        INTEGER PRIMARY KEY REFERENCES sync_targets(id) ON DELETE CASCADE,
    claim            TEXT,
    last_run         TEXT,
    removals_allowed INTEGER NOT NULL DEFAULT 0,
    copy_checked_at  INTEGER,
    copy_hash        TEXT,
    replacing_allowed INTEGER NOT NULL DEFAULT 0
);",
    )?;
    Ok(())
}

/// Gives every destination a role in place of `libsync`: the one that held the shared library is
/// the Remote Library, every other one a Backup. Should an old database have two marked, the
/// lowest id stays, as `membership::home` picked it. The table is rebuilt with foreign keys off
/// ([`migrate`]), so what other tables keep per destination (`synced_files` and the rest) stays.
fn add_target_roles(conn: &Connection) -> Result<(), Error> {
    conn.execute_batch(
        "CREATE TABLE sync_targets_roles (
    id      INTEGER PRIMARY KEY,
    tailnet TEXT NOT NULL,
    machine TEXT NOT NULL,
    path    TEXT NOT NULL,
    role    TEXT NOT NULL CHECK (role IN ('remoteLibrary', 'backup')),
    UNIQUE (tailnet, machine, path)
);

INSERT INTO sync_targets_roles (id, tailnet, machine, path, role)
SELECT id, tailnet, machine, path,
       CASE WHEN id = (SELECT MIN(id) FROM sync_targets WHERE libsync = 1)
            THEN 'remoteLibrary' ELSE 'backup' END
FROM sync_targets;

DROP TABLE sync_targets;

ALTER TABLE sync_targets_roles RENAME TO sync_targets;

CREATE UNIQUE INDEX IF NOT EXISTS sync_targets_one_remote_library
    ON sync_targets(role) WHERE role = 'remoteLibrary';",
    )?;
    Ok(())
}

/// Marks cues as set wherever there are some: a re-encoded song used to take its cues along
/// without the mark, so they were never shown. On a device in a shared library every song's cues
/// are then copied into `cues_unshared`, to be settled after the next sync (`cues::settle`).
fn add_cues_unshared(conn: &Connection) -> Result<(), Error> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS cues_unshared (
    audio_fp TEXT PRIMARY KEY,
    cues     TEXT NOT NULL,
    offered  INTEGER NOT NULL DEFAULT 0
);

INSERT INTO analysis (audio_fp, version, analyzed_at, cues_edited)
SELECT DISTINCT audio_fp, 0, 0, 1 FROM cues WHERE true
ON CONFLICT(audio_fp) DO UPDATE SET cues_edited = 1;

INSERT INTO cues_unshared (audio_fp, cues)
SELECT a.audio_fp,
       (SELECT json_group_array(json_object(
                   'slot', c.slot, 'start', c.start, 'name', c.name, 'color', c.color,
                   'main', json(CASE WHEN c.main THEN 'true' ELSE 'false' END)))
        FROM cues c WHERE c.audio_fp = a.audio_fp)
FROM analysis a
WHERE a.cues_edited = 1 AND a.audio_fp <> ''
  AND (EXISTS (SELECT 1 FROM sync_targets WHERE libsync = 1)
       OR EXISTS (SELECT 1 FROM settings WHERE key = 'library_in_folder' AND value = '1'));",
    )?;
    Ok(())
}

fn add_one_of(conn: &Connection) -> Result<(), Error> {
    conn.execute_batch("ALTER TABLE tags ADD COLUMN one_of INTEGER NOT NULL DEFAULT 0;")?;
    Ok(())
}

fn add_labels(conn: &Connection) -> Result<(), Error> {
    conn.execute_batch(
        "ALTER TABLE tags ADD COLUMN icon TEXT;
         ALTER TABLE tags ADD COLUMN export_name TEXT;
         ALTER TABLE playlists ADD COLUMN export_name TEXT;
         ALTER TABLE smart_playlists ADD COLUMN export_name TEXT;",
    )?;
    Ok(())
}

fn add_export_tag_only(conn: &Connection) -> Result<(), Error> {
    conn.execute_batch(
        "ALTER TABLE export_selections ADD COLUMN tag_only TEXT NOT NULL DEFAULT '[]';",
    )?;
    Ok(())
}

/// Adds the edit history and the files of each sync run. The history starts with what other
/// devices' edits the journal still holds, so the last 30 days are not lost.
fn add_histories(conn: &Connection) -> Result<(), Error> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS edit_history (
    n        INTEGER PRIMARY KEY,
    at       INTEGER NOT NULL,
    clock    TEXT NOT NULL,
    dev      TEXT NOT NULL,
    dev_name TEXT NOT NULL,
    e        TEXT NOT NULL,
    id       TEXT NOT NULL,
    f        TEXT NOT NULL,
    val      TEXT NOT NULL,
    prev     TEXT,
    song     TEXT,
    batch    INTEGER
);

CREATE INDEX IF NOT EXISTS edit_history_at ON edit_history(at);

CREATE INDEX IF NOT EXISTS edit_history_song ON edit_history(song, n);

CREATE TABLE IF NOT EXISTS sync_run_files (
    run_id INTEGER NOT NULL REFERENCES sync_runs(id) ON DELETE CASCADE,
    n      INTEGER NOT NULL,
    kind   TEXT NOT NULL,
    path   TEXT NOT NULL,
    from_path TEXT,
    size   INTEGER,
    error  TEXT,
    PRIMARY KEY (run_id, n)
);

INSERT INTO edit_history (at, clock, dev, dev_name, e, id, f, val, prev, song, batch)
SELECT CAST(substr(j.clock, 1, 15) AS INTEGER) / 1000, j.clock, j.dev,
       IFNULL((SELECT name FROM libsync_devices d WHERE d.id = j.dev), 'Another device'),
       j.e, j.id, j.f, j.val, j.prev,
       CASE WHEN j.e IN ('track_tag', 'playlist_track') THEN substr(j.id, instr(j.id, '/') + 1)
            WHEN j.e IN ('analysis', 'song_tags', 'file') THEN j.id END,
       j.batch
FROM op_journal j ORDER BY j.clock;",
    )?;
    Ok(())
}

/// Lets a test's commits return without waiting for the disk. A test never checks what a power
/// cut leaves, and on Windows that wait is three quarters of the time the tests take.
#[cfg(test)]
pub(crate) fn commit_without_waiting_for_the_disk(conn: &Connection) -> rusqlite::Result<()> {
    conn.pragma_update(None, "synchronous", "OFF")
}

/// Opens the library database: makes a new one from `schema.sql`, brings an older one up to date
/// one migration at a time, and refuses one a newer dubpl8 set up ([`Error::NewerLibrary`]).
pub fn open(path: &Path) -> Result<Connection, Error> {
    let mut conn = Connection::open(path)?;
    #[cfg(test)]
    commit_without_waiting_for_the_disk(&conn)?;
    check_schema_version(&conn)?;
    conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")?;
    let empty: bool = conn.query_row(
        "SELECT NOT EXISTS (SELECT 1 FROM sqlite_master WHERE name NOT LIKE 'sqlite_%')",
        [],
        |r| r.get(0),
    )?;
    if empty {
        let tx = conn.transaction()?;
        tx.execute_batch(SCHEMA)?;
        tx.pragma_update(None, "user_version", SCHEMA_VERSION.0)?;
        tx.commit()?;
    } else {
        let backups = path
            .parent()
            .filter(|dir| !dir.as_os_str().is_empty() && path != Path::new(":memory:"))
            .map(|dir| dir.join("backups"));
        migrate(&mut conn, MIGRATIONS, backups.as_deref())?;
    }
    if get_setting(&conn, SETTING_AUDIO_FP_VERSION)?.is_none() {
        set_setting(
            &conn,
            SETTING_AUDIO_FP_VERSION,
            Some(&crate::audioprint::VERSION.to_string()),
        )?;
    }
    Ok(conn)
}

/// Runs the `steps` past the database's layout, each in a transaction with the layout it leaves.
///
/// Before the first step the database is copied into `backups` (when there is one and a step is
/// due). Steps run with foreign keys off, as SQLite advises for rebuilding a table: with them on,
/// dropping a table cascades into the rows that point at it. A step that leaves a dangling
/// reference is undone.
fn migrate(
    conn: &mut Connection,
    steps: &[Migration],
    backups: Option<&Path>,
) -> Result<(), Error> {
    let found = schema_version(conn)?;
    if found < FIRST_LAYOUT {
        return Err(Error::Msg(format!(
            "this library is of layout {found}, older than any this dubpl8 can bring up to date"
        )));
    }
    let due: Vec<&Migration> = steps.iter().filter(|step| step.to > found).collect();
    if due.is_empty() {
        return Ok(());
    }
    if let Some(dir) = backups {
        safety_backup(conn, dir, crate::unix_now())?;
    }
    conn.pragma_update(None, "foreign_keys", false)?;
    let ran = due.into_iter().try_for_each(|step| run_step(conn, step));
    conn.pragma_update(None, "foreign_keys", true)?;
    ran
}

fn run_step(conn: &mut Connection, step: &Migration) -> Result<(), Error> {
    let tx = conn.transaction()?;
    let before = dangling(&tx)?;
    (step.run)(&tx)?;
    let after = dangling(&tx)?;
    let left = after
        .iter()
        .find(|(tables, count)| **count > before.get(*tables).copied().unwrap_or(0));
    if let Some(((table, parent), _)) = left {
        return Err(Error::Msg(format!(
            "step {} left rows of {table} pointing at rows of {parent} that are gone",
            step.to
        )));
    }
    tx.pragma_update(None, "user_version", step.to.0)?;
    tx.commit()?;
    Ok(())
}

/// How many rows point at rows that are gone, by table and the table they point at. Counted rather
/// than named by rowid, which a step that rebuilds a table may change. An older build may have left
/// some: a step is judged only by the ones it adds.
fn dangling(conn: &Connection) -> Result<HashMap<(String, String), usize>, Error> {
    let mut stmt = conn.prepare(
        "SELECT \"table\", parent, COUNT(*) FROM pragma_foreign_key_check GROUP BY \"table\", parent",
    )?;
    let rows = stmt.query_map([], |r| {
        let count: i64 = r.get(2)?;
        Ok(((r.get(0)?, r.get(1)?), usize::try_from(count).unwrap_or(0)))
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

// ---- Ignored destination files -----------------------------------------------------------------

/// Every destination's ignore rules, oldest first. A row that no longer parses is skipped.
pub fn sync_ignores(conn: &Connection) -> Result<crate::sync_ignore::Ignores, Error> {
    use crate::sync_ignore::{IgnoreList, IgnoreRule, IgnoreScope, RemotePath};
    let mut stmt = conn.prepare(
        "SELECT target_id, rel, scope FROM sync_ignored ORDER BY target_id, added_at, rel",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let mut by_target: std::collections::HashMap<i64, Vec<IgnoreRule>> =
        std::collections::HashMap::new();
    for (target_id, rel, scope) in rows {
        let rel = RemotePath::try_from(parse_path(&rel)).ok();
        if let (Some(rel), Some(scope)) = (rel, IgnoreScope::parse(&scope)) {
            by_target
                .entry(target_id)
                .or_default()
                .push(IgnoreRule { rel, scope });
        }
    }
    Ok(by_target
        .into_iter()
        .map(|(id, rules)| (id, IgnoreList::new(rules)))
        .collect())
}

/// Ignores `rules` on a destination; one already there keeps when it was first ignored.
pub fn add_sync_ignores(
    conn: &mut Connection,
    target_id: i64,
    rules: &[crate::sync_ignore::IgnoreRule],
    now: i64,
) -> Result<(), Error> {
    let tx = conn.transaction()?;
    for rule in rules {
        let rel =
            serde_json::to_string(rule.rel.segments()).map_err(|e| Error::Msg(e.to_string()))?;
        tx.execute(
            "INSERT OR IGNORE INTO sync_ignored (target_id, rel, scope, added_at)
             VALUES (?1, ?2, ?3, ?4)",
            params![target_id, rel, rule.scope.as_str(), now],
        )?;
    }
    tx.commit()?;
    Ok(())
}

/// Stops ignoring `rules` on a destination.
pub fn remove_sync_ignores(
    conn: &mut Connection,
    target_id: i64,
    rules: &[crate::sync_ignore::IgnoreRule],
) -> Result<(), Error> {
    let tx = conn.transaction()?;
    for rule in rules {
        let rel =
            serde_json::to_string(rule.rel.segments()).map_err(|e| Error::Msg(e.to_string()))?;
        tx.execute(
            "DELETE FROM sync_ignored WHERE target_id = ?1 AND rel = ?2 AND scope = ?3",
            params![target_id, rel, rule.scope.as_str()],
        )?;
    }
    tx.commit()?;
    Ok(())
}

// ---- Jellyfin ----------------------------------------------------------------------------------

fn visibility_from(json: Option<String>) -> Option<crate::jellyfin::Visibility> {
    serde_json::from_str(&json?).ok()
}

fn visibility_json(visibility: &crate::jellyfin::Visibility) -> Result<String, Error> {
    serde_json::to_string(visibility).map_err(|e| Error::Msg(e.to_string()))
}

/// Which Jellyfin playlist each dubpl8 playlist was sent to, for one destination.
pub fn jellyfin_known(
    conn: &Connection,
    target_id: i64,
) -> Result<
    std::collections::HashMap<crate::jellyfin::push::PlaylistKey, crate::jellyfin::push::Sent>,
    Error,
> {
    use crate::jellyfin::PlaylistId;
    use crate::jellyfin::push::{PlaylistKey, Sent};
    let mut stmt = conn.prepare(
        "SELECT key, playlist_id, visibility FROM jellyfin_playlists WHERE target_id = ?1",
    )?;
    let rows = stmt
        .query_map(params![target_id], |r| {
            Ok((
                PlaylistKey(r.get(0)?),
                Sent {
                    id: PlaylistId(r.get(1)?),
                    visibility: visibility_from(r.get(2)?),
                },
            ))
        })?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}

/// Records where a playlist was sent. `visibility` is what it was made with; `None` keeps what
/// was recorded for the same playlist (filled again, its sharing is unchanged), and marks a
/// taken-over one, whose sharing dubpl8 leaves alone.
pub fn set_jellyfin_known(
    conn: &Connection,
    target_id: i64,
    key: &crate::jellyfin::push::PlaylistKey,
    playlist: &crate::jellyfin::PlaylistId,
    visibility: Option<&crate::jellyfin::Visibility>,
) -> Result<(), Error> {
    let visibility = visibility.map(visibility_json).transpose()?;
    conn.execute(
        "INSERT INTO jellyfin_playlists (target_id, key, playlist_id, visibility)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (target_id, key) DO UPDATE SET
             visibility = CASE WHEN excluded.playlist_id = playlist_id
                               THEN COALESCE(excluded.visibility, visibility)
                               ELSE excluded.visibility END,
             playlist_id = excluded.playlist_id",
        params![target_id, key.0, playlist.0, visibility],
    )?;
    Ok(())
}

pub fn forget_jellyfin_known(
    conn: &Connection,
    target_id: i64,
    key: &crate::jellyfin::push::PlaylistKey,
) -> Result<(), Error> {
    conn.execute(
        "DELETE FROM jellyfin_playlists WHERE target_id = ?1 AND key = ?2",
        params![target_id, key.0],
    )?;
    Ok(())
}

/// Saves what the last push did; `summary` is its JSON.
pub fn record_jellyfin_push(
    conn: &Connection,
    target_id: i64,
    at: i64,
    summary: &str,
) -> Result<(), Error> {
    conn.execute(
        "UPDATE jellyfin_servers SET last_push_at = ?2, last_push = ?3 WHERE target_id = ?1",
        params![target_id, at, summary],
    )?;
    Ok(())
}

/// When the last push ran and its JSON summary.
pub fn last_jellyfin_push(
    conn: &Connection,
    target_id: i64,
) -> Result<Option<(i64, String)>, Error> {
    Ok(conn
        .query_row(
            "SELECT last_push_at, last_push FROM jellyfin_servers
             WHERE target_id = ?1 AND last_push_at IS NOT NULL AND last_push IS NOT NULL",
            params![target_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?)
}

/// The stable id (`uid`) of a playlist or smart playlist row.
pub fn uid_of(conn: &Connection, table: &str, id: i64) -> Result<Option<String>, Error> {
    Ok(uids_for(conn, table, &[id])?.into_iter().next())
}

pub fn jellyfin_settings(
    conn: &Connection,
    target_id: i64,
) -> Result<Option<crate::jellyfin::Settings>, Error> {
    use crate::jellyfin::{LibraryId, LibraryRef, ServerUrl, Settings, User, UserId};
    Ok(conn
        .query_row(
            "SELECT url, server_name, user_id, user_name, library_id, library_name, visibility
             FROM jellyfin_servers WHERE target_id = ?1",
            params![target_id],
            |r| {
                Ok(Settings {
                    url: ServerUrl::from_stored(r.get(0)?),
                    server_name: r.get(1)?,
                    user: User {
                        id: UserId(r.get(2)?),
                        name: r.get(3)?,
                    },
                    library: LibraryRef {
                        id: LibraryId(r.get(4)?),
                        name: r.get(5)?,
                    },
                    visibility: visibility_from(r.get(6)?).unwrap_or_default(),
                })
            },
        )
        .optional()?)
}

pub fn save_jellyfin(
    conn: &Connection,
    target_id: i64,
    settings: &crate::jellyfin::Settings,
) -> Result<(), Error> {
    conn.execute(
        "INSERT INTO jellyfin_servers
             (target_id, url, server_name, user_id, user_name, library_id, library_name,
              visibility)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT (target_id) DO UPDATE SET
             url = excluded.url, server_name = excluded.server_name,
             user_id = excluded.user_id, user_name = excluded.user_name,
             library_id = excluded.library_id, library_name = excluded.library_name,
             visibility = excluded.visibility",
        params![
            target_id,
            settings.url.as_str(),
            settings.server_name,
            settings.user.id.0,
            settings.user.name,
            settings.library.id.0,
            settings.library.name,
            visibility_json(&settings.visibility)?,
        ],
    )?;
    Ok(())
}

/// Songs this device has synced to a destination: track id and local path.
pub fn synced_track_paths(conn: &Connection, target_id: i64) -> Result<Vec<(i64, String)>, Error> {
    let mut stmt = conn.prepare(
        "SELECT t.id, t.path FROM synced_files sf JOIN tracks t ON t.id = sf.track_id
         WHERE sf.target_id = ?1 AND sf.size >= 0 AND t.missing_since IS NULL ORDER BY t.path",
    )?;
    let rows = stmt
        .query_map(params![target_id], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}

pub fn remove_jellyfin(conn: &Connection, target_id: i64) -> Result<(), Error> {
    conn.execute(
        "DELETE FROM jellyfin_servers WHERE target_id = ?1",
        params![target_id],
    )?;
    Ok(())
}

/// Setting that records which version of `audioprint` made the stored `audio_fp` values. A new
/// algorithm needs a remap of `tracks.audio_fp`, `analysis` and `cues` before it is used.
pub const SETTING_AUDIO_FP_VERSION: &str = "audio_fp_version";

/// Stores what a scan read. A row that already says the same is not written: most scans find
/// nothing new, and rewriting every song would hold the database for as long as a first scan.
pub fn upsert(conn: &mut Connection, tracks: &[NewTrack]) -> Result<(), Error> {
    let tx = conn.transaction()?;
    {
        // Read here, not taken from before the scan: the rows may have changed while it ran.
        let mut stored = scanned_tracks(&tx)?;
        let mut stmt = tx.prepare(
            "INSERT INTO tracks (path, artist, album, title, size, fingerprint,
                                 duration_ms, bitrate, sample_rate, tag_bpm, tag_key, fields,
                                 audio_fp, mtime_ms, added_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14,
                     CAST(strftime('%s', 'now') AS INTEGER))
             ON CONFLICT(path) DO UPDATE SET
                 artist = excluded.artist,
                 album = excluded.album,
                 title = excluded.title,
                 size = excluded.size,
                 fingerprint = COALESCE(excluded.fingerprint, fingerprint),
                 duration_ms = COALESCE(excluded.duration_ms, duration_ms),
                 bitrate = COALESCE(excluded.bitrate, bitrate),
                 sample_rate = COALESCE(excluded.sample_rate, sample_rate),
                 tag_bpm = excluded.tag_bpm,
                 tag_key = excluded.tag_key,
                 fields = COALESCE(excluded.fields, fields),
                 audio_fp = CASE WHEN excluded.audio_fp <> '' THEN excluded.audio_fp
                     ELSE COALESCE(audio_fp, excluded.audio_fp) END,
                 mtime_ms = excluded.mtime_ms,
                 missing_since = NULL,
                 file_state = 'here'",
        )?;
        for t in tracks {
            if stored.remove(&t.path).is_some_and(|row| row == *t) {
                continue;
            }
            let streamed_before = streamed_audio_at(&tx, &t.path)?;
            if let Some(row_audio) = &streamed_before {
                // A scan that listed a file before it went to the Trash (Stream only) must not
                // bring the streamed song back as one with a file: it would be missing next.
                if !Path::new(&t.path).is_file() {
                    continue;
                }
                // Other audio at a streamed song's place is not that song: taking the row would
                // turn it into another song that keeps this one's playlists and tags. The row
                // stays as it is, and the file waits for a place of its own.
                let same_audio = t
                    .audio_fp
                    .as_deref()
                    .is_some_and(|scanned| !scanned.is_empty() && row_audio == scanned);
                if !same_audio {
                    log::warn!(
                        "{} is not the audio of the streamed song with that place; left alone",
                        t.path
                    );
                    continue;
                }
            }
            // A file that came to a streamed song's place is not that song's audio changing.
            if streamed_before.is_none() {
                note_audio_change(&tx, &t.path, t.audio_fp.as_deref())?;
            }
            stmt.execute(params![
                t.path,
                t.artist,
                t.album,
                t.title,
                t.size,
                t.fingerprint,
                t.duration_ms,
                t.bitrate,
                t.sample_rate,
                t.tag_bpm,
                t.tag_key,
                t.fields,
                t.audio_fp,
                t.mtime_ms
            ])?;
        }
    }
    tx.commit()?;
    Ok(())
}

/// When the row at `path` is a streamed song, the audio it was listed with (empty when it has
/// none recorded).
fn streamed_audio_at(conn: &Connection, path: &str) -> Result<Option<String>, Error> {
    Ok(conn
        .prepare_cached(
            "SELECT COALESCE(audio_fp, '') FROM tracks WHERE path = ?1 AND file_state = 'streamed'",
        )?
        .query_row(params![path], |r| r.get(0))
        .optional()?)
}

/// A file whose audio changed in place (re-encoded over the same path) keeps its row, so its
/// tags and playlists stay; this remembers the audio it had, so other devices' edits about the
/// old audio can be carried over to the new one (`libsync::carry`).
fn note_audio_change(conn: &Connection, path: &str, new_fp: Option<&str>) -> Result<(), Error> {
    let Some(new_fp) = new_fp.filter(|fp| !fp.is_empty()) else {
        return Ok(());
    };
    let old: Option<(i64, Option<String>)> = conn
        .prepare_cached("SELECT id, audio_fp FROM tracks WHERE path = ?1")?
        .query_row(params![path], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    let Some((id, Some(old_fp))) = old else {
        return Ok(());
    };
    if old_fp.is_empty() || old_fp == new_fp {
        return Ok(());
    }
    // Several changes in a row still start from the first audio; a change back clears it.
    let first: Option<String> = conn
        .query_row(
            "SELECT old_fp FROM audio_changes WHERE track_id = ?1",
            params![id],
            |r| r.get(0),
        )
        .optional()?;
    let first = first.unwrap_or(old_fp);
    if first == new_fp {
        conn.execute("DELETE FROM audio_changes WHERE track_id = ?1", params![id])?;
    } else {
        conn.execute(
            "INSERT INTO audio_changes (track_id, old_fp, new_fp) VALUES (?1, ?2, ?3)
             ON CONFLICT(track_id) DO UPDATE SET new_fp = excluded.new_fp",
            params![id, first, new_fp],
        )?;
    }
    Ok(())
}

const TRACK_COLS: &str = "t.id, t.path, t.artist, t.album, t.title, t.size,
    (SELECT group_concat(g.name, char(31)) FROM track_tags tt
     JOIN tags g ON g.id = tt.tag_id WHERE tt.track_id = t.id),
    (SELECT COUNT(*) FROM synced_files sf WHERE sf.track_id = t.id AND sf.size = t.size),
    t.duration_ms, t.bitrate, t.sample_rate,
    COALESCE(a.bpm, t.tag_bpm), COALESCE(a.musical_key, t.tag_key), (COALESCE(a.version, 0) >= 2
        AND (a.waveform IS NOT NULL OR a.error IS NOT NULL)),
    t.fields, COALESCE(a.bpm_edited, 0), COALESCE(a.key_edited, 0), COALESCE(a.grid_edited, 0),
    t.added_at, t.file_state";

/// Joined wherever [`TRACK_COLS`] is selected.
const ANALYSIS_JOIN: &str = "LEFT JOIN analysis a ON a.audio_fp = t.audio_fp";

fn track_from_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Track> {
    let tags: Option<String> = r.get(6)?;
    Ok(Track {
        id: r.get(0)?,
        path: r.get(1)?,
        artist: r.get(2)?,
        album: r.get(3)?,
        title: r.get(4)?,
        size: r.get(5)?,
        tags: tags
            .map(|s| s.split('\u{1f}').map(str::to_owned).collect())
            .unwrap_or_default(),
        synced_count: r.get(7)?,
        duration_ms: r.get(8)?,
        bitrate: r.get(9)?,
        sample_rate: r.get(10)?,
        bpm: r.get(11)?,
        key: r.get(12)?,
        analyzed: r.get(13)?,
        fields: r
            .get::<_, Option<String>>(14)?
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default(),
        edited: Edited {
            bpm: r.get(15)?,
            key: r.get(16)?,
            grid: r.get(17)?,
        },
        added_at: r.get(18)?,
        file_state: r.get(19)?,
        kept: r.get::<_, FileState>(19)? == FileState::Here,
    })
}

/// Which of a song's analysis values were set by hand.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct Edited {
    pub bpm: bool,
    pub key: bool,
    pub grid: bool,
}

/// Whether the remembered tag values are exactly `values`.
fn tag_values_are(
    conn: &Connection,
    values: &std::collections::HashMap<(&'static str, String), i64>,
) -> Result<bool, Error> {
    let mut stmt = conn.prepare("SELECT field, value, count FROM tag_values")?;
    let mut rows = stmt.query([])?;
    let mut same = 0;
    while let Some(row) = rows.next()? {
        let field: String = row.get(0)?;
        let count: i64 = row.get(2)?;
        if values.get(&(field.as_str(), row.get(1)?)) != Some(&count) {
            return Ok(false);
        }
        same += 1;
    }
    Ok(same == values.len())
}

/// Replaces the remembered tag values (artists, genres, ...) with what the last scan saw. Writes
/// nothing when they are the same, so a scan that found nothing new changes nothing.
pub fn replace_tag_values(
    conn: &mut Connection,
    values: &std::collections::HashMap<(&'static str, String), i64>,
) -> Result<(), Error> {
    if tag_values_are(conn, values)? {
        return Ok(());
    }
    let tx = conn.transaction()?;
    tx.execute("DELETE FROM tag_values", [])?;
    {
        let mut stmt =
            tx.prepare("INSERT INTO tag_values (field, value, count) VALUES (?1, ?2, ?3)")?;
        for ((field, value), count) in values {
            stmt.execute(params![field, value, count])?;
        }
    }
    tx.commit()?;
    Ok(())
}

/// Rebuilds the remembered tag values from every song in the library, kept or streamed (a
/// streamed song's fields come from the shared library), so a value only a streamed song has is
/// offered too.
pub fn rebuild_tag_values(conn: &mut Connection) -> Result<(), Error> {
    let mut values = std::collections::HashMap::new();
    {
        let mut stmt = conn.prepare("SELECT fields FROM tracks WHERE missing_since IS NULL")?;
        let rows = stmt.query_map([], |r| r.get::<_, Option<String>>(0))?;
        for fields in rows {
            crate::scan::collect_values(fields?.as_deref(), &mut values);
        }
    }
    replace_tag_values(conn, &values)
}

#[derive(serde::Serialize)]
pub struct TagValue {
    pub value: String,
    pub count: i64,
}

/// Known values of one field, most used first. Values made by hand come last with a count of 0.
pub fn tag_values(conn: &Connection, field: &str) -> Result<Vec<TagValue>, Error> {
    let mut stmt = conn.prepare(
        "SELECT value, count FROM (
             SELECT value, count FROM tag_values WHERE field = ?1
             UNION ALL
             SELECT value, 0 FROM tag_custom WHERE field = ?1
               AND value NOT IN (SELECT value FROM tag_values WHERE field = ?1 COLLATE NOCASE)
         ) ORDER BY count DESC, value COLLATE NOCASE",
    )?;
    let rows = stmt.query_map(params![field], |r| {
        Ok(TagValue {
            value: r.get(0)?,
            count: r.get(1)?,
        })
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// Adds a value by hand so it shows up in pick lists before any song uses it.
pub fn create_tag_value(conn: &Connection, field: &str, value: &str) -> Result<(), Error> {
    let added = conn.execute(
        "INSERT OR IGNORE INTO tag_custom (field, value) VALUES (?1, ?2)",
        params![field, value],
    )?;
    if added > 0 {
        let mut ops = crate::libsync::Batch::new(conn)?;
        ops.custom_value(field, value, true);
        ops.commit(conn)?;
    }
    Ok(())
}

/// Keeps hand-made values in step with a migration: the old ones go, and the new one takes
/// their place when one of them was hand-made.
pub fn migrate_custom_values(
    conn: &Connection,
    field: &str,
    from: &[String],
    to: Option<&str>,
) -> Result<(), Error> {
    let mut had = false;
    let mut ops = crate::libsync::Batch::new(conn)?;
    for name in from {
        let gone = conn.execute(
            "DELETE FROM tag_custom WHERE field = ?1 AND value = ?2",
            params![field, name],
        )? > 0;
        if gone {
            ops.custom_value(field, name, false);
        }
        had |= gone;
    }
    ops.commit(conn)?;
    if let (true, Some(to)) = (had, to) {
        create_tag_value(conn, field, to)?;
    }
    Ok(())
}

/// Deletes every track; cascades to playlist/tag memberships and sync records.
pub fn clear_tracks(conn: &Connection) -> Result<(), Error> {
    conn.execute("DELETE FROM tracks", [])?;
    Ok(())
}

pub fn list(conn: &Connection) -> Result<Vec<Track>, Error> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {TRACK_COLS} FROM tracks t {ANALYSIS_JOIN} WHERE t.missing_since IS NULL
         ORDER BY t.artist, t.album, t.path"
    ))?;
    let rows = stmt.query_map([], track_from_row)?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Playlist {
    pub id: i64,
    pub name: String,
    pub track_count: i64,
    /// `shared` (everyone on the destination has it) or `local` (this device only).
    pub scope: String,
    /// Hidden on this device only.
    pub hidden: bool,
    /// Shown under a held name because another playlist has the name (see Clashes).
    pub held: bool,
    /// Its songs are kept on this device, not streamed (`libsync::keep`).
    pub kept: bool,
    /// The name it is exported as, when not its own.
    pub export_name: Option<crate::labels::ExportName>,
}

/// Extra condition for queries over `playlist_tracks pt JOIN tracks t`: a song whose audio
/// appears more than once in a playlist (copies share one `audio_fp`) is listed once, at its
/// first place. `CROSS JOIN` makes SQLite start from the copies, usually none: from the playlist
/// it would walk every one of its songs for each of them.
const ONE_PER_AUDIO: &str = "AND NOT EXISTS (
        SELECT 1 FROM tracks t2 CROSS JOIN playlist_tracks p2 ON t2.id = p2.track_id
        WHERE p2.playlist_id = pt.playlist_id AND p2.position < pt.position
          AND t2.missing_since IS NULL AND t2.audio_fp <> '' AND t2.audio_fp = t.audio_fp)";

pub fn list_playlists(conn: &Connection) -> Result<Vec<Playlist>, Error> {
    let mut stmt = conn.prepare(&format!(
        "SELECT p.id, p.name, COUNT(t.id), p.scope, p.hidden,
                EXISTS (SELECT 1 FROM clashes c WHERE c.kind = 'playlist' AND c.held = p.uid),
                EXISTS (SELECT 1 FROM keep_rules k WHERE k.kind = 'playlist' AND k.id = p.uid),
                p.export_name
         FROM playlists p LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
         LEFT JOIN tracks t ON t.id = pt.track_id AND t.missing_since IS NULL {ONE_PER_AUDIO}
         GROUP BY p.id ORDER BY p.name COLLATE NOCASE"
    ))?;
    let rows = stmt.query_map([], |r| {
        Ok(Playlist {
            id: r.get(0)?,
            name: r.get(1)?,
            track_count: r.get(2)?,
            scope: r.get(3)?,
            hidden: r.get(4)?,
            held: r.get(5)?,
            kept: r.get(6)?,
            export_name: crate::labels::ExportName::from_column(r.get(7)?),
        })
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// `(uid, scope)` of a playlist.
fn playlist_ident(conn: &Connection, id: i64) -> Result<(String, String), Error> {
    conn.query_row(
        "SELECT uid, scope FROM playlists WHERE id = ?1",
        params![id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .map_err(|e| match e {
        rusqlite::Error::QueryReturnedNoRows => {
            Error::Msg("That playlist no longer exists.".into())
        }
        e => e.into(),
    })
}

/// A new empty playlist. `scope` is `shared` or `local`; `None` takes the library default.
pub fn create_playlist(conn: &Connection, name: &str, scope: Option<&str>) -> Result<i64, Error> {
    let tx = conn.unchecked_transaction()?;
    let uid = crate::libsync::new_uid();
    let scope = match scope {
        Some(s) => crate::libsync::scope_of(s)?,
        None => crate::libsync::default_scope(&tx)?,
    };
    tx.execute(
        "INSERT INTO playlists (name, uid, scope) VALUES (?1, ?2, ?3)",
        params![name, uid, scope],
    )?;
    let id = tx.last_insert_rowid();
    let mut ops = crate::libsync::Batch::new(&tx)?;
    if scope == "shared" {
        ops.playlist(&uid, name);
    }
    ops.commit(&tx)?;
    tx.commit()?;
    Ok(id)
}

pub fn rename_playlist(conn: &Connection, id: i64, name: &str) -> Result<(), Error> {
    let tx = conn.unchecked_transaction()?;
    let changed = tx.execute(
        "UPDATE playlists SET name = ?2 WHERE id = ?1",
        params![id, name],
    )?;
    if changed > 0 {
        let (uid, scope) = playlist_ident(&tx, id)?;
        let mut ops = crate::libsync::Batch::new(&tx)?;
        if scope == "shared" {
            ops.playlist(&uid, name);
        }
        ops.commit(&tx)?;
    }
    crate::libsync::clashes::refresh(&tx)?;
    tx.commit()?;
    Ok(())
}

pub fn delete_playlist(conn: &Connection, id: i64) -> Result<(), Error> {
    let tx = conn.unchecked_transaction()?;
    let ident = playlist_ident(&tx, id).ok();
    tx.execute("DELETE FROM playlists WHERE id = ?1", params![id])?;
    if let Some((uid, scope)) = ident {
        let mut ops = crate::libsync::Batch::new(&tx)?;
        if scope == "shared" {
            ops.playlist_deleted(&uid);
        }
        ops.commit(&tx)?;
    }
    crate::libsync::clashes::refresh(&tx)?;
    tx.commit()?;
    Ok(())
}

/// Appends tracks to the end; tracks already in the playlist are skipped. A song whose audio is
/// already in the playlist (another copy) joins at the same place and sends nothing new.
pub fn add_to_playlist(
    conn: &mut Connection,
    playlist_id: i64,
    track_ids: &[i64],
) -> Result<(), Error> {
    let tx = conn.transaction()?;
    let (uid, scope) = playlist_ident(&tx, playlist_id)?;
    let last: Option<String> = tx
        .query_row(
            "SELECT pos FROM playlist_tracks WHERE playlist_id = ?1 AND pos IS NOT NULL
             ORDER BY pos DESC LIMIT 1",
            params![playlist_id],
            |r| r.get(0),
        )
        .optional()?;
    // One place per audio: `(audio_fp, key already in the playlist)`.
    let mut places: Vec<(String, Option<String>)> = Vec::new();
    let mut adds: Vec<(i64, usize)> = Vec::new();
    for &id in track_ids {
        let member: bool = tx.query_row(
            "SELECT EXISTS (SELECT 1 FROM playlist_tracks WHERE playlist_id = ?1 AND track_id = ?2)",
            params![playlist_id, id],
            |r| r.get(0),
        )?;
        if member {
            continue;
        }
        let fp = audio_fp_of(&tx, id)?.unwrap_or_default();
        let known = (!fp.is_empty())
            .then(|| places.iter().position(|(f, _)| *f == fp))
            .flatten();
        let place = if let Some(place) = known {
            place
        } else {
            let existing: Option<String> = if fp.is_empty() {
                None
            } else {
                tx.query_row(
                    "SELECT pt.pos FROM playlist_tracks pt JOIN tracks t ON t.id = pt.track_id
                     WHERE pt.playlist_id = ?1 AND t.audio_fp = ?2 AND pt.pos IS NOT NULL LIMIT 1",
                    params![playlist_id, fp],
                    |r| r.get(0),
                )
                .optional()?
            };
            places.push((fp, existing));
            places.len() - 1
        };
        adds.push((id, place));
    }
    let fresh: Vec<usize> = (0..places.len())
        .filter(|&i| places[i].1.is_none())
        .collect();
    let keys = crate::libsync::frac::spread(last.as_deref(), None, fresh.len());
    let mut ops = crate::libsync::Batch::new(&tx)?;
    for (&place, key) in fresh.iter().zip(keys) {
        if scope == "shared" {
            ops.playlist_add(&uid, &places[place].0, &key);
        }
        places[place].1 = Some(key);
    }
    for (id, place) in adds {
        tx.execute(
            "INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position, pos)
             VALUES (?1, ?2, (SELECT COALESCE(MAX(position), -1) + 1
                              FROM playlist_tracks WHERE playlist_id = ?1), ?3)",
            params![playlist_id, id, places[place].1],
        )?;
    }
    ops.commit(&tx)?;
    tx.commit()?;
    Ok(())
}

/// One audio in a playlist: every copy of it there, sharing one place.
struct PlaylistEntry {
    /// Empty for a song whose audio has not been read, which is an entry of its own.
    audio_fp: String,
    tracks: Vec<i64>,
    /// `None` when a copy has no key or the copies have different ones, so all get a new one.
    pos: Option<String>,
}

/// What a playlist holds, in the order it is shown.
fn playlist_entries(conn: &Connection, playlist_id: i64) -> Result<Vec<PlaylistEntry>, Error> {
    let mut stmt = conn.prepare(
        "SELECT pt.track_id, COALESCE(t.audio_fp, ''), pt.pos FROM playlist_tracks pt
         JOIN tracks t ON t.id = pt.track_id WHERE pt.playlist_id = ?1
         ORDER BY pt.position, pt.track_id",
    )?;
    let rows = stmt.query_map(params![playlist_id], |r| {
        Ok((r.get(0)?, r.get(1)?, r.get(2)?))
    })?;
    let mut entries: Vec<PlaylistEntry> = Vec::new();
    let mut entry_of: HashMap<String, usize> = HashMap::new();
    for row in rows {
        let (track, audio_fp, pos): (i64, String, Option<String>) = row?;
        if let Some(&known) = entry_of.get(&audio_fp) {
            let entry = &mut entries[known];
            entry.tracks.push(track);
            if entry.pos != pos {
                entry.pos = None;
            }
            continue;
        }
        if !audio_fp.is_empty() {
            entry_of.insert(audio_fp.clone(), entries.len());
        }
        entries.push(PlaylistEntry {
            audio_fp,
            tracks: vec![track],
            pos,
        });
    }
    Ok(entries)
}

/// Moves songs of a playlist, in the order given, to right after the song `after`, or to the
/// start when it is `None`. Every copy of the same audio moves along; songs that are not in the
/// playlist are skipped.
pub fn move_in_playlist(
    conn: &mut Connection,
    playlist_id: i64,
    track_ids: &[i64],
    after: Option<i64>,
) -> Result<(), Error> {
    let tx = conn.transaction()?;
    let (uid, scope) = playlist_ident(&tx, playlist_id)?;
    let entries = playlist_entries(&tx, playlist_id)?;
    let entry_of: HashMap<i64, usize> = entries
        .iter()
        .enumerate()
        .flat_map(|(entry, e)| e.tracks.iter().map(move |&track| (track, entry)))
        .collect();
    let mut moved: Vec<usize> = Vec::new();
    for entry in track_ids.iter().filter_map(|id| entry_of.get(id)) {
        if !moved.contains(entry) {
            moved.push(*entry);
        }
    }
    if moved.is_empty() {
        return Ok(());
    }
    let mut order: Vec<usize> = (0..entries.len()).filter(|e| !moved.contains(e)).collect();
    let start = match after {
        None => 0,
        Some(after) => {
            let place = entry_of
                .get(&after)
                .and_then(|after| order.iter().position(|e| e == after));
            place.ok_or_else(|| {
                Error::Msg("The song to move after is not in the playlist, or moves too.".into())
            })? + 1
        }
    };
    order.splice(start..start, moved.iter().copied());
    if order.iter().copied().eq(0..entries.len()) {
        return Ok(());
    }

    let mut ops = crate::libsync::Batch::new(&tx)?;
    for (entry, pos) in changed_keys(&entries, &order, &moved) {
        let entry = &entries[entry];
        for track in &entry.tracks {
            tx.execute(
                "UPDATE playlist_tracks SET pos = ?3 WHERE playlist_id = ?1 AND track_id = ?2",
                params![playlist_id, track, pos],
            )?;
        }
        if scope == "shared" {
            ops.playlist_move(&uid, &entry.audio_fp, &pos);
        }
    }
    crate::libsync::apply::renumber(&tx, playlist_id)?;
    ops.commit(&tx)?;
    tx.commit()?;
    Ok(())
}

/// The new `(entry, key)` pairs that put `entries` in `order`. A song that did not move keeps its
/// key, unless it has none (added before keys existed) or its key would no longer sort it after
/// the songs before it: two devices that added at once gave both songs the same key, and nothing
/// fits between those.
fn changed_keys(
    entries: &[PlaylistEntry],
    order: &[usize],
    moved: &[usize],
) -> Vec<(usize, String)> {
    let mut changed: Vec<(usize, String)> = Vec::new();
    let mut waiting: Vec<usize> = Vec::new();
    let mut last: Option<&str> = None;
    for &entry in order {
        let kept = entries[entry].pos.as_deref().filter(|pos| {
            !moved.contains(&entry)
                && last.is_none_or(|last| {
                    if waiting.is_empty() {
                        last <= *pos
                    } else {
                        last < *pos
                    }
                })
        });
        let Some(kept) = kept else {
            waiting.push(entry);
            continue;
        };
        let keys = crate::libsync::frac::spread(last, Some(kept), waiting.len());
        changed.extend(waiting.drain(..).zip(keys));
        last = Some(kept);
    }
    let keys = crate::libsync::frac::spread(last, None, waiting.len());
    changed.extend(waiting.into_iter().zip(keys));
    changed
}

/// Takes a song out of a playlist, with every other copy of the same audio (a playlist holds
/// each audio once).
pub fn remove_from_playlist(
    conn: &Connection,
    playlist_id: i64,
    track_id: i64,
) -> Result<(), Error> {
    let tx = conn.unchecked_transaction()?;
    let fp = audio_fp_of(&tx, track_id)?.unwrap_or_default();
    let removed = tx.execute(
        "DELETE FROM playlist_tracks WHERE playlist_id = ?1
         AND (track_id = ?2 OR (?3 <> '' AND track_id IN (SELECT id FROM tracks WHERE audio_fp = ?3)))",
        params![playlist_id, track_id, fp],
    )?;
    if removed > 0
        && !fp.is_empty()
        && let Ok((uid, scope)) = playlist_ident(&tx, playlist_id)
        && scope == "shared"
    {
        let mut ops = crate::libsync::Batch::new(&tx)?;
        ops.playlist_remove(&uid, &fp);
        ops.commit(&tx)?;
    }
    tx.commit()?;
    Ok(())
}

/// The playlists that hold every one of the songs; another copy of the same audio counts, as a
/// playlist holds each audio once.
pub fn playlists_holding(conn: &Connection, track_ids: &[i64]) -> Result<Vec<i64>, Error> {
    let mut stmt = conn.prepare(
        "SELECT DISTINCT pt.playlist_id FROM playlist_tracks pt JOIN tracks t ON t.id = pt.track_id
         WHERE t.id = ?1
            OR (t.audio_fp <> '' AND t.audio_fp = (SELECT audio_fp FROM tracks WHERE id = ?1))",
    )?;
    let mut holding: Option<std::collections::HashSet<i64>> = None;
    for id in track_ids {
        let lists = stmt
            .query_map(params![id], |r| r.get::<_, i64>(0))?
            .collect::<Result<std::collections::HashSet<_>, _>>()?;
        let both = match holding {
            None => lists,
            Some(so_far) => so_far.intersection(&lists).copied().collect(),
        };
        if both.is_empty() {
            return Ok(Vec::new());
        }
        holding = Some(both);
    }
    let mut ids: Vec<i64> = holding.unwrap_or_default().into_iter().collect();
    ids.sort_unstable();
    Ok(ids)
}

pub fn playlist_tracks(conn: &Connection, playlist_id: i64) -> Result<Vec<Track>, Error> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {TRACK_COLS} FROM playlist_tracks pt JOIN tracks t ON t.id = pt.track_id
         {ANALYSIS_JOIN} WHERE pt.playlist_id = ?1 AND t.missing_since IS NULL {ONE_PER_AUDIO}
         ORDER BY pt.position"
    ))?;
    let rows = stmt.query_map(params![playlist_id], track_from_row)?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tag {
    pub id: i64,
    /// Full path, levels separated by `/` (e.g. `Genre/Electronic/House`).
    pub name: String,
    /// Songs tagged with this tag or any tag below it.
    pub track_count: i64,
    /// `shared` (everyone on the destination has it) or `local` (this device only).
    pub scope: String,
    /// Hidden on this device only.
    pub hidden: bool,
    /// Shown under a held name because another tag has the name (see Clashes).
    pub held: bool,
    /// Shown in place of the name.
    pub icon: Option<crate::labels::TagIcon>,
    /// The name it is exported as, when not its path.
    pub export_name: Option<crate::labels::ExportName>,
    /// A song takes one of its subtags at a time.
    pub one_of: bool,
}

/// Tidies a tag path: trims each level and drops empty ones (`" a / /b "` becomes `a/b`).
pub fn normalize_tag(name: &str) -> String {
    name.split('/')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("/")
}

/// `a/b/c` → `["a", "a/b", "a/b/c"]`.
fn tag_ancestry(name: &str) -> Vec<String> {
    let parts: Vec<&str> = name.split('/').collect();
    (1..=parts.len()).map(|n| parts[..n].join("/")).collect()
}

/// Adds one tag row if there is none by that name, with a uid, and says so in `ops`. `scope` is
/// `shared` or `local`; `None` takes the library default.
fn insert_tag(
    conn: &Connection,
    name: &str,
    scope: Option<&str>,
    ops: &mut crate::libsync::Batch,
) -> Result<(), Error> {
    let uid = crate::libsync::new_uid();
    let scope = match scope {
        Some(s) => crate::libsync::scope_of(s)?,
        None => crate::libsync::default_scope(conn)?,
    };
    let added = conn.execute(
        "INSERT OR IGNORE INTO tags (name, uid, scope) VALUES (?1, ?2, ?3)",
        params![name, uid, scope],
    )?;
    if added > 0 && scope == "shared" {
        ops.tag(&uid, name);
    }
    Ok(())
}

/// Creates the tag and every parent level it names; returns the tag's id.
fn ensure_tag(tx: &Connection, name: &str, ops: &mut crate::libsync::Batch) -> Result<i64, Error> {
    ensure_tag_as(tx, name, None, ops)
}

/// [`ensure_tag`], with the scope for levels that do not exist yet. Below a local level every new
/// level is local too: a shared tag under a parent other devices never get would arrive there
/// without its parent.
fn ensure_tag_as(
    tx: &Connection,
    name: &str,
    scope: Option<&str>,
    ops: &mut crate::libsync::Batch,
) -> Result<i64, Error> {
    let mut under_local = false;
    for level in tag_ancestry(name) {
        let existing: Option<String> = tx
            .query_row(
                "SELECT scope FROM tags WHERE name = ?1",
                params![level],
                |r| r.get(0),
            )
            .optional()?;
        match existing {
            Some(s) => under_local |= s == "local",
            None => insert_tag(tx, &level, under_local.then_some("local").or(scope), ops)?,
        }
    }
    Ok(
        tx.query_row("SELECT id FROM tags WHERE name = ?1", params![name], |r| {
            r.get(0)
        })?,
    )
}

/// Recreates any missing parent level (e.g. after `a` moved into `a/b`). A recreated level is
/// local: a parent that is missing here was deleted or made private elsewhere, and sending it
/// again would bring it back for everyone under a new uid.
fn restore_tag_parents(conn: &Connection, ops: &mut crate::libsync::Batch) -> Result<(), Error> {
    let names: Vec<String> = conn
        .prepare("SELECT name FROM tags WHERE instr(name, '/') > 0")?
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    for name in names {
        for level in tag_ancestry(&name) {
            insert_tag(conn, &level, Some("local"), ops)?;
        }
    }
    Ok(())
}

/// Condition matching tag `c` being `g` itself or anywhere below it.
const IN_SUBTREE: &str =
    "(c.id = g.id OR lower(substr(c.name, 1, length(g.name) + 1)) = lower(g.name || '/'))";

pub fn list_tags(conn: &Connection) -> Result<Vec<Tag>, Error> {
    let mut stmt = conn.prepare(&format!(
        "SELECT g.id, g.name, COUNT(DISTINCT t.id), g.scope, g.hidden,
                EXISTS (SELECT 1 FROM clashes k WHERE k.kind = 'tag' AND k.held = g.uid),
                g.icon, g.export_name, g.one_of
         FROM tags g
         JOIN tags c ON {IN_SUBTREE}
         LEFT JOIN track_tags tt ON tt.tag_id = c.id
         LEFT JOIN tracks t ON t.id = tt.track_id AND t.missing_since IS NULL
         GROUP BY g.id ORDER BY g.name COLLATE NOCASE"
    ))?;
    let rows = stmt.query_map([], |r| {
        Ok(Tag {
            id: r.get(0)?,
            name: r.get(1)?,
            track_count: r.get(2)?,
            scope: r.get(3)?,
            hidden: r.get(4)?,
            held: r.get(5)?,
            icon: crate::labels::TagIcon::from_column(r.get::<_, Option<String>>(6)?.as_deref()),
            export_name: crate::labels::ExportName::from_column(r.get(7)?),
            one_of: r.get(8)?,
        })
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// `(id, uid, scope)` of the tag with this name.
fn tag_by_name(conn: &Connection, name: &str) -> Result<Option<(i64, String, String)>, Error> {
    Ok(conn
        .query_row(
            "SELECT id, uid, scope FROM tags WHERE name = ?1",
            params![name],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?)
}

/// A new empty tag (and any parent level it names that is missing), shared or local (`None`: the
/// library default). An existing tag keeps its scope.
pub fn create_tag(conn: &mut Connection, name: &str, scope: Option<&str>) -> Result<(), Error> {
    let name = normalize_tag(name);
    if name.is_empty() {
        return Ok(());
    }
    let tx = conn.transaction()?;
    let mut ops = crate::libsync::Batch::new(&tx)?;
    ensure_tag_as(&tx, &name, scope, &mut ops)?;
    ops.commit(&tx)?;
    tx.commit()?;
    Ok(())
}

/// A tag taken off a song because the song took another subtag of a one-of tag.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TakenOff {
    pub name: String,
    pub track_id: i64,
}

/// Tags songs, making the tag (and its parents) when it is new. Under a one-of tag the songs lose
/// the other subtags (see [`tag_tracks_as`]); returns what they lost.
pub fn tag_tracks(
    conn: &mut Connection,
    name: &str,
    track_ids: &[i64],
) -> Result<Vec<TakenOff>, Error> {
    tag_tracks_as(conn, name, track_ids, true)
}

/// [`tag_tracks`]. With `one_of`, for each one-of tag above the tag, the songs lose the subtags of
/// it that are not on the tag's own branch (so `Energy/Low` takes off `Energy/Mid` and
/// `Energy/Mid/Plus`, but not `Energy` or `Energy/Low/Soft`). Without it nothing is taken off:
/// for an undo putting back what was there.
pub fn tag_tracks_as(
    conn: &mut Connection,
    name: &str,
    track_ids: &[i64],
    one_of: bool,
) -> Result<Vec<TakenOff>, Error> {
    let name = normalize_tag(name);
    if name.is_empty() {
        return Ok(Vec::new());
    }
    let tx = conn.transaction()?;
    let mut ops = crate::libsync::Batch::new(&tx)?;
    let tag_id = ensure_tag(&tx, &name, &mut ops)?;
    let (uid, scope): (String, String) = tx.query_row(
        "SELECT uid, scope FROM tags WHERE id = ?1",
        params![tag_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    for &id in track_ids {
        let added = tx.execute(
            "INSERT OR IGNORE INTO track_tags (track_id, tag_id) VALUES (?1, ?2)",
            params![id, tag_id],
        )?;
        if added > 0 && scope == "shared" && ops.is_on() {
            ops.track_tag(&uid, &audio_fp_of(&tx, id)?.unwrap_or_default(), true);
        }
    }
    let taken_off = if one_of {
        take_off_others(&tx, &name, track_ids, &mut ops)?
    } else {
        Vec::new()
    };
    ops.commit(&tx)?;
    tx.commit()?;
    Ok(taken_off)
}

/// The tags a song loses as it takes `name`: under each one-of tag above `name`, the subtags off
/// `name`'s branch. `(id, name, uid, scope)`.
fn others_under_one_of(
    tx: &Connection,
    name: &str,
) -> Result<Vec<(i64, String, String, String)>, Error> {
    let mut stmt = tx.prepare(
        "SELECT o.id, o.name, o.uid, o.scope FROM tags g JOIN tags o
         WHERE g.one_of = 1
           AND lower(substr(?1, 1, length(g.name) + 1)) = lower(g.name || '/')
           AND lower(substr(o.name, 1, length(g.name) + 1)) = lower(g.name || '/')",
    )?;
    let candidates = stmt
        .query_map(params![name], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })?
        .collect::<Result<Vec<(i64, String, String, String)>, _>>()?;
    let lower = name.to_lowercase();
    // `o` is on `name`'s branch when one of the two paths starts with the other.
    let on_branch = |other: &str| {
        let other = other.to_lowercase();
        let within = |a: &str, b: &str| a == b || a.starts_with(&format!("{b}/"));
        within(&lower, &other) || within(&other, &lower)
    };
    let mut seen = std::collections::HashSet::new();
    Ok(candidates
        .into_iter()
        .filter(|(id, other, _, _)| !on_branch(other) && seen.insert(*id))
        .collect())
}

/// Takes the other subtags of one-of tags above `name` off the songs (see [`tag_tracks_as`]).
fn take_off_others(
    tx: &Connection,
    name: &str,
    track_ids: &[i64],
    ops: &mut crate::libsync::Batch,
) -> Result<Vec<TakenOff>, Error> {
    let others = others_under_one_of(tx, name)?;
    let mut taken_off = Vec::new();
    for (tag_id, other, uid, scope) in &others {
        for &track_id in track_ids {
            let removed = tx.execute(
                "DELETE FROM track_tags WHERE track_id = ?1 AND tag_id = ?2",
                params![track_id, tag_id],
            )?;
            if removed == 0 {
                continue;
            }
            if scope == "shared" && ops.is_on() {
                ops.track_tag(uid, &audio_fp_of(tx, track_id)?.unwrap_or_default(), false);
            }
            taken_off.push(TakenOff {
                name: other.clone(),
                track_id,
            });
        }
    }
    Ok(taken_off)
}

pub fn untag_track(conn: &Connection, name: &str, track_id: i64) -> Result<(), Error> {
    let tx = conn.unchecked_transaction()?;
    if let Some((tag_id, uid, scope)) = tag_by_name(&tx, &normalize_tag(name))? {
        let removed = tx.execute(
            "DELETE FROM track_tags WHERE track_id = ?1 AND tag_id = ?2",
            params![track_id, tag_id],
        )?;
        if removed > 0 && scope == "shared" {
            let mut ops = crate::libsync::Batch::new(&tx)?;
            ops.track_tag(
                &uid,
                &audio_fp_of(&tx, track_id)?.unwrap_or_default(),
                false,
            );
            ops.commit(&tx)?;
        }
    }
    tx.commit()?;
    Ok(())
}

/// The `audio_fp` of every song tagged with the tag, including ones this library has not got yet
/// (their ops wait in the register store).
fn tag_members(tx: &Connection, tag_id: i64, uid: &str) -> Result<Vec<String>, Error> {
    let mut stmt = tx.prepare(
        "SELECT t.audio_fp FROM track_tags tt JOIN tracks t ON t.id = tt.track_id
         WHERE tt.tag_id = ?1 AND t.audio_fp <> ''
         UNION
         SELECT ref FROM op_state WHERE e = 'track_tag' AND f = 'present' AND val = 'true'
           AND ref IS NOT NULL AND id >= ?2 AND id < ?3",
    )?;
    let rows = stmt.query_map(params![tag_id, format!("{uid}/"), format!("{uid}0")], |r| {
        r.get(0)
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// A tag that moves or goes.
struct TagRow {
    id: i64,
    uid: String,
    name: String,
    scope: String,
}

/// A tag on its way to another name.
struct TagMove {
    tag: TagRow,
    to: String,
}

/// Whether a level above `name` is private and stays where it is while `moving` move. A tag
/// moved below it is private too: other devices would get it without the level above it.
fn goes_under_private(
    tx: &Connection,
    name: &str,
    moving: &std::collections::HashSet<i64>,
) -> Result<bool, Error> {
    let mut levels = tag_ancestry(name);
    levels.pop();
    for level in levels {
        if let Some((id, _, scope)) = tag_by_name(tx, &level)?
            && scope == "local"
            && !moving.contains(&id)
        {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Gives a tag a name no tag has. It stays the same tag, so its songs and what names it by its
/// uid stay with it, unless it leaves the shared library by it: then it is a private tag with a
/// uid of its own from here on, as in `share::make_private`.
fn rename_tag(
    tx: &Connection,
    TagMove { tag, to }: &TagMove,
    leaves_library: bool,
    ops: &mut crate::libsync::Batch,
) -> Result<(), Error> {
    tx.execute(
        "UPDATE tags SET name = ?1 WHERE id = ?2",
        params![to, tag.id],
    )?;
    if tag.scope != "shared" {
        return Ok(());
    }
    if leaves_library {
        let uid = crate::libsync::new_uid();
        tx.execute(
            "UPDATE tags SET uid = ?1, scope = 'local' WHERE id = ?2",
            params![uid, tag.id],
        )?;
        ops.tag_deleted(&tag.uid);
        repoint_smart_rules(tx, &tag.uid, &uid, ops)?;
    } else if tag.name != *to {
        ops.tag(&tag.uid, to);
    }
    Ok(())
}

/// Renames a tag, or merges it into the one that has the name: its songs go there and it is
/// dropped. Levels above the new name that are missing are made, seen by who sees the tag.
fn move_tag(
    tx: &Connection,
    renamed: &TagMove,
    moving: &std::collections::HashSet<i64>,
    ops: &mut crate::libsync::Batch,
) -> Result<(), Error> {
    let TagMove { tag, to } = renamed;
    let TagRow { id, uid, .. } = tag;
    let shared = tag.scope == "shared";
    if let Some((parent, _)) = to.rsplit_once('/') {
        ensure_tag_as(tx, parent, Some(&tag.scope), ops)?;
    }
    let Some((target, target_uid, target_scope)) = tag_by_name(tx, to)? else {
        let leaves_library = shared && goes_under_private(tx, to, moving)?;
        return rename_tag(tx, renamed, leaves_library, ops);
    };
    let members = if ops.is_on() && target_scope == "shared" {
        tag_members(tx, *id, uid)?
    } else {
        Vec::new()
    };
    tx.execute(
        "INSERT OR IGNORE INTO track_tags (track_id, tag_id)
         SELECT track_id, ?1 FROM track_tags WHERE tag_id = ?2",
        params![target, id],
    )?;
    tx.execute("DELETE FROM tags WHERE id = ?1", params![id])?;
    for fp in members {
        ops.track_tag(&target_uid, &fp, true);
    }
    repoint_smart_rules(tx, uid, &target_uid, ops)?;
    if shared {
        // Merged, not deleted, so devices that still have rules or songs under the old uid
        // follow it to the new one.
        if target_scope == "shared" {
            ops.tag_merged(uid, &target_uid);
        } else {
            ops.tag_deleted(uid);
        }
    }
    Ok(())
}

/// Gives every tag in `moves` its new name, as if all at once: what one of them is called now
/// does not stand in another's way.
fn move_tags(
    tx: &Connection,
    mut moves: Vec<TagMove>,
    ops: &mut crate::libsync::Batch,
) -> Result<(), Error> {
    // Parents first, so a tag finds the level above it at its new name. Of several tags that get
    // one name the first keeps it, a shared one before a private one: merged into a private one it
    // would be gone for everyone else.
    moves.sort_by_key(|TagMove { tag, to }| (to.matches('/').count(), tag.scope != "shared"));
    for TagMove { tag, .. } in &moves {
        // No tag's name starts with a separator (`normalize_tag`).
        tx.execute(
            "UPDATE tags SET name = '/' || id WHERE id = ?1",
            params![tag.id],
        )?;
    }
    let moving = moves.iter().map(|renamed| renamed.tag.id).collect();
    for renamed in &moves {
        move_tag(tx, renamed, &moving, ops)?;
    }
    Ok(())
}

/// Renames, merges or removes library tags by name: each tag in `from` is called `to` from now
/// on, or is merged into the tag that has that name already. Levels below a moved tag move along
/// with it (`Genre/House` follows `Genre` → `Style` to `Style/House`). With `to` as `None` the
/// tags and everything below them are deleted.
pub fn migrate_tags(conn: &mut Connection, from: &[String], to: Option<&str>) -> Result<(), Error> {
    let to = to.map(normalize_tag).filter(|t| !t.is_empty());
    let tx = conn.transaction()?;
    let mut ops = crate::libsync::Batch::new(&tx)?;
    // Each tag of each `from` subtree, with its path below that `from`: "" for the tag itself,
    // "/x/y" for descendants.
    let mut found: Vec<(TagRow, String)> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for name in from {
        let name = normalize_tag(name);
        if name.is_empty() {
            continue;
        }
        let mut stmt = tx.prepare(
            "SELECT id, name, uid, scope FROM tags
             WHERE lower(name) = lower(?1) OR lower(substr(name, 1, length(?1) + 1)) = lower(?1 || '/')",
        )?;
        let rows = stmt.query_map(params![name], |r| {
            Ok(TagRow {
                id: r.get(0)?,
                name: r.get(1)?,
                uid: r.get(2)?,
                scope: r.get(3)?,
            })
        })?;
        for row in rows {
            let tag = row?;
            if seen.insert(tag.id) {
                let below = tag.name.chars().skip(name.chars().count()).collect();
                found.push((tag, below));
            }
        }
    }
    if let Some(to) = to {
        let moves = found.into_iter().map(|(tag, below)| TagMove {
            tag,
            to: format!("{to}{below}"),
        });
        move_tags(&tx, moves.collect(), &mut ops)?;
    } else {
        for (tag, _) in found {
            tx.execute("DELETE FROM tags WHERE id = ?1", params![tag.id])?;
            if tag.scope == "shared" {
                ops.tag_deleted(&tag.uid);
            }
            drop_smart_rule_tag(&tx, &tag.uid)?;
        }
    }
    restore_tag_parents(&tx, &mut ops)?;
    crate::smart_name::refresh_stored_names(&tx, &mut ops)?;
    ops.commit(&tx)?;
    crate::libsync::clashes::refresh(&tx)?;
    tx.commit()?;
    Ok(())
}

pub fn delete_tag(conn: &Connection, id: i64) -> Result<(), Error> {
    let tx = conn.unchecked_transaction()?;
    let ident: Option<(String, String)> = tx
        .query_row(
            "SELECT uid, scope FROM tags WHERE id = ?1",
            params![id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    tx.execute("DELETE FROM tags WHERE id = ?1", params![id])?;
    if let Some((uid, scope)) = ident {
        let mut ops = crate::libsync::Batch::new(&tx)?;
        if scope == "shared" {
            ops.tag_deleted(&uid);
        }
        ops.commit(&tx)?;
        drop_smart_rule_tag(&tx, &uid)?;
    }
    crate::libsync::clashes::refresh(&tx)?;
    tx.commit()?;
    Ok(())
}

pub fn get_setting(conn: &Connection, key: &str) -> Result<Option<String>, Error> {
    match conn.query_row(
        "SELECT value FROM settings WHERE key = ?1",
        params![key],
        |r| r.get(0),
    ) {
        Ok(v) => Ok(Some(v)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.into()),
    }
}

pub fn set_setting(conn: &Connection, key: &str, value: Option<&str>) -> Result<(), Error> {
    match value {
        Some(v) => conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, v],
        )?,
        None => conn.execute("DELETE FROM settings WHERE key = ?1", params![key])?,
    };
    Ok(())
}

/// `(path, size)` of every track the library has, kept or streamed: a destination file at one of
/// these paths is not offered for pull.
pub fn present_sizes(conn: &Connection) -> Result<Vec<(String, i64)>, Error> {
    let mut stmt = conn.prepare("SELECT path, size FROM tracks WHERE missing_since IS NULL")?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// `(path, fingerprint)` of every on-disk track that has a fingerprint.
pub fn present_fingerprints(conn: &Connection) -> Result<Vec<(String, String)>, Error> {
    let mut stmt = conn.prepare(
        "SELECT path, fingerprint FROM tracks
         WHERE missing_since IS NULL AND fingerprint IS NOT NULL",
    )?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// Every track record, present or missing, for matching destination files against the library.
pub struct TrackRow {
    pub id: i64,
    pub path: String,
    pub fingerprint: Option<String>,
    pub audio_fp: Option<String>,
    pub missing_since: Option<i64>,
    pub file_state: FileState,
}

pub fn all_track_rows(conn: &Connection) -> Result<Vec<TrackRow>, Error> {
    let mut stmt = conn
        .prepare("SELECT id, path, fingerprint, audio_fp, missing_since, file_state FROM tracks")?;
    let rows = stmt.query_map([], |r| {
        Ok(TrackRow {
            id: r.get(0)?,
            path: r.get(1)?,
            fingerprint: r.get(2)?,
            audio_fp: r.get(3)?,
            missing_since: r.get(4)?,
            file_state: r.get(5)?,
        })
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// `track id -> when it was last confirmed on the target` for every synced file.
pub fn synced_times(
    conn: &Connection,
    target_id: i64,
) -> Result<std::collections::HashMap<i64, i64>, Error> {
    let mut stmt =
        conn.prepare("SELECT track_id, synced_at FROM synced_files WHERE target_id = ?1")?;
    let rows = stmt.query_map(params![target_id], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// A file as it was at its last successful sync with a destination: the common ancestor that
/// tells whose edit is whose. Only stored when both copies were identical.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Base {
    /// `sync::local_signature` of the library file, equal to `remote_sig`.
    pub local_sig: String,
    pub remote_sig: String,
    /// JSON of the tag fields (`tags::fields_json`); `None` when they could not be read.
    pub tags: Option<String>,
    /// `None` when no exact check was taken for this file; the next sync or read takes one.
    pub exact: Option<Exact>,
}

/// What catches an edit the signatures' samples miss: when a side's change marker moved since
/// the base, its whole content is hashed and compared with `content`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Exact {
    /// `sync::content_hash` of the whole file, the same on both sides.
    pub content: String,
    /// Modification time of the library file (Unix seconds).
    pub local_modified: i64,
    /// The destination copy's change marker (`sync::Remote::version`); `None` until a read after
    /// the sync that wrote it sees one.
    pub remote_version: Option<String>,
}

impl Exact {
    fn of_row(
        content: Option<String>,
        local_modified: Option<i64>,
        remote_version: Option<String>,
    ) -> Option<Self> {
        Some(Self {
            content: content?,
            local_modified: local_modified?,
            remote_version,
        })
    }
}

/// What a finished sync does to a file's base.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BaseUpdate {
    /// The file was not touched; keep what is stored.
    Keep,
    Set(Base),
    /// The copies may differ now: forget the base.
    Clear,
}

/// A library file confirmed on a destination by a sync.
#[derive(Debug, Clone)]
pub struct Synced {
    pub track_id: i64,
    pub size: i64,
    pub base: BaseUpdate,
}

impl Synced {
    /// A file confirmed on the destination whose base stays as it is.
    pub fn kept(track_id: i64, size: i64) -> Self {
        Self {
            track_id,
            size,
            base: BaseUpdate::Keep,
        }
    }
}

/// `track id -> base` for every synced file of a destination that has one.
pub fn synced_bases(
    conn: &Connection,
    target_id: i64,
) -> Result<std::collections::HashMap<i64, Base>, Error> {
    let mut stmt = conn.prepare(
        "SELECT track_id, local_sig, remote_sig, base_tags, base_content, base_modified,
                base_version
         FROM synced_files
         WHERE target_id = ?1 AND local_sig IS NOT NULL AND remote_sig IS NOT NULL",
    )?;
    let rows = stmt.query_map(params![target_id], |r| {
        Ok((
            r.get(0)?,
            Base {
                local_sig: r.get(1)?,
                remote_sig: r.get(2)?,
                tags: r.get(3)?,
                exact: Exact::of_row(r.get(4)?, r.get(5)?, r.get(6)?),
            },
        ))
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// The songs in the library here that were on the destination when it was last read or synced.
pub fn synced_tracks_here(
    conn: &Connection,
    target_id: i64,
) -> Result<std::collections::HashSet<i64>, Error> {
    let mut stmt = conn.prepare(
        "SELECT t.id FROM synced_files sf JOIN tracks t ON t.id = sf.track_id
         WHERE sf.target_id = ?1 AND t.missing_since IS NULL AND t.file_state = 'here'",
    )?;
    let rows = stmt.query_map(params![target_id], |r| r.get(0))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Stores bases for files a read found identical, which are recorded as synced if they were not:
/// a song that was downloaded here needs a base as much as one that was sent from here.
pub fn store_bases(
    conn: &mut Connection,
    target_id: i64,
    bases: &[(i64, Base)],
) -> Result<(), Error> {
    let tx = conn.transaction()?;
    {
        let mut stmt = tx.prepare(
            "INSERT INTO synced_files
                 (target_id, track_id, size, synced_at, local_sig, remote_sig, base_tags,
                  base_content, base_modified, base_version)
             SELECT ?1, id, size, ?9, ?3, ?4, ?5, ?6, ?7, ?8 FROM tracks WHERE id = ?2
             ON CONFLICT(target_id, track_id) DO UPDATE SET
                 local_sig = excluded.local_sig, remote_sig = excluded.remote_sig,
                 base_tags = excluded.base_tags, base_content = excluded.base_content,
                 base_modified = excluded.base_modified, base_version = excluded.base_version",
        )?;
        let now = crate::unix_now();
        for (track_id, b) in bases {
            let exact = b.exact.as_ref();
            stmt.execute(params![
                target_id,
                track_id,
                b.local_sig,
                b.remote_sig,
                b.tags,
                exact.map(|e| &e.content),
                exact.map(|e| e.local_modified),
                exact.and_then(|e| e.remote_version.as_ref()),
                now,
            ])?;
        }
    }
    tx.commit()?;
    Ok(())
}

/// What the copy of a song on a destination was like when it was last seen to be the library's:
/// its size and version (`sync::Remote::version`).
pub fn seen_copies(
    conn: &Connection,
    target_id: i64,
    audio_fp: &str,
) -> Result<Vec<(u64, String)>, Error> {
    let mut stmt = conn.prepare_cached(
        "SELECT sf.size, sf.base_version FROM synced_files sf JOIN tracks t ON t.id = sf.track_id
         WHERE sf.target_id = ?1 AND t.audio_fp = ?2 AND sf.size >= 0
           AND sf.base_version IS NOT NULL AND sf.remote_sig IS sf.local_sig",
    )?;
    let rows = stmt.query_map(params![target_id, audio_fp], |r| {
        let size: i64 = r.get(0)?;
        Ok((u64::try_from(size).unwrap_or(0), r.get(1)?))
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Other paths a destination may have a song at: where one was read, and where it was before it
/// was moved here.
pub fn other_places(
    conn: &Connection,
    target_id: i64,
    audio_fp: &str,
) -> Result<Vec<Vec<String>>, Error> {
    let read: Vec<String> = conn
        .prepare_cached("SELECT path FROM remote_prints WHERE target_id = ?1 AND fingerprint = ?2")?
        .query_map(params![target_id, audio_fp], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    let moved: Vec<String> = conn
        .prepare_cached(
            "SELECT s.rel FROM stale_remote s JOIN tracks t ON t.id = s.track_id
             WHERE s.target_id = ?1 AND t.audio_fp = ?2",
        )?
        .query_map(params![target_id, audio_fp], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    Ok(read
        .iter()
        .map(|path| path.split('/').map(str::to_owned).collect())
        .chain(
            moved
                .iter()
                .filter_map(|rel| serde_json::from_str(rel).ok()),
        )
        .collect())
}

/// Forgets that a destination had a song: its copy there was moved to the trash.
pub fn forget_synced(conn: &Connection, target_id: i64, audio_fp: &str) -> Result<(), Error> {
    conn.execute(
        "DELETE FROM synced_files WHERE target_id = ?1
         AND track_id IN (SELECT id FROM tracks WHERE audio_fp = ?2)",
        params![target_id, audio_fp],
    )?;
    Ok(())
}

/// Fingerprints of destination files read on earlier runs, keyed by `(path, size)`.
pub fn remote_prints(
    conn: &Connection,
    target_id: i64,
) -> Result<std::collections::HashMap<(String, u64), String>, Error> {
    let mut stmt =
        conn.prepare("SELECT path, size, fingerprint FROM remote_prints WHERE target_id = ?1")?;
    let rows = stmt.query_map(params![target_id], |r| {
        let size: i64 = r.get(1)?;
        Ok(((r.get(0)?, u64::try_from(size).unwrap_or(0)), r.get(2)?))
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn store_remote_prints(
    conn: &mut Connection,
    target_id: i64,
    prints: &[(String, u64, String)],
) -> Result<(), Error> {
    let tx = conn.transaction()?;
    {
        let mut stmt = tx.prepare(
            "INSERT OR REPLACE INTO remote_prints (target_id, path, size, fingerprint) VALUES (?1, ?2, ?3, ?4)",
        )?;
        for (path, size, fp) in prints {
            stmt.execute(params![
                target_id,
                path,
                i64::try_from(*size).unwrap_or(i64::MAX),
                fp
            ])?;
        }
    }
    Ok(tx.commit()?)
}

/// Destination signatures read on earlier runs, by path.
pub fn remote_signatures(conn: &Connection, target_id: i64) -> Result<SignatureCache, Error> {
    let mut stmt = conn.prepare(
        "SELECT path, size, version, signature FROM remote_signatures WHERE target_id = ?1",
    )?;
    let rows = stmt.query_map(params![target_id], |r| {
        let size: i64 = r.get(1)?;
        let path: String = r.get(0)?;
        Ok((
            path.clone(),
            RemoteSignature {
                path,
                size: u64::try_from(size).unwrap_or(0),
                version: r.get(2)?,
                signature: r.get(3)?,
            },
        ))
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Replaces a destination's cached signatures with the ones its latest read used, so files gone
/// from the destination drop out.
pub fn replace_remote_signatures(
    conn: &mut Connection,
    target_id: i64,
    signatures: &[RemoteSignature],
) -> Result<(), Error> {
    let tx = conn.transaction()?;
    tx.execute(
        "DELETE FROM remote_signatures WHERE target_id = ?1",
        params![target_id],
    )?;
    {
        let mut stmt = tx.prepare(
            "INSERT OR REPLACE INTO remote_signatures (target_id, path, size, version, signature)
             VALUES (?1, ?2, ?3, ?4, ?5)",
        )?;
        for s in signatures {
            stmt.execute(params![
                target_id,
                s.path,
                i64::try_from(s.size).unwrap_or(i64::MAX),
                s.version,
                s.signature
            ])?;
        }
    }
    Ok(tx.commit()?)
}

/// A hand-set BPM and/or key for one track: replaces the detection result of its audio, so the
/// lists show it. `Some(None)` clears a value; `None` leaves it as it is.
#[allow(clippy::option_option)]
pub fn set_tempo_key(
    conn: &Connection,
    id: i64,
    bpm: Option<Option<f64>>,
    key: Option<Option<&str>>,
) -> Result<(), Error> {
    // A song never analysed gets a row (version 0, so it is still analysed later) to hold the
    // value; the analysis then fills in the rest around it.
    conn.execute(
        "INSERT OR IGNORE INTO analysis (audio_fp, version, analyzed_at)
         SELECT audio_fp, 0, 0 FROM tracks WHERE id = ?1 AND audio_fp <> ''",
        params![id],
    )?;
    if let Some(bpm) = bpm {
        conn.execute(
            "UPDATE analysis SET bpm = ?2, bpm_edited = 1, error = NULL
             WHERE audio_fp = (SELECT audio_fp FROM tracks WHERE id = ?1)",
            params![id, bpm],
        )?;
    }
    if let Some(key) = key {
        conn.execute(
            "UPDATE analysis SET musical_key = ?2, key_edited = 1, error = NULL
             WHERE audio_fp = (SELECT audio_fp FROM tracks WHERE id = ?1)",
            params![id, key],
        )?;
    }
    let mut ops = crate::libsync::Batch::new(conn)?;
    if ops.is_on()
        && let Some(fp) = audio_fp_of(conn, id)?
    {
        use crate::libsync::ops::{A_BPM_EDITED, A_BPM_HAND, A_KEY_EDITED, A_KEY_HAND};
        if let Some(bpm) = bpm {
            ops.analysis(&fp, A_BPM_HAND, serde_json::json!(bpm));
            ops.analysis(&fp, A_BPM_EDITED, serde_json::json!(true));
        }
        if let Some(key) = key {
            ops.analysis(&fp, A_KEY_HAND, serde_json::json!(key));
            ops.analysis(&fp, A_KEY_EDITED, serde_json::json!(true));
        }
    }
    ops.commit(conn)?;
    Ok(())
}

/// A hot cue (`slot` 0-7 for A-H) or memory cue (`slot` `None`).
#[derive(Debug, Clone, PartialEq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Cue {
    pub slot: Option<u8>,
    /// Seconds.
    pub start: f64,
    pub name: String,
    /// `#rrggbb`, or empty for the player's default.
    pub color: String,
    /// The memory cue the song starts from: rekordbox and CDJs set to auto-cue on memory cues
    /// load the song at the earliest memory cue, so this one is written first.
    #[serde(default)]
    pub main: bool,
}

/// The cues set in dubpl8 for audio with this `audio_fp`, hot cues first; `None` when cues
/// were never set here (so a drive's own cues are left alone).
pub fn cues_of(conn: &Connection, audio_fp: &str) -> Result<Option<Vec<Cue>>, Error> {
    let edited: bool = conn
        .query_row(
            "SELECT cues_edited FROM analysis WHERE audio_fp = ?1",
            params![audio_fp],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or(false);
    if !edited {
        return Ok(None);
    }
    let mut stmt = conn.prepare(
        "SELECT slot, start, name, color, main FROM cues WHERE audio_fp = ?1
         ORDER BY slot IS NULL, slot, start",
    )?;
    let rows = stmt.query_map(params![audio_fp], |r| {
        Ok(Cue {
            slot: r.get(0)?,
            start: r.get(1)?,
            name: r.get(2)?,
            color: r.get(3)?,
            main: r.get(4)?,
        })
    })?;
    Ok(Some(rows.collect::<Result<Vec<_>, _>>()?))
}

/// Marks a song's beat grid as set by hand.
pub fn mark_grid_edited(conn: &Connection, id: i64) -> Result<(), Error> {
    conn.execute(
        "UPDATE analysis SET grid_edited = 1
         WHERE audio_fp = (SELECT audio_fp FROM tracks WHERE id = ?1)",
        params![id],
    )?;
    let mut ops = crate::libsync::Batch::new(conn)?;
    if ops.is_on()
        && let Some(fp) = audio_fp_of(conn, id)?
    {
        use crate::libsync::ops::{A_GRID_EDITED, A_GRID_HAND};
        let grid: Option<(Option<f64>, Option<f64>, Option<i64>)> = conn
            .query_row(
                "SELECT grid_bpm, first_beat, bar_offset FROM analysis WHERE audio_fp = ?1",
                params![fp],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        if let Some((bpm, first, bar)) = grid {
            ops.analysis(
                &fp,
                A_GRID_HAND,
                serde_json::json!({"grid_bpm": bpm, "first_beat": first, "bar_offset": bar}),
            );
            ops.analysis(&fp, A_GRID_EDITED, serde_json::json!(true));
        }
    }
    ops.commit(conn)?;
    Ok(())
}

/// Where a song is: its path, whether its file is there, and its audio.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrackPlace {
    pub path: String,
    pub file_state: FileState,
    pub audio_fp: Option<String>,
}

pub fn track_place(conn: &Connection, id: i64) -> Result<Option<TrackPlace>, Error> {
    Ok(conn
        .query_row(
            "SELECT path, file_state, audio_fp FROM tracks WHERE id = ?1",
            params![id],
            |r| {
                Ok(TrackPlace {
                    path: r.get(0)?,
                    file_state: r.get(1)?,
                    audio_fp: r.get(2)?,
                })
            },
        )
        .optional()?)
}

#[derive(Debug, Clone, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewTarget {
    pub tailnet: String,
    pub machine: String,
    /// First segment is the Taildrive share name.
    pub path: Vec<String>,
}

/// What a destination is for, kept in `sync_targets.role`. At most one is the Remote Library.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TargetRole {
    /// Holds this device's shared library: the songs and the library data every member shares.
    RemoteLibrary,
    /// Holds this device's songs and none of the library data.
    Backup,
}

impl TargetRole {
    const REMOTE_LIBRARY: &'static str = "remoteLibrary";
    const BACKUP: &'static str = "backup";

    fn as_sql(self) -> &'static str {
        match self {
            Self::RemoteLibrary => Self::REMOTE_LIBRARY,
            Self::Backup => Self::BACKUP,
        }
    }
}

impl rusqlite::types::ToSql for TargetRole {
    fn to_sql(&self) -> rusqlite::Result<rusqlite::types::ToSqlOutput<'_>> {
        Ok(self.as_sql().into())
    }
}

impl rusqlite::types::FromSql for TargetRole {
    fn column_result(value: rusqlite::types::ValueRef<'_>) -> rusqlite::types::FromSqlResult<Self> {
        match value.as_str()? {
            Self::REMOTE_LIBRARY => Ok(Self::RemoteLibrary),
            Self::BACKUP => Ok(Self::Backup),
            _ => Err(rusqlite::types::FromSqlError::InvalidType),
        }
    }
}

/// A Tailscale tailnet's name, such as `tail1234.ts.net`.
pub type Tailnet = String;
/// A machine on a tailnet that shares folders through Taildrive.
pub type Machine = String;
/// A Cloudflare account id.
pub type R2Account = String;
/// An R2 bucket's name.
pub type R2Bucket = String;

/// The service a destination is on, with what names it there. Stored in `sync_targets.tailnet`
/// and `machine`: an R2 bucket's `tailnet` is [`crate::r2::TARGET_PREFIX`] and the account, its
/// `machine` the bucket.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum TargetService {
    Tailscale {
        tailnet: Tailnet,
        machine: Machine,
    },
    R2 {
        account: R2Account,
        bucket: R2Bucket,
    },
}

impl TargetService {
    /// Reads the service from the `tailnet` and `machine` columns. The one place the `r2:` prefix
    /// is read.
    pub fn parse(tailnet: &str, machine: &str) -> Self {
        match tailnet.strip_prefix(crate::r2::TARGET_PREFIX) {
            Some(account) => Self::R2 {
                account: account.to_owned(),
                bucket: machine.to_owned(),
            },
            None => Self::Tailscale {
                tailnet: tailnet.to_owned(),
                machine: machine.to_owned(),
            },
        }
    }

    /// The `tailnet` and `machine` columns that store it.
    pub fn columns(&self) -> (String, String) {
        match self {
            Self::Tailscale { tailnet, machine } => (tailnet.clone(), machine.clone()),
            Self::R2 { account, bucket } => (
                format!("{}{account}", crate::r2::TARGET_PREFIX),
                bucket.clone(),
            ),
        }
    }

    /// The id the service is switched on and off by ([`SERVICES`]).
    pub fn switch_id(&self) -> &'static str {
        match self {
            Self::Tailscale { .. } => "tailscale",
            Self::R2 { .. } => "r2",
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncTarget {
    pub id: i64,
    pub tailnet: String,
    pub machine: String,
    pub path: Vec<String>,
    pub service: TargetService,
    pub synced_tracks: i64,
    /// `None` until the user chooses what the destination is for: nothing runs on it on its own.
    pub role: Option<TargetRole>,
    /// Name of the library when this is the Remote Library, once known (a device that shared
    /// before libraries existed learns it at its next sync).
    pub library_name: Option<String>,
}

impl SyncTarget {
    pub fn is_remote_library(&self) -> bool {
        self.role == Some(TargetRole::RemoteLibrary)
    }

    pub fn is_backup(&self) -> bool {
        self.role == Some(TargetRole::Backup)
    }

    /// What to ask, in the words of its page (`choose-role.tsx`), while the user has not said what
    /// it is for. Nothing is read from it or written to it until then.
    pub fn undecided(&self) -> Option<String> {
        let name = match &self.service {
            TargetService::R2 { bucket, .. } => bucket,
            TargetService::Tailscale { machine, .. } => self.path.last().unwrap_or(machine),
        };
        let ask = || format!("What is {name} for? Nothing is copied until you choose.");
        self.role.is_none().then(ask)
    }
}

fn parse_path(raw: &str) -> Vec<String> {
    serde_json::from_str(raw).unwrap_or_default()
}

/// Adds a destination without a role: the user then chooses one, a Backup ([`choose_backup`]) or
/// the Remote Library by joining a library on it ([`set_target_role`]). Until then nothing runs
/// on it on its own. One already there keeps its role.
pub fn add_target(conn: &Connection, t: &NewTarget) -> Result<i64, Error> {
    let path = serde_json::to_string(&t.path).map_err(|e| Error::Msg(e.to_string()))?;
    conn.execute(
        "INSERT OR IGNORE INTO sync_targets (tailnet, machine, path) VALUES (?1, ?2, ?3)",
        params![t.tailnet, t.machine, path],
    )?;
    Ok(conn.query_row(
        "SELECT id FROM sync_targets WHERE tailnet = ?1 AND machine = ?2 AND path = ?3",
        params![t.tailnet, t.machine, path],
        |r| r.get(0),
    )?)
}

/// Points a target at a new folder. Everything is re-uploaded there, so synced
/// state is cleared; copies at the old location are left untouched.
pub fn set_target_path(conn: &mut Connection, id: i64, path: &[String]) -> Result<(), Error> {
    let raw = serde_json::to_string(path).map_err(|e| Error::Msg(e.to_string()))?;
    let tx = conn.transaction()?;
    let changed = tx.execute(
        "UPDATE sync_targets SET path = ?2 WHERE id = ?1 AND path != ?2",
        params![id, raw],
    )?;
    if changed > 0 {
        // Another place has none of the library data: this device leaves the library it had
        // here (keeping a copy) and can join again from the new folder.
        crate::libsync::membership::detach_target(&tx, id)?;
        tx.execute("DELETE FROM synced_files WHERE target_id = ?1", params![id])?;
        tx.execute("DELETE FROM stale_remote WHERE target_id = ?1", params![id])?;
        // Ignored paths were relative to the old folder.
        tx.execute("DELETE FROM sync_ignored WHERE target_id = ?1", params![id])?;
        // A Backup starts again in the new folder; the old one keeps what it holds.
        tx.execute("DELETE FROM backup_files WHERE target_id = ?1", params![id])?;
        tx.execute("DELETE FROM backup_state WHERE target_id = ?1", params![id])?;
    }
    tx.commit()?;
    Ok(())
}

/// Makes a destination that has no role yet a Backup of this device. One that has a role keeps it:
/// a Remote Library becomes something else only by leaving its library.
pub fn choose_backup(conn: &Connection, id: i64) -> Result<(), Error> {
    let changed = conn.execute(
        "UPDATE sync_targets SET role = ?2 WHERE id = ?1 AND role IS NULL",
        params![id, TargetRole::Backup],
    )?;
    if changed == 0 {
        let role: Option<Option<TargetRole>> = conn
            .query_row(
                "SELECT role FROM sync_targets WHERE id = ?1",
                params![id],
                |r| r.get(0),
            )
            .optional()?;
        return match role {
            None => Err(Error::Msg("That folder is no longer in dubpl8.".into())),
            Some(Some(TargetRole::Backup)) => Ok(()),
            Some(_) => Err(Error::Msg(
                "This folder holds your shared library. Leave the library first.".into(),
            )),
        };
    }
    Ok(())
}

/// Gives one destination its role. Only one destination is the Remote Library at a time; making
/// one so writes ops for what the library holds and sends the whole log again.
pub fn set_target_role(conn: &mut Connection, id: i64, role: TargetRole) -> Result<(), Error> {
    if role == TargetRole::RemoteLibrary {
        let other: bool = conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM sync_targets WHERE role = ?2 AND id <> ?1)",
            params![id, TargetRole::RemoteLibrary],
            |r| r.get(0),
        )?;
        if other {
            return Err(Error::Msg(
                "Library data syncs with one folder at a time. Switch it off on the other first."
                    .into(),
            ));
        }
    }
    let changed = conn.execute(
        "UPDATE sync_targets SET role = ?2 WHERE id = ?1",
        params![id, role],
    )?;
    if changed == 0 {
        return Err(Error::Msg("That folder is no longer in dubpl8.".into()));
    }
    if role == TargetRole::RemoteLibrary {
        crate::libsync::seed::seed(conn)?;
    }
    Ok(())
}

pub fn remove_target(conn: &Connection, id: i64) -> Result<(), Error> {
    let tx = conn.unchecked_transaction()?;
    crate::libsync::membership::detach_target(&tx, id)?;
    tx.execute("DELETE FROM sync_targets WHERE id = ?1", params![id])?;
    Ok(tx.commit()?)
}

pub fn list_targets(conn: &Connection) -> Result<Vec<SyncTarget>, Error> {
    let mut stmt = conn.prepare(
        "SELECT st.id, st.tailnet, st.machine, st.path,
                (SELECT COUNT(*) FROM synced_files sf JOIN tracks t ON t.id = sf.track_id
                 WHERE sf.target_id = st.id AND sf.size = t.size AND t.missing_since IS NULL),
                st.role
         FROM sync_targets st ORDER BY st.machine COLLATE NOCASE, st.path",
    )?;
    let rows = stmt.query_map([], |r| {
        let raw: String = r.get(3)?;
        let tailnet: String = r.get(1)?;
        let machine: String = r.get(2)?;
        Ok(SyncTarget {
            id: r.get(0)?,
            service: TargetService::parse(&tailnet, &machine),
            tailnet,
            machine,
            path: parse_path(&raw),
            synced_tracks: r.get(4)?,
            role: r.get(5)?,
            library_name: None,
        })
    })?;
    let mut targets = rows.collect::<Result<Vec<_>, _>>()?;
    if targets.iter().any(SyncTarget::is_remote_library) {
        let name = crate::libsync::membership::library_name(conn)?;
        for t in targets.iter_mut().filter(|t| t.is_remote_library()) {
            t.library_name.clone_from(&name);
        }
    }
    Ok(targets)
}

/// The services a user can switch on or off.
pub const SERVICES: [&str; 6] = [
    crate::apple_art::SERVICE,
    "tailscale",
    "r2",
    "rekordbox",
    "usb",
    crate::lookup::SERVICE,
];

fn service_key(id: &str) -> String {
    format!("service.{id}")
}

/// Explicit on/off choices; a service never switched is absent.
pub fn service_flags(conn: &Connection) -> Result<Vec<(String, String)>, Error> {
    let mut flags = Vec::new();
    for id in SERVICES {
        if let Some(v) = get_setting(conn, &service_key(id))? {
            flags.push((id.to_owned(), v));
        }
    }
    Ok(flags)
}

pub fn set_service_enabled(conn: &Connection, id: &str, enabled: bool) -> Result<(), Error> {
    if !SERVICES.contains(&id) {
        return Err(Error::Msg(format!("unknown service {id}")));
    }
    set_setting(
        conn,
        &service_key(id),
        Some(if enabled { "on" } else { "off" }),
    )
}

/// Only an explicit "off" disables a service; unconfigured ones simply do nothing.
pub fn service_off(conn: &Connection, id: &str) -> Result<bool, Error> {
    Ok(get_setting(conn, &service_key(id))?.as_deref() == Some("off"))
}

/// For a service that sends something outside: it runs only once explicitly switched on.
pub fn service_on(conn: &Connection, id: &str) -> Result<bool, Error> {
    Ok(get_setting(conn, &service_key(id))?.as_deref() == Some("on"))
}

/// `only` picks explicit targets; with `None` every target of an enabled service.
pub fn get_targets(conn: &Connection, only: Option<&[i64]>) -> Result<Vec<SyncTarget>, Error> {
    let mut out = Vec::new();
    for t in list_targets(conn)? {
        let keep = match only {
            Some(ids) => ids.contains(&t.id),
            None => !service_off(conn, t.service.switch_id())?,
        };
        if keep {
            out.push(t);
        }
    }
    Ok(out)
}

pub struct RunRecord {
    pub target_id: i64,
    pub started_at: i64,
    pub finished_at: i64,
    pub uploaded: usize,
    pub skipped: usize,
    pub failed: usize,
    pub deleted: usize,
    pub first_error: Option<String>,
    /// Every reported failure (capped upstream).
    pub errors: Vec<String>,
    /// Shared by all destinations synced by one command.
    pub batch: i64,
    /// Every file the run touched or tried to.
    pub files: Vec<crate::sync::RunFile>,
}

/// How long the files of a sync run are kept, in seconds; the run itself stays until dismissed.
pub const RUN_FILES_KEEP_SECONDS: i64 = 90 * 24 * 60 * 60;

/// Stores the run and marks every confirmed-present track as synced. A run that goes in parts (a
/// sync the app does on its own) is one run: parts with one batch and destination are added up.
pub fn record_run(
    conn: &mut Connection,
    run: &RunRecord,
    synced: &[Synced],
    deleted_tracks: &[i64],
) -> Result<(), Error> {
    let tx = conn.transaction()?;
    for track_id in deleted_tracks {
        tx.execute(
            "DELETE FROM synced_files WHERE target_id = ?1 AND track_id = ?2",
            params![run.target_id, track_id],
        )?;
    }
    {
        let mut stmt = tx.prepare(
            "INSERT INTO synced_files
                 (target_id, track_id, size, synced_at, local_sig, remote_sig, base_tags,
                  base_content, base_modified, base_version)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?9, ?10, ?11)
             ON CONFLICT(target_id, track_id) DO UPDATE SET
                 size = excluded.size, synced_at = excluded.synced_at,
                 local_sig = IIF(?8, excluded.local_sig, local_sig),
                 remote_sig = IIF(?8, excluded.remote_sig, remote_sig),
                 base_tags = IIF(?8, excluded.base_tags, base_tags),
                 base_content = IIF(?8, excluded.base_content, base_content),
                 base_modified = IIF(?8, excluded.base_modified, base_modified),
                 base_version = IIF(?8, excluded.base_version, base_version)",
        )?;
        for s in synced {
            let (sigs, replace) = match &s.base {
                BaseUpdate::Keep => (None, false),
                BaseUpdate::Set(b) => (Some(b), true),
                BaseUpdate::Clear => (None, true),
            };
            stmt.execute(params![
                run.target_id,
                s.track_id,
                s.size,
                run.finished_at,
                sigs.map(|b| &b.local_sig),
                sigs.map(|b| &b.remote_sig),
                sigs.and_then(|b| b.tags.as_ref()),
                replace,
                sigs.and_then(|b| b.exact.as_ref()).map(|e| &e.content),
                sigs.and_then(|b| b.exact.as_ref())
                    .map(|e| e.local_modified),
                sigs.and_then(|b| b.exact.as_ref())
                    .and_then(|e| e.remote_version.as_ref()),
            ])?;
        }
    }
    let run_id = store_run(&tx, run)?;
    let files_before: i64 = tx.query_row(
        "SELECT COUNT(*) FROM sync_run_files WHERE run_id = ?1",
        params![run_id],
        |r| r.get(0),
    )?;
    {
        let mut insert = tx.prepare_cached(
            "INSERT INTO sync_run_files (run_id, n, kind, path, from_path, size, error)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        )?;
        for (n, file) in (files_before..).zip(&run.files) {
            insert.execute(params![
                run_id,
                n,
                file.kind.as_str(),
                file.path,
                file.from,
                file.size
                    .map(|size| i64::try_from(size).unwrap_or(i64::MAX)),
                file.error
            ])?;
        }
    }
    tx.execute(
        "DELETE FROM sync_run_files WHERE run_id IN
             (SELECT id FROM sync_runs WHERE started_at < ?1)",
        params![run.started_at - RUN_FILES_KEEP_SECONDS],
    )?;
    tx.commit()?;
    Ok(())
}

/// Stores the run's counts and errors, added to what its earlier parts stored. Returns its id.
fn store_run(conn: &Connection, run: &RunRecord) -> Result<i64, Error> {
    let count = |n: usize| i64::try_from(n).unwrap_or(i64::MAX);
    let earlier: Option<(i64, String)> = conn
        .query_row(
            "SELECT id, errors FROM sync_runs WHERE target_id = ?1 AND batch = ?2",
            params![run.target_id, run.batch],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((id, errors)) = earlier else {
        conn.execute(
            "INSERT INTO sync_runs
                 (target_id, started_at, finished_at, uploaded, skipped, failed, deleted,
                  first_error, errors, batch)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                run.target_id,
                run.started_at,
                run.finished_at,
                count(run.uploaded),
                count(run.skipped),
                count(run.failed),
                count(run.deleted),
                run.first_error,
                serde_json::to_string(&run.errors).unwrap_or_else(|_| "[]".to_owned()),
                run.batch
            ],
        )?;
        return Ok(conn.last_insert_rowid());
    };
    let mut errors: Vec<String> = serde_json::from_str(&errors).unwrap_or_default();
    errors.extend(run.errors.iter().cloned());
    errors.truncate(crate::sync::MAX_REPORTED_FAILURES);
    conn.execute(
        "UPDATE sync_runs SET finished_at = ?2, uploaded = uploaded + ?3, skipped = ?4,
             failed = failed + ?5, deleted = deleted + ?6,
             first_error = COALESCE(first_error, ?7), errors = ?8
         WHERE id = ?1",
        params![
            id,
            run.finished_at,
            count(run.uploaded),
            count(run.skipped),
            count(run.failed),
            count(run.deleted),
            run.first_error,
            serde_json::to_string(&errors).unwrap_or_else(|_| "[]".to_owned()),
        ],
    )?;
    Ok(id)
}

/// One file of a sync run, for its history.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunFileView {
    /// Its place in the order the run got to the files.
    pub n: i64,
    pub kind: String,
    pub path: String,
    pub from: Option<String>,
    pub size: Option<i64>,
    pub error: Option<String>,
}

/// The files run `run_id` touched, in the order it got to them; empty once they were forgotten.
pub fn run_files(conn: &Connection, run_id: i64) -> Result<Vec<RunFileView>, Error> {
    let mut stmt = conn.prepare(
        "SELECT n, kind, path, from_path, size, error FROM sync_run_files
         WHERE run_id = ?1 ORDER BY n",
    )?;
    let files = stmt
        .query_map(params![run_id], |r| {
            Ok(RunFileView {
                n: r.get(0)?,
                kind: r.get(1)?,
                path: r.get(2)?,
                from: r.get(3)?,
                size: r.get(4)?,
                error: r.get(5)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(files)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunView {
    pub id: i64,
    pub target_id: i64,
    pub tailnet: String,
    pub machine: String,
    pub path: Vec<String>,
    pub started_at: i64,
    pub finished_at: i64,
    pub uploaded: i64,
    pub skipped: i64,
    pub failed: i64,
    pub deleted: i64,
    pub first_error: Option<String>,
    pub errors: Vec<String>,
    pub batch: i64,
}

/// One run of an import or export source (downloads, itunes, rekordbox).
#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    pub id: i64,
    pub source: String,
    pub started_at: i64,
    pub finished_at: i64,
    pub ok: i64,
    pub skipped: i64,
    pub failed: i64,
    /// What was imported or exported, one line each (capped).
    pub items: Vec<String>,
    pub errors: Vec<String>,
}

const ACTIVITY_KEEP: i64 = 200;
const ACTIVITY_LINES: usize = 100;

pub fn record_activity(conn: &Connection, a: &Activity) -> Result<(), Error> {
    let cap = |v: &[String]| -> Result<String, Error> {
        serde_json::to_string(&v[..v.len().min(ACTIVITY_LINES)])
            .map_err(|e| Error::Msg(e.to_string()))
    };
    conn.execute(
        "INSERT INTO activity (source, started_at, finished_at, ok, skipped, failed, items, errors)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            a.source,
            a.started_at,
            a.finished_at,
            a.ok,
            a.skipped,
            a.failed,
            cap(&a.items)?,
            cap(&a.errors)?
        ],
    )?;
    conn.execute(
        "DELETE FROM activity WHERE source = ?1 AND id NOT IN
         (SELECT id FROM activity WHERE source = ?1 ORDER BY id DESC LIMIT ?2)",
        params![a.source, ACTIVITY_KEEP],
    )?;
    Ok(())
}

pub fn activity_history(
    conn: &Connection,
    source: &str,
    limit: i64,
) -> Result<Vec<Activity>, Error> {
    let mut stmt = conn.prepare(
        "SELECT id, source, started_at, finished_at, ok, skipped, failed, items, errors
         FROM activity WHERE source = ?1 ORDER BY id DESC LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![source, limit], |r| {
        let list = |i: usize| -> rusqlite::Result<Vec<String>> {
            Ok(serde_json::from_str(&r.get::<_, String>(i)?).unwrap_or_default())
        };
        Ok(Activity {
            id: r.get(0)?,
            source: r.get(1)?,
            started_at: r.get(2)?,
            finished_at: r.get(3)?,
            ok: r.get(4)?,
            skipped: r.get(5)?,
            failed: r.get(6)?,
            items: list(7)?,
            errors: list(8)?,
        })
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

pub fn dismiss_activity(conn: &Connection, ids: &[i64]) -> Result<(), Error> {
    for id in ids {
        conn.execute("DELETE FROM activity WHERE id = ?1", params![id])?;
    }
    Ok(())
}

pub fn dismiss_runs(conn: &Connection, ids: &[i64]) -> Result<(), Error> {
    for id in ids {
        conn.execute("DELETE FROM sync_runs WHERE id = ?1", params![id])?;
    }
    Ok(())
}

pub fn history(conn: &Connection, limit: i64) -> Result<Vec<RunView>, Error> {
    let mut stmt = conn.prepare(
        "SELECT r.id, r.target_id, st.machine, st.path, r.started_at, r.finished_at,
                r.uploaded, r.skipped, r.failed, r.first_error, r.deleted, r.errors, r.batch, st.tailnet
         FROM sync_runs r JOIN sync_targets st ON st.id = r.target_id
         ORDER BY r.id DESC LIMIT ?1",
    )?;
    let rows = stmt.query_map(params![limit], |r| {
        let raw: String = r.get(3)?;
        Ok(RunView {
            id: r.get(0)?,
            target_id: r.get(1)?,
            machine: r.get(2)?,
            path: parse_path(&raw),
            started_at: r.get(4)?,
            finished_at: r.get(5)?,
            uploaded: r.get(6)?,
            skipped: r.get(7)?,
            failed: r.get(8)?,
            first_error: r.get(9)?,
            deleted: r.get(10)?,
            errors: serde_json::from_str(&r.get::<_, String>(11)?).unwrap_or_default(),
            batch: r.get(12)?,
            tailnet: r.get(13)?,
        })
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

// ---- missing files: soft delete, grace period, backups ---------------------

/// `(id, path)` of every track that is currently present (not marked missing).
/// Sets whether a song's file is in the library folder or the song is streamed.
pub fn set_file_state(conn: &Connection, track_id: i64, state: FileState) -> Result<(), Error> {
    conn.execute(
        "UPDATE tracks SET file_state = ?2 WHERE id = ?1",
        params![track_id, state],
    )?;
    Ok(())
}

/// The songs whose files should be in the library folder: not missing, and not streamed (a
/// streamed song has no file here, and a scan must not take it as gone).
pub fn present_tracks(conn: &Connection) -> Result<Vec<(i64, String)>, Error> {
    let mut stmt = conn.prepare(
        "SELECT id, path FROM tracks WHERE missing_since IS NULL AND file_state = 'here'",
    )?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

pub fn mark_missing(conn: &mut Connection, ids: &[i64], now: i64) -> Result<(), Error> {
    let tx = conn.transaction()?;
    {
        let mut stmt = tx.prepare("UPDATE tracks SET missing_since = ?2 WHERE id = ?1")?;
        for id in ids {
            stmt.execute(params![id, now])?;
        }
    }
    tx.commit()?;
    Ok(())
}

/// A track whose file vanished. Not one that was removed from the shared library on purpose: that
/// is listed as deleted, not as missing.
const MISSING: &str = "missing_since IS NOT NULL AND file_state = 'here' AND NOT EXISTS (
    SELECT 1 FROM op_state p JOIN op_state r ON r.e = p.e AND r.id = p.id
    WHERE p.e = 'file' AND p.id = tracks.audio_fp AND p.f = 'present' AND p.val = 'false'
      AND r.f IN ('removed', 'trashed'))";

pub fn missing_count(conn: &Connection) -> Result<i64, Error> {
    Ok(conn.query_row(
        &format!("SELECT COUNT(*) FROM tracks WHERE {MISSING}"),
        [],
        |r| r.get(0),
    )?)
}

pub struct MissingTrack {
    pub id: i64,
    pub path: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub missing_since: i64,
}

/// Tracks whose files vanished from disk, longest-missing first.
pub fn missing_tracks(conn: &Connection) -> Result<Vec<MissingTrack>, Error> {
    let mut stmt = conn.prepare(&format!(
        "SELECT id, path, title, artist, album, missing_since FROM tracks
         WHERE {MISSING} ORDER BY missing_since, path"
    ))?;
    let rows = stmt.query_map([], |r| {
        Ok(MissingTrack {
            id: r.get(0)?,
            path: r.get(1)?,
            title: r.get(2)?,
            artist: r.get(3)?,
            album: r.get(4)?,
            missing_since: r.get(5)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Treats every missing track as past its grace period (the user asked to remove them now).
pub fn expire_missing_now(conn: &Connection) -> Result<(), Error> {
    conn.execute(
        &format!("UPDATE tracks SET missing_since = 0 WHERE {MISSING}"),
        [],
    )?;
    Ok(())
}

const PURGEABLE: &str = "missing_since IS NOT NULL AND missing_since <= ?1
    AND (missing_since <= ?2 OR NOT EXISTS (
        SELECT 1 FROM op_state s
        WHERE s.e = 'file' AND s.id = tracks.audio_fp AND s.f IN ('removed', 'trashed')))
    AND NOT EXISTS (SELECT 1 FROM synced_files sf WHERE sf.track_id = tracks.id AND sf.size >= 0)";

/// When a missing track may go for good (Unix seconds): gone since before that.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Expired {
    pub missing: i64,
    /// A song that was removed from the shared library keeps its row for longer: its private tags
    /// and playlists come back with it when it is restored.
    pub removed: i64,
}

/// Expired missing tracks with no remaining remote copies; removing them also drops
/// their playlist entries and tags.
pub fn purgeable_count(conn: &Connection, expired: Expired) -> Result<i64, Error> {
    Ok(conn.query_row(
        &format!("SELECT COUNT(*) FROM tracks WHERE {PURGEABLE}"),
        params![expired.missing, expired.removed],
        |r| r.get(0),
    )?)
}

pub fn purge_expired(conn: &Connection, expired: Expired) -> Result<usize, Error> {
    Ok(conn.execute(
        &format!("DELETE FROM tracks WHERE {PURGEABLE}"),
        params![expired.missing, expired.removed],
    )?)
}

/// How many safety copies (see [`safety_backup`]) are always kept, however old.
pub const SAFETY_BACKUPS_KEEP: usize = 10;
/// How long a safety copy is kept at least, in seconds.
pub const SAFETY_BACKUP_MIN_AGE_SECS: i64 = 30 * 24 * 60 * 60;

const ORDINARY_PREFIX: &str = "library-";
const SAFETY_PREFIX: &str = "safety-";

/// Copies the database to `dir/library-<stamp>-<n>.db` and keeps only the newest `keep` copies.
///
/// The copy just made is never removed, and nothing is removed while this device's clock may be
/// wrong: the names carry the clock's time, so they cannot say which copy is the newest.
pub fn backup(conn: &Connection, dir: &Path, stamp: i64, keep: usize) -> Result<(), Error> {
    let target = copy_database(conn, dir, ORDINARY_PREFIX, stamp)?;
    if !clock_allows_pruning(conn, stamp) {
        return Ok(());
    }
    let mut older = copies_with_prefix(dir, ORDINARY_PREFIX, &target)?;
    // The new copy takes one of the `keep` places.
    let excess = (older.len() + 1).saturating_sub(keep.max(1));
    older.sort_by(|a, b| a.0.cmp(&b.0));
    for (_, old) in older.into_iter().take(excess) {
        // Pruning old backups is best-effort.
        let _ = std::fs::remove_file(old);
    }
    Ok(())
}

/// Whether `dir` holds a copy made by [`backup`] in the last `age`.
pub fn backed_up_within(dir: &Path, age: std::time::Duration) -> bool {
    let copies = copies_with_prefix(dir, ORDINARY_PREFIX, Path::new("")).unwrap_or_default();
    copies
        .iter()
        .any(|((modified, _), _)| modified.elapsed().is_ok_and(|old| old < age))
}

/// A copy of the database taken before something that could lose data (a migration, removing
/// streamed songs, merging rows). It lives beside the ordinary copies but under its own name and
/// is not rotated out by them: the newest [`SAFETY_BACKUPS_KEEP`] stay, and so does every copy
/// younger than [`SAFETY_BACKUP_MIN_AGE_SECS`]. Nothing is removed while the clock may be wrong.
pub fn safety_backup(conn: &Connection, dir: &Path, stamp: i64) -> Result<(), Error> {
    let target = copy_database(conn, dir, SAFETY_PREFIX, stamp)?;
    if !clock_allows_pruning(conn, stamp) {
        return Ok(());
    }
    let mut older = copies_with_prefix(dir, SAFETY_PREFIX, &target)?;
    older.sort_by(|a, b| b.0.cmp(&a.0));
    let now = std::time::SystemTime::now();
    let minimum_age = std::time::Duration::from_secs(SAFETY_BACKUP_MIN_AGE_SECS.unsigned_abs());
    // The newest copies stay; the new one counts as one of them.
    for ((modified, _), old) in older
        .into_iter()
        .skip(SAFETY_BACKUPS_KEEP.saturating_sub(1))
    {
        let old_enough = now
            .duration_since(modified)
            .is_ok_and(|age| age >= minimum_age);
        if old_enough {
            let _ = std::fs::remove_file(old);
        }
    }
    Ok(())
}

fn clock_allows_pruning(conn: &Connection, stamp: i64) -> bool {
    stamp > 0 && crate::libsync::skew::old_things_may_go(conn, stamp * 1000).unwrap_or(false)
}

/// A copy's place in time: when its file was written, then its name for copies written at the
/// same moment. Unlike the stamp in the name, the file's time does not depend on the clock the
/// copy was named with.
type CopyOrder = (std::time::SystemTime, String);

fn copy_database(
    conn: &Connection,
    dir: &Path,
    prefix: &str,
    stamp: i64,
) -> Result<PathBuf, Error> {
    std::fs::create_dir_all(dir)?;
    // Several backups can happen within one second (a move, then a purge), so never reuse a name.
    let target = (0_u32..1000)
        .map(|n| dir.join(format!("{prefix}{stamp:012}-{n:03}.db")))
        .find(|p| !p.exists())
        .ok_or_else(|| {
            Error::Msg("no free backup file name (1000 backups in one second?)".to_owned())
        })?;
    conn.execute("VACUUM INTO ?1", params![target.to_string_lossy()])?;
    Ok(target)
}

/// The copies in `dir` whose names start with `prefix`, other than `except`, with their order.
fn copies_with_prefix(
    dir: &Path,
    prefix: &str,
    except: &Path,
) -> Result<Vec<(CopyOrder, PathBuf)>, Error> {
    let mut copies = Vec::new();
    for entry in std::fs::read_dir(dir)?.filter_map(Result::ok) {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if path == except || !name.starts_with(prefix) {
            continue;
        }
        let modified = entry
            .metadata()
            .and_then(|m| m.modified())
            .unwrap_or(std::time::UNIX_EPOCH);
        copies.push(((modified, name), path));
    }
    Ok(copies)
}

/// What the last scan read from each file still in the library, by path, so the next scan can
/// skip the files that have not changed since (see `scan::scan`). Rows whose audio was never
/// fingerprinted, or that have no modification time, are left out and so read again.
pub fn scanned_tracks(conn: &Connection) -> Result<HashMap<String, NewTrack>, Error> {
    let mut stmt = conn.prepare(
        "SELECT path, artist, album, title, size, fingerprint, audio_fp, duration_ms, bitrate,
                sample_rate, tag_bpm, tag_key, fields, mtime_ms
         FROM tracks
         WHERE missing_since IS NULL AND file_state = 'here' AND mtime_ms IS NOT NULL AND audio_fp IS NOT NULL",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(NewTrack {
            path: r.get(0)?,
            artist: r.get(1)?,
            album: r.get(2)?,
            title: r.get(3)?,
            size: r.get(4)?,
            fingerprint: r.get(5)?,
            audio_fp: r.get(6)?,
            duration_ms: r.get(7)?,
            bitrate: r.get(8)?,
            sample_rate: r.get(9)?,
            tag_bpm: r.get(10)?,
            tag_key: r.get(11)?,
            fields: r.get(12)?,
            mtime_ms: r.get(13)?,
        })
    })?;
    let mut tracks = HashMap::new();
    for row in rows {
        let track = row?;
        tracks.insert(track.path.clone(), track);
    }
    Ok(tracks)
}

// ---- moves and renames ------------------------------------------------------

pub struct Known {
    pub id: i64,
    pub path: String,
    pub fingerprint: Option<String>,
    /// The audio's own fingerprint; `None` or empty when it could not be read.
    pub audio_fp: Option<String>,
    pub file_state: FileState,
}

impl Known {
    /// Whether its file can be missing from where it was: a streamed song has none here to lose.
    pub fn can_vanish(&self) -> bool {
        self.file_state == FileState::Here
    }
}

/// Every track row, present, soft-deleted or streamed.
pub fn all_known(conn: &Connection) -> Result<Vec<Known>, Error> {
    let mut stmt =
        conn.prepare("SELECT id, path, fingerprint, audio_fp, file_state FROM tracks")?;
    let rows = stmt.query_map([], |r| {
        Ok(Known {
            id: r.get(0)?,
            path: r.get(1)?,
            fingerprint: r.get(2)?,
            audio_fp: r.get(3)?,
            file_state: r.get(4)?,
        })
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// The size in `synced_files` of a song that moved here after its last sync: no file has it, so
/// the song does not count as synced.
const MOVED_SINCE_SYNC: i64 = -1;

/// Points an existing track at its new file. Tags and playlists stay because the row (and id)
/// is kept. Remote copies at the old location are queued for deletion, and the track is marked
/// not-yet-synced ([`MOVED_SINCE_SYNC`]) so the next sync puts it at the new location first. Its
/// base stays: if the song was also edited, that still tells which copy is the newer one.
pub fn apply_move(
    conn: &mut Connection,
    id: i64,
    new: &NewTrack,
    old_rel: Option<&[String]>,
) -> Result<(), Error> {
    let tx = conn.transaction()?;
    if let Some(rel) = old_rel {
        let rel_json = serde_json::to_string(rel).map_err(|e| Error::Msg(e.to_string()))?;
        tx.execute(
            "INSERT OR IGNORE INTO stale_remote (target_id, track_id, rel)
             SELECT target_id, track_id, ?2 FROM synced_files WHERE track_id = ?1 AND size >= 0",
            params![id, rel_json],
        )?;
    }
    tx.execute(
        "UPDATE synced_files SET size = ?2 WHERE track_id = ?1",
        params![id, MOVED_SINCE_SYNC],
    )?;
    tx.execute(
        "UPDATE tracks SET path = ?2, artist = ?3, album = ?4, title = ?5, size = ?6,
                fingerprint = ?7, missing_since = NULL,
                duration_ms = COALESCE(?8, duration_ms), bitrate = COALESCE(?9, bitrate),
                sample_rate = COALESCE(?10, sample_rate), fields = COALESCE(?11, fields),
                audio_fp = CASE WHEN ?12 <> '' THEN ?12 ELSE COALESCE(audio_fp, ?12) END
         WHERE id = ?1",
        params![
            id,
            new.path,
            new.artist,
            new.album,
            new.title,
            new.size,
            new.fingerprint,
            new.duration_ms,
            new.bitrate,
            new.sample_rate,
            new.fields,
            new.audio_fp
        ],
    )?;
    tx.commit()?;
    Ok(())
}

/// Old remote locations (from moved tracks) waiting for deletion on `target_id`.
pub fn stale_for(conn: &Connection, target_id: i64) -> Result<Vec<(i64, Vec<String>)>, Error> {
    let mut stmt = conn.prepare("SELECT track_id, rel FROM stale_remote WHERE target_id = ?1")?;
    let rows = stmt.query_map(params![target_id], |r| {
        let raw: String = r.get(1)?;
        Ok((r.get(0)?, parse_path(&raw)))
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

pub fn clear_stale(
    conn: &Connection,
    target_id: i64,
    done: &[(i64, Vec<String>)],
) -> Result<(), Error> {
    for (track_id, rel) in done {
        let rel_json = serde_json::to_string(rel).map_err(|e| Error::Msg(e.to_string()))?;
        conn.execute(
            "DELETE FROM stale_remote WHERE target_id = ?1 AND track_id = ?2 AND rel = ?3",
            params![target_id, track_id, rel_json],
        )?;
    }
    Ok(())
}

// ---- rekordbox export -------------------------------------------------------

pub struct ExportTrack {
    pub id: i64,
    pub path: String,
    pub artist: String,
    pub album: String,
    pub title: String,
    pub size: i64,
    pub duration_ms: Option<i64>,
    pub bitrate: Option<i64>,
    pub sample_rate: Option<i64>,
    pub bpm: Option<f64>,
    pub key: Option<String>,
    /// Under which the song's analysis and cues are kept.
    pub audio_fp: Option<String>,
    /// The kept beat grid, written as a rekordbox `TEMPO` marker; filled in by the caller.
    pub grid: Option<crate::rekordbox::Grid>,
    /// The beat grid was set by hand in dubpl8.
    pub grid_edited: bool,
    /// Cues set in dubpl8, written as `POSITION_MARK`s; filled in by the caller.
    pub cues: Vec<Cue>,
    /// A streamed song has no file here: the rekordbox XML leaves it out, a USB export takes its
    /// copy in the stream cache, Jellyfin finds it on the destination like any song.
    pub file_state: FileState,
}

pub struct ExportPlaylist {
    /// The playlist's or smart playlist's id; `None` for playlists worked out from tags.
    pub id: Option<i64>,
    /// Its own name: a tag's path, which names it for the exports.
    pub name: String,
    /// The folders it goes in, outermost first; only smart playlists are in any.
    pub folders: Vec<String>,
    /// The name it goes by where it is exported (`labels::ExportNames`).
    pub exported_as: String,
    pub track_ids: Vec<i64>,
}

/// Everything the exports need: present tracks, kept or streamed (see
/// [`ExportTrack::file_state`]), and playlists in their saved order.
pub fn export_data(conn: &Connection) -> Result<(Vec<ExportTrack>, Vec<ExportPlaylist>), Error> {
    let mut stmt = conn.prepare(
        "SELECT t.id, t.path, t.artist, t.album, t.title, t.size, t.duration_ms, t.bitrate,
                t.sample_rate, COALESCE(a.bpm, t.tag_bpm), COALESCE(a.musical_key, t.tag_key),
                NULLIF(t.audio_fp, ''), COALESCE(a.grid_edited, 0), t.file_state
         FROM tracks t LEFT JOIN analysis a ON a.audio_fp = t.audio_fp
         WHERE t.missing_since IS NULL ORDER BY t.artist, t.album, t.path",
    )?;
    let tracks = stmt
        .query_map([], |r| {
            Ok(ExportTrack {
                id: r.get(0)?,
                path: r.get(1)?,
                artist: r.get(2)?,
                album: r.get(3)?,
                title: r.get(4)?,
                size: r.get(5)?,
                duration_ms: r.get(6)?,
                bitrate: r.get(7)?,
                sample_rate: r.get(8)?,
                bpm: r.get(9)?,
                key: r.get(10)?,
                audio_fp: r.get(11)?,
                grid: None,
                grid_edited: r.get(12)?,
                cues: Vec::new(),
                file_state: r.get(13)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut pl_stmt =
        conn.prepare("SELECT id, name, export_name FROM playlists ORDER BY name COLLATE NOCASE")?;
    let heads = pl_stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let mut member_stmt = conn.prepare(&format!(
        "SELECT pt.track_id FROM playlist_tracks pt JOIN tracks t ON t.id = pt.track_id
         WHERE pt.playlist_id = ?1 AND t.missing_since IS NULL {ONE_PER_AUDIO}
         ORDER BY pt.position"
    ))?;
    let mut playlists = Vec::new();
    for (id, name, export_name) in heads {
        let track_ids = member_stmt
            .query_map(params![id], |r| r.get(0))?
            .collect::<Result<Vec<_>, _>>()?;
        playlists.push(ExportPlaylist {
            id: Some(id),
            folders: Vec::new(),
            exported_as: crate::labels::ExportNames::playlist(
                crate::labels::ExportName::from_column(export_name).as_ref(),
                &name,
            ),
            name,
            track_ids,
        });
    }
    Ok((tracks, playlists))
}

/// One playlist per chosen tag: the present songs tagged with it, and with anything below it
/// unless the selection takes it alone (`tag_only`). Unknown tags are skipped. They come in
/// `order`, and the ones it does not have as they were chosen.
pub fn export_tag_playlists(
    conn: &Connection,
    selection: &ExportSelection,
    order: &TagOrder,
) -> Result<Vec<ExportPlaylist>, Error> {
    let mut head =
        conn.prepare("SELECT id, name, export_name FROM tags WHERE name = ?1 COLLATE NOCASE")?;
    let mut with_subtags = conn.prepare(&format!(
        "SELECT DISTINCT t.id FROM tags g
         JOIN tags c ON {IN_SUBTREE}
         JOIN track_tags tt ON tt.tag_id = c.id
         JOIN tracks t ON t.id = tt.track_id AND t.missing_since IS NULL
         WHERE g.id = ?1 ORDER BY t.artist, t.album, t.path"
    ))?;
    let mut tag_only = conn.prepare(
        "SELECT t.id FROM track_tags tt
         JOIN tracks t ON t.id = tt.track_id AND t.missing_since IS NULL
         WHERE tt.tag_id = ?1 ORDER BY t.artist, t.album, t.path",
    )?;
    let names = crate::labels::ExportNames::load(conn)?;
    let mut chosen: Vec<&String> = selection.tags.iter().collect();
    order.arrange(&mut chosen, |tag| tag);
    let mut out = Vec::new();
    for wanted in chosen {
        let found = head
            .query_row(params![wanted], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                ))
            })
            .optional()?;
        let Some((id, name, export_name)) = found else {
            continue;
        };
        let alone = selection
            .tag_only
            .iter()
            .any(|t| t.to_lowercase() == wanted.to_lowercase());
        let members = if alone {
            &mut tag_only
        } else {
            &mut with_subtags
        };
        let track_ids = members
            .query_map(params![id], |r| r.get(0))?
            .collect::<Result<Vec<_>, _>>()?;
        out.push(ExportPlaylist {
            id: None,
            folders: Vec::new(),
            exported_as: names.tag(
                crate::labels::ExportName::from_column(export_name).as_ref(),
                &name,
            ),
            name,
            track_ids,
        });
    }
    Ok(out)
}

/// Sizes and fingerprints of the tracks currently in the library, for spotting files that are
/// already imported.
pub fn content_index(conn: &Connection) -> Result<crate::import::ContentIndex, Error> {
    let mut index = crate::import::ContentIndex::new();
    let mut stmt = conn.prepare(
        "SELECT size, fingerprint FROM tracks
         WHERE missing_since IS NULL AND fingerprint IS NOT NULL",
    )?;
    for row in stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))? {
        let (size, fp) = row?;
        if let Ok(size) = u64::try_from(size) {
            index.entry(size).or_default().insert(fp);
        }
    }
    Ok(index)
}

/// Library songs by the fingerprint of their audio alone, to their paths.
pub fn audio_index(conn: &Connection) -> Result<std::collections::HashMap<String, String>, Error> {
    let mut stmt = conn.prepare(
        "SELECT audio_fp, path FROM tracks WHERE missing_since IS NULL AND audio_fp IS NOT NULL",
    )?;
    let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// One file of a [`DuplicateGroup`].
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateTrack {
    pub id: i64,
    pub path: String,
    pub artist: String,
    pub album: String,
    pub title: String,
    pub size: i64,
    /// DJ apps with cue points in this file's own tags, which are lost with the file. Filled in
    /// by the command, which reads the files; empty from the database alone.
    pub embedded_cues: Vec<crate::duplicate_trash::CueApp>,
}

/// Why the songs of a [`DuplicateGroup`] count as one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DuplicateKind {
    /// One `audio_fp`: the same recording stored more than once. The copies share tags,
    /// analysis and playlist entries.
    SameAudio,
    /// Converted on import from the same source file more than once (see `itunes_imported`).
    /// Each encode has audio of its own, so each copy keeps its own tags and playlists.
    SameSource,
}

/// Present songs that are one song stored more than once.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateGroup {
    /// Names the group: its `audio_fp`, or `source:` and the source file it was converted from.
    pub key: String,
    pub kind: DuplicateKind,
    pub tracks: Vec<DuplicateTrack>,
}

/// Index of the set `at` belongs to, for joining songs into groups.
fn set_of(parent: &mut [usize], at: usize) -> usize {
    let mut root = at;
    while parent[root] != root {
        root = parent[root];
    }
    let mut walk = at;
    while parent[walk] != root {
        let next = parent[walk];
        parent[walk] = root;
        walk = next;
    }
    root
}

/// Every group of present songs stored more than once, files in path order: songs with the same
/// audio, and songs converted from the same source file. Groups that share a song are one group.
pub fn duplicate_groups(conn: &Connection) -> Result<Vec<DuplicateGroup>, Error> {
    let mut stmt = conn.prepare(
        "SELECT t.id, t.path, t.artist, t.album, t.title, t.size, COALESCE(t.audio_fp, ''),
                (SELECT MIN(i.source) FROM itunes_imported i WHERE i.dest = t.path)
         FROM tracks t WHERE t.missing_since IS NULL AND t.file_state = 'here' ORDER BY t.path",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                DuplicateTrack {
                    id: r.get(0)?,
                    path: r.get(1)?,
                    artist: r.get(2)?,
                    album: r.get(3)?,
                    title: r.get(4)?,
                    size: r.get(5)?,
                    embedded_cues: Vec::new(),
                },
                r.get::<_, String>(6)?,
                r.get::<_, Option<String>>(7)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut parent: Vec<usize> = (0..rows.len()).collect();
    let mut first_with: HashMap<String, usize> = HashMap::new();
    for (at, (_, audio_fp, source)) in rows.iter().enumerate() {
        let links = [
            Some(audio_fp.as_str())
                .filter(|fp| !fp.is_empty())
                .map(|fp| format!("a:{fp}")),
            source.as_deref().map(|s| format!("s:{s}")),
        ];
        for link in links.into_iter().flatten() {
            let first = *first_with.entry(link).or_insert(at);
            let (a, b) = (set_of(&mut parent, first), set_of(&mut parent, at));
            parent[b] = a;
        }
    }

    let mut members: HashMap<usize, Vec<usize>> = HashMap::new();
    for at in 0..rows.len() {
        members.entry(set_of(&mut parent, at)).or_default().push(at);
    }
    let mut rows: Vec<Option<_>> = rows.into_iter().map(Some).collect();
    let mut groups: Vec<DuplicateGroup> = Vec::new();
    for at in members.into_values().filter(|m| m.len() > 1) {
        let taken: Vec<(DuplicateTrack, String, Option<String>)> =
            at.iter().filter_map(|&i| rows[i].take()).collect();
        let first_fp = taken[0].1.clone();
        let one_audio = !first_fp.is_empty() && taken.iter().all(|(_, fp, _)| *fp == first_fp);
        let (key, kind) = if one_audio {
            (first_fp, DuplicateKind::SameAudio)
        } else {
            let source = taken.iter().filter_map(|(_, _, s)| s.clone()).min();
            (
                format!("source:{}", source.unwrap_or_default()),
                DuplicateKind::SameSource,
            )
        };
        groups.push(DuplicateGroup {
            key,
            kind,
            tracks: taken.into_iter().map(|(t, _, _)| t).collect(),
        });
    }
    groups.sort_by(|a, b| a.key.cmp(&b.key));
    Ok(groups)
}

/// The source file each present song was converted from on import, by the song's path.
pub fn converted_from(conn: &Connection) -> Result<HashMap<String, String>, Error> {
    let mut stmt = conn.prepare(
        "SELECT i.dest, MIN(i.source) FROM itunes_imported i
         JOIN tracks t ON t.path = i.dest AND t.missing_since IS NULL GROUP BY i.dest",
    )?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Present songs with an audio fingerprint: `(id, path, audio_fp)`.
pub fn tracks_with_audio_fp(conn: &Connection) -> Result<Vec<(i64, String, String)>, Error> {
    let mut stmt = conn.prepare(
        "SELECT id, path, audio_fp FROM tracks
         WHERE missing_since IS NULL AND file_state = 'here' AND audio_fp IS NOT NULL AND audio_fp <> ''",
    )?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Present library songs whose audio has not been fingerprinted yet.
pub fn tracks_without_audio_fp(conn: &Connection) -> Result<Vec<(i64, String)>, Error> {
    let mut stmt = conn
        .prepare("SELECT id, path FROM tracks WHERE missing_since IS NULL AND file_state = 'here' AND audio_fp IS NULL")?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Stores audio fingerprints; an empty string marks a file that could not be fingerprinted, so
/// it is not read again every scan.
pub fn set_audio_fps(conn: &mut Connection, fps: &[(i64, String)]) -> Result<(), Error> {
    let tx = conn.transaction()?;
    {
        let mut stmt = tx.prepare("UPDATE tracks SET audio_fp = ?2 WHERE id = ?1")?;
        for (id, fp) in fps {
            stmt.execute(params![id, fp])?;
        }
    }
    tx.commit()?;
    Ok(())
}

// ---- import folders ---------------------------------------------------------------

/// An import folder's row id.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, serde::Deserialize)]
#[serde(transparent)]
pub struct ImportFolderId(pub i64);

impl ImportFolderId {
    /// Its runs' source in the activity history.
    pub fn activity_source(self) -> String {
        format!("import:{}", self.0)
    }
}

/// A folder music is imported from, and how its songs come in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportFolder {
    pub id: ImportFolderId,
    pub path: String,
    /// Switched off: kept with its settings and history, but not read.
    pub enabled: bool,
    /// AAC (`.m4a`) songs are converted to 320 kbps MP3 as they come in.
    pub convert_aac: bool,
    /// Every new song is imported without asking, whenever the folder is looked at.
    pub auto_import: bool,
}

fn import_folder_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<ImportFolder> {
    Ok(ImportFolder {
        id: ImportFolderId(r.get(0)?),
        path: r.get(1)?,
        enabled: r.get(2)?,
        convert_aac: r.get(3)?,
        auto_import: r.get(4)?,
    })
}

pub fn import_folders(conn: &Connection) -> Result<Vec<ImportFolder>, Error> {
    let mut stmt = conn.prepare(
        "SELECT id, path, enabled, convert_aac, auto_import FROM import_folders ORDER BY id",
    )?;
    let rows = stmt
        .query_map([], import_folder_row)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn import_folder(conn: &Connection, id: ImportFolderId) -> Result<ImportFolder, Error> {
    conn.query_row(
        "SELECT id, path, enabled, convert_aac, auto_import FROM import_folders WHERE id = ?1",
        [id.0],
        import_folder_row,
    )
    .optional()?
    .ok_or_else(|| Error::Msg("that import folder was removed".to_owned()))
}

/// Adds `path` as an import folder, or returns the one that already has it.
pub fn add_import_folder(
    conn: &Connection,
    path: &str,
    convert_aac: bool,
    auto_import: bool,
) -> Result<ImportFolder, Error> {
    conn.execute(
        "INSERT OR IGNORE INTO import_folders (path, enabled, convert_aac, auto_import)
         VALUES (?1, 1, ?2, ?3)",
        params![path, convert_aac, auto_import],
    )?;
    let id: i64 = conn.query_row(
        "SELECT id FROM import_folders WHERE path = ?1",
        [path],
        |r| r.get(0),
    )?;
    import_folder(conn, ImportFolderId(id))
}

/// Saves a folder's switch and options; its path stays.
pub fn update_import_folder(conn: &Connection, folder: &ImportFolder) -> Result<(), Error> {
    conn.execute(
        "UPDATE import_folders SET enabled = ?2, convert_aac = ?3, auto_import = ?4 WHERE id = ?1",
        params![
            folder.id.0,
            folder.enabled,
            folder.convert_aac,
            folder.auto_import
        ],
    )?;
    Ok(())
}

/// Forgets a folder and its scan cache. Its history stays; the files are never touched.
pub fn remove_import_folder(conn: &Connection, id: ImportFolderId) -> Result<(), Error> {
    let folder = import_folder(conn, id)?;
    conn.execute("DELETE FROM import_cache WHERE folder = ?1", [&folder.path])?;
    conn.execute("DELETE FROM import_folders WHERE id = ?1", [id.0])?;
    Ok(())
}

/// Songs converted on import, by source path and size: the scan counts them as imported.
pub fn converted_sources(conn: &Connection) -> Result<crate::import::Converted, Error> {
    let mut stmt = conn.prepare("SELECT source, source_audio_fp FROM itunes_imported")?;
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, Option<String>>(1)?
                .filter(|fp| !fp.is_empty())
                .map_or(
                    crate::import::SourcePrint::NotKept,
                    crate::import::SourcePrint::Known,
                ),
        ))
    })?;
    let mut out = crate::import::Converted::new();
    for row in rows {
        let (source, print) = row?;
        out.entry(source).or_default().push(print);
    }
    Ok(out)
}

/// Records a song converted on import, so later scans know it came in.
pub fn record_converted(
    conn: &Connection,
    song: &crate::import::ConvertedSong,
    now: i64,
) -> Result<(), Error> {
    conn.execute(
        "INSERT OR REPLACE INTO itunes_imported (source, size, dest, imported_at, source_audio_fp)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![
            song.source,
            i64::try_from(song.size).unwrap_or(i64::MAX),
            song.dest,
            now,
            song.source_audio_fp
        ],
    )?;
    Ok(())
}

/// The saved import-scan cache for `folder`, as written by `put_import_cache`.
pub fn get_import_cache(conn: &Connection, folder: &str) -> Result<Option<String>, Error> {
    Ok(conn
        .query_row(
            "SELECT data FROM import_cache WHERE folder = ?1",
            [folder],
            |r| r.get(0),
        )
        .optional()?)
}

pub fn put_import_cache(conn: &Connection, folder: &str, data: &str) -> Result<(), Error> {
    conn.execute(
        "INSERT INTO import_cache (folder, data) VALUES (?1, ?2)
         ON CONFLICT(folder) DO UPDATE SET data = excluded.data",
        (folder, data),
    )?;
    Ok(())
}

/// A saved lookup answer and the Unix time it was fetched.
pub fn get_lookup_cache(
    conn: &Connection,
    source: &str,
    key: &str,
) -> Result<Option<(String, i64)>, Error> {
    Ok(conn
        .query_row(
            "SELECT data, fetched_at FROM lookup_cache WHERE source = ?1 AND key = ?2",
            [source, key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?)
}

pub fn put_lookup_cache(
    conn: &Connection,
    source: &str,
    key: &str,
    data: &str,
    fetched_at: i64,
) -> Result<(), Error> {
    conn.execute(
        "INSERT INTO lookup_cache (source, key, data, fetched_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(source, key) DO UPDATE
             SET data = excluded.data, fetched_at = excluded.fetched_at",
        params![source, key, data, fetched_at],
    )?;
    Ok(())
}

/// A file waiting for BPM and key detection.
pub struct AnalysisJob {
    pub path: String,
    pub audio_fp: String,
}

/// Present tracks to analyse: those in `ids` (every track when `None`), one per distinct audio
/// content. Unless `force`, content that was already analysed is left out.
pub fn analysis_jobs(
    conn: &Connection,
    ids: Option<&[i64]>,
    force: bool,
) -> Result<Vec<AnalysisJob>, Error> {
    Ok(analysis_candidates(conn, ids, force, FileState::Here)?
        .into_iter()
        .map(|(_, job)| job)
        .collect())
}

/// Streamed songs to analyse, by row id, picked like [`analysis_jobs`]: they have no file here,
/// so the caller analyses their copy in the stream cache instead of the `path` given.
pub fn streamed_analysis_candidates(
    conn: &Connection,
    ids: Option<&[i64]>,
    force: bool,
) -> Result<Vec<(i64, AnalysisJob)>, Error> {
    analysis_candidates(conn, ids, force, FileState::Streamed)
}

fn analysis_candidates(
    conn: &Connection,
    ids: Option<&[i64]>,
    force: bool,
    file_state: FileState,
) -> Result<Vec<(i64, AnalysisJob)>, Error> {
    let wanted: Option<std::collections::HashSet<i64>> = ids.map(|i| i.iter().copied().collect());
    let mut stmt = conn.prepare(
        "SELECT t.id, t.path, t.audio_fp, a.version, a.waveform IS NULL AND a.error IS NULL
         FROM tracks t
         LEFT JOIN analysis a ON a.audio_fp = t.audio_fp
         WHERE t.missing_since IS NULL AND t.file_state = ?1 AND t.audio_fp <> ''
         ORDER BY t.artist, t.album, t.path",
    )?;
    let rows = stmt.query_map(params![file_state], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, Option<i64>>(3)?,
            r.get::<_, Option<bool>>(4)?.unwrap_or(true),
        ))
    })?;
    let mut seen = std::collections::HashSet::new();
    let mut jobs = Vec::new();
    for row in rows {
        let (id, path, audio_fp, version, no_waveform) = row?;
        if wanted.as_ref().is_some_and(|w| !w.contains(&id)) {
            continue;
        }
        // Up to date, or failed with the current version: nothing new to learn. Audio without a
        // kept waveform (its file was lost) is analysed again for it.
        if !force && version.is_some_and(|v| v >= crate::analysis::VERSION) && !no_waveform {
            continue;
        }
        if seen.insert(audio_fp.clone()) {
            jobs.push((id, AnalysisJob { path, audio_fp }));
        }
    }
    Ok(jobs)
}

/// The `audio_fp` of a track, if it has been read.
pub fn audio_fp_of(conn: &Connection, track_id: i64) -> Result<Option<String>, Error> {
    Ok(conn
        .query_row(
            "SELECT audio_fp FROM tracks WHERE id = ?1 AND audio_fp <> ''",
            params![track_id],
            |r| r.get::<_, Option<String>>(0),
        )
        .optional()?
        .flatten())
}

/// The audio print of every song that has one, by row id.
pub fn audio_prints(conn: &Connection) -> Result<HashMap<i64, String>, Error> {
    let mut stmt = conn
        .prepare("SELECT id, audio_fp FROM tracks WHERE audio_fp IS NOT NULL AND audio_fp <> ''")?;
    Ok(stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?)
}

/// How long the song with audio `audio_fp` is, in milliseconds.
pub fn duration_of(conn: &Connection, audio_fp: &str) -> Result<Option<u64>, Error> {
    let duration: Option<i64> = conn
        .query_row(
            "SELECT MAX(duration_ms) FROM tracks WHERE audio_fp = ?1",
            params![audio_fp],
            |r| r.get(0),
        )
        .optional()?
        .flatten();
    Ok(duration
        .and_then(|ms| u64::try_from(ms).ok())
        .filter(|ms| *ms > 0))
}

/// A present kept track with a detected BPM and/or key.
pub struct AnalysisResult {
    pub path: String,
    pub bpm: Option<f64>,
    pub key: Option<String>,
}

/// Detection results for present tracks (only those in `ids` when given).
pub fn analysis_results(
    conn: &Connection,
    ids: Option<&[i64]>,
) -> Result<Vec<AnalysisResult>, Error> {
    let wanted: Option<std::collections::HashSet<i64>> = ids.map(|i| i.iter().copied().collect());
    let mut stmt = conn.prepare(
        "SELECT t.id, t.path, a.bpm, a.musical_key FROM tracks t
         JOIN analysis a ON a.audio_fp = t.audio_fp
         WHERE t.missing_since IS NULL AND t.file_state = 'here'
           AND (a.bpm IS NOT NULL OR a.musical_key IS NOT NULL)
         ORDER BY t.path",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            AnalysisResult {
                path: r.get(1)?,
                bpm: r.get(2)?,
                key: r.get(3)?,
            },
        ))
    })?;
    let mut out = Vec::new();
    for row in rows {
        let (id, result) = row?;
        if wanted.as_ref().is_none_or(|w| w.contains(&id)) {
            out.push(result);
        }
    }
    Ok(out)
}

/// Ids of present tracks holding any of these `audio_fp`s (duplicates included).
/// The songs with these audio prints whose files are here: the files an analysis writes its
/// results into.
pub fn track_ids_with_audio_fps(conn: &Connection, prints: &[&str]) -> Result<Vec<i64>, Error> {
    let mut stmt = conn.prepare(
        "SELECT id FROM tracks WHERE audio_fp = ?1 AND missing_since IS NULL AND file_state = 'here'",
    )?;
    let mut ids = Vec::new();
    for fp in prints {
        for id in stmt.query_map(params![fp], |r| r.get(0))? {
            ids.push(id?);
        }
    }
    Ok(ids)
}

/// Present tracks whose last analysis failed, with the reason.
pub fn analysis_failures(conn: &Connection) -> Result<Vec<crate::audit::FixFailure>, Error> {
    let mut stmt = conn.prepare(
        "SELECT t.path, a.error FROM tracks t JOIN analysis a ON a.audio_fp = t.audio_fp
         WHERE t.missing_since IS NULL AND a.error IS NOT NULL ORDER BY t.path",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(crate::audit::FixFailure {
            path: r.get(0)?,
            error: r.get(1)?,
        })
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// Gives audio whose analysis is up to date the waveform it lacks. `false` when it lacks more.
fn fill_waveform(
    conn: &Connection,
    audio_fp: &str,
    stored: &crate::anlz::Stored,
) -> Result<bool, Error> {
    let filled = conn.execute(
        "UPDATE analysis SET waveform = ?2, wf_pushed = 0, duration = COALESCE(duration, ?3)
         WHERE audio_fp = ?1 AND version >= ?4 AND error IS NULL AND waveform IS NULL",
        params![
            audio_fp,
            stored.detail,
            stored.duration,
            crate::analysis::VERSION
        ],
    )?;
    Ok(filled > 0)
}

/// Stores the outcome of analysing the audio with this `audio_fp`: BPM, key, and the beat
/// grid and waveform in `stored`. BPM, key and grid set by hand stay, unless `replace_edits`,
/// which also forgets that they were set by hand. A failed analysis keeps any earlier waveform.
///
/// Audio that only lacks its waveform (its analysis came from another device, or from a Backup)
/// gets that and nothing else: its BPM, key and grid are known, whoever found them.
pub fn store_analysis(
    conn: &Connection,
    audio_fp: &str,
    result: &Result<(crate::analysis::Analysis, crate::anlz::Stored), String>,
    now: i64,
    replace_edits: bool,
) -> Result<(), Error> {
    if let Ok((_, stored)) = result
        && !replace_edits
        && fill_waveform(conn, audio_fp, stored)?
    {
        return Ok(());
    }
    let (bpm, key, error) = match result {
        Ok((a, _)) => (a.bpm, a.key.as_deref(), None),
        Err(e) => (None, None, Some(e.as_str())),
    };
    // Which hand edits this forgets, so other devices forget them too.
    let forgotten: (bool, bool, bool) = if replace_edits {
        conn.query_row(
            "SELECT bpm_edited, key_edited, grid_edited FROM analysis WHERE audio_fp = ?1",
            params![audio_fp],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?
        .unwrap_or_default()
    } else {
        (false, false, false)
    };
    conn.execute(
        "INSERT INTO analysis (audio_fp, bpm, musical_key, error, version, analyzed_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(audio_fp) DO UPDATE SET
             bpm = CASE WHEN analysis.bpm_edited AND NOT ?7 THEN analysis.bpm ELSE excluded.bpm END,
             musical_key = CASE WHEN analysis.key_edited AND NOT ?7
                 THEN analysis.musical_key ELSE excluded.musical_key END,
             error = excluded.error, version = excluded.version,
             analyzed_at = excluded.analyzed_at,
             bpm_edited = analysis.bpm_edited AND NOT ?7,
             key_edited = analysis.key_edited AND NOT ?7,
             grid_edited = analysis.grid_edited AND NOT ?7",
        params![
            audio_fp,
            bpm,
            key,
            error,
            crate::analysis::VERSION,
            now,
            replace_edits
        ],
    )?;
    if let Ok((a, stored)) = result {
        conn.execute(
            "UPDATE analysis SET duration = ?2, waveform = ?3, wf_pushed = 0,
                 grid_bpm = CASE WHEN grid_edited AND first_beat IS NOT NULL
                     THEN grid_bpm ELSE ?4 END,
                 first_beat = CASE WHEN grid_edited AND first_beat IS NOT NULL
                     THEN first_beat ELSE ?5 END,
                 bar_offset = CASE WHEN grid_edited AND first_beat IS NOT NULL
                     THEN bar_offset ELSE ?6 END
             WHERE audio_fp = ?1",
            params![
                audio_fp,
                stored.duration,
                stored.detail,
                stored.grid_bpm,
                stored.first_beat,
                stored.bar_offset
            ],
        )?;
        let mut ops = crate::libsync::Batch::new(conn)?;
        if ops.is_on() {
            use crate::libsync::ops::{
                A_BPM, A_BPM_EDITED, A_GRID_EDITED, A_KEY, A_KEY_EDITED, A_VERSION,
            };
            use serde_json::json;
            ops.analysis(audio_fp, A_BPM, json!(a.bpm));
            ops.analysis(audio_fp, A_KEY, json!(a.key));
            ops.analysis(audio_fp, A_VERSION, json!(crate::analysis::VERSION));
            share_auto_grid(&mut ops, audio_fp, stored);
            for (was, flag) in [
                (forgotten.0, A_BPM_EDITED),
                (forgotten.1, A_KEY_EDITED),
                (forgotten.2, A_GRID_EDITED),
            ] {
                if was {
                    ops.analysis(audio_fp, flag, json!(false));
                }
            }
        }
        ops.commit(conn)?;
    }
    Ok(())
}

/// Writes the automatic beat grid and duration of a finished analysis as ops.
pub fn share_auto_grid(
    ops: &mut crate::libsync::Batch,
    audio_fp: &str,
    stored: &crate::anlz::Stored,
) {
    use crate::libsync::ops::{A_BAR_OFFSET, A_DURATION, A_FIRST_BEAT, A_GRID_BPM};
    use serde_json::json;
    ops.analysis(audio_fp, A_GRID_BPM, json!(stored.grid_bpm));
    ops.analysis(audio_fp, A_FIRST_BEAT, json!(stored.first_beat));
    ops.analysis(audio_fp, A_BAR_OFFSET, json!(stored.bar_offset));
    ops.analysis(audio_fp, A_DURATION, json!(stored.duration));
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
pub(crate) mod tests {
    use super::*;
    use crate::analysis::Analysis;

    #[test]
    fn pick_lists_offer_the_values_of_kept_and_streamed_songs_but_not_missing_ones() {
        let mut conn = open(Path::new(":memory:")).expect("db");
        let rows = [
            ("/m/kept.mp3", "here", None, r#"{"genre":"House; Disco"}"#),
            (
                "/m/streamed.mp3",
                "streamed",
                None,
                r#"{"genre":"House","label":"Low Tide"}"#,
            ),
            ("/m/gone.mp3", "here", Some(5), r#"{"genre":"Techno"}"#),
        ];
        for (path, state, missing, fields) in rows {
            conn.execute(
                "INSERT INTO tracks (path, artist, album, title, size, file_state, missing_since, fields, added_at)
                 VALUES (?1, 'a', 'b', 'c', 1, ?2, ?3, ?4, 0)",
                params![path, state, missing, fields],
            )
            .expect("track");
        }
        rebuild_tag_values(&mut conn).expect("rebuild");
        let cases = [
            ("genre", vec![("House", 2), ("Disco", 1)]),
            ("label", vec![("Low Tide", 1)]),
        ];
        for (field, want) in cases {
            let got: Vec<(String, i64)> = tag_values(&conn, field)
                .expect("values")
                .into_iter()
                .map(|v| (v.value, v.count))
                .collect();
            let want: Vec<(String, i64)> =
                want.into_iter().map(|(v, n)| (v.to_owned(), n)).collect();
            assert_eq!(got, want, "{field}");
        }
    }

    #[test]
    fn streamed_songs_are_analysed_apart_from_kept_ones() {
        let conn = open(Path::new(":memory:")).expect("db");
        for (path, fp, state) in [
            ("/m/kept.mp3", "a1:01", FileState::Here),
            ("/m/streamed.mp3", "a1:02", FileState::Streamed),
        ] {
            conn.execute(
                "INSERT INTO tracks (path, artist, album, title, size, audio_fp, file_state, added_at)
                 VALUES (?1, 'a', 'b', 'c', 1, ?2, ?3, 0)",
                params![path, fp, state],
            )
            .expect("track");
        }
        let kept: Vec<String> = analysis_jobs(&conn, None, false)
            .expect("jobs")
            .into_iter()
            .map(|j| j.audio_fp)
            .collect();
        assert_eq!(kept, ["a1:01"]);
        let streamed: Vec<String> = streamed_analysis_candidates(&conn, None, false)
            .expect("streamed")
            .into_iter()
            .map(|(_, j)| j.audio_fp)
            .collect();
        assert_eq!(streamed, ["a1:02"]);
    }

    /// How `SQLite` carries out `sql`, a line for each step.
    pub(crate) fn query_plan(conn: &Connection, sql: &str) -> String {
        conn.prepare(&format!("EXPLAIN QUERY PLAN {sql}"))
            .expect("explain")
            .query_map([], |r| r.get::<_, String>(3))
            .expect("plan")
            .collect::<Result<Vec<_>, _>>()
            .expect("steps")
            .join("\n")
    }

    /// Every table, column and index, for comparing two databases.
    fn layout(conn: &Connection) -> Vec<String> {
        let mut stmt = conn
            .prepare(
                "SELECT m.type || ' ' || m.name || '.' || IFNULL(p.name, '') || ' ' || IFNULL(p.type, '')
                        || ' ' || IFNULL(p.\"notnull\", '') || ' ' || IFNULL(p.dflt_value, '')
                        || ' ' || IFNULL(p.pk, '')
                 FROM sqlite_master m LEFT JOIN pragma_table_info(m.name) p ON m.type = 'table'
                 WHERE m.name NOT LIKE 'sqlite_%' ORDER BY 1",
            )
            .expect("layout");
        stmt.query_map([], |r| r.get(0))
            .expect("rows")
            .collect::<Result<_, _>>()
            .expect("read")
    }

    /// The migrations bring a database of the first layout to what `schema.sql` makes, and each
    /// step raises the layout by one.
    #[test]
    fn the_migrations_bring_the_first_layout_to_the_newest() {
        let mut old = Connection::open_in_memory().expect("old");
        old.execute_batch(include_str!("schema_v2.sql"))
            .expect("first layout");
        old.pragma_update(None, "user_version", FIRST_LAYOUT.0)
            .expect("version");
        migrate(&mut old, MIGRATIONS, None).expect("migrate");
        let new = open(Path::new(":memory:")).expect("new");
        assert_eq!(layout(&old), layout(&new));
        assert_eq!(schema_version(&old).expect("version"), SCHEMA_VERSION);
        let mut at = FIRST_LAYOUT;
        for step in MIGRATIONS {
            assert_eq!(step.to.0, at.0 + 1, "one layout per step");
            at = step.to;
        }
        assert_eq!(at, SCHEMA_VERSION, "the last step reaches SCHEMA_VERSION");
    }

    /// Layout 10 says how each smart playlist from before is named: generated when its name is
    /// the one its rules generate, else by hand.
    #[test]
    fn smart_playlists_from_before_naming_keep_the_name_they_had() {
        let mut conn = open(Path::new(":memory:")).expect("db");
        create_tag(&mut conn, "Genre/House", None).expect("tag");
        let house = rules_to_stored(
            &conn,
            &crate::smart::Rules::tagged(crate::smart::Of::All, &["Genre/House"]),
        )
        .and_then(|r| rules_json(&r))
        .expect("rules")
        .to_string();
        conn.execute_batch(
            "ALTER TABLE smart_playlists DROP COLUMN naming;
             ALTER TABLE smart_playlists DROP COLUMN folder;
             ALTER TABLE smart_playlists DROP COLUMN pos;
             DROP TABLE smart_folders;
             ALTER TABLE export_selections DROP COLUMN computed;",
        )
        .expect("layout 9");
        conn.pragma_update(None, "user_version", 9)
            .expect("version");
        let generated = r#"{"kind":"generated","icons":false}"#;
        let by_hand = r#"{"kind":"byHand"}"#;
        let cases = [
            ("House", house.as_str(), generated),
            ("Deep cuts", house.as_str(), by_hand),
            ("New smart playlist", "{}", generated),
            ("Everything", "{}", by_hand),
        ];
        for (name, rules, _) in cases {
            conn.execute(
                "INSERT INTO smart_playlists (name, rules, uid) VALUES (?1, ?2, ?1)",
                params![name, rules],
            )
            .expect("row");
        }
        migrate(&mut conn, MIGRATIONS, None).expect("migrate");
        for (name, _, want) in cases {
            let naming: String = conn
                .query_row(
                    "SELECT naming FROM smart_playlists WHERE name = ?1",
                    params![name],
                    |r| r.get(0),
                )
                .expect("naming");
            assert_eq!(naming, want, "{name}");
        }
    }

    /// Layout 11 puts smart playlists in folders: those from before are at the top, listed as they
    /// were, and a new one goes after them.
    #[test]
    fn smart_playlists_from_before_folders_keep_their_order() {
        let mut conn = open(Path::new(":memory:")).expect("db");
        conn.execute_batch(
            "ALTER TABLE smart_playlists DROP COLUMN folder;
             ALTER TABLE smart_playlists DROP COLUMN pos;
             DROP TABLE smart_folders;
             ALTER TABLE export_selections DROP COLUMN computed;
             INSERT INTO smart_playlists (name, uid, naming) VALUES
                 ('techno', 'a', '{\"kind\":\"byHand\"}'),
                 ('House', 'b', '{\"kind\":\"byHand\"}'),
                 ('Peak', 'c', '{\"kind\":\"byHand\"}');
             PRAGMA user_version = 10;",
        )
        .expect("layout 10");
        migrate(&mut conn, MIGRATIONS, None).expect("migrate");
        let shown = |conn: &Connection| {
            crate::smart_tree::outline(
                &crate::smart_tree::store::tree(conn, &TagOrder::default()).expect("tree"),
            )
        };
        assert_eq!(shown(&conn), ["House", "Peak", "techno"]);
        save_smart_playlist(
            &conn,
            &crate::smart::SmartSave {
                id: 0,
                name: "Acid".to_owned(),
                rules: crate::smart::Rules::default(),
                naming: crate::smart_name::Naming::ByHand,
            },
        )
        .expect("save");
        assert_eq!(shown(&conn), ["House", "Peak", "techno", "Acid"]);
    }

    #[test]
    fn a_step_runs_once_and_a_failed_one_leaves_the_layout_where_it_was() {
        fn add_note(conn: &Connection) -> Result<(), Error> {
            conn.execute_batch("ALTER TABLE settings ADD COLUMN note TEXT;")?;
            Ok(())
        }
        fn fail(conn: &Connection) -> Result<(), Error> {
            conn.execute_batch("ALTER TABLE settings ADD COLUMN half TEXT;")?;
            Err(Error::Msg("stopped".to_owned()))
        }
        let steps = [
            Migration {
                to: SchemaVersion(3),
                run: add_note,
            },
            Migration {
                to: SchemaVersion(4),
                run: fail,
            },
        ];
        let mut conn = Connection::open_in_memory().expect("db");
        conn.execute_batch(include_str!("schema_v2.sql"))
            .expect("first layout");
        conn.pragma_update(None, "user_version", 2)
            .expect("version");
        assert!(migrate(&mut conn, &steps, None).is_err());
        assert_eq!(schema_version(&conn).expect("version"), SchemaVersion(3));
        let columns = layout(&conn).join("\n");
        assert!(
            columns.contains("settings.note"),
            "the first step stays done"
        );
        assert!(
            !columns.contains("settings.half"),
            "the failed step is undone"
        );
        assert!(
            migrate(&mut conn, &steps[..1], None).is_ok(),
            "a step already run is not run again"
        );
    }

    /// A database of the first layout with a song in a playlist.
    fn first_layout_with_a_playlist(path: &Path) -> Connection {
        let conn = Connection::open(path).expect("db");
        conn.execute_batch(include_str!("schema_v2.sql"))
            .expect("first layout");
        conn.pragma_update(None, "user_version", FIRST_LAYOUT.0)
            .expect("version");
        conn.execute_batch(
            "INSERT INTO tracks (id, path, artist, album, title, size) VALUES (1, '/a.mp3', 'a', 'b', 't', 1);
             INSERT INTO playlists (id, name) VALUES (1, 'set');
             INSERT INTO playlist_tracks (playlist_id, track_id, position) VALUES (1, 1, 0);",
        )
        .expect("rows");
        conn
    }

    fn playlist_rows(conn: &Connection) -> i64 {
        conn.query_row("SELECT COUNT(*) FROM playlist_tracks", [], |r| r.get(0))
            .expect("count")
    }

    /// Rebuilds `tracks` the way SQLite documents: drop it and make it again with the rows.
    fn rebuild_tracks(conn: &Connection) -> Result<(), Error> {
        conn.execute_batch(
            "CREATE TABLE tracks_old AS SELECT * FROM tracks;
             DROP TABLE tracks;
             CREATE TABLE tracks (
                 id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, artist TEXT NOT NULL,
                 album TEXT NOT NULL, title TEXT NOT NULL, size INTEGER NOT NULL,
                 missing_since INTEGER, fingerprint TEXT, duration_ms INTEGER, bitrate INTEGER,
                 sample_rate INTEGER, tag_bpm REAL, tag_key TEXT, fields TEXT, added_at INTEGER,
                 audio_fp TEXT, mtime_ms INTEGER, file_state TEXT NOT NULL DEFAULT 'here');
             INSERT INTO tracks SELECT * FROM tracks_old;
             DROP TABLE tracks_old;",
        )?;
        Ok(())
    }

    fn drop_a_song_and_keep_its_playlist_row(conn: &Connection) -> Result<(), Error> {
        conn.execute_batch("DELETE FROM tracks;")?;
        Ok(())
    }

    #[test]
    fn a_step_that_rebuilds_a_table_does_not_cascade_into_the_rows_pointing_at_it() {
        let mut conn = first_layout_with_a_playlist(Path::new(":memory:"));
        let steps = [Migration {
            to: SchemaVersion(3),
            run: rebuild_tracks,
        }];
        migrate(&mut conn, &steps, None).expect("migrate");
        assert_eq!(playlist_rows(&conn), 1, "the playlist keeps its song");
        let on: i64 = conn
            .pragma_query_value(None, "foreign_keys", |r| r.get(0))
            .expect("pragma");
        assert_eq!(on, 1, "foreign keys are on again afterwards");
    }

    /// A step that leaves a dangling reference is undone; one that was in the database before the
    /// step (an older build left it) does not stop the update, or the app would not start.
    #[test]
    fn a_step_that_leaves_a_dangling_reference_is_undone() {
        fn add_note(conn: &Connection) -> Result<(), Error> {
            conn.execute_batch("ALTER TABLE settings ADD COLUMN note TEXT;")?;
            Ok(())
        }
        type Step = fn(&Connection) -> Result<(), Error>;
        // (what the case is, a playlist row of a song that is gone before the step, the step,
        // whether it goes through)
        let drop_a_song: Step = drop_a_song_and_keep_its_playlist_row;
        let cases: [(&str, bool, Step, bool); 4] = [
            ("a step that leaves one", false, drop_a_song, false),
            ("one that was there before", true, add_note, true),
            ("one there, a rebuild", true, rebuild_tracks, true),
            ("one more beside it", true, drop_a_song, false),
        ];
        for (what, stray_before, run, migrates) in cases {
            let mut conn = first_layout_with_a_playlist(Path::new(":memory:"));
            if stray_before {
                conn.execute_batch(
                    "PRAGMA foreign_keys = OFF;
                     INSERT INTO playlist_tracks (playlist_id, track_id, position) VALUES (1, 99, 1);",
                )
                .expect("stray row");
            }
            let steps = [Migration {
                to: SchemaVersion(3),
                run,
            }];
            assert_eq!(migrate(&mut conn, &steps, None).is_ok(), migrates, "{what}");
            let want = if migrates {
                SchemaVersion(3)
            } else {
                FIRST_LAYOUT
            };
            assert_eq!(schema_version(&conn).expect("version"), want, "{what}");
            let songs: i64 = conn
                .query_row("SELECT COUNT(*) FROM tracks", [], |r| r.get(0))
                .expect("count");
            assert_eq!(songs, 1, "{what}: no song is lost");
            let on: i64 = conn
                .pragma_query_value(None, "foreign_keys", |r| r.get(0))
                .expect("pragma");
            assert_eq!(on, 1, "{what}: foreign keys are on again afterwards");
        }
    }

    #[test]
    fn the_database_is_copied_before_a_step_runs_and_only_when_one_is_due() {
        let dir = std::env::temp_dir().join(format!("manplay-migrate-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("dir");
        let backups = dir.join("backups");
        let steps = [Migration {
            to: SchemaVersion(3),
            run: rebuild_tracks,
        }];
        let copies = || std::fs::read_dir(&backups).map_or(0, Iterator::count);
        let mut conn = first_layout_with_a_playlist(&dir.join("library.db"));
        migrate(&mut conn, &steps, Some(&backups)).expect("migrate");
        assert_eq!(copies(), 1, "one copy before the step");
        let copy = std::fs::read_dir(&backups)
            .expect("backups")
            .next()
            .expect("entry")
            .expect("entry")
            .path();
        let before = Connection::open(copy).expect("copy");
        assert_eq!(schema_version(&before).expect("version"), FIRST_LAYOUT);
        assert_eq!(playlist_rows(&before), 1);
        migrate(&mut conn, &steps, Some(&backups)).expect("nothing due");
        assert_eq!(copies(), 1, "no copy when nothing is due");
    }

    fn scratch_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("manplay-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("dir");
        dir
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(dir)
            .expect("dir")
            .map(|e| e.expect("entry").file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    /// Copies written in this order, each one later than the one before.
    #[test]
    fn the_copy_just_made_is_never_the_one_pruned() {
        // (stamps of the copies made, in order, then how many are kept, then the stamp that must
        // still be there)
        let cases: [(&[i64], usize, i64); 4] = [
            (&[100, 101, 102, 103, 104, 105], 3, 105),
            (&[100, 101, 102, 103, 104, 5], 3, 5),
            (&[100, 101, 102, 103, 104, 0], 3, 0),
            (&[100, 101, 102, 103, 104, 2_000_000_000], 3, 2_000_000_000),
        ];
        for (stamps, keep, last) in cases {
            let dir = scratch_dir("backup-order");
            let conn = open(Path::new(":memory:")).expect("db");
            for stamp in stamps {
                backup(&conn, &dir, *stamp, keep).expect("backup");
            }
            let wanted = format!("library-{last:012}-000.db");
            let kept = names(&dir);
            assert!(kept.contains(&wanted), "{last}: {kept:?}");
            // A clock that may be wrong prunes nothing, so the copy made then is one extra.
            assert!(kept.len() <= keep + 1, "{last}: {kept:?}");
        }
    }

    #[test]
    fn safety_copies_outlive_a_run_of_ordinary_ones() {
        let dir = scratch_dir("safety-copies");
        let conn = open(Path::new(":memory:")).expect("db");
        safety_backup(&conn, &dir, 100).expect("safety");
        for stamp in 101..120 {
            backup(&conn, &dir, stamp, 5).expect("backup");
        }
        let kept = names(&dir);
        assert_eq!(
            kept.iter().filter(|n| n.starts_with("safety-")).count(),
            1,
            "{kept:?}"
        );
        assert_eq!(
            kept.iter().filter(|n| n.starts_with("library-")).count(),
            5,
            "{kept:?}"
        );
    }

    #[test]
    fn safety_copies_are_pruned_only_when_old_and_beyond_the_newest_ten() {
        let dir = scratch_dir("safety-prune");
        let conn = open(Path::new(":memory:")).expect("db");
        for stamp in 1..=12 {
            safety_backup(&conn, &dir, stamp).expect("safety");
        }
        // All twelve are young, so all stay.
        assert_eq!(names(&dir).len(), 12);
        let long_ago =
            std::time::SystemTime::now() - std::time::Duration::from_secs(40 * 24 * 60 * 60);
        for name in names(&dir).into_iter().take(4) {
            std::fs::File::options()
                .write(true)
                .open(dir.join(name))
                .expect("open")
                .set_modified(long_ago)
                .expect("age");
        }
        safety_backup(&conn, &dir, 13).expect("safety");
        let kept = names(&dir);
        // Thirteen copies, four old: the old ones beyond the newest ten go.
        assert_eq!(kept.len(), 10, "{kept:?}");
        assert!(kept.contains(&format!("safety-{:012}-000.db", 13)));
    }

    #[test]
    fn a_library_older_than_the_first_layout_is_refused() {
        let mut conn = Connection::open_in_memory().expect("db");
        conn.execute_batch("CREATE TABLE tracks (id INTEGER PRIMARY KEY);")
            .expect("old");
        assert!(migrate(&mut conn, MIGRATIONS, None).is_err());
    }

    /// A database file of its own in the temp dir, holding `user_version` = `version` and nothing
    /// else.
    fn database_at_version(name: &str, version: i64) -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("manplay-schema-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("temp dir");
        let path = dir.join("library.db");
        Connection::open(&path)
            .and_then(|c| c.pragma_update(None, "user_version", version))
            .expect("seed db");
        path
    }

    #[test]
    fn a_database_of_this_layout_or_older_opens_and_is_brought_up_to_it() {
        let cases = [("new", 0), ("current", SCHEMA_VERSION.0)];
        for (name, version) in cases {
            let path = database_at_version(name, version);
            let conn = open(&path).expect(name);
            assert_eq!(
                schema_version(&conn).expect("version"),
                SCHEMA_VERSION,
                "{name}"
            );
        }
    }

    #[test]
    fn a_database_of_a_newer_layout_is_refused_and_left_untouched() {
        let cases = [
            ("one-newer", SCHEMA_VERSION.0 + 1),
            ("much-newer", SCHEMA_VERSION.0 + 100),
        ];
        for (name, version) in cases {
            let path = database_at_version(name, version);
            let refused = match open(&path) {
                Err(Error::NewerLibrary(newer)) => Some(newer),
                _ => None,
            };
            assert_eq!(
                refused,
                Some(NewerLibrary {
                    found: SchemaVersion(version),
                    supported: SCHEMA_VERSION,
                }),
                "{name}"
            );
            let conn = Connection::open(&path).expect("reopen");
            let tables: i64 = conn
                .query_row("SELECT COUNT(*) FROM sqlite_master", [], |r| r.get(0))
                .expect("count");
            assert_eq!(tables, 0, "{name}: tables were created");
            assert_eq!(schema_version(&conn).expect("version").0, version, "{name}");
        }
    }

    /// A file whose audio is `audio` (its `audio_fp`).
    fn track(path: &str, audio: &str, tag_bpm: Option<f64>) -> NewTrack {
        track_with(path, &format!("file-of-{audio}"), audio, tag_bpm)
    }

    /// A file with whole-file fingerprint `fp` and `audio_fp` `audio`.
    fn track_with(path: &str, fp: &str, audio: &str, tag_bpm: Option<f64>) -> NewTrack {
        NewTrack {
            path: path.into(),
            artist: "A".into(),
            album: "B".into(),
            title: path.into(),
            size: 1,
            fingerprint: Some(fp.into()),
            audio_fp: Some(audio.into()),
            tag_bpm,
            tag_key: tag_bpm.map(|_| "Fm".to_owned()),
            ..NewTrack::default()
        }
    }

    fn signature(path: &str, version: &str) -> RemoteSignature {
        RemoteSignature {
            path: path.to_owned(),
            size: 10,
            version: version.to_owned(),
            signature: format!("sig-{path}-{version}"),
        }
    }

    /// A streamed song at `path` (in a folder of its own in the temp dir) whose file is there or
    /// not, as `(connection, path)`.
    fn streamed_song(name: &str, file_there: bool) -> (Connection, String) {
        let dir =
            std::env::temp_dir().join(format!("manplay-upsert-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("dir");
        let path = dir.join("song.mp3");
        if file_there {
            std::fs::write(&path, b"audio").expect("file");
        }
        let path = path.to_string_lossy().into_owned();
        let mut conn = open(Path::new(":memory:")).expect("db");
        upsert(&mut conn, &[track(&path, "fp-song", None)]).expect("upsert");
        conn.execute("UPDATE tracks SET file_state = 'streamed'", [])
            .expect("streamed");
        (conn, path)
    }

    fn state_of(conn: &Connection) -> FileState {
        conn.query_row("SELECT file_state FROM tracks", [], |r| r.get(0))
            .expect("state")
    }

    /// `(file is there, scan's audio, expected state, expected audio changes)`.
    #[test]
    fn a_scan_turns_a_streamed_song_into_a_kept_one_only_when_its_file_is_there() {
        let cases = [
            ("no-file", false, "fp-song", FileState::Streamed, 0),
            ("file", true, "fp-song", FileState::Here, 0),
            // Other audio at a streamed song's place leaves the song streamed.
            ("other-audio", true, "fp-other", FileState::Streamed, 0),
        ];
        for (name, file_there, audio, expected, changes) in cases {
            let (mut conn, path) = streamed_song(name, file_there);
            upsert(&mut conn, &[track(&path, audio, None)]).expect("scan");
            assert_eq!(state_of(&conn), expected, "{name}");
            let recorded: i64 = conn
                .query_row("SELECT COUNT(*) FROM audio_changes", [], |r| r.get(0))
                .expect("count");
            assert_eq!(recorded, changes, "{name}");
        }
    }

    #[test]
    fn a_file_of_other_audio_at_a_streamed_songs_place_does_not_take_the_row() {
        // (name, audio the scan read, the row keeps its audio and stays streamed)
        let cases = [
            ("same", "fp-song", false),
            ("other", "fp-other", true),
            ("empty", "", true),
        ];
        for (name, audio, untouched) in cases {
            let (mut conn, path) = streamed_song(&format!("memberships-{name}"), true);
            conn.execute_batch(
                "INSERT INTO playlists (id, name) VALUES (1, 'local');
                 INSERT INTO playlist_tracks (playlist_id, track_id, position) VALUES (1, 1, 0);",
            )
            .expect("playlist");
            upsert(&mut conn, &[track(&path, audio, None)]).expect("scan");
            let (state, kept_audio): (FileState, Option<String>) = conn
                .query_row("SELECT file_state, audio_fp FROM tracks", [], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })
                .expect("row");
            assert_eq!(state == FileState::Streamed, untouched, "{name}");
            assert_eq!(kept_audio.as_deref(), Some("fp-song"), "{name}");
            assert_eq!(playlist_rows(&conn), 1, "{name}");
        }
    }

    #[test]
    fn a_scan_remembers_only_rows_it_can_trust_again() {
        let mut conn = open(Path::new(":memory:")).expect("db");
        let read_at = |path: &str, mtime_ms: Option<i64>| NewTrack {
            mtime_ms,
            ..track(path, path, None)
        };
        let never_fingerprinted = NewTrack {
            audio_fp: None,
            ..read_at("/m/unprinted.mp3", Some(4))
        };
        upsert(
            &mut conn,
            &[
                read_at("/m/kept.mp3", Some(1_700_000_000_123)),
                read_at("/m/untimed.mp3", None),
                read_at("/m/gone.mp3", Some(3)),
                never_fingerprinted,
            ],
        )
        .expect("upsert");
        let gone: i64 = conn
            .query_row(
                "SELECT id FROM tracks WHERE path = '/m/gone.mp3'",
                [],
                |r| r.get(0),
            )
            .expect("id");
        mark_missing(&mut conn, &[gone], 10).expect("missing");

        let known = scanned_tracks(&conn).expect("known");
        assert_eq!(known.keys().collect::<Vec<_>>(), ["/m/kept.mp3"]);
        let kept = &known["/m/kept.mp3"];
        assert_eq!(kept.mtime_ms, Some(1_700_000_000_123));
        assert_eq!(kept.size, 1);
        assert_eq!(kept.audio_fp.as_deref(), Some("/m/kept.mp3"));

        // Reading the file again replaces the time kept for it.
        upsert(&mut conn, &[read_at("/m/kept.mp3", Some(5))]).expect("again");
        let known = scanned_tracks(&conn).expect("known");
        assert_eq!(known["/m/kept.mp3"].mtime_ms, Some(5));
    }

    /// The rows a second scan writes, by what became of the song between the two.
    #[test]
    fn a_scan_writes_only_the_rows_it_changes() {
        let (setup, song_path) = streamed_song("rewrites", true);
        drop(setup);
        let scanned = NewTrack {
            size: 5,
            mtime_ms: Some(1_700_000_000_000),
            duration_ms: Some(1_000),
            fields: Some(r#"{"genre":"House"}"#.to_owned()),
            ..track(&song_path, "fp-song", Some(120.5))
        };
        let louder = NewTrack {
            title: "Louder".to_owned(),
            mtime_ms: Some(1_700_000_000_001),
            ..scanned.clone()
        };
        let touched = NewTrack {
            mtime_ms: Some(1_700_000_000_001),
            ..scanned.clone()
        };
        let unprinted = NewTrack {
            audio_fp: None,
            ..scanned.clone()
        };
        let cases = [
            ("unchanged", "", &scanned, 0),
            ("a changed tag", "", &louder, 1),
            ("only its time changed", "", &touched, 1),
            (
                "it was missing",
                "UPDATE tracks SET missing_since = 5",
                &scanned,
                1,
            ),
            (
                "it was streamed",
                "UPDATE tracks SET file_state = 'streamed'",
                &scanned,
                1,
            ),
            (
                "the row was edited while the scan ran",
                "UPDATE tracks SET title = 'Older'",
                &scanned,
                1,
            ),
            (
                "its audio was never read",
                "UPDATE tracks SET audio_fp = NULL",
                &unprinted,
                1,
            ),
        ];
        for (name, between, second, writes) in cases {
            let mut conn = open(Path::new(":memory:")).expect("db");
            upsert(&mut conn, std::slice::from_ref(&scanned)).expect("first scan");
            conn.execute_batch(between).expect(name);
            let before = conn.total_changes();
            upsert(&mut conn, std::slice::from_ref(second)).expect("second scan");
            assert_eq!(conn.total_changes() - before, writes, "{name}");
            let row: (String, Option<i64>, Option<i64>, FileState) = conn
                .query_row(
                    "SELECT title, mtime_ms, missing_since, file_state FROM tracks",
                    [],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .expect("row");
            assert_eq!(
                row,
                (second.title.clone(), second.mtime_ms, None, FileState::Here),
                "{name}"
            );
        }
    }

    #[test]
    fn tag_values_that_are_the_same_are_not_written_again() {
        let values = |of: &[(&'static str, &str, i64)]| {
            of.iter()
                .map(|(field, value, n)| ((*field, (*value).to_owned()), *n))
                .collect::<HashMap<_, _>>()
        };
        let first = values(&[("genre", "House", 2), ("label", "Low Tide", 1)]);
        let cases = [
            ("the same", first.clone(), false),
            (
                "another count",
                values(&[("genre", "House", 3), ("label", "Low Tide", 1)]),
                true,
            ),
            ("one gone", values(&[("genre", "House", 2)]), true),
            (
                "one more",
                values(&[
                    ("genre", "House", 2),
                    ("genre", "Techno", 1),
                    ("label", "Low Tide", 1),
                ]),
                true,
            ),
            ("none left", HashMap::new(), true),
        ];
        for (name, next, written) in cases {
            let mut conn = open(Path::new(":memory:")).expect("db");
            replace_tag_values(&mut conn, &first).expect("first");
            let before = conn.total_changes();
            replace_tag_values(&mut conn, &next).expect("next");
            assert_eq!(conn.total_changes() != before, written, "{name}");
            assert!(tag_values_are(&conn, &next).expect("read"), "{name}");
        }
    }

    #[test]
    fn remote_prints_replace_the_ones_of_the_same_path() {
        let mut conn = open(Path::new(":memory:")).expect("db");
        let target = add_target(
            &conn,
            &NewTarget {
                tailnet: "t".to_owned(),
                machine: "one".to_owned(),
                path: vec!["share".to_owned()],
            },
        )
        .expect("target");
        let print = |path: &str, size: u64, fp: &str| (path.to_owned(), size, fp.to_owned());
        store_remote_prints(
            &mut conn,
            target,
            &[print("a", 1, "fp1"), print("b", 2, "fp2")],
        )
        .expect("store");
        store_remote_prints(&mut conn, target, &[print("a", 3, "fp3")]).expect("again");
        let kept = remote_prints(&conn, target).expect("read");
        assert_eq!(
            kept.get(&("a".to_owned(), 3)).map(String::as_str),
            Some("fp3")
        );
        assert_eq!(
            kept.get(&("b".to_owned(), 2)).map(String::as_str),
            Some("fp2")
        );
        assert_eq!(kept.len(), 2);
    }

    #[test]
    fn remote_signatures_are_replaced_per_destination_and_go_with_it() {
        let mut conn = open(Path::new(":memory:")).expect("db");
        let target = |machine: &str| NewTarget {
            tailnet: "t".to_owned(),
            machine: machine.to_owned(),
            path: vec!["share".to_owned()],
        };
        let one = add_target(&conn, &target("one")).expect("target");
        let two = add_target(&conn, &target("two")).expect("target");
        replace_remote_signatures(&mut conn, one, &[signature("a", "1"), signature("b", "1")])
            .expect("store");
        replace_remote_signatures(&mut conn, two, &[signature("a", "9")]).expect("store");
        replace_remote_signatures(&mut conn, one, &[signature("a", "2")]).expect("replace");

        let kept = remote_signatures(&conn, one).expect("read");
        assert_eq!(kept.len(), 1);
        assert_eq!(kept.get("a"), Some(&signature("a", "2")));
        assert_eq!(
            remote_signatures(&conn, two).expect("read").get("a"),
            Some(&signature("a", "9"))
        );

        remove_target(&conn, one).expect("remove");
        assert!(remote_signatures(&conn, one).expect("read").is_empty());
    }

    #[test]
    fn analyzed_flag_tracks_the_current_analysis_version() {
        assert!(TRACK_COLS.contains(&format!(">= {}", crate::analysis::VERSION)));
    }

    /// A cue on pad A, and the start cue.
    fn pad_a_and_start() -> Vec<crate::libsync::cues::CueEdit> {
        serde_json::from_value(serde_json::json!([
            {"kind": "pad", "pad": 0,
             "cue": {"start": 32.5, "name": " Drop ", "color": "#28e214"}},
            {"kind": "memory", "cues": [{"start": 1.0, "name": "", "color": "", "main": true}]},
        ]))
        .expect("edits")
    }

    #[test]
    fn cues_are_kept_by_audio_and_follow_a_tag_edit() {
        use crate::libsync::cues;
        let mut conn = open(Path::new(":memory:")).expect("db");
        upsert(&mut conn, &[track("/a.mp3", "x", None)]).expect("upsert");
        assert_eq!(cues_of(&conn, "x").expect("none"), None, "never set");
        cues::edit(&mut conn, "x", &pad_a_and_start()).expect("set");
        let kept = cues_of(&conn, "x").expect("cues").expect("set");
        assert_eq!(kept[0].name, "Drop", "hot cues first, names trimmed");
        assert!(kept[1].main && kept[1].slot.is_none());

        // A tag write changes the fingerprint but not the audio; the cues stay.
        upsert(&mut conn, &[track_with("/a.mp3", "f2", "x", None)]).expect("upsert");
        assert_eq!(cues_of(&conn, "x").expect("cues").map(|c| c.len()), Some(2));

        let clear = serde_json::from_value::<Vec<cues::CueEdit>>(serde_json::json!([
            {"kind": "pad", "pad": 0, "cue": null},
            {"kind": "memory", "cues": []},
        ]))
        .expect("edits");
        cues::edit(&mut conn, "x", &clear).expect("clear");
        assert_eq!(
            cues_of(&conn, "x").expect("cues"),
            Some(Vec::new()),
            "cleared, not unset"
        );
    }

    /// A database of the first layout brought to `layout` by the migrations up to it.
    fn database_of_layout(layout: SchemaVersion) -> Connection {
        let mut conn = Connection::open_in_memory().expect("db");
        conn.execute_batch(include_str!("schema_v2.sql"))
            .expect("first layout");
        conn.pragma_update(None, "user_version", FIRST_LAYOUT.0)
            .expect("version");
        let steps: Vec<Migration> = MIGRATIONS
            .iter()
            .filter(|step| step.to <= layout)
            .map(|step| Migration {
                to: step.to,
                run: step.run,
            })
            .collect();
        migrate(&mut conn, &steps, None).expect("layout");
        assert_eq!(schema_version(&conn).expect("version"), layout);
        conn
    }

    /// Where a library of an older layout kept its shared library.
    #[derive(Debug, Clone, Copy)]
    enum SharedIn {
        Nowhere,
        Folder,
        /// A destination marked with the `libsync` column of layouts before 8.
        Destination,
    }

    /// A library of layout 6 with cues on `x` and, left behind by a re-encode, cues on `y` that
    /// nothing marks as set.
    fn cues_of_layout_6(shared: SharedIn) -> Connection {
        let mut conn = database_of_layout(SchemaVersion(6));
        conn.execute_batch(
            "INSERT INTO analysis (audio_fp, version, analyzed_at, cues_edited)
                 VALUES ('x', 1, 1, 1), ('cleared', 1, 1, 1), ('never', 1, 1, 0);
             INSERT INTO cues (audio_fp, slot, start, name) VALUES ('x', 2, 12.25, 'It''s \"on\"');
             INSERT INTO cues (audio_fp, slot, start, main) VALUES ('y', NULL, 3.5, 1);",
        )
        .expect("cues");
        match shared {
            SharedIn::Nowhere => {}
            SharedIn::Folder => set_setting(
                &conn,
                crate::libsync::membership::SETTING_IN_FOLDER,
                Some("1"),
            )
            .expect("shared"),
            SharedIn::Destination => {
                conn.execute(
                    "INSERT INTO sync_targets (tailnet, machine, path, libsync)
                     VALUES ('t', 'm', '[]', 1)",
                    [],
                )
                .expect("shared");
            }
        }
        migrate(&mut conn, MIGRATIONS, None).expect("newest layout");
        conn
    }

    #[test]
    fn cues_a_re_encode_hid_are_back_after_the_update() {
        let conn = cues_of_layout_6(SharedIn::Nowhere);
        let back = cues_of(&conn, "y").expect("cues").expect("set");
        assert_eq!((back.len(), back[0].start), (1, 3.5));
        assert_eq!(cues_of(&conn, "never").expect("cues"), None);
        let waiting: i64 = conn
            .query_row("SELECT COUNT(*) FROM cues_unshared", [], |r| r.get(0))
            .expect("count");
        assert_eq!(waiting, 0, "nothing is shared here");
    }

    #[test]
    fn cues_of_a_shared_library_wait_to_be_shared_after_the_update() {
        for shared in [SharedIn::Folder, SharedIn::Destination] {
            cues_of_a_shared_library_wait(shared);
        }
    }

    fn cues_of_a_shared_library_wait(shared: SharedIn) {
        let conn = cues_of_layout_6(shared);
        let waiting: Vec<(String, String)> = conn
            .prepare("SELECT audio_fp, cues FROM cues_unshared WHERE offered = 0 ORDER BY audio_fp")
            .expect("prepare")
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .expect("query")
            .collect::<Result<_, _>>()
            .expect("rows");
        let songs: Vec<&str> = waiting.iter().map(|(fp, _)| fp.as_str()).collect();
        assert_eq!(songs, ["cleared", "x", "y"], "{shared:?}");
        for (fp, raw) in &waiting {
            let copy: Vec<Cue> = serde_json::from_str(raw).expect("cues as JSON");
            assert_eq!(
                Some(copy),
                cues_of(&conn, fp).expect("cues"),
                "{shared:?} {fp}"
            );
        }
    }

    /// How many rows each table holds.
    fn row_counts(conn: &Connection) -> Vec<(String, i64)> {
        let tables: Vec<String> = conn
            .prepare(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
                 ORDER BY name",
            )
            .expect("tables")
            .query_map([], |r| r.get(0))
            .expect("rows")
            .collect::<Result<_, _>>()
            .expect("read");
        tables
            .into_iter()
            .map(|table| {
                let count = conn
                    .query_row(&format!("SELECT COUNT(*) FROM \"{table}\""), [], |r| {
                        r.get(0)
                    })
                    .expect("count");
                (table, count)
            })
            .collect()
    }

    fn roles(conn: &Connection) -> Vec<(i64, Option<TargetRole>)> {
        conn.prepare("SELECT id, role FROM sync_targets ORDER BY id")
            .expect("prepare")
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .expect("query")
            .collect::<Result<_, _>>()
            .expect("rows")
    }

    /// Layout 8 gives every destination a role and keeps every row that points at one: a
    /// destination that lost its synced files would upload everything again.
    #[test]
    fn destinations_get_roles_and_keep_what_points_at_them() {
        let mut conn = database_of_layout(SchemaVersion(7));
        // Two destinations marked as the library's: only an old bug could leave that, and the
        // lowest id is the one `membership::home` used.
        conn.execute_batch(
            "INSERT INTO tracks (id, path, artist, album, title, size) VALUES (1, '/a.mp3', 'a', 'b', 't', 1);
             INSERT INTO sync_targets (id, tailnet, machine, path, libsync) VALUES
                 (1, 't', 'files', '[]', 0),
                 (2, 't', 'library', '[]', 1),
                 (3, 't', 'also-marked', '[]', 1),
                 (4, 'r2:account', 'bucket', '[]', 0);
             INSERT INTO synced_files (target_id, track_id, size, synced_at) VALUES
                 (1, 1, 1, 0), (2, 1, 1, 0), (3, 1, 1, 0), (4, 1, 1, 0);
             INSERT INTO sync_runs (id, target_id, started_at, finished_at, uploaded, skipped, failed)
                 VALUES (1, 2, 0, 0, 1, 0, 0);
             INSERT INTO sync_run_files (run_id, n, kind, path) VALUES (1, 0, 'upload', 'a.mp3');
             INSERT INTO remote_signatures (target_id, path, size, version, signature)
                 VALUES (2, 'a.mp3', 1, 'v', 's');
             INSERT INTO stale_remote (target_id, track_id, rel) VALUES (3, 1, 'old.mp3');
             INSERT INTO jellyfin_servers
                 (target_id, url, server_name, user_id, user_name, library_id, library_name)
                 VALUES (1, 'http://jf', 'jf', 'u', 'u', 'l', 'l');
             INSERT INTO jellyfin_playlists (target_id, key, playlist_id) VALUES (1, 'k', 'p');
             INSERT INTO sync_ignored (target_id, rel, scope, added_at) VALUES (4, '[\"x\"]', 'file', 0);",
        )
        .expect("rows");
        let before = row_counts(&conn);

        migrate(&mut conn, MIGRATIONS, None).expect("newest layout");

        let after: Vec<(String, i64)> = row_counts(&conn)
            .into_iter()
            .filter(|(table, _)| before.iter().any(|(t, _)| t == table))
            .collect();
        assert_eq!(after, before);
        assert_eq!(
            roles(&conn),
            [
                (1, Some(TargetRole::Backup)),
                (2, Some(TargetRole::RemoteLibrary)),
                (3, Some(TargetRole::Backup)),
                (4, Some(TargetRole::Backup)),
            ],
            "Files only destinations stay chosen Backups through layout 9"
        );
        assert_eq!(
            crate::libsync::membership::home(&conn).expect("home"),
            Some(crate::libsync::membership::Home::Target(2))
        );
        // The rows still point at the rebuilt table: removing a destination takes its rows along.
        conn.execute("DELETE FROM sync_targets WHERE id = 2", [])
            .expect("remove");
        let left = |table: &str| -> i64 {
            conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
                .expect("count")
        };
        assert_eq!(
            (
                left("synced_files"),
                left("sync_runs"),
                left("sync_run_files"),
                left("remote_signatures")
            ),
            (3, 0, 0, 0)
        );
    }

    /// Brings a copy of a real library to this layout with the real [`open`] and compares the rows
    /// of every table before and after: `MANPLAY_MIGRATE_DB=<a copy of library.db> cargo test
    /// a_real_library_keeps -- --ignored --nocapture`. It writes to the copy. Prints counts and
    /// ids only, nothing from the songs or the destinations.
    #[test]
    #[ignore = "needs a copy of a library"]
    fn a_real_library_keeps_its_rows_through_the_migrations() {
        let Ok(path) = std::env::var("MANPLAY_MIGRATE_DB") else {
            return;
        };
        let path = Path::new(&path);
        let per_destination = |conn: &Connection| -> Vec<(i64, i64)> {
            conn.prepare(
                "SELECT st.id, (SELECT COUNT(*) FROM synced_files sf WHERE sf.target_id = st.id)
                 FROM sync_targets st ORDER BY st.id",
            )
            .expect("prepare")
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .expect("query")
            .collect::<Result<_, _>>()
            .expect("rows")
        };
        let (from, before, marked, synced_before) = {
            let conn = Connection::open(path).expect("copy");
            let marked: Vec<(i64, bool)> = conn
                .prepare("SELECT id, libsync FROM sync_targets ORDER BY id")
                .expect("prepare")
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
                .expect("query")
                .collect::<Result<_, _>>()
                .expect("rows");
            (
                schema_version(&conn).expect("version"),
                row_counts(&conn),
                marked,
                per_destination(&conn),
            )
        };
        let conn = open(path).expect("open");
        let after = row_counts(&conn);
        println!(
            "layout {from} -> {}",
            schema_version(&conn).expect("version")
        );
        for (table, count) in &after {
            let was = before.iter().find(|(t, _)| t == table).map(|(_, n)| *n);
            println!("{table:<28} {was:>8?} -> {count}");
        }
        println!("destinations before (id, libsync): {marked:?}");
        println!("destinations after (id, role): {:?}", roles(&conn));
        println!(
            "synced files per destination: {synced_before:?} -> {:?}",
            per_destination(&conn)
        );
        assert_eq!(per_destination(&conn), synced_before);
        for (table, was) in &before {
            let now = after.iter().find(|(t, _)| t == table).map(|(_, n)| *n);
            assert!(now >= Some(*was), "{table} lost rows");
        }
    }

    /// The table refuses what no build may write: a second Remote Library, a role it does not
    /// know, and no role at all.
    #[test]
    fn sync_targets_refuse_a_second_remote_library_and_unknown_roles() {
        let conn = open(Path::new(":memory:")).expect("db");
        conn.execute(
            "INSERT INTO sync_targets (tailnet, machine, path, role)
             VALUES ('t', 'library', '[]', 'remoteLibrary')",
            [],
        )
        .expect("the first Remote Library");
        let refused = [
            (
                "a second Remote Library",
                "INSERT INTO sync_targets (tailnet, machine, path, role)
                 VALUES ('t', 'other', '[]', 'remoteLibrary')",
            ),
            (
                "an unknown role",
                "INSERT INTO sync_targets (tailnet, machine, path, role)
                 VALUES ('t', 'other', '[]', 'files')",
            ),
            (
                "the old flag",
                "INSERT INTO sync_targets (tailnet, machine, path, role)
                 VALUES ('t', 'other', '[]', '1')",
            ),
        ];
        for (case, sql) in refused {
            assert!(conn.execute(sql, []).is_err(), "{case}");
        }
        conn.execute(
            "INSERT INTO sync_targets (tailnet, machine, path) VALUES ('t', 'unchosen', '[]')",
            [],
        )
        .expect("a destination whose role is not chosen yet");
        assert_eq!(
            roles(&conn),
            [(1, Some(TargetRole::RemoteLibrary)), (2, None)]
        );
    }

    #[test]
    fn only_one_destination_is_made_the_remote_library() {
        let mut conn = open(Path::new(":memory:")).expect("db");
        let target = |machine: &str| NewTarget {
            tailnet: "t".to_owned(),
            machine: machine.to_owned(),
            path: Vec::new(),
        };
        let one = add_target(&conn, &target("one")).expect("one");
        let two = add_target(&conn, &target("two")).expect("two");
        assert_eq!(
            roles(&conn),
            [(one, None), (two, None)],
            "an added destination has no role until one is chosen"
        );
        set_target_role(&mut conn, one, TargetRole::RemoteLibrary).expect("join");
        assert!(set_target_role(&mut conn, two, TargetRole::RemoteLibrary).is_err());
        set_target_role(&mut conn, one, TargetRole::Backup).expect("leave");
        set_target_role(&mut conn, two, TargetRole::RemoteLibrary).expect("join the other");
        assert_eq!(
            roles(&conn),
            [
                (one, Some(TargetRole::Backup)),
                (two, Some(TargetRole::RemoteLibrary))
            ]
        );
        assert!(
            set_target_role(&mut conn, 99, TargetRole::Backup).is_err(),
            "gone"
        );
    }

    /// Only a destination without a role becomes a Backup by choice: the Remote Library becomes
    /// something else only by leaving its library, which leaves it without a role.
    #[test]
    fn a_backup_is_chosen_only_for_a_destination_without_a_role() {
        let mut conn = open(Path::new(":memory:")).expect("db");
        let target = |machine: &str| NewTarget {
            tailnet: "t".to_owned(),
            machine: machine.to_owned(),
            path: Vec::new(),
        };
        let fresh = add_target(&conn, &target("fresh")).expect("fresh");
        let library = add_target(&conn, &target("library")).expect("library");
        set_target_role(&mut conn, library, TargetRole::RemoteLibrary).expect("join");
        choose_backup(&conn, fresh).expect("chosen");
        choose_backup(&conn, fresh).expect("chosen again changes nothing");
        assert!(
            choose_backup(&conn, library).is_err(),
            "the Remote Library stays"
        );
        assert!(choose_backup(&conn, 99).is_err(), "gone");
        crate::libsync::membership::leave_local(
            &conn,
            crate::libsync::membership::LeaveChoice::KeepCopy,
        )
        .expect("leave");
        assert_eq!(
            roles(&conn),
            [(fresh, Some(TargetRole::Backup)), (library, None)],
            "leaving leaves the library's destination without a role, and Backups as they were"
        );
    }

    #[test]
    fn services_are_read_from_the_tailnet_column() {
        let tailscale = |tailnet: &str, machine: &str| TargetService::Tailscale {
            tailnet: tailnet.to_owned(),
            machine: machine.to_owned(),
        };
        let r2 = |account: &str, bucket: &str| TargetService::R2 {
            account: account.to_owned(),
            bucket: bucket.to_owned(),
        };
        let cases = [
            (
                "tail1234.ts.net",
                "studio-nas",
                tailscale("tail1234.ts.net", "studio-nas"),
            ),
            (
                "r2:4f1c9a",
                "manplay-backup",
                r2("4f1c9a", "manplay-backup"),
            ),
            ("r2:", "bucket", r2("", "bucket")),
            ("R2:4f1c9a", "nas", tailscale("R2:4f1c9a", "nas")),
            ("tail.r2:x", "nas", tailscale("tail.r2:x", "nas")),
            ("", "nas", tailscale("", "nas")),
        ];
        for (tailnet, machine, want) in cases {
            let service = TargetService::parse(tailnet, machine);
            assert_eq!(service, want, "{tailnet}");
            assert_eq!(
                service.columns(),
                (tailnet.to_owned(), machine.to_owned()),
                "{tailnet} is stored as it was read"
            );
        }
    }

    /// What the window reads (`targetSchema` in `api.ts`).
    #[test]
    fn roles_and_services_reach_the_window_as_api_ts_reads_them() {
        let cases = [
            (
                serde_json::to_value(TargetService::parse("tail1234.ts.net", "nas")),
                serde_json::json!({"kind": "tailscale", "tailnet": "tail1234.ts.net", "machine": "nas"}),
            ),
            (
                serde_json::to_value(TargetService::parse("r2:acc", "bucket")),
                serde_json::json!({"kind": "r2", "account": "acc", "bucket": "bucket"}),
            ),
            (
                serde_json::to_value(TargetRole::RemoteLibrary),
                serde_json::json!("remoteLibrary"),
            ),
            (
                serde_json::to_value(TargetRole::Backup),
                serde_json::json!("backup"),
            ),
        ];
        for (got, want) in cases {
            assert_eq!(got.expect("json"), want);
        }
    }

    fn kept(bpm: Option<f64>) -> crate::anlz::Stored {
        crate::anlz::Stored {
            grid_bpm: bpm,
            first_beat: 0.1,
            bar_offset: 0,
            duration: 2.0,
            detail: vec![0x5f; 300],
        }
    }

    #[test]
    fn audio_analysed_without_a_waveform_is_analysed_again() {
        let mut conn = open(Path::new(":memory:")).expect("db");
        upsert(&mut conn, &[track("/a.mp3", "x", None)]).expect("upsert");
        // A result that has BPM and key but no waveform.
        conn.execute(
            "INSERT INTO analysis (audio_fp, bpm, version, analyzed_at) VALUES ('x', 120, ?1, 1)",
            params![crate::analysis::VERSION],
        )
        .expect("row");
        assert!(!list(&conn).expect("list")[0].analyzed);
        assert_eq!(analysis_jobs(&conn, None, false).expect("jobs").len(), 1);
        crate::anlz::save(&conn, "x", &kept(Some(120.0))).expect("save");
        assert!(list(&conn).expect("list")[0].analyzed);
        assert!(analysis_jobs(&conn, None, false).expect("jobs").is_empty());
    }

    #[test]
    fn analysis_survives_a_retag() {
        let mut conn = open(Path::new(":memory:")).expect("db");
        upsert(&mut conn, &[track_with("/a.mp3", "f1", "x", None)]).expect("upsert");
        let found = Ok((
            Analysis {
                bpm: Some(124.0),
                key: None,
            },
            kept(Some(124.0)),
        ));
        store_analysis(&conn, "x", &found, 1, false).expect("store");
        assert!(list(&conn).expect("list")[0].analyzed);
        // A retag: new whole-file fingerprint, same audio.
        upsert(&mut conn, &[track_with("/a.mp3", "f2", "x", None)]).expect("retag");
        assert_eq!(
            crate::anlz::load(&conn, "x").expect("kept").grid_bpm,
            Some(124.0)
        );
        assert!(list(&conn).expect("list")[0].analyzed, "still joins");
        assert!(analysis_jobs(&conn, None, false).expect("jobs").is_empty());
    }

    #[test]
    fn duplicates_are_present_tracks_with_the_same_audio() {
        let mut conn = open(Path::new(":memory:")).expect("db");
        upsert(
            &mut conn,
            &[
                track("/a.mp3", "x", None),
                track_with("/a copy.mp3", "other", "x", None),
                track("/b.mp3", "y", None),
                track_with("/gone.mp3", "g", "y", None),
                track_with("/c.mp3", "c1", "", None),
                track_with("/d.mp3", "d1", "", None),
            ],
        )
        .expect("upsert");
        mark_missing(&mut conn, &[4], 1).expect("missing");
        let groups = duplicate_groups(&conn).expect("groups");
        assert_eq!(
            groups.len(),
            1,
            "a missing copy and unreadable audio do not count"
        );
        assert_eq!(groups[0].key, "x");
        assert_eq!(groups[0].kind, DuplicateKind::SameAudio);
        let paths: Vec<&str> = groups[0].tracks.iter().map(|t| t.path.as_str()).collect();
        assert_eq!(paths, ["/a copy.mp3", "/a.mp3"]);
    }

    /// Songs converted from one source file more than once are one song, whatever their audio.
    #[test]
    fn duplicates_include_songs_converted_from_the_same_source() {
        struct Case {
            name: &'static str,
            /// `(path, audio_fp, converted from)`.
            songs: &'static [(&'static str, &'static str, Option<&'static str>)],
            missing: &'static [i64],
            groups: &'static [(DuplicateKind, &'static [&'static str])],
        }
        let cases = [
            Case {
                name: "converted twice, each encode its own audio",
                songs: &[
                    ("/a.mp3", "a1", Some("/src/a.m4a")),
                    ("/a (2).mp3", "a2", Some("/src/a.m4a")),
                ],
                missing: &[],
                groups: &[(DuplicateKind::SameSource, &["/a (2).mp3", "/a.mp3"])],
            },
            Case {
                name: "converted twice to the same audio",
                songs: &[
                    ("/a.mp3", "a1", Some("/src/a.m4a")),
                    ("/a (2).mp3", "a1", Some("/src/a.m4a")),
                ],
                missing: &[],
                groups: &[(DuplicateKind::SameAudio, &["/a (2).mp3", "/a.mp3"])],
            },
            Case {
                name: "a copy of one encode joins the group",
                songs: &[
                    ("/a.mp3", "a1", Some("/src/a.m4a")),
                    ("/a (2).mp3", "a2", Some("/src/a.m4a")),
                    ("/x/a.mp3", "a1", None),
                ],
                missing: &[],
                groups: &[(
                    DuplicateKind::SameSource,
                    &["/a (2).mp3", "/a.mp3", "/x/a.mp3"],
                )],
            },
            Case {
                name: "the other encode is missing",
                songs: &[
                    ("/a.mp3", "a1", Some("/src/a.m4a")),
                    ("/a (2).mp3", "a2", Some("/src/a.m4a")),
                ],
                missing: &[2],
                groups: &[],
            },
            Case {
                name: "different sources",
                songs: &[
                    ("/a.mp3", "a1", Some("/src/a.m4a")),
                    ("/b.mp3", "b1", Some("/src/b.m4a")),
                ],
                missing: &[],
                groups: &[],
            },
        ];
        for case in cases {
            let mut conn = open(Path::new(":memory:")).expect("db");
            let tracks: Vec<NewTrack> = case
                .songs
                .iter()
                .map(|(path, audio, _)| track(path, audio, None))
                .collect();
            upsert(&mut conn, &tracks).expect("upsert");
            for (n, (path, _, source)) in case.songs.iter().enumerate() {
                if let Some(source) = source {
                    let song = crate::import::ConvertedSong {
                        source: (*source).into(),
                        size: u64::try_from(n).expect("small"),
                        dest: (*path).into(),
                        source_audio_fp: None,
                    };
                    record_converted(&conn, &song, 1).expect("record");
                }
            }
            mark_missing(&mut conn, case.missing, 1).expect("missing");
            let found: Vec<(DuplicateKind, Vec<String>)> = duplicate_groups(&conn)
                .expect("groups")
                .into_iter()
                .map(|g| (g.kind, g.tracks.into_iter().map(|t| t.path).collect()))
                .collect();
            let expected: Vec<(DuplicateKind, Vec<String>)> = case
                .groups
                .iter()
                .map(|(kind, paths)| (*kind, paths.iter().map(|p| (*p).to_owned()).collect()))
                .collect();
            assert_eq!(found, expected, "{}", case.name);
        }
    }

    #[test]
    fn playlists_list_one_entry_per_audio() {
        let mut conn = open(Path::new(":memory:")).expect("db");
        upsert(
            &mut conn,
            &[
                track("/a.mp3", "x", None),
                track_with("/a copy.mp3", "other", "x", None),
                track("/b.mp3", "y", None),
            ],
        )
        .expect("upsert");
        let pl = create_playlist(&conn, "P", None).expect("playlist");
        add_to_playlist(&mut conn, pl, &[2, 1, 3]).expect("add");
        let names: Vec<String> = playlist_tracks(&conn, pl)
            .expect("tracks")
            .into_iter()
            .map(|t| t.path)
            .collect();
        assert_eq!(names, ["/a copy.mp3", "/b.mp3"]);
        assert_eq!(list_playlists(&conn).expect("lists")[0].track_count, 2);
    }

    /// Playlist rows written as another device or an older build may have left them, with several
    /// copies of one audio: adding songs here never makes such a list.
    #[test]
    fn copies_already_in_a_playlist_are_listed_once_at_their_first_place() {
        // (name, the songs of the playlist in order as (audio, missing), the songs listed)
        type Case = (
            &'static str,
            &'static [(&'static str, bool)],
            &'static [i64],
        );
        let cases: [Case; 6] = [
            ("no copies", &[("a", false), ("b", false)], &[1, 2]),
            (
                "two copies",
                &[("a", false), ("b", false), ("a", false)],
                &[1, 2],
            ),
            (
                "three copies in a row",
                &[("a", false), ("a", false), ("a", false)],
                &[1],
            ),
            (
                "the first copy is missing",
                &[("a", true), ("b", false), ("a", false)],
                &[2, 3],
            ),
            (
                "no audio read is no copy",
                &[("", false), ("", false)],
                &[1, 2],
            ),
            ("every copy missing", &[("a", true), ("a", true)], &[]),
        ];
        for (name, songs, listed) in cases {
            let conn = open(Path::new(":memory:")).expect("db");
            // The other playlist holds the same songs the other way round: a copy only counts
            // within its own playlist.
            conn.execute_batch("INSERT INTO playlists (id, name) VALUES (1, 'P'), (2, 'Q')")
                .expect("playlists");
            for (id, (audio, missing)) in (1_i64..).zip(songs) {
                conn.execute(
                    "INSERT INTO tracks (id, path, artist, album, title, size, audio_fp, missing_since, added_at)
                     VALUES (?1, ?1, 'a', 'b', 'c', 1, ?2, ?3, 0)",
                    params![id, audio, missing.then_some(5)],
                )
                .expect("track");
                conn.execute(
                    "INSERT INTO playlist_tracks (playlist_id, track_id, position)
                     VALUES (1, ?1, ?1), (2, ?1, -?1)",
                    params![id],
                )
                .expect("member");
            }
            assert_eq!(songs_in(&conn, 1), listed, "{name}");
            let count = list_playlists(&conn).expect("lists")[0].track_count;
            assert_eq!(
                usize::try_from(count).expect("count"),
                listed.len(),
                "{name}"
            );
            let (_, exported) = export_data(&conn).expect("export");
            assert_eq!(exported[0].track_ids, listed, "{name}: exported");
        }
    }

    /// From the playlist's side, every song of a playlist is walked for each of its songs: 5 s
    /// for one of 5,000.
    #[test]
    fn copies_in_a_playlist_are_looked_up_by_their_audio() {
        let conn = open(Path::new(":memory:")).expect("db");
        let plan = query_plan(
            &conn,
            &format!(
                "SELECT 1 FROM playlist_tracks pt JOIN tracks t ON t.id = pt.track_id
                 WHERE pt.playlist_id = 1 {ONE_PER_AUDIO}"
            ),
        );
        assert!(plan.contains("t2 USING INDEX tracks_audio_fp"), "{plan}");
        assert!(plan.contains("(playlist_id=? AND track_id=?)"), "{plan}");
    }

    /// A playlist of songs 1 to 5 in that order, each with its own audio, and song 6, another
    /// copy of song 2's.
    fn five_song_playlist() -> (Connection, i64) {
        let mut conn = open(Path::new(":memory:")).expect("db");
        upsert(
            &mut conn,
            &[
                track("/1.mp3", "a", None),
                track("/2.mp3", "b", None),
                track("/3.mp3", "c", None),
                track("/4.mp3", "d", None),
                track("/5.mp3", "e", None),
                track_with("/2 copy.mp3", "other", "b", None),
                track("/not in it.mp3", "g", None),
            ],
        )
        .expect("upsert");
        let list = create_playlist(&conn, "P", None).expect("playlist");
        add_to_playlist(&mut conn, list, &[1, 2, 3, 4, 5, 6]).expect("add");
        (conn, list)
    }

    fn songs_in(conn: &Connection, list: i64) -> Vec<i64> {
        playlist_tracks(conn, list)
            .expect("tracks")
            .into_iter()
            .map(|t| t.id)
            .collect()
    }

    #[test]
    fn songs_move_within_a_playlist() {
        struct Case {
            name: &'static str,
            songs: &'static [i64],
            after: Option<i64>,
            /// `None` when the move is refused.
            order: Option<[i64; 5]>,
        }
        let case = |name, songs, after, order| Case {
            name,
            songs,
            after,
            order,
        };
        let cases = [
            case("up", &[4], Some(1), Some([1, 4, 2, 3, 5])),
            case("down", &[1], Some(3), Some([2, 3, 1, 4, 5])),
            case("to the start", &[3], None, Some([3, 1, 2, 4, 5])),
            case("to the end", &[3], Some(5), Some([1, 2, 4, 5, 3])),
            case("several", &[5, 1, 3], Some(2), Some([2, 5, 1, 3, 4])),
            case("where it is", &[3], Some(2), Some([1, 2, 3, 4, 5])),
            case("nothing", &[], Some(2), Some([1, 2, 3, 4, 5])),
            case("both copies", &[2, 6], Some(4), Some([1, 3, 4, 2, 5])),
            case("after a copy", &[5], Some(6), Some([1, 2, 5, 3, 4])),
            case("one not in it", &[7, 4], None, Some([4, 1, 2, 3, 5])),
            case("only one not in it", &[7], None, Some([1, 2, 3, 4, 5])),
            case("after itself", &[2, 3], Some(3), None),
            case("after its own copy", &[2], Some(6), None),
            case("after one not in it", &[2], Some(7), None),
        ];
        for case in cases {
            let (mut conn, list) = five_song_playlist();
            let moved = move_in_playlist(&mut conn, list, case.songs, case.after);
            assert_eq!(moved.is_ok(), case.order.is_some(), "{}", case.name);
            assert_eq!(
                songs_in(&conn, list),
                case.order.unwrap_or([1, 2, 3, 4, 5]),
                "{}",
                case.name
            );
        }
    }

    #[test]
    fn either_copy_of_a_song_moves_the_other_along() {
        for copy in [2, 6] {
            let (mut conn, list) = five_song_playlist();
            move_in_playlist(&mut conn, list, &[copy], Some(4)).expect("move");
            // With its file gone, each copy in turn is the one shown in the song's place.
            for (gone, shown) in [("/2.mp3", 6), ("/2 copy.mp3", 2)] {
                conn.execute(
                    "UPDATE tracks SET missing_since = CASE WHEN path = ?1 THEN 1 END",
                    params![gone],
                )
                .expect("missing");
                assert_eq!(songs_in(&conn, list), [1, 3, 4, shown, 5], "moved {copy}");
            }
        }
    }

    #[test]
    fn songs_move_when_places_have_no_key_or_share_one() {
        for (name, before) in [
            ("no keys", "UPDATE playlist_tracks SET pos = NULL"),
            ("one key for all", "UPDATE playlist_tracks SET pos = 'V'"),
            (
                "some without a key",
                "UPDATE playlist_tracks SET pos = NULL WHERE track_id IN (1, 2, 3, 6)",
            ),
            (
                "a copy without a key",
                "UPDATE playlist_tracks SET pos = NULL WHERE track_id = 6",
            ),
            (
                "audio not read yet",
                "UPDATE tracks SET audio_fp = '' WHERE id IN (1, 3, 4)",
            ),
        ] {
            let (mut conn, list) = five_song_playlist();
            conn.execute(before, []).expect(name);
            move_in_playlist(&mut conn, list, &[4], Some(1)).expect(name);
            assert_eq!(songs_in(&conn, list), [1, 4, 2, 3, 5], "{name}");
            move_in_playlist(&mut conn, list, &[1], Some(5)).expect(name);
            assert_eq!(songs_in(&conn, list), [4, 2, 3, 5, 1], "{name}");
        }
    }

    #[test]
    fn playlists_holding_needs_every_song_and_counts_copies() {
        let mut conn = open(Path::new(":memory:")).expect("db");
        upsert(
            &mut conn,
            &[
                track("/a.mp3", "x", None),
                track_with("/a copy.mp3", "other", "x", None),
                track("/b.mp3", "y", None),
            ],
        )
        .expect("upsert");
        let both = create_playlist(&conn, "Both", None).expect("playlist");
        let only_a = create_playlist(&conn, "Only A", None).expect("playlist");
        add_to_playlist(&mut conn, both, &[1, 3]).expect("add");
        add_to_playlist(&mut conn, only_a, &[2]).expect("add");

        let cases: [(&[i64], Vec<i64>); 4] = [
            (&[1], vec![both, only_a]),
            (&[2], vec![both, only_a]),
            (&[1, 3], vec![both]),
            (&[], vec![]),
        ];
        for (songs, expected) in cases {
            assert_eq!(
                playlists_holding(&conn, songs).expect("holding"),
                expected,
                "{songs:?}"
            );
        }
    }

    #[test]
    fn hand_edits_survive_reanalysis_unless_replaced() {
        let mut conn = open(Path::new(":memory:")).expect("db");
        upsert(&mut conn, &[track("/a.mp3", "x", None)]).expect("upsert");
        // Typed before any analysis: kept in a row that still counts as not analysed.
        set_tempo_key(&conn, 1, Some(Some(126.0)), None).expect("edit");
        let jobs = analysis_jobs(&conn, None, false).expect("jobs");
        assert_eq!(jobs.len(), 1, "still analysed");
        let found = Ok((
            Analysis {
                bpm: Some(128.0),
                key: Some("Am".into()),
            },
            kept(Some(128.0)),
        ));
        store_analysis(&conn, "x", &found, 1, false).expect("store");
        let t = &list(&conn).expect("list")[0];
        assert_eq!((t.bpm, t.key.as_deref()), (Some(126.0), Some("Am")));
        assert_eq!(
            t.edited,
            Edited {
                bpm: true,
                key: false,
                grid: false
            }
        );

        let mut hand = kept(Some(126.0));
        hand.first_beat = 0.3;
        hand.detail = vec![1; 10];
        crate::anlz::save(&conn, "x", &hand).expect("grid");
        mark_grid_edited(&conn, 1).expect("grid");
        store_analysis(&conn, "x", &found, 2, false).expect("again");
        let now = crate::anlz::load(&conn, "x").expect("kept");
        assert_eq!(
            (now.grid_bpm, now.first_beat),
            (Some(126.0), 0.3),
            "hand grid stays"
        );
        assert_eq!(now.detail, kept(None).detail, "waveform is new");

        store_analysis(&conn, "x", &found, 2, true).expect("replace");
        let t = &list(&conn).expect("list")[0];
        assert_eq!(t.bpm, Some(128.0));
        assert_eq!(
            crate::anlz::load(&conn, "x").expect("kept").grid_bpm,
            Some(128.0)
        );
        assert_eq!(t.edited, Edited::default(), "replacing forgets the edits");
    }

    #[test]
    fn analysis_follows_content_and_falls_back_to_tags() {
        let mut conn = open(Path::new(":memory:")).expect("db");
        upsert(
            &mut conn,
            &[
                track("/a.mp3", "x", Some(120.0)),
                track("/copy-of-a.mp3", "x", None),
                track("/b.mp3", "y", Some(99.5)),
            ],
        )
        .expect("upsert");

        let jobs = analysis_jobs(&conn, None, false).expect("jobs");
        assert_eq!(jobs.len(), 2, "duplicates are analysed once");

        let found = Ok((
            Analysis {
                bpm: Some(128.0),
                key: Some("Am".into()),
            },
            kept(Some(128.0)),
        ));
        store_analysis(&conn, "x", &found, 1, false).expect("store");
        store_analysis(&conn, "y", &Err("bad file".into()), 1, false).expect("store");

        assert!(analysis_jobs(&conn, None, false).expect("jobs").is_empty());
        let by_id = analysis_jobs(&conn, Some(&[1]), true).expect("forced");
        assert_eq!(by_id.len(), 1);
        assert_eq!(by_id[0].path, "/a.mp3");

        let tracks = list(&conn).expect("list");
        let get = |p: &str| tracks.iter().find(|t| t.path == p).expect("track");
        assert_eq!(get("/a.mp3").bpm, Some(128.0), "detection beats the tag");
        assert_eq!(get("/copy-of-a.mp3").key.as_deref(), Some("Am"));
        assert!(get("/copy-of-a.mp3").analyzed);
        assert_eq!(
            get("/b.mp3").bpm,
            Some(99.5),
            "failed detection keeps the tag"
        );
        assert_eq!(get("/b.mp3").key.as_deref(), Some("Fm"));

        assert_eq!(analysis_results(&conn, None).expect("results").len(), 2);
        assert_eq!(
            analysis_failures(&conn).expect("failures")[0].path,
            "/b.mp3"
        );

        // Tags written into /a.mp3 changed its size and so its fingerprint, not its audio.
        upsert(&mut conn, &[track_with("/a.mp3", "x2", "x", Some(128.0))]).expect("rescan");
        let tracks = list(&conn).expect("list");
        let a = tracks.iter().find(|t| t.path == "/a.mp3").expect("a");
        assert!(a.analyzed, "analysis stays with the audio");
        assert_eq!(a.key.as_deref(), Some("Am"));
    }

    #[test]
    fn sent_playlists_keep_who_they_were_made_for() {
        use crate::jellyfin::{PlaylistId, Visibility, push::PlaylistKey};
        let conn = open(Path::new(":memory:")).expect("db");
        let target = add_target(
            &conn,
            &NewTarget {
                tailnet: "t".to_owned(),
                machine: "nas".to_owned(),
                path: vec!["share".to_owned()],
            },
        )
        .expect("target");
        let key = PlaylistKey("playlist:u1".to_owned());
        let p1 = PlaylistId("p1".to_owned());
        let p2 = PlaylistId("p2".to_owned());
        // (step, playlist, made visible to, then recorded)
        let steps = [
            (
                "made",
                &p1,
                Some(Visibility::Everyone),
                Some(Visibility::Everyone),
            ),
            ("filled again", &p1, None, Some(Visibility::Everyone)),
            (
                "made again",
                &p2,
                Some(Visibility::OnlyMe),
                Some(Visibility::OnlyMe),
            ),
            ("another one taken over", &p1, None, None),
        ];
        for (step, id, made, recorded) in steps {
            set_jellyfin_known(&conn, target, &key, id, made.as_ref()).expect("save");
            let sent = jellyfin_known(&conn, target).expect("read");
            assert_eq!(&sent[&key].id, id, "{step}");
            assert_eq!(sent[&key].visibility, recorded, "{step}");
        }
    }

    #[test]
    fn jellyfin_settings_round_trip_and_go_with_their_destination() {
        use crate::jellyfin::{LibraryId, LibraryRef, ServerUrl, Settings, User, UserId};
        let conn = open(Path::new(":memory:")).expect("db");
        let target = add_target(
            &conn,
            &NewTarget {
                tailnet: "t".to_owned(),
                machine: "nas".to_owned(),
                path: vec!["share".to_owned()],
            },
        )
        .expect("target");
        assert_eq!(jellyfin_settings(&conn, target).expect("read"), None);
        let mut settings = Settings {
            url: ServerUrl::parse("nas:8096").expect("url"),
            server_name: "nas".to_owned(),
            user: User {
                id: UserId("u1".to_owned()),
                name: "mario".to_owned(),
            },
            library: LibraryRef {
                id: LibraryId("l1".to_owned()),
                name: "Music".to_owned(),
            },
            visibility: crate::jellyfin::Visibility::Users {
                users: vec![UserId("u2".to_owned())],
            },
        };
        save_jellyfin(&conn, target, &settings).expect("save");
        assert_eq!(
            jellyfin_settings(&conn, target).expect("read"),
            Some(settings.clone())
        );
        settings.library.name = "Sets".to_owned();
        save_jellyfin(&conn, target, &settings).expect("overwrite");
        assert_eq!(
            jellyfin_settings(&conn, target).expect("read"),
            Some(settings)
        );
        remove_target(&conn, target).expect("remove");
        assert_eq!(jellyfin_settings(&conn, target).expect("read"), None);
    }

    #[test]
    fn a_tag_exported_alone_leaves_out_its_subtags_and_the_choice_is_kept() {
        let mut conn = open(Path::new(":memory:")).expect("db");
        upsert(
            &mut conn,
            &[
                track("/house.mp3", "house", None),
                track("/deep.mp3", "deep", None),
            ],
        )
        .expect("scan");
        let id_of = |path: &str| -> i64 {
            conn.query_row(
                "SELECT id FROM tracks WHERE path = ?1",
                params![path],
                |r| r.get(0),
            )
            .expect("id")
        };
        let (house, deep) = (id_of("/house.mp3"), id_of("/deep.mp3"));
        tag_tracks(&mut conn, "Genre/House", &[house]).expect("tag");
        tag_tracks(&mut conn, "Genre/House/Deep", &[deep]).expect("tag");
        let cases: [(&str, Vec<String>, Vec<i64>); 3] = [
            ("with subtags", vec![], vec![deep, house]),
            ("alone", vec!["Genre/House".into()], vec![house]),
            ("alone, any case", vec!["genre/house".into()], vec![house]),
        ];
        for (what, tag_only, expected) in cases {
            let selection = ExportSelection {
                tags: vec!["Genre/House".into()],
                tag_only,
                ..ExportSelection::default()
            };
            let mut got = export_tag_playlists(&conn, &selection, &TagOrder::default())
                .expect(what)[0]
                .track_ids
                .clone();
            got.sort_unstable();
            let mut expected = expected;
            expected.sort_unstable();
            assert_eq!(got, expected, "{what}");
            set_export_selection(&conn, "usb:drive", &selection).expect("save");
            assert_eq!(
                export_selection(&conn, "usb:drive").expect("read"),
                Some(selection),
                "{what}"
            );
        }
    }

    #[test]
    fn rules_naming_a_tag_that_is_not_here_are_refused() {
        use crate::smart::{Of, Rules};
        let mut conn = open(Path::new(":memory:")).expect("db");
        create_tag(&mut conn, "House", None).expect("tag");
        let missing = "The tag “Gone” no longer exists; choose the tags again.";
        let cases = [
            ("all of", Rules::tagged(Of::All, &["Gone"]), Some(missing)),
            (
                "any of",
                Rules::tagged(Of::Any, &["House", "Gone"]),
                Some(missing),
            ),
            ("none of", Rules::tagged(Of::None, &["Gone"]), Some(missing)),
            (
                "a tag that exists",
                Rules::tagged(Of::All, &["House"]),
                None,
            ),
        ];
        for (what, rules, refusal) in cases {
            let result = rules_to_stored(&conn, &rules);
            if let Some(message) = refusal {
                let error = result.expect_err(what).to_string();
                assert!(error.contains(message), "{what}: {error}");
            } else {
                let stored = result.expect(what);
                assert!(stored.tags().all(|t| crate::smart::is_uid(t)), "{what}");
            }
        }
    }
}
