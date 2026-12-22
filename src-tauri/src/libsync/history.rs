//! Every edit to the shared library's data, this device's and other devices', kept for 90 days:
//! which field of what changed, from what to what, on which device and when.
//!
//! The register store keeps only the winner of each field and the journal (`journal.rs`) only
//! other devices' edits for 30 days, so this is the one place that says who changed something
//! and what it was before. This device's edits are written down as they are stamped
//! (`write::append`), other devices' as they come in (`journal::note`). What a library simply
//! had (early clocks, the ops written when sharing is switched on) is not an edit and is left out.

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::clock;
use super::journal::{BatchId, UnixSeconds};
use super::membership;
use super::ops::{E_SMART_FOLDER, Entity, F_NAME, F_POS, F_REMOVED, F_TRASHED, Op};
use super::recent;
use super::settings::{self, E_LIBRARY_SETTING, SettingWords};
use super::state;
use super::write;
use crate::error::Error;

/// How long an edit is kept, in seconds.
pub const KEEP_SECONDS: i64 = 90 * 24 * 60 * 60;

/// The most entries one page of the history holds.
pub const MOST_PER_PAGE: u32 = 500;

/// Names one line of the history; newer lines have higher numbers.
pub type EntryNumber = i64;

/// A device's ID in the shared library (`write::device_id`).
pub type DeviceId = String;

/// A song's audio identity (`audioprint`), which ops name songs by.
pub type AudioFp = String;

/// The song an op is about, when it is about one.
fn song_of(op: &Op) -> Option<&str> {
    match op.entity() {
        Entity::Analysis | Entity::SongTags | Entity::File | Entity::Cues => Some(op.id.as_str()),
        Entity::TrackTag | Entity::PlaylistTrack => op.reference(),
        _ => None,
    }
}

/// The name a device goes by: this device's own name, or another's as the destination listed it.
fn device_name(conn: &Connection, device: &str) -> Result<String, Error> {
    if device == write::device_id(conn)? {
        membership::device_name(conn)
    } else {
        Ok(recent::member_name(conn, device))
    }
}

/// Whether `op` only keeps count of a removal (how it was made, where the file is kept), next to
/// the one that says the song is gone.
fn keeps_count_of_a_removal(op: &Op) -> bool {
    op.entity() == Entity::File && matches!(op.f.as_str(), F_REMOVED | F_TRASHED)
}

/// Whether `op` writes a smart playlist's naming again with the value it had: that only goes with
/// a new name (`smart_name::stamp_name`), and changes nothing.
fn repeats_naming(op: &Op, prev: Option<&str>) -> bool {
    op.f == super::ops::F_NAMING
        && prev
            .and_then(|p| serde_json::from_str::<Value>(p).ok())
            .is_some_and(|p| p == op.val)
}

/// Whether `op` gives a smart playlist or a folder its first place: that only goes with making it.
fn first_place(op: &Op, prev: Option<&str>) -> bool {
    prev.is_none()
        && op.f == F_POS
        && matches!(op.entity(), Entity::SmartPlaylist | Entity::SmartFolder)
}

/// Writes down that `op` changed a field which held `prev` (JSON) before; `batch` is the sync
/// that brought it in, `None` for this device's own edit.
pub fn note(
    conn: &Connection,
    op: &Op,
    prev: Option<&str>,
    batch: Option<BatchId>,
) -> Result<(), Error> {
    if write::is_early(&op.clock)
        || keeps_count_of_a_removal(op)
        || repeats_naming(op, prev)
        || first_place(op, prev)
    {
        return Ok(());
    }
    let at = clock::parse(&op.clock).map_or_else(crate::unix_now, |(ms, _)| ms / 1000);
    let val = serde_json::to_string(&op.val).map_err(|e| Error::Msg(e.to_string()))?;
    let name = device_name(conn, &op.dev)?;
    conn.prepare_cached(
        "INSERT INTO edit_history (at, clock, dev, dev_name, e, id, f, val, prev, song, batch)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
    )?
    .execute(params![
        at,
        op.clock,
        op.dev,
        name,
        op.e,
        op.id,
        op.f,
        val,
        prev,
        song_of(op),
        batch
    ])?;
    Ok(())
}

