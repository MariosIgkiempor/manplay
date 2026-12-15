//! Hot cues and the start cue, shared between devices. The only writer of the `cues` table, of
//! `analysis.cues_edited` and of `cues_unshared`.
//!
//! A song's cues are one `cues` entity named by its `audio_fp`, with a field for each pad and one
//! for the memory cues, so pads set on two devices at once both stay.
//!
//! Cues a device had before it shared them are a *set*: they are never mixed pad by pad with
//! another device's. A copy of them waits in `cues_unshared` until a sync has shown what the
//! shared library has for the song ([`settle`]). When that is something else, the shared cues are
//! used and the copy is offered to the user. See `docs/plans/shared-library/10-cues.md`.

use std::collections::{BTreeMap, BTreeSet};

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::clock;
use super::entities;
use super::ops::{Entity, FORMAT, Op};
use super::state;
use super::write::{self, Batch, Field};
use crate::db::{self, Cue};
use crate::error::Error;

pub const E_CUES: &str = "cues";
/// The list of memory cues.
pub const F_MEMORY: &str = "memory";
const PAD_FIELDS: [&str; 8] = [
    "pad_0", "pad_1", "pad_2", "pad_3", "pad_4", "pad_5", "pad_6", "pad_7",
];

/// Two times closer than this are the same cue: a time read back from JSON can differ in its
/// last digit.
const SAME_SECONDS: f64 = 0.000_5;

/// A hot cue pad, A to H.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(try_from = "u8")]
pub struct Pad(u8);

impl TryFrom<u8> for Pad {
    type Error = String;

    fn try_from(slot: u8) -> Result<Self, Self::Error> {
        if usize::from(slot) < PAD_FIELDS.len() {
            Ok(Self(slot))
        } else {
            Err(format!("There is no pad {slot}."))
        }
    }
}

impl Pad {
    fn index(self) -> usize {
        usize::from(self.0)
    }
}

/// The cue on a pad.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PadCue {
    /// Seconds.
    pub start: f64,
    #[serde(default)]
    pub name: String,
    /// `#rrggbb`, or empty for the player's default.
    #[serde(default)]
    pub color: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MemoryCue {
    /// Seconds.
    pub start: f64,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub color: String,
    /// The cue the song starts from (`db::Cue::main`).
    #[serde(default)]
    pub main: bool,
}

/// One change to a song's cues. What it does not name stays as it is.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CueEdit {
    /// Sets a pad, or clears it with `None`.
    Pad { pad: Pad, cue: Option<PadCue> },
    /// Replaces the memory cues.
    Memory { cues: Vec<MemoryCue> },
}

/// Every cue of a song.
#[derive(Debug, Clone, Default)]
struct CueSet {
    pads: [Option<PadCue>; 8],
    memory: Vec<MemoryCue>,
}

fn sound_time(start: f64) -> bool {
    start.is_finite() && start >= 0.0
}

fn same_time(a: f64, b: f64) -> bool {
    (a - b).abs() < SAME_SECONDS
}

impl CueSet {
    fn of(cues: &[Cue]) -> Self {
        let mut set = Self::default();
        for cue in cues {
            match cue.slot {
                None => set.memory.push(MemoryCue {
                    start: cue.start,
                    name: cue.name.clone(),
                    color: cue.color.clone(),
                    main: cue.main,
                }),
                Some(slot) => {
                    if let Some(pad) = set.pads.get_mut(usize::from(slot)) {
                        *pad = Some(PadCue {
                            start: cue.start,
                            name: cue.name.clone(),
                            color: cue.color.clone(),
                        });
                    }
                }
            }
        }
        set
    }

    fn cues(&self) -> Vec<Cue> {
        let pads = (0_u8..).zip(&self.pads).filter_map(|(slot, pad)| {
            pad.as_ref().map(|p| Cue {
                slot: Some(slot),
                start: p.start,
                name: p.name.clone(),
                color: p.color.clone(),
                main: false,
            })
        });
        let memory = self.memory.iter().map(|m| Cue {
            slot: None,
            start: m.start,
            name: m.name.clone(),
            color: m.color.clone(),
            main: m.main,
        });
        pads.chain(memory).collect()
    }

