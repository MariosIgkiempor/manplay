//! Where each song's file is and whether the library still has it, as ops.
//!
//! A `file` is one audio (`audio_fp`), with a `path` below the library folder and a `present`
//! flag. This device writes an op when its own library changed since it last looked
//! (`file_local` remembers what it had): a song moved or renamed, a song back after it was
//! removed, a song removed. What the library simply has, and no device has said anything about
//! yet, is written with an early clock (`write::stamp_early`), so it never beats an edit.
//!
//! Removed (`present: false`) is said of a song deleted in the app ([`deleted_here`]), of one
//! missing below the library folder for the whole grace period, and of one whose file was written
//! over with other audio (a re-encode: the new audio takes its place). Only the first is on
//! purpose, and says so with `removed` right before it: then the song leaves every device on its
//! own (`removals.rs`). The others are a question on the devices that still have the song. A song
//! that is only missing (a drive that is unplugged, a library folder that was switched) is not
//! removed.
//!
//! Nothing here touches a file. Songs without an `audio_fp` are left out, and of several copies
//! of one audio only one path is written.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};

use super::clock;
use super::cues::E_CUES;
use super::ops::{
    A_BPM_EDITED, A_BPM_HAND, A_GRID_EDITED, A_GRID_HAND, A_KEY_EDITED, A_KEY_HAND, F_PATH,
    F_PRESENT, F_REMOVED, F_TRASHED,
};
use super::recent;
use super::song_tags::E_SONG_TAGS;
use super::write::{self, Field, active};
use crate::db::FileState;
use crate::error::Error;

pub const E_FILE: &str = "file";

/// The file's size in bytes, its length, its bit rate and its sample rate: what the song list
/// shows of a song a device streams and has never read. The first device to write one is kept
/// (they are not edits), so a size goes stale after a tag edit somewhere.
pub const F_SIZE: &str = "size";
pub const F_DURATION_MS: &str = "duration_ms";
pub const F_BITRATE: &str = "bitrate";
pub const F_SAMPLE_RATE: &str = "sample_rate";

/// File size in bytes.
pub type Bytes = i64;
/// Length in milliseconds.
pub type Millis = i64;
/// Bit rate in kbit/s.
pub type Kbps = i64;
/// Sample rate in Hz.
pub type Hertz = i64;

/// What a song's file is like, as the device that has it read it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Details {
    pub size: Option<Bytes>,
    pub duration_ms: Option<Millis>,
    pub bitrate: Option<Kbps>,
    pub sample_rate: Option<Hertz>,
}

impl Details {
    fn fields(self) -> [(&'static str, Option<i64>); 4] {
        [
            (F_SIZE, self.size),
            (F_DURATION_MS, self.duration_ms),
            (F_BITRATE, self.bitrate),
            (F_SAMPLE_RATE, self.sample_rate),
        ]
    }

    /// The details the shared library has of one audio; a value that is not a whole number
    /// above zero is left out.
    pub(super) fn of(registers: &HashMap<(String, String), Value>, fp: &str) -> Self {
        let get = |f: &str| {
            registers
                .get(&(fp.to_owned(), f.to_owned()))
                .and_then(Value::as_i64)
                .filter(|v| *v > 0)
        };
        Self {
            size: get(F_SIZE),
            duration_ms: get(F_DURATION_MS),
            bitrate: get(F_BITRATE),
            sample_rate: get(F_SAMPLE_RATE),
        }
    }
}

/// Unix time in seconds, UTC.
pub type UnixSeconds = i64;

/// A file's place below the library folder: the folder names and the file name, in order.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, serde::Serialize)]
#[serde(transparent)]
pub struct RelPath(Vec<String>);

impl RelPath {
    /// `path` as seen from `root`; `None` when it is not below it or has a name that is not text.
    pub fn below(root: &Path, path: &Path) -> Option<Self> {
        let parts: Option<Vec<String>> = path
            .strip_prefix(root)
            .ok()?
            .iter()
            .map(|part| part.to_str().map(str::to_owned))
            .collect();
        parts.filter(|parts| !parts.is_empty()).map(Self)
    }

    /// A path another device wrote, when every name in it is one a folder or file can have
    /// below the library folder: nothing that climbs out of it or names a place of its own.
    pub fn from_value(val: &Value) -> Option<Self> {
        let parts: Vec<String> = serde_json::from_value(val.clone()).ok()?;
        let plain = |part: &String| {
            !part.is_empty()
                && part != "."
                && part != ".."
                && !part.contains(['/', '\\', '\0'])
                // A drive letter or an alternate stream on Windows; an ordinary character on a Mac.
                && !(cfg!(windows) && part.contains(':'))
        };
        let own_folder = parts
            .first()
            .is_some_and(|first| first.eq_ignore_ascii_case(super::remote::DIR));
        (!parts.is_empty()
            && parts.iter().all(plain)
            && !parts.iter().any(|part| is_windows_device_name(part))
            && !own_folder)
            .then_some(Self(parts))
    }

    /// A path on a destination, which may hold names this computer cannot have: nothing that
    /// climbs out of the destination's folder or into the shared library's own.
    pub fn of_parts(parts: &[String]) -> Option<Self> {
        let own_folder = parts
            .first()
            .is_some_and(|first| first.eq_ignore_ascii_case(super::remote::DIR));
        (crate::sync::safe_rel(parts) && !own_folder).then(|| Self(parts.to_vec()))
    }