/// Forgets edits older than [`KEEP_SECONDS`] at `now`.
pub fn prune(conn: &Connection, now: UnixSeconds) -> Result<usize, Error> {
    Ok(conn.execute(
        "DELETE FROM edit_history WHERE at < ?1",
        params![now - KEEP_SECONDS],
    )?)
}

/// Which edits to list.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Query {
    /// Only edits about this song.
    pub song: Option<AudioFp>,
    /// Only edits made on this device.
    pub device: Option<DeviceId>,
    /// Only edits that came in with this sync (`journal.rs`).
    pub batch: Option<BatchId>,
    /// Only edits to these kinds of things (`tag`, `song_tags`, …); all when empty.
    #[serde(default)]
    pub kinds: Vec<String>,
    /// Only edits older than this line, for the next page.
    pub before: Option<EntryNumber>,
    /// At most this many; capped at [`MOST_PER_PAGE`].
    pub limit: u32,
}

/// The song an edit is about, as the library has it now.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SongRef {
    pub audio_fp: AudioFp,
    /// `None` when the library does not have the song (any more).
    pub track_id: Option<i64>,
    pub title: Option<String>,
    pub artist: Option<String>,
}

/// Who made an edit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub id: DeviceId,
    pub name: String,
    /// This device.
    pub here: bool,
}

/// One field of one thing, changed.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub n: EntryNumber,
    pub at: UnixSeconds,
    pub device: Device,
    /// What kind of thing changed: `tag`, `playlist`, `track_tag`, `song_tags`, `analysis`, ….
    pub kind: String,
    /// Its ID in the log.
    pub item: String,
    /// The tag, playlist, smart playlist or folder it is (or a song was put in), by its name now.
    pub item_name: Option<String>,
    pub song: Option<SongRef>,
    pub field: String,
    pub value: Value,
    /// What the field held before; `None` when it held nothing.
    pub previous: Option<Value>,
    /// The sync that brought it in; `None` for this device's own edits.
    pub batch: Option<BatchId>,
    /// A change to a library setting, in words (`settings::words`).
    pub setting: Option<SettingWords>,
}

/// The tag, playlist, smart playlist or folder an edit is about (for a membership, the one the song was
/// put in or taken out of), with the kind its name is kept under.
fn named_item<'a>(kind: &'a str, item: &'a str) -> Option<(&'a str, &'a str)> {
    match kind {
        "tag" | "playlist" | "smart_playlist" | E_SMART_FOLDER => Some((kind, item)),
        "track_tag" => item.split_once('/').map(|(parent, _)| ("tag", parent)),
        "playlist_track" => item.split_once('/').map(|(parent, _)| ("playlist", parent)),
        _ => None,
    }
}

fn parse_json(raw: &str) -> Value {
    serde_json::from_str(raw).unwrap_or_else(|_| Value::String(raw.to_owned()))
}

struct Row {
    n: EntryNumber,
    at: UnixSeconds,
    dev: String,
    dev_name: String,
    e: String,
    id: String,
    f: String,
    val: String,
    prev: Option<String>,
    song: Option<String>,
    batch: Option<i64>,
    track_id: Option<i64>,
    title: Option<String>,
    artist: Option<String>,
}