    /// The set as the shared library holds it: `None` when it has never heard of the song's cues.
    /// A value that makes no sense counts as no cue.
    fn shared(conn: &Connection, audio_fp: &str) -> Result<Option<Self>, Error> {
        let mut known = false;
        let mut set = Self::default();
        for (field, pad) in PAD_FIELDS.iter().zip(&mut set.pads) {
            if let Some(val) = state::get(conn, E_CUES, audio_fp, field)? {
                known = true;
                *pad = serde_json::from_value::<Option<PadCue>>(val)
                    .ok()
                    .flatten()
                    .filter(|p| sound_time(p.start));
            }
        }
        if let Some(val) = state::get(conn, E_CUES, audio_fp, F_MEMORY)? {
            known = true;
            set.memory = serde_json::from_value::<Option<Vec<MemoryCue>>>(val)
                .ok()
                .flatten()
                .unwrap_or_default();
            set.memory.retain(|m| sound_time(m.start));
        }
        Ok(known.then_some(set))
    }

    /// The set this device shows and exports: `None` when no cues were ever set for the song.
    fn here(conn: &Connection, audio_fp: &str) -> Result<Option<Self>, Error> {
        Ok(db::cues_of(conn, audio_fp)?.map(|cues| Self::of(&cues)))
    }

    /// Whether the two are the same cues, in whatever order the memory cues are listed.
    fn same(&self, other: &Self) -> bool {
        let pads = self
            .pads
            .iter()
            .zip(&other.pads)
            .all(|(a, b)| match (a, b) {
                (None, None) => true,
                (Some(a), Some(b)) => {
                    same_time(a.start, b.start) && a.name == b.name && a.color == b.color
                }
                _ => false,
            });
        pads && self.memory.len() == other.memory.len()
            && self.memory.iter().all(|a| {
                other.memory.iter().any(|b| {
                    same_time(a.start, b.start)
                        && a.name == b.name
                        && a.color == b.color
                        && a.main == b.main
                })
            })
    }

    /// The whole set as edits: every pad, empty ones too, and the memory cues.
    fn edits(&self) -> Vec<CueEdit> {
        (0_u8..)
            .zip(&self.pads)
            .map(|(slot, cue)| CueEdit::Pad {
                pad: Pad(slot),
                cue: cue.clone(),
            })
            .chain([CueEdit::Memory {
                cues: self.memory.clone(),
            }])
            .collect()
    }

    fn apply(&mut self, edit: &CueEdit) {
        match edit {
            CueEdit::Pad { pad, cue } => {
                if let Some(slot) = self.pads.get_mut(pad.index()) {
                    slot.clone_from(cue);
                }
            }
            CueEdit::Memory { cues } => self.memory.clone_from(cues),
        }
    }
}

impl CueEdit {
    /// The edit with its names trimmed and one start cue at most; refused when a time is not one.
    fn checked(&self) -> Result<Self, Error> {
        let refuse = |start: f64| {
            if sound_time(start) {
                Ok(())
            } else {
                Err(Error::Msg("A cue cannot be at that time.".into()))
            }
        };
        match self {
            Self::Pad { pad, cue } => {
                if let Some(cue) = cue {
                    refuse(cue.start)?;
                }
                Ok(Self::Pad {
                    pad: *pad,
                    cue: cue.as_ref().map(|c| PadCue {
                        name: c.name.trim().to_owned(),
                        ..c.clone()
                    }),
                })
            }
            Self::Memory { cues } => {
                let mut main_seen = false;
                let mut kept = Vec::with_capacity(cues.len());
                for cue in cues {
                    refuse(cue.start)?;
                    let main = cue.main && !main_seen;
                    main_seen |= main;
                    kept.push(MemoryCue {
                        name: cue.name.trim().to_owned(),
                        main,
                        ..cue.clone()
                    });
                }
                Ok(Self::Memory { cues: kept })
            }
        }
    }

    /// The field of the `cues` entity this edit sets, and its value.
    fn field(&self) -> Result<(&'static str, Value), Error> {
        let (field, val) = match self {
            Self::Pad { pad, cue } => (
                PAD_FIELDS.get(pad.index()).copied().unwrap_or(F_MEMORY),
                serde_json::to_value(cue),
            ),
            Self::Memory { cues } => (F_MEMORY, serde_json::to_value(cues)),
        };
        Ok((field, val.map_err(|e| Error::Msg(e.to_string()))?))
    }
}