    /// The file at this path in the library folder `root`.
    pub fn under(&self, root: &Path) -> PathBuf {
        self.0
            .iter()
            .fold(root.to_path_buf(), |at, part| at.join(part))
    }

    /// The same place to a file system that ignores case and the Unicode form of names.
    fn folded(&self) -> Vec<String> {
        crate::sync::folded(&self.0)
    }

    fn value(&self) -> Value {
        json!(self.0)
    }

    fn stored(&self) -> String {
        self.value().to_string()
    }

    fn from_stored(raw: &str) -> Option<Self> {
        serde_json::from_str(raw).ok().map(Self)
    }
}

/// Whether `name` is one Windows keeps for a device (`CON`, `NUL`, `COM1`, ...), with or without
/// an extension: a file called that cannot be made there, and any device may read the path.
fn is_windows_device_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or(name).trim_end();
    let stem = stem.to_ascii_uppercase();
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ["COM", "LPT"].iter().any(|prefix| {
            stem.strip_prefix(prefix)
                .is_some_and(|n| matches!(n.as_bytes(), [b'1'..=b'9']))
        })
}

/// What the library has of one audio.
#[derive(Debug, Default)]
struct Copies {
    /// The copies that are there, below the library folder.
    here: Vec<RelPath>,
    /// A copy is there, but not below the library folder.
    elsewhere: bool,
    /// A copy is missing and may still come back: its grace period is not over, or it was never
    /// below the library folder.
    awaited: bool,
    /// The song is streamed here: having no file is not removing it.
    streamed: bool,
    /// What the first copy here is like.
    details: Details,
}

/// What this device had of one audio when it last wrote ops.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Had {
    path: RelPath,
    present: bool,
}

fn copies(
    conn: &Connection,
    root: &Path,
    expired_before: UnixSeconds,
) -> Result<BTreeMap<String, Copies>, Error> {
    let mut stmt = conn.prepare(
        "SELECT audio_fp, path, missing_since, file_state, size, duration_ms, bitrate, sample_rate
         FROM tracks WHERE audio_fp IS NOT NULL AND audio_fp <> '' ORDER BY path",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, Option<UnixSeconds>>(2)?,
            r.get::<_, FileState>(3)?,
            Details {
                size: r.get(4)?,
                duration_ms: r.get(5)?,
                bitrate: r.get(6)?,
                sample_rate: r.get(7)?,
            },
        ))
    })?;
    let mut out: BTreeMap<String, Copies> = BTreeMap::new();
    for row in rows {
        let (fp, path, missing_since, file_state, details) = row?;
        let rel = RelPath::below(root, Path::new(&path));
        let of = out.entry(fp).or_default();
        if file_state == FileState::Streamed {
            of.streamed = true;
            continue;
        }
        match (missing_since, rel) {
            (None, Some(rel)) => {
                if of.here.is_empty() {
                    of.details = details;
                }
                of.here.push(rel);
            }
            (None, None) => of.elsewhere = true,
            (Some(since), Some(_)) if since <= expired_before => {}
            (Some(_), _) => of.awaited = true,
        }
    }
    for of in out.values_mut() {
        of.here.sort();
    }
    Ok(out)
}

fn had(conn: &Connection) -> Result<HashMap<String, Had>, Error> {
    let mut stmt = conn.prepare("SELECT audio_fp, path, present FROM file_local")?;
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, bool>(2)?,
        ))
    })?;
    let mut out = HashMap::new();
    for row in rows {
        let (fp, path, present) = row?;
        if let Some(path) = RelPath::from_stored(&path) {
            out.insert(fp, Had { path, present });
        }
    }
    Ok(out)
}

/// Where the copy of each audio that is written about was when this device last looked, for
/// the audio it had then.
pub(super) fn tracked_paths(conn: &Connection) -> Result<HashMap<String, RelPath>, Error> {
    Ok(had(conn)?
        .into_iter()
        .filter(|(_, had)| had.present)
        .map(|(fp, had)| (fp, had.path))
        .collect())
}

fn remember(conn: &Connection, fp: &str, had: &Had) -> Result<(), Error> {
    conn.prepare_cached(
        "INSERT INTO file_local (audio_fp, path, present) VALUES (?1, ?2, ?3)
         ON CONFLICT(audio_fp) DO UPDATE SET path = excluded.path, present = excluded.present",
    )?
    .execute(params![fp, had.path.stored(), had.present])?;
    Ok(())
}

/// The value every device agrees on for each field of each `entity`: `(id, field)`.
pub(super) fn registers(
    conn: &Connection,
    entity: &str,
) -> Result<HashMap<(String, String), Value>, Error> {
    let mut stmt = conn.prepare("SELECT id, f, val FROM op_state WHERE e = ?1")?;
    let rows = stmt.query_map(params![entity], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
        ))
    })?;
    let mut out = HashMap::new();
    for row in rows {
        let (fp, field, raw) = row?;
        if let Ok(val) = serde_json::from_str(&raw) {
            out.insert((fp, field), val);
        }
    }
    Ok(out)
}

/// The ops one look at the library gives rise to, about one kind of entity.
pub(super) struct Pending {
    entity: &'static str,
    /// What changed here since the last look.
    edits: Vec<Field>,
    /// What the library has that no device has written about.
    early: Vec<Field>,
}