/// The edits `query` asks for, newest first.
pub fn list(conn: &Connection, query: &Query) -> Result<Vec<Entry>, Error> {
    let me = write::device_id(conn)?;
    let kinds = serde_json::to_string(&query.kinds).map_err(|e| Error::Msg(e.to_string()))?;
    let limit = query.limit.clamp(1, MOST_PER_PAGE);
    let mut stmt = conn.prepare_cached(
        "SELECT h.n, h.at, h.dev, h.dev_name, h.e, h.id, h.f, h.val, h.prev, h.song, h.batch,
                t.id, t.title, t.artist
         FROM edit_history h
         LEFT JOIN tracks t ON t.id = (SELECT id FROM tracks WHERE audio_fp = h.song LIMIT 1)
         WHERE (?1 IS NULL OR h.song = ?1)
           AND (?2 IS NULL OR h.dev = ?2)
           AND (?3 = '[]' OR h.e IN (SELECT value FROM json_each(?3)))
           AND (?4 IS NULL OR h.n < ?4)
           AND (?6 IS NULL OR h.batch = ?6)
         ORDER BY h.n DESC
         LIMIT ?5",
    )?;
    let rows: Vec<Row> = stmt
        .query_map(
            params![
                query.song,
                query.device,
                kinds,
                query.before,
                limit,
                query.batch
            ],
            |r| {
                Ok(Row {
                    n: r.get(0)?,
                    at: r.get(1)?,
                    dev: r.get(2)?,
                    dev_name: r.get(3)?,
                    e: r.get(4)?,
                    id: r.get(5)?,
                    f: r.get(6)?,
                    val: r.get(7)?,
                    prev: r.get(8)?,
                    song: r.get(9)?,
                    batch: r.get(10)?,
                    track_id: r.get(11)?,
                    title: r.get(12)?,
                    artist: r.get(13)?,
                })
            },
        )?
        .collect::<Result<_, _>>()?;
    drop(stmt);
    let here_name = membership::device_name(conn)?;
    rows.into_iter()
        .map(|row| {
            let item_name = named_item(&row.e, &row.id)
                .map(|(kind, uid)| state::get_str(conn, kind, uid, F_NAME))
                .transpose()?
                .flatten();
            let here = row.dev == me;
            let name = if here {
                here_name.clone()
            } else {
                current_member_name(conn, &row.dev)?.unwrap_or(row.dev_name)
            };
            let value = parse_json(&row.val);
            let previous = row.prev.as_deref().map(parse_json);
            let setting = if row.e == E_LIBRARY_SETTING {
                settings::words(&row.id, &row.f, &value, previous.as_ref())
            } else {
                None
            };
            Ok(Entry {
                n: row.n,
                at: row.at,
                device: Device {
                    id: row.dev,
                    name,
                    here,
                },
                kind: row.e,
                item: row.id,
                item_name,
                song: row.song.map(|audio_fp| SongRef {
                    audio_fp,
                    track_id: row.track_id,
                    title: row.title,
                    artist: row.artist,
                }),
                field: row.f,
                value,
                previous,
                batch: row.batch,
                setting,
            })
        })
        .collect()
}

/// Another device's name as the destination lists it now; `None` once it left the library.
fn current_member_name(conn: &Connection, device: &str) -> Result<Option<String>, Error> {
    Ok(conn
        .prepare_cached("SELECT name FROM libsync_devices WHERE id = ?1")?
        .query_row(params![device], |r| r.get(0))
        .optional()?)
}

/// Every device with edits in the history, with how many, most first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceEdits {
    pub device: Device,
    pub edits: i64,
    pub last_at: UnixSeconds,
}

pub fn devices(conn: &Connection) -> Result<Vec<DeviceEdits>, Error> {
    let me = write::device_id(conn)?;
    let here_name = membership::device_name(conn)?;
    let mut stmt = conn.prepare(
        "SELECT dev, MAX(dev_name), COUNT(*), MAX(at) FROM edit_history
         GROUP BY dev ORDER BY COUNT(*) DESC",
    )?;
    let rows: Vec<(String, String, i64, i64)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
        .collect::<Result<_, _>>()?;
    drop(stmt);
    rows.into_iter()
        .map(|(id, stored, edits, last_at)| {
            let here = id == me;
            let name = if here {
                here_name.clone()
            } else {
                current_member_name(conn, &id)?.unwrap_or(stored)
            };
            Ok(DeviceEdits {
                device: Device { id, name, here },
                edits,
                last_at,
            })
        })
        .collect()
}
