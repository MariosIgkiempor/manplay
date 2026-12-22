//! Writing ops: the one path every shared edit takes.

use rusqlite::{Connection, params};
use serde_json::{Value, json};

use super::clock;
use super::ops::{
    E_SMART_FOLDER, F_DELETE, F_MERGE, F_NAME, F_POS, F_PRESENT, F_RULES, FORMAT, Op, member_id,
};
use super::state;
use crate::db;
use crate::error::Error;

pub(crate) const SETTING_DEVICE_ID: &str = "device_id";

/// A fresh time-ordered UUID for a tag, playlist or smart playlist.
pub fn new_uid() -> String {
    uuid::Uuid::now_v7().to_string()
}

/// This device's ID, made on first use.
pub fn device_id(conn: &Connection) -> Result<String, Error> {
    if let Some(id) = db::get_setting(conn, SETTING_DEVICE_ID)? {
        return Ok(id);
    }
    let id = new_uid();
    db::set_setting(conn, SETTING_DEVICE_ID, Some(&id))?;
    Ok(id)
}

/// Scope for new tags and playlists: `shared` unless the library's setting says `local`
/// (`settings.rs`).
pub fn default_scope(conn: &Connection) -> Result<&'static str, Error> {
    Ok(super::settings::default_scope(conn)?.as_str())
}

/// `shared` or `local` from a caller; anything else is refused.
pub fn scope_of(label: &str) -> Result<&'static str, Error> {
    match label {
        "shared" => Ok("shared"),
        "local" => Ok("local"),
        _ => Err(Error::Msg(format!("Unknown scope: {label}."))),
    }
}

/// Sets the scope new tags and playlists get: for everyone inside a library.
pub fn set_default_scope(conn: &Connection, scope: &str) -> Result<(), Error> {
    let scope = super::settings::ItemScope::parse(scope_of(scope)?)
        .ok_or_else(|| Error::Msg(format!("Unknown scope: {scope}.")))?;
    super::settings::set(conn, &super::settings::LibrarySetting::DefaultScope(scope))
}

/// Whether library data is being shared: some destination holds this device's library, or the
/// library folder does. Until then no edit writes an op.
pub fn active(conn: &Connection) -> Result<bool, Error> {
    Ok(conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM sync_targets WHERE role = ?2)
             OR EXISTS (SELECT 1 FROM settings WHERE key = ?1 AND value = '1')",
        params![
            super::membership::SETTING_IN_FOLDER,
            db::TargetRole::RemoteLibrary
        ],
        |r| r.get(0),
    )?)
}

/// An op before it has a clock.
#[derive(Debug, Clone)]
pub struct NewOp {
    pub e: &'static str,
    pub id: String,
    pub f: &'static str,
    pub val: Value,
}

/// Ops collected by one edit, written together with it. Does nothing when library data is not
/// being shared, so callers never check.
pub struct Batch {
    on: bool,
    ops: Vec<NewOp>,
}

impl Batch {
    pub fn new(conn: &Connection) -> Result<Self, Error> {
        Ok(Self {
            on: active(conn)?,
            ops: Vec::new(),
        })
    }

    pub fn is_on(&self) -> bool {
        self.on
    }

    /// How many ops are waiting to be written.
    pub fn len(&self) -> usize {
        self.ops.len()
    }

    fn push(&mut self, e: &'static str, id: &str, f: &'static str, val: Value) {
        if self.on {
            self.ops.push(NewOp {
                e,
                id: id.to_owned(),
                f,
                val,
            });
        }
    }

    /// A tag was created or renamed (`name` is the full path).
    pub fn tag(&mut self, uid: &str, name: &str) {
        self.push("tag", uid, F_NAME, json!(name));
    }

    pub fn tag_deleted(&mut self, uid: &str) {
        self.push("tag", uid, F_DELETE, Value::Null);
    }

    /// A deleted item was taken back: its tombstone is replaced by `false`.
    pub fn restored(&mut self, e: &'static str, uid: &str) {
        self.push(e, uid, F_DELETE, json!(false));
    }

    /// A tag was merged into another: it is gone and its uid means `into` from now on.
    pub fn tag_merged(&mut self, uid: &str, into: &str) {
        self.push("tag", uid, F_MERGE, json!(into));
    }

    pub fn playlist_merged(&mut self, uid: &str, into: &str) {
        self.push("playlist", uid, F_MERGE, json!(into));
    }

    pub fn smart_playlist_merged(&mut self, uid: &str, into: &str) {
        self.push("smart_playlist", uid, F_MERGE, json!(into));
    }

    pub fn track_tag(&mut self, tag_uid: &str, audio_fp: &str, present: bool) {
        if !audio_fp.is_empty() {
            self.push(
                "track_tag",
                &member_id(tag_uid, audio_fp),
                F_PRESENT,
                json!(present),
            );
        }
    }