impl Pending {
    pub(super) fn of(entity: &'static str) -> Self {
        Self {
            entity,
            edits: Vec::new(),
            early: Vec::new(),
        }
    }

    /// Decides about one field: nothing when everyone already has `val`, an edit when it
    /// `changed` here, an early op when nobody has written the field at all. A value another
    /// device wrote that differs from an unchanged library is left alone.
    pub(super) fn field(
        &mut self,
        registers: &HashMap<(String, String), Value>,
        fp: &str,
        f: &str,
        val: Value,
        changed: bool,
    ) {
        let known = registers.get(&(fp.to_owned(), f.to_owned()));
        if known == Some(&val) {
            return;
        }
        let field = Field {
            e: self.entity.to_owned(),
            id: fp.to_owned(),
            f: f.to_owned(),
            val,
        };
        if changed {
            self.edits.push(field);
        } else if known.is_none() {
            self.early.push(field);
        }
    }

    /// The song was deleted on purpose. Written whatever the registers say: a song that was
    /// removed as missing before is removed on purpose now.
    fn remove(&mut self, fp: &str) {
        self.edits.extend(on_purpose(fp));
    }

    pub(super) fn write(self, conn: &Connection) -> Result<usize, Error> {
        let written = self.edits.len() + self.early.len();
        if !self.early.is_empty() {
            write::stamp_early(conn, &self.early)?;
        }
        if !self.edits.is_empty() {
            write::stamp(conn, &self.edits)?;
        }
        Ok(written)
    }
}

/// The two ops of a song deleted on purpose, in the order that makes them one removal.
fn on_purpose(fp: &str) -> [Field; 2] {
    [(F_REMOVED, true), (F_PRESENT, false)].map(|(f, val)| Field {
        e: E_FILE.to_owned(),
        id: fp.to_owned(),
        f: f.to_owned(),
        val: json!(val),
    })
}

/// Looks at the library and writes an op for every file that is somewhere else than this device
/// last saw it, is back, or is removed: missing since `expired_before` or earlier. Returns how
/// many ops it wrote. Does nothing while library data is not shared.
pub fn record(conn: &Connection, root: &Path, expired_before: UnixSeconds) -> Result<usize, Error> {
    if !active(conn)? {
        return Ok(0);
    }
    let tx = conn.unchecked_transaction()?;
    let copies = copies(&tx, root, expired_before)?;
    let had = had(&tx)?;
    let registers = registers(&tx, E_FILE)?;
    let mut pending = Pending::of(E_FILE);
    for (fp, of) in &copies {
        let before = had.get(fp);
        // The copy written about stays the one, while it is there.
        let kept = before.and_then(|b| of.here.iter().find(|p| **p == b.path));
        if let Some(path) = kept.or_else(|| of.here.first()) {
            let moved = before.is_some_and(|b| b.path != *path);
            let back = before.is_some_and(|b| !b.present);
            pending.field(&registers, fp, F_PATH, path.value(), moved);
            pending.field(&registers, fp, F_PRESENT, json!(true), back);
            for (f, val) in of.details.fields() {
                if let Some(val) = val.filter(|v| *v > 0) {
                    pending.field(&registers, fp, f, json!(val), false);
                }
            }
            let now = Had {
                path: path.clone(),
                present: true,
            };
            if before != Some(&now) {
                remember(&tx, fp, &now)?;
            }
        } else if let Some(before) = before.filter(|b| b.present)
            && !of.elsewhere
            && !of.awaited
            && !of.streamed
        {
            pending.field(&registers, fp, F_PRESENT, json!(false), true);
            remember(
                &tx,
                fp,
                &Had {
                    path: before.path.clone(),
                    present: false,
                },
            )?;
        }
    }
    // A song whose record is gone without this device seeing it removed says nothing, unless
    // its file was written over with other audio: then the old audio was replaced, and is removed.
    for (fp, before) in had.iter().filter(|(fp, _)| !copies.contains_key(*fp)) {
        let replaced: bool = tx.query_row(
            "SELECT EXISTS (SELECT 1 FROM audio_changes WHERE old_fp = ?1)",
            params![fp],
            |r| r.get(0),
        )?;
        if replaced && before.present {
            pending.field(&registers, fp, F_PRESENT, json!(false), true);
        }
        tx.execute("DELETE FROM file_local WHERE audio_fp = ?1", params![fp])?;
    }
    let written = pending.write(&tx)?;
    tx.commit()?;
    Ok(written)
}

/// Why the files of songs are gone from this device.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Gone {
    /// The user deleted them in the app here: they leave every device.
    OnPurpose,
    /// This device did what the shared library said: there is nothing new to tell.
    AsTheLibrarySays,
}