/// Makes the song's rows `set`, and marks its cues as set in manplay.
fn write_rows(conn: &Connection, audio_fp: &str, set: &CueSet) -> Result<(), Error> {
    let analysed: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM analysis WHERE audio_fp = ?1)",
        params![audio_fp],
        |r| r.get(0),
    )?;
    if !analysed {
        // A row made here alone would look as if the shared analysis had been taken in already
        // (`entities::materialize_waiting_analysis`).
        entities::materialize_analysis(conn, audio_fp)?;
    }
    conn.execute(
        "INSERT INTO analysis (audio_fp, version, analyzed_at, cues_edited) VALUES (?1, 0, 0, 1)
         ON CONFLICT(audio_fp) DO UPDATE SET cues_edited = 1",
        params![audio_fp],
    )?;
    conn.execute("DELETE FROM cues WHERE audio_fp = ?1", params![audio_fp])?;
    let mut insert = conn.prepare_cached(
        "INSERT INTO cues (audio_fp, slot, start, name, color, main)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
    )?;
    for c in set.cues() {
        insert.execute(params![audio_fp, c.slot, c.start, c.name, c.color, c.main])?;
    }
    Ok(())
}

/// A person's edits to a song's cues: writes the rows, and ops when the library is shared.
pub fn edit(conn: &mut Connection, audio_fp: &str, edits: &[CueEdit]) -> Result<(), Error> {
    let tx = conn.transaction()?;
    edit_in(&tx, audio_fp, edits)?;
    tx.commit()?;
    Ok(())
}

/// [`edit`] inside a transaction the caller already has.
fn edit_in(conn: &Connection, audio_fp: &str, edits: &[CueEdit]) -> Result<(), Error> {
    if audio_fp.is_empty() {
        return Err(Error::Msg(
            "This song has no audio to keep cues for.".into(),
        ));
    }
    let edits = edits
        .iter()
        .map(CueEdit::checked)
        .collect::<Result<Vec<_>, _>>()?;
    let before = CueSet::here(conn, audio_fp)?;
    let mut set = before.clone().unwrap_or_default();
    for edit in &edits {
        set.apply(edit);
    }
    write_rows(conn, audio_fp, &set)?;
    let mut ops = Batch::new(conn)?;
    if !ops.is_on() {
        return Ok(());
    }
    // The first the others hear of cues this device already had: they go as a whole, so they are
    // not mixed with another device's, after the set they were (`keep_replaced` goes by that).
    let first_word = match before {
        Some(had) if CueSet::shared(conn, audio_fp)?.is_none() => {
            send_first(conn, audio_fp, &had)?;
            true
        }
        _ => false,
    };
    for edit in if first_word { set.edits() } else { edits } {
        let (field, val) = edit.field()?;
        ops.cues(audio_fp, field, val);
    }
    ops.commit(conn)
}

/// Gives the audio `to` the cues of `from`, unless it has its own. Other devices follow.
pub fn carry(conn: &Connection, from: &str, to: &str) -> Result<bool, Error> {
    if CueSet::here(conn, to)?.is_some() {
        return Ok(false);
    }
    let Some(set) = CueSet::here(conn, from)? else {
        return Ok(false);
    };
    edit_in(conn, to, &set.edits())?;
    Ok(true)
}

/// Moves this device's cues from the audio `old` to `new`, which is the same audio under a new
/// name (`remap.rs`); `rename_analysis` moves the analysis in between. Cues `new` has stay.
pub fn rename(
    conn: &Connection,
    old: &str,
    new: &str,
    rename_analysis: impl FnOnce() -> Result<(), Error>,
) -> Result<(), Error> {
    let moving = match CueSet::here(conn, new)? {
        Some(_) => None,
        None => CueSet::here(conn, old)?,
    };
    rename_analysis()?;
    if let Some(set) = moving {
        write_rows(conn, new, &set)?;
    }
    conn.execute("DELETE FROM cues WHERE audio_fp = ?1", params![old])?;
    conn.execute(
        "UPDATE OR IGNORE cues_unshared SET audio_fp = ?2 WHERE audio_fp = ?1",
        params![old, new],
    )?;
    conn.execute(
        "DELETE FROM cues_unshared WHERE audio_fp = ?1",
        params![old],
    )?;
    Ok(())
}

// ---- from the log -----------------------------------------------------------------

/// Makes a song's rows match the registers. Nothing happens for audio the library does not have
/// (the registers wait, see [`materialize_waiting`]) or whose cues nobody shared.
pub fn materialize(conn: &Connection, audio_fp: &str) -> Result<(), Error> {
    let present: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM tracks WHERE audio_fp = ?1)",
        params![audio_fp],
        |r| r.get(0),
    )?;
    if !present || audio_fp.is_empty() {
        return Ok(());
    }
    if let Some(set) = CueSet::shared(conn, audio_fp)? {
        write_rows(conn, audio_fp, &set)?;
    }
    Ok(())
}