    pub fn playlist(&mut self, uid: &str, name: &str) {
        self.push("playlist", uid, F_NAME, json!(name));
    }

    pub fn playlist_deleted(&mut self, uid: &str) {
        self.push("playlist", uid, F_DELETE, Value::Null);
    }

    /// A song joined a playlist at `pos`.
    pub fn playlist_add(&mut self, playlist_uid: &str, audio_fp: &str, pos: &str) {
        if !audio_fp.is_empty() {
            let id = member_id(playlist_uid, audio_fp);
            self.push("playlist_track", &id, F_PRESENT, json!(true));
            self.push("playlist_track", &id, F_POS, json!(pos));
        }
    }

    /// A song already in a playlist moved to `pos`.
    pub fn playlist_move(&mut self, playlist_uid: &str, audio_fp: &str, pos: &str) {
        if !audio_fp.is_empty() {
            self.push(
                "playlist_track",
                &member_id(playlist_uid, audio_fp),
                F_POS,
                json!(pos),
            );
        }
    }

    pub fn playlist_remove(&mut self, playlist_uid: &str, audio_fp: &str) {
        if !audio_fp.is_empty() {
            self.push(
                "playlist_track",
                &member_id(playlist_uid, audio_fp),
                F_PRESENT,
                json!(false),
            );
        }
    }

    /// A smart playlist was created or changed. `rules` has tags by uid.
    pub fn smart_playlist(&mut self, uid: &str, name: &str, rules: &Value) {
        self.push("smart_playlist", uid, F_NAME, json!(name));
        self.push("smart_playlist", uid, F_RULES, rules.clone());
    }

    /// Only the name of a smart playlist changed.
    pub fn smart_playlist_name(&mut self, uid: &str, name: &str) {
        self.push("smart_playlist", uid, F_NAME, json!(name));
    }

    pub fn smart_playlist_rules(&mut self, uid: &str, rules: &Value) {
        self.push("smart_playlist", uid, F_RULES, rules.clone());
    }

    pub fn smart_playlist_deleted(&mut self, uid: &str) {
        self.push("smart_playlist", uid, F_DELETE, Value::Null);
    }

    /// One field of a smart playlist folder (`smart_tree/store.rs`).
    pub fn smart_folder(&mut self, uid: &str, field: &'static str, val: Value) {
        self.push(E_SMART_FOLDER, uid, field, val);
    }

    pub fn smart_folder_deleted(&mut self, uid: &str) {
        self.push(E_SMART_FOLDER, uid, F_DELETE, Value::Null);
    }

    /// Where a smart playlist or a folder is changed: the folder it is in, or its place there.
    pub fn placed(&mut self, e: &'static str, uid: &str, field: &'static str, val: Value) {
        self.push(e, uid, field, val);
    }

    /// A tag's icon or an item's export name (`labels.rs`) changed; `val` is `null` when cleared.
    pub fn label(&mut self, e: &'static str, uid: &str, f: &'static str, val: Value) {
        self.push(e, uid, f, val);
    }

    /// A value of the Tag Database was added or removed by hand. Values compare ignoring case,
    /// so the id is lower case and the spelling travels as the `name`.
    pub fn custom_value(&mut self, field: &str, value: &str, present: bool) {
        let id = format!("{field}/{}", value.to_lowercase());
        if present {
            self.push("tag_custom", &id, F_NAME, json!(value));
        }
        self.push("tag_custom", &id, F_PRESENT, json!(present));
    }

    /// One field of a song's analysis (see the `A_*` constants).
    pub fn analysis(&mut self, audio_fp: &str, field: &'static str, val: Value) {
        if !audio_fp.is_empty() {
            self.push("analysis", audio_fp, field, val);
        }
    }

    /// One field of a song's cues (`cues.rs`).
    pub fn cues(&mut self, audio_fp: &str, field: &'static str, val: Value) {
        self.push(super::cues::E_CUES, audio_fp, field, val);
    }

    /// Writes the ops. Call inside the transaction of the edit they describe.
    pub fn commit(self, conn: &Connection) -> Result<(), Error> {
        if self.ops.is_empty() {
            return Ok(());
        }
        record(conn, &self.ops)
    }

    /// Writes the ops without listing them in the edit history: they say what the library already
    /// held when sharing was switched on, not that anyone changed it.
    pub fn commit_unlisted(self, conn: &Connection) -> Result<(), Error> {
        if self.ops.is_empty() {
            return Ok(());
        }
        stamp_as(conn, &fields_of(&self.ops), Listed::No).map(|_| ())
    }
}