/// The files of these songs are gone from this device (`why`): they are marked missing now, and
/// each audio that has no copy left is removed for everyone at the next sync. Returns how many
/// ops it wrote.
pub fn deleted_here(
    conn: &Connection,
    root: &Path,
    track_ids: &[i64],
    now: UnixSeconds,
    why: Gone,
) -> Result<usize, Error> {
    let tx = conn.unchecked_transaction()?;
    let mut gone: BTreeMap<String, Option<RelPath>> = BTreeMap::new();
    for id in track_ids {
        let changed = tx.execute(
            "UPDATE tracks SET missing_since = ?2 WHERE id = ?1 AND missing_since IS NULL",
            params![id, now],
        )?;
        if changed == 0 {
            continue;
        }
        let (fp, path): (Option<String>, String) = tx.query_row(
            "SELECT audio_fp, path FROM tracks WHERE id = ?1",
            params![id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        if let Some(fp) = fp.filter(|fp| !fp.is_empty()) {
            gone.insert(fp, RelPath::below(root, Path::new(&path)));
        }
    }
    if !active(&tx)? {
        tx.commit()?;
        return Ok(0);
    }
    let had = had(&tx)?;
    let mut pending = Pending::of(E_FILE);
    for (fp, path) in gone {
        let copy_left: bool = tx.query_row(
            "SELECT EXISTS (SELECT 1 FROM tracks
                            WHERE audio_fp = ?1 AND missing_since IS NULL AND file_state = 'here')",
            params![fp],
            |r| r.get(0),
        )?;
        let Some(path) = had.get(&fp).map(|h| h.path.clone()).or(path) else {
            continue;
        };
        if copy_left {
            continue;
        }
        if why == Gone::OnPurpose {
            pending.remove(&fp);
        }
        remember(
            &tx,
            &fp,
            &Had {
                path,
                present: false,
            },
        )?;
    }
    let written = pending.write(&tx)?;
    tx.commit()?;
    Ok(written)
}

/// A song another device moved or renamed, that is still where this device last saw it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Move {
    pub audio_fp: String,
    pub from: RelPath,
    pub to: RelPath,
}

/// The songs to move so the library has them where the shared library says they are. Call it
/// right after [`record`], so a move made here was written first and is not taken back. A song
/// that was removed elsewhere, or whose new path is not one a file can have, stays.
pub fn moves_wanted(conn: &Connection) -> Result<Vec<Move>, Error> {
    if !active(conn)? {
        return Ok(Vec::new());
    }
    let registers = registers(conn, E_FILE)?;
    let mut has_file = conn.prepare_cached(
        "SELECT EXISTS (SELECT 1 FROM tracks WHERE audio_fp = ?1 AND file_state = 'here')",
    )?;
    let mut out = Vec::new();
    for (fp, had) in had(conn)? {
        let field = |f: &str| registers.get(&(fp.clone(), f.to_owned()));
        if !had.present || field(F_PRESENT) == Some(&json!(false)) {
            continue;
        }
        // A streamed song has no file to move; its row follows the log (`streamed.rs`).
        if !has_file.query_row(params![fp], |r| r.get::<_, bool>(0))? {
            continue;
        }
        let Some(to) = field(F_PATH).and_then(RelPath::from_value) else {
            continue;
        };
        if to != had.path {
            out.push(Move {
                audio_fp: fp,
                from: had.path,
                to,
            });
        }
    }
    out.sort_by(|a, b| a.to.cmp(&b.to));
    Ok(out)
}

/// Where the shared library says the song with audio `fp` is, while it says the song is there.
pub fn shared_path(conn: &Connection, fp: &str) -> Result<Option<RelPath>, Error> {
    let get = |f: &str| super::state::get(conn, E_FILE, fp, f);
    if get(F_PRESENT)? != Some(json!(true)) {
        return Ok(None);
    }
    Ok(get(F_PATH)?.as_ref().and_then(RelPath::from_value))
}

/// What the shared library says about one song's file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SharedFile {
    /// Where it is, or was; `None` when no device said, or the path is not one a file can have.
    pub path: Option<RelPath>,
    /// `false` when it was removed on purpose.
    pub present: bool,
}

/// What the shared library says about every song's file, by audio. A song nobody has written
/// about is not in it.
pub fn shared_files(conn: &Connection) -> Result<HashMap<String, SharedFile>, Error> {
    let mut stmt = conn.prepare(
        "SELECT p.id, p.val, l.val FROM op_state p
         LEFT JOIN op_state l ON l.e = p.e AND l.id = p.id AND l.f = ?3
         WHERE p.e = ?1 AND p.f = ?2",
    )?;
    let rows = stmt.query_map(params![E_FILE, F_PRESENT, F_PATH], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, Option<String>>(2)?,
        ))
    })?;
    let mut out = HashMap::new();
    for row in rows {
        let (fp, present, path) = row?;
        let path = path
            .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
            .as_ref()
            .and_then(RelPath::from_value);
        out.insert(
            fp,
            SharedFile {
                path,
                present: present != "false",
            },
        );
    }
    Ok(out)
}

/// The place under the Remote Library's trash (`.manplay/trash/`) where a removed song's file is:
/// `<day>/<removal>/<the path it had>`. The day is when it was moved there, which says when it may
/// go for good. The removal's name keeps apart two songs that were removed from one path.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrashPlace {
    pub day: jiff::civil::Date,
    pub removal: RemovalName,
    pub path: RelPath,
}

/// Names one press of Delete: the songs it removed share it. Made of the time and the device in
/// the removal's clock, so every device gives a removal the same name.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, serde::Serialize)]
#[serde(transparent)]
pub struct RemovalName(String);

/// How much of a device's id is in a [`RemovalName`]. From the end: ids made at about the same
/// time start the same.
const DEVICE_PART: usize = 12;

impl RemovalName {
    pub fn of(clock: &str) -> Self {
        let ms = clock::parse(clock).map_or(0, |(ms, _)| ms);
        let device: String = clock::device_of(clock)
            .unwrap_or_default()
            .chars()
            .filter(char::is_ascii_alphanumeric)
            .collect();
        let from = device.len().saturating_sub(DEVICE_PART);
        Self(format!("{ms}-{}", &device[from..]))
    }