/// Shared cues of songs that show none here: the song arrived after them, or an older manplay
/// read them and did not know what they were.
pub fn materialize_waiting(conn: &Connection) -> Result<usize, Error> {
    let fps: Vec<String> = conn
        .prepare(
            "SELECT DISTINCT s.id FROM op_state s
             WHERE s.e = ?1 AND EXISTS (SELECT 1 FROM tracks t WHERE t.audio_fp = s.id)
               AND NOT EXISTS (SELECT 1 FROM analysis a
                               WHERE a.audio_fp = s.id AND a.cues_edited = 1)",
        )?
        .query_map(params![E_CUES], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    for fp in &fps {
        materialize(conn, fp)?;
    }
    Ok(fps.len())
}

// ---- cues from before they were shared --------------------------------------------

/// Where a copy in `cues_unshared` stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Copy {
    /// No sync has shown yet what the shared library has for the song.
    Waiting,
    /// The shared library has other cues, which are used; these are offered to the user.
    Offered,
}

fn put_copy(conn: &Connection, audio_fp: &str, set: &CueSet, copy: Copy) -> Result<(), Error> {
    let cues = serde_json::to_string(&set.cues()).map_err(|e| Error::Msg(e.to_string()))?;
    conn.execute(
        "INSERT INTO cues_unshared (audio_fp, cues, offered) VALUES (?1, ?2, ?3)
         ON CONFLICT(audio_fp) DO UPDATE SET cues = excluded.cues, offered = excluded.offered",
        params![audio_fp, cues, copy == Copy::Offered],
    )?;
    Ok(())
}

fn drop_copy(conn: &Connection, audio_fp: &str) -> Result<(), Error> {
    conn.execute(
        "DELETE FROM cues_unshared WHERE audio_fp = ?1",
        params![audio_fp],
    )?;
    Ok(())
}

fn copies(conn: &Connection, copy: Copy) -> Result<Vec<(String, CueSet)>, Error> {
    let rows: Vec<(String, String)> = conn
        .prepare("SELECT audio_fp, cues FROM cues_unshared WHERE offered = ?1 ORDER BY audio_fp")?
        .query_map(params![copy == Copy::Offered], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })?
        .collect::<Result<_, _>>()?;
    rows.into_iter()
        .map(|(fp, raw)| {
            let cues: Vec<Cue> =
                serde_json::from_str(&raw).map_err(|e| Error::Msg(e.to_string()))?;
            Ok((fp, CueSet::of(&cues)))
        })
        .collect()
}

/// Sends a whole set as what the library simply had: any edit, made at any time, wins over it,
/// and between two devices' first words one wins every field, as each is stamped in one go.
fn send_first(conn: &Connection, audio_fp: &str, set: &CueSet) -> Result<(), Error> {
    let fields = set
        .edits()
        .iter()
        .map(|edit| {
            let (field, val) = edit.field()?;
            Ok(Field {
                e: E_CUES.to_owned(),
                id: audio_fp.to_owned(),
                f: field.to_owned(),
                val,
            })
        })
        .collect::<Result<Vec<_>, Error>>()?;
    write::stamp_early(conn, &fields)?;
    drop_copy(conn, audio_fp)
}

/// The library is about to be shared: sets aside a copy of every song's cues the shared library
/// does not already agree with.
pub fn wait_for_library(conn: &Connection) -> Result<(), Error> {
    let fps: Vec<String> = conn
        .prepare("SELECT audio_fp FROM analysis WHERE cues_edited = 1 AND audio_fp <> ''")?
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    for fp in fps {
        let Some(set) = CueSet::here(conn, &fp)? else {
            continue;
        };
        if CueSet::shared(conn, &fp)?.is_none_or(|shared| !shared.same(&set)) {
            put_copy(conn, &fp, &set, Copy::Waiting)?;
        }
    }
    Ok(())
}

/// After a sync that took in everything the others wrote: decides what happens to each song's
/// cues from before sharing. Sent when the shared library has none; done when it has the same;
/// otherwise the shared ones are used and these are offered.
pub fn settle(conn: &Connection) -> Result<(), Error> {
    for (fp, set) in copies(conn, Copy::Waiting)? {
        match CueSet::shared(conn, &fp)? {
            None => send_first(conn, &fp, &set)?,
            Some(shared) => {
                materialize(conn, &fp)?;
                if shared.same(&set) {
                    drop_copy(conn, &fp)?;
                } else {
                    put_copy(conn, &fp, &set, Copy::Offered)?;
                }
            }
        }
    }
    Ok(())
}

/// This device is leaving the library: a set still waiting that the shared library's replaced
/// here is offered; the others are what the song has.
pub fn stop_waiting(conn: &Connection) -> Result<(), Error> {
    for (fp, set) in copies(conn, Copy::Waiting)? {
        if CueSet::here(conn, &fp)?.is_none_or(|here| here.same(&set)) {
            drop_copy(conn, &fp)?;
        } else {
            put_copy(conn, &fp, &set, Copy::Offered)?;
        }
    }
    Ok(())
}