/// Whether an op goes into the edit history (`history.rs`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Listed {
    Yes,
    No,
}

fn fields_of(ops: &[NewOp]) -> Vec<Field> {
    ops.iter()
        .map(|new| Field {
            e: new.e.to_owned(),
            id: new.id.clone(),
            f: new.f.to_owned(),
            val: new.val.clone(),
        })
        .collect()
}

/// Stamps `ops`, appends them to the local log and applies them to the register store, in the
/// caller's transaction.
pub fn record(conn: &Connection, ops: &[NewOp]) -> Result<(), Error> {
    stamp(conn, &fields_of(ops)).map(|_| ())
}

/// A value for one field of one entity, before it has a clock. Unlike [`NewOp`] its entity and
/// field can be ones read from another device's op.
#[derive(Debug, Clone, PartialEq)]
pub struct Field {
    pub e: String,
    pub id: String,
    pub f: String,
    pub val: Value,
}

/// Stamps `fields` as this device's ops, appends them to the local log and the register store,
/// and returns them. Rows are not touched: the caller changes them itself, or rebuilds them with
/// `apply::materialize`.
pub fn stamp(conn: &Connection, fields: &[Field]) -> Result<Vec<Op>, Error> {
    stamp_as(conn, fields, Listed::Yes)
}

fn stamp_as(conn: &Connection, fields: &[Field], listed: Listed) -> Result<Vec<Op>, Error> {
    let dev = device_id(conn)?;
    let mut hlc = clock::load(conn)?;
    let now = clock::now_ms();
    let mut stamped = Vec::with_capacity(fields.len());
    for field in fields {
        let (ms, counter) = hlc.tick(now);
        stamped.push(append(
            conn,
            clock::format(ms, counter, &dev),
            &dev,
            field,
            listed,
        )?);
    }
    clock::save(conn, hlc)?;
    Ok(stamped)
}

/// How many ops [`stamp_early`] has made on this device; the next one's clock comes from it.
const SETTING_EARLY_OPS: &str = "libsync_early_ops";

/// Whether `clock` is one [`stamp_early`] gave: it says what a library simply had, not that
/// someone changed something.
pub fn is_early(clock: &str) -> bool {
    // Any real clock is a time after 2001.
    const EARLIEST_EDIT_MS: i64 = 1_000_000_000_000;
    clock::parse(clock).is_none_or(|(ms, ..)| ms < EARLIEST_EDIT_MS)
}

/// Like [`stamp`], for what the library simply has rather than what someone just changed: the
/// clocks are older than any edit's, so an edit made on any device at any time wins over them,
/// and they never win over a value the register store already has.
pub fn stamp_early(conn: &Connection, fields: &[Field]) -> Result<Vec<Op>, Error> {
    const PER_MS: u64 = 10_000;
    let dev = device_id(conn)?;
    let mut made: u64 = db::get_setting(conn, SETTING_EARLY_OPS)?
        .and_then(|raw| raw.parse().ok())
        .unwrap_or(0);
    let mut stamped = Vec::with_capacity(fields.len());
    for field in fields {
        let ms = i64::try_from(made / PER_MS + 1).unwrap_or(i64::MAX);
        let counter = u32::try_from(made % PER_MS).unwrap_or(0);
        made += 1;
        stamped.push(append(
            conn,
            clock::format(ms, counter, &dev),
            &dev,
            field,
            Listed::No,
        )?);
    }
    db::set_setting(conn, SETTING_EARLY_OPS, Some(&made.to_string()))?;
    Ok(stamped)
}

/// Makes one op with the clock it was given. The only place an op is made.
fn append(
    conn: &Connection,
    clock: String,
    dev: &str,
    field: &Field,
    listed: Listed,
) -> Result<Op, Error> {
    let op = Op {
        v: FORMAT,
        clock,
        dev: dev.to_owned(),
        e: field.e.clone(),
        id: field.id.clone(),
        f: field.f.clone(),
        val: field.val.clone(),
    };
    let val = serde_json::to_string(&op.val).map_err(|e| Error::Msg(e.to_string()))?;
    conn.prepare_cached(
        "INSERT INTO oplog (clock, dev, e, id, f, val, uploaded) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0)",
    )?
    .execute(params![op.clock, op.dev, op.e, op.id, op.f, val])?;
    let prev = if listed == Listed::Yes {
        state::get(conn, &op.e, &op.id, &op.f)?
            .map(|prev| serde_json::to_string(&prev))
            .transpose()
            .map_err(|e| Error::Msg(e.to_string()))?
    } else {
        None
    };
    if state::put(conn, &op)? && listed == Listed::Yes {
        super::history::note(conn, &op, prev.as_deref(), None)?;
    }
    Ok(op)
}