    fn parse(text: &str) -> Option<Self> {
        let plain = |b: u8| b.is_ascii_alphanumeric() || b == b'-';
        (!text.is_empty() && text.bytes().all(plain)).then(|| Self(text.to_owned()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// The name for the `n`th try, when the trash has a file at the same path under the others.
    pub fn numbered(&self, n: usize) -> Self {
        match n {
            0 => self.clone(),
            n => Self(format!("{}-{}", self.0, n + 1)),
        }
    }
}

/// A day as the trash names its folders (`2026-12-18`); `None` for any other name.
pub fn trash_day(name: &str) -> Option<jiff::civil::Date> {
    let day: jiff::civil::Date = name.parse().ok()?;
    (day.to_string() == name).then_some(day)
}

impl TrashPlace {
    /// The folder names and the file name below `.manplay/trash/`.
    pub fn parts(&self) -> Vec<String> {
        [self.day.to_string(), self.removal.0.clone()]
            .into_iter()
            .chain(self.path.parts().iter().cloned())
            .collect()
    }

    pub fn from_parts(parts: &[String]) -> Option<Self> {
        let [day, removal, path @ ..] = parts else {
            return None;
        };
        Some(Self {
            day: trash_day(day)?,
            removal: RemovalName::parse(removal)?,
            path: RelPath::of_parts(path)?,
        })
    }
}

/// What became of a removed song's file on the Remote Library, as the log says it to every device.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Trashed {
    At(TrashPlace),
    /// The Remote Library had no file of the song.
    NothingThere,
}

impl Trashed {
    fn value(&self) -> Value {
        match self {
            Self::At(place) => json!(place.parts()),
            Self::NothingThere => json!([]),
        }
    }

    fn from_value(val: &Value) -> Option<Self> {
        let parts: Vec<String> = serde_json::from_value(val.clone()).ok()?;
        if parts.is_empty() {
            return Some(Self::NothingThere);
        }
        TrashPlace::from_parts(&parts).map(Self::At)
    }
}

/// What the log says of a song that is removed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoggedRemoval {
    pub audio_fp: String,
    /// The stamp of the removal.
    pub clock: String,
    /// Where the song was.
    pub path: Option<RelPath>,
    /// The user deleted it in the app ([`Gone::OnPurpose`]). `false` for a song that was only
    /// missing, and for every removal a version before this one wrote: it did not say which.
    pub on_purpose: bool,
    /// What became of its file on the Remote Library, once a device saw to it after this removal.
    pub trashed: Option<Trashed>,
    /// Where an earlier removal of the same song put its file. Two devices that delete one song
    /// make two removals, and the later one stands although the first moved the file.
    pub earlier_place: Option<TrashPlace>,
}

/// Every song the log says is removed.
pub fn logged_removals(conn: &Connection) -> Result<Vec<LoggedRemoval>, Error> {
    logged_where(conn, "true", None)
}

/// What the log says of the removal of one song; `None` when it is not removed.
pub fn logged_removal(conn: &Connection, audio_fp: &str) -> Result<Option<LoggedRemoval>, Error> {
    Ok(logged_where(conn, "p.id = ?6", Some(audio_fp))?.pop())
}

fn logged_where(
    conn: &Connection,
    which: &str,
    audio_fp: Option<&str>,
) -> Result<Vec<LoggedRemoval>, Error> {
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT p.id, p.clock, l.val, r.clock, t.clock, t.val FROM op_state p
         LEFT JOIN op_state l ON l.e = p.e AND l.id = p.id AND l.f = ?3
         LEFT JOIN op_state r ON r.e = p.e AND r.id = p.id AND r.f = ?4 AND r.val = 'true'
         LEFT JOIN op_state t ON t.e = p.e AND t.id = p.id AND t.f = ?5
         WHERE p.e = ?1 AND p.f = ?2 AND p.val = 'false' AND ?6 IS ?6 AND {which}
         ORDER BY p.clock, p.id",
    ))?;
    let rows = stmt.query_map(
        params![E_FILE, F_PRESENT, F_PATH, F_REMOVED, F_TRASHED, audio_fp],
        |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, Option<String>>(3)?,
                r.get::<_, Option<String>>(4)?,
                r.get::<_, Option<String>>(5)?,
            ))
        },
    )?;
    let value = |raw: Option<String>| raw.and_then(|raw| serde_json::from_str::<Value>(&raw).ok());
    let mut out = Vec::new();
    for row in rows {
        let (audio_fp, clock, path, removed, trashed_at, trashed) = row?;
        let on_purpose = removed.is_some_and(|removed| clock::follows(&clock, &removed));
        let trashed = value(trashed).as_ref().and_then(Trashed::from_value);
        let since_this_removal = trashed_at.is_some_and(|at| at > clock);
        let (trashed, earlier_place) = match trashed {
            Some(trashed) if since_this_removal => (Some(trashed), None),
            Some(Trashed::At(place)) => (None, Some(place)),
            Some(Trashed::NothingThere) | None => (None, None),
        };
        out.push(LoggedRemoval {
            audio_fp,
            clock,
            path: value(path)
                .and_then(|path| serde_json::from_value::<Vec<String>>(path).ok())
                .and_then(|parts| RelPath::of_parts(&parts)),
            on_purpose,
            trashed,
            earlier_place,
        });
    }
    Ok(out)
}