/// The cues `ops` may replace without their device having seen them: both devices sent a first
/// word for the song before either read the other's. Ask before the ops are applied, then call
/// [`keep_replaced`].
pub fn at_risk(conn: &Connection, ops: &[Op]) -> Result<BTreeMap<String, Vec<Cue>>, Error> {
    let mut out = BTreeMap::new();
    let first_words: BTreeSet<&str> = ops
        .iter()
        .filter(|op| op.v <= FORMAT && op.entity() == Entity::Cues && write::is_early(&op.clock))
        .map(|op| op.id.as_str())
        .collect();
    if first_words.is_empty() {
        return Ok(out);
    }
    let me = write::device_id(conn)?;
    for fp in first_words {
        let clocks: Vec<String> = conn
            .prepare_cached("SELECT clock FROM op_state WHERE e = ?1 AND id = ?2")?
            .query_map(params![E_CUES, fp], |r| r.get(0))?
            .collect::<Result<_, _>>()?;
        let ours = clocks
            .iter()
            .any(|clock| clock::device_of(clock) == Some(me.as_str()));
        if ours && let Some(set) = CueSet::shared(conn, fp)? {
            out.insert(fp.to_owned(), set.cues());
        }
    }
    Ok(out)
}

/// Offers the sets of [`at_risk`] that the ops did replace.
pub fn keep_replaced(conn: &Connection, sets: &BTreeMap<String, Vec<Cue>>) -> Result<(), Error> {
    for (fp, cues) in sets {
        let before = CueSet::of(cues);
        if CueSet::shared(conn, fp)?.is_some_and(|now| !now.same(&before)) {
            put_copy(conn, fp, &before, Copy::Offered)?;
        }
    }
    Ok(())
}

/// A song with two sets of cues: the ones in use and the ones this device had.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Differing {
    pub audio_fp: String,
    /// A song of the library with that audio.
    pub track_id: i64,
    /// What this device had.
    pub own: Vec<Cue>,
    /// What the shared library has, and this device uses.
    pub used: Vec<Cue>,
}

/// The songs whose cues from before sharing wait for the user. Songs that left the library, and
/// songs whose cues have become the same since, are left out.
pub fn differing(conn: &Connection) -> Result<Vec<Differing>, Error> {
    let mut out = Vec::new();
    for (fp, own) in copies(conn, Copy::Offered)? {
        let track: Option<i64> = conn
            .query_row(
                "SELECT MIN(id) FROM tracks WHERE audio_fp = ?1",
                params![fp],
                |r| r.get(0),
            )
            .optional()?
            .flatten();
        let used = CueSet::here(conn, &fp)?.unwrap_or_default();
        if let Some(track_id) = track
            && !used.same(&own)
        {
            out.push(Differing {
                audio_fp: fp,
                track_id,
                own: own.cues(),
                used: used.cues(),
            });
        }
    }
    Ok(out)
}

/// Which of a song's two sets to use from now on, on every device.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Keep {
    /// The ones this device had.
    Own,
    /// The ones in use.
    Used,
}

/// Settles the offered songs among `audio_fps`.
pub fn choose(conn: &mut Connection, audio_fps: &[String], keep: Keep) -> Result<(), Error> {
    let tx = conn.transaction()?;
    for (fp, own) in copies(&tx, Copy::Offered)? {
        if !audio_fps.contains(&fp) {
            continue;
        }
        if keep == Keep::Own {
            edit_in(&tx, &fp, &own.edits())?;
        }
        drop_copy(&tx, &fp)?;
    }
    tx.commit()?;
    Ok(())
}

/// A song as [`choose`] met it, to put back.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Unchosen {
    pub audio_fp: String,
    pub own: Vec<Cue>,
    pub used: Vec<Cue>,
}

/// Takes a [`choose`] back: the songs use `used` again and are offered `own`.
pub fn unchoose(conn: &mut Connection, songs: &[Unchosen]) -> Result<(), Error> {
    let tx = conn.transaction()?;
    for song in songs {
        let used = CueSet::of(&song.used);
        if !CueSet::here(&tx, &song.audio_fp)?.is_some_and(|here| here.same(&used)) {
            edit_in(&tx, &song.audio_fp, &used.edits())?;
        }
        put_copy(&tx, &song.audio_fp, &CueSet::of(&song.own), Copy::Offered)?;
    }
    tx.commit()?;
    Ok(())
}