/// The fields of an `analysis` a person sets; the others come out of an analysis run.
const ANALYSIS_BY_HAND: [&str; 6] = [
    A_BPM_HAND,
    A_KEY_HAND,
    A_GRID_HAND,
    A_BPM_EDITED,
    A_KEY_EDITED,
    A_GRID_EDITED,
];

/// The stamp of the newest edit anyone made to the song after `clock`: its place, its tags, its
/// cues, its tempo, key or grid by hand, or a tag or playlist it was put in. Taken out of one is
/// no reason to keep it.
pub fn edited_after(
    conn: &Connection,
    audio_fp: &str,
    clock: &str,
) -> Result<Option<String>, Error> {
    let by_hand = ANALYSIS_BY_HAND.map(|f| format!("'{f}'")).join(",");
    Ok(conn
        .prepare_cached(&format!(
            "SELECT MAX(clock) FROM (
                 SELECT clock FROM op_state WHERE e IN ('{E_SONG_TAGS}', '{E_CUES}') AND id = ?1
                 UNION ALL
                 SELECT clock FROM op_state WHERE e = '{E_FILE}' AND id = ?1 AND f = '{F_PATH}'
                 UNION ALL
                 SELECT clock FROM op_state WHERE e = 'analysis' AND id = ?1 AND f IN ({by_hand})
                 UNION ALL
                 SELECT clock FROM op_state
                 WHERE e IN ('track_tag', 'playlist_track') AND ref = ?1
                   AND f = '{F_PRESENT}' AND val = 'true')
             WHERE clock > ?2"
        ))?
        .query_row(params![audio_fp, clock], |r| r.get(0))?)
}

/// Writes down what became of the song's file on the Remote Library.
pub fn note_trashed(conn: &Connection, audio_fp: &str, trashed: &Trashed) -> Result<(), Error> {
    write::stamp(
        conn,
        &[Field {
            e: E_FILE.to_owned(),
            id: audio_fp.to_owned(),
            f: F_TRASHED.to_owned(),
            val: trashed.value(),
        }],
    )?;
    Ok(())
}

/// Removes songs on purpose again, as of now: what was edited since the first removal was seen by
/// the person who says so.
pub fn remove_again(conn: &Connection, audio_fps: &[String]) -> Result<(), Error> {
    let fields: Vec<Field> = audio_fps.iter().flat_map(|fp| on_purpose(fp)).collect();
    write::stamp(conn, &fields)?;
    Ok(())
}

/// Takes back the removal of a song whose file is on the Remote Library at `path` again: every
/// device has it, and fetches the file where there is none.
pub fn bring_back(conn: &Connection, audio_fp: &str, path: &RelPath) -> Result<(), Error> {
    let field = |f: &str, val: Value| Field {
        e: E_FILE.to_owned(),
        id: audio_fp.to_owned(),
        f: f.to_owned(),
        val,
    };
    let known = super::state::get(conn, E_FILE, audio_fp, F_PATH)?;
    let mut fields = Vec::new();
    if known != Some(path.value()) {
        fields.push(field(F_PATH, path.value()));
    }
    fields.push(field(F_PRESENT, json!(true)));
    write::stamp(conn, &fields)?;
    Ok(())
}

/// Takes the songs this device only streams out of the library: their rows wait, unlisted, until
/// the songs are restored or purged. Returns how many rows went.
pub fn streamed_left(
    conn: &Connection,
    audio_fps: &[String],
    now: UnixSeconds,
) -> Result<usize, Error> {
    let mut stmt = conn.prepare_cached(
        "UPDATE tracks SET missing_since = ?2
         WHERE audio_fp = ?1 AND file_state = 'streamed' AND missing_since IS NULL",
    )?;
    let mut went = 0;
    for fp in audio_fps {
        went += stmt.execute(params![fp, now])?;
    }
    Ok(went)
}

/// Ends what a stop of the app cut short: the files of these songs went to the Trash and the
/// library was not told yet. A song with a file still on disk is left alone. Returns `false`, with
/// nothing done, when the library folder cannot be reached: then no file is there to be seen.
pub fn finish_leaving(
    conn: &Connection,
    root: &Path,
    audio_fps: &[String],
    now: UnixSeconds,
) -> Result<bool, Error> {
    let tx = conn.unchecked_transaction()?;
    for fp in audio_fps {
        let copies: Vec<(i64, String)> = tx
            .prepare_cached(
                "SELECT id, path FROM tracks WHERE audio_fp = ?1 AND file_state = 'here'",
            )?
            .query_map(params![fp], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<_, _>>()?;
        if copies.iter().any(|(_, path)| Path::new(path).exists()) {
            continue;
        }
        for (id, _) in &copies {
            tx.execute(
                "UPDATE tracks SET missing_since = ?2 WHERE id = ?1 AND missing_since IS NULL",
                params![id, now],
            )?;
        }
        tx.execute(
            "UPDATE file_local SET present = 0 WHERE audio_fp = ?1",
            params![fp],
        )?;
    }
    // Looked at last: the files of a drive that went away meanwhile only seemed to be gone.
    if !root.is_dir() {
        return Ok(false);
    }
    tx.commit()?;
    Ok(true)
}

/// A song the shared library has that this library does not.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Arrival {
    pub audio_fp: String,
    pub path: RelPath,
    /// This device had its file before the song was removed, so it gets a file again even while
    /// new songs stream.
    pub back: bool,
}

impl RelPath {
    /// The folder names and the file name, in order.
    pub fn parts(&self) -> &[String] {
        &self.0
    }
}

/// The songs to fetch so the library has what the shared library has: present there, with a
/// path a file can have, and nothing of them here. A song this library has a record of is not
/// fetched while that record may still find its file (a drive that is unplugged), unless the
/// song was removed here and another device kept it.
pub fn arrivals_wanted(conn: &Connection) -> Result<Vec<Arrival>, Error> {
    if !active(conn)? {
        return Ok(Vec::new());
    }
    let registers = registers(conn, E_FILE)?;
    let had = had(conn)?;
    let mut known = conn.prepare_cached(
        "SELECT COUNT(*), COALESCE(SUM(missing_since IS NULL), 0) FROM tracks WHERE audio_fp = ?1",
    )?;
    let mut out = Vec::new();
    for ((fp, f), val) in &registers {
        if f != F_PRESENT || *val != json!(true) {
            continue;
        }
        let Some(path) = registers
            .get(&(fp.clone(), F_PATH.to_owned()))
            .and_then(RelPath::from_value)
        else {
            continue;
        };
        let (records, there): (i64, i64) =
            known.query_row(params![fp], |r| Ok((r.get(0)?, r.get(1)?)))?;
        let removed_here = had.get(fp).is_some_and(|h| !h.present);
        if there == 0 && (records == 0 || removed_here) {
            out.push(Arrival {
                audio_fp: fp.clone(),
                path,
                back: removed_here,
            });
        }
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

/// Why a song was not moved.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Stayed {
    /// Its file is not where the library last saw it.
    NotThere,
    /// Another file is already at the new path.
    Taken,
    /// The file system refused (a name it does not allow, no permission).
    Refused,
}

impl Move {
    /// Moves the file within the library folder `root`. Never writes over another file.
    pub fn carry_out(&self, root: &Path) -> Result<(), Stayed> {
        let from = self.from.under(root);
        let to = self.to.under(root);
        if !from.is_file() {
            return Err(Stayed::NotThere);
        }
        // On a file system that ignores case, a new spelling of the same name "exists" already:
        // it is the file itself.
        let respelled = self.from.folded() == self.to.folded() && same_file(&from, &to);
        if !respelled && to.symlink_metadata().is_ok() {
            return Err(Stayed::Taken);
        }
        if let Some(folder) = to.parent() {
            crate::apple_double::create_dir_all(folder).map_err(|_| Stayed::Refused)?;
        }
        if respelled {
            return std::fs::rename(&from, &to).map_err(|_| Stayed::Refused);
        }
        // Not a rename: that would replace a file that appeared since the look above.
        crate::fsops::move_to_free_place(&from, &to).map_err(|e| {
            if e.kind() == std::io::ErrorKind::AlreadyExists {
                Stayed::Taken
            } else {
                Stayed::Refused
            }
        })
    }
}

/// Whether two paths that differ only in spelling name one file.
#[cfg(unix)]
fn same_file(a: &Path, b: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    match (a.metadata(), b.metadata()) {
        (Ok(a), Ok(b)) => a.dev() == b.dev() && a.ino() == b.ino(),
        _ => false,
    }
}

/// Windows folders ignore case but not every way of writing an accented letter, so two
/// spellings can be one file or two: they are one when both lead to the same real path.
#[cfg(not(unix))]
fn same_file(a: &Path, b: &Path) -> bool {
    match (a.canonicalize(), b.canonicalize()) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

/// What this device has of a song.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum OnThisDevice {
    File,
    /// It plays from the Remote Library: there is no file to trash.
    Streamed,
    Nothing,
}

/// A song that was removed from the shared library, as a list shows it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Removal {
    pub audio_fp: String,
    pub title: String,
    pub artist: String,
    /// Where it is or was, below the library folder when it is there.
    pub path: String,
    /// The member who removed it, by name.
    pub by: String,
    /// Whether that member is this device.
    pub here: bool,
    pub on_this_device: OnThisDevice,
    /// When they did.
    pub at: UnixSeconds,
}

impl Removal {
    /// The removal `clock` stamps, of the song as the rest describes it.
    fn of(conn: &Connection, me: &str, audio_fp: &str, clock: &str, song: Shown) -> Self {
        let device = clock::device_of(clock);
        Self {
            audio_fp: audio_fp.to_owned(),
            title: song.title,
            artist: song.artist,
            path: song.path,
            by: device.map_or_else(
                || recent::ANOTHER_DEVICE.to_owned(),
                |dev| recent::member_name(conn, dev),
            ),
            here: device == Some(me),
            on_this_device: song.on_this_device,
            at: clock::parse(clock).map_or(0, |(ms, _)| ms / 1000),
        }
    }
}

/// How a removed song is named in a list.
struct Shown {
    title: String,
    artist: String,
    path: String,
    on_this_device: OnThisDevice,
}

/// The names of a removed song this device has nothing of: its row while that is kept, else what
/// the log says.
pub fn removal_shown(
    conn: &Connection,
    root: &Path,
    removal: &LoggedRemoval,
) -> Result<Removal, Error> {
    let row: Option<(String, String, String)> = conn
        .prepare_cached(
            "SELECT title, artist, path FROM tracks WHERE audio_fp = ?1 ORDER BY path LIMIT 1",
        )?
        .query_row(params![removal.audio_fp], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })
        .optional()?;
    let tag = |f: &str| super::state::get_str(conn, E_SONG_TAGS, &removal.audio_fp, f);
    let logged = || {
        removal
            .path
            .as_ref()
            .map_or_else(String::new, |p| p.0.join("/"))
    };
    let shown = match row {
        Some((title, artist, path)) => Shown {
            title,
            artist,
            path: RelPath::below(root, Path::new(&path)).map_or(path, |rel| rel.0.join("/")),
            on_this_device: OnThisDevice::Nothing,
        },
        None => Shown {
            title: tag("title")?.unwrap_or_default(),
            artist: tag("artist")?.unwrap_or_default(),
            path: logged(),
            on_this_device: OnThisDevice::Nothing,
        },
    };
    let me = write::device_id(conn)?;
    Ok(Removal::of(
        conn,
        &me,
        &removal.audio_fp,
        &removal.clock,
        shown,
    ))
}

/// The songs another device removed that are still here, by path.
pub fn removals_waiting(conn: &Connection, root: &Path) -> Result<Vec<Removal>, Error> {
    if !active(conn)? {
        return Ok(Vec::new());
    }
    let removed: Vec<(String, String)> = conn
        .prepare("SELECT id, clock FROM op_state WHERE e = ?1 AND f = ?2 AND val = 'false'")?
        .query_map(params![E_FILE, F_PRESENT], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let me = write::device_id(conn)?;
    let mut out = Vec::new();
    for (fp, at_clock) in removed {
        out.extend(removal_here(conn, root, &me, &fp, &at_clock)?);
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

/// The song `audio_fp`, removed at `clock`, when this device (`me`) still has it.
pub fn removal_here(
    conn: &Connection,
    root: &Path,
    me: &str,
    audio_fp: &str,
    clock: &str,
) -> Result<Option<Removal>, Error> {
    // A kept copy first; else the row of a song this device streams (it has no record of having
    // had a file: it never did).
    let kept = first_copy(
        conn,
        audio_fp,
        "file_state = 'here' AND missing_since IS NULL
         AND EXISTS (SELECT 1 FROM file_local l WHERE l.audio_fp = ?1 AND l.present = 1)",
        OnThisDevice::File,
    )?;
    let copy = match kept {
        Some(copy) => Some(copy),
        None => first_copy(
            conn,
            audio_fp,
            "file_state = 'streamed' AND missing_since IS NULL
             AND NOT EXISTS (SELECT 1 FROM tracks k
                             WHERE k.audio_fp = ?1 AND k.file_state = 'here'
                               AND k.missing_since IS NULL)",
            OnThisDevice::Streamed,
        )?,
    };
    Ok(copy.map(|mut shown| {
        if let Some(rel) = RelPath::below(root, Path::new(&shown.path)) {
            shown.path = rel.0.join("/");
        }
        Removal::of(conn, me, audio_fp, clock, shown)
    }))
}

/// The first copy of a song whose row is as `which` says.
fn first_copy(
    conn: &Connection,
    audio_fp: &str,
    which: &str,
    on_this_device: OnThisDevice,
) -> Result<Option<Shown>, Error> {
    Ok(conn
        .prepare_cached(&format!(
            "SELECT title, artist, path FROM tracks
             WHERE audio_fp = ?1 AND {which} ORDER BY path LIMIT 1"
        ))?
        .query_row(params![audio_fp], |r| {
            Ok(Shown {
                title: r.get(0)?,
                artist: r.get(1)?,
                path: r.get(2)?,
                on_this_device,
            })
        })
        .optional()?)
}

/// Keeps songs another device removed: they are present again for everyone, and a device that
/// no longer has one gets it back. Songs that are not waiting are left alone. Returns how many
/// were kept.
pub fn keep(conn: &Connection, root: &Path, audio_fps: &[String]) -> Result<usize, Error> {
    let tx = conn.unchecked_transaction()?;
    let waiting = removals_waiting(&tx, root)?;
    let fields: Vec<Field> = waiting
        .iter()
        .filter(|w| audio_fps.contains(&w.audio_fp))
        .map(|w| Field {
            e: E_FILE.to_owned(),
            id: w.audio_fp.clone(),
            f: F_PRESENT.to_owned(),
            val: json!(true),
        })
        .collect();
    write::stamp(&tx, &fields)?;
    tx.commit()?;
    Ok(fields.len())
}

/// Whether this library has a file of the song.
pub fn has_file(conn: &Connection, audio_fp: &str) -> Result<bool, Error> {
    Ok(!copies_here(conn, &[audio_fp.to_owned()])?.is_empty())
}

/// Every copy this library has of the audio in `audio_fps`, as `(track id, file)`.
pub fn copies_here(conn: &Connection, audio_fps: &[String]) -> Result<Vec<(i64, PathBuf)>, Error> {
    let mut stmt = conn.prepare_cached(
        "SELECT id, path FROM tracks
         WHERE audio_fp = ?1 AND missing_since IS NULL AND file_state = 'here'",
    )?;
    let mut out = Vec::new();
    for fp in audio_fps {
        let rows = stmt.query_map(params![fp], |r| {
            Ok((r.get::<_, i64>(0)?, PathBuf::from(r.get::<_, String>(1)?)))
        })?;
        for row in rows {
            out.push(row?);
        }
    }
    Ok(out)
}
