//! What this device keeps about each Backup in its database: the files it put there
//! (`backup_files`) and how the Backup stands (`backup_state`).

use rusqlite::{Connection, OptionalExtension, params};

use super::{LastRun, RelPath, UnixSeconds};
use crate::error::Error;

/// A file this device put on a Backup, as it was when put there.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Kept {
    /// Below the backup folder.
    pub rel: RelPath,
    /// The song it was copied from; `None` once it is no song's (see `gone_since`).
    pub track_id: Option<i64>,
    /// [`crate::sync::library_identity`] of the song then.
    pub identity: Option<String>,
    /// Bytes, on the backup and in the library file it was copied from.
    pub size: u64,
    /// Modification time of the library file it was copied from.
    pub local_modified: UnixSeconds,
    /// What the destination said of the file the last time it was listed
    /// ([`crate::sync::Remote::version`]); `None` until it is listed once.
    pub version: Option<String>,
    /// When a run first found the file without a song: 0 when the user deleted the song in the
    /// app. A song whose record alone is gone (the library was reset and is being read again) is
    /// no removal until the grace period passed, the same as one whose file is missing.
    pub gone_since: Option<UnixSeconds>,
}

/// How one Backup stands, between runs.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct State {
    /// The version of `.manplay/backup.json` this device last read as its own, so a run that
    /// lists the same version need not read it again.
    pub claim: Option<String>,
    pub last_run: Option<LastRun>,
    /// Removals the user let through at once, above [`super::REMOVAL_LIMIT`].
    pub removals_allowed: usize,
    /// When the database copy was last made, and the hash of what it held.
    pub copy_checked_at: Option<UnixSeconds>,
    pub copy_hash: Option<String>,
}

pub(super) fn rel_key(rel: &[String]) -> String {
    rel.join("/")
}

fn rel_of(key: &str) -> RelPath {
    key.split('/').map(str::to_owned).collect()
}

fn to_i64(n: u64) -> i64 {
    i64::try_from(n).unwrap_or(i64::MAX)
}

pub fn kept_files(conn: &Connection, target_id: i64) -> Result<Vec<Kept>, Error> {
    let mut stmt = conn.prepare(
        "SELECT rel, track_id, identity, size, local_modified, version, gone_since
         FROM backup_files WHERE target_id = ?1 ORDER BY rel",
    )?;
    let rows = stmt.query_map(params![target_id], |r| {
        let rel: String = r.get(0)?;
        let size: i64 = r.get(3)?;
        Ok(Kept {
            rel: rel_of(&rel),
            track_id: r.get(1)?,
            identity: r.get(2)?,
            size: u64::try_from(size).unwrap_or(0),
            local_modified: r.get(4)?,
            version: r.get(5)?,
            gone_since: r.get(6)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Records a file this device put on the Backup, or what it now is. Its song may have left the
/// library since the run began.
pub fn keep(conn: &Connection, target_id: i64, file: &Kept) -> Result<(), Error> {
    conn.prepare_cached(
        "INSERT INTO backup_files
             (target_id, rel, track_id, identity, size, local_modified, version, gone_since)
         VALUES (?1, ?2, (SELECT id FROM tracks WHERE id = ?3), ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(target_id, rel) DO UPDATE SET
             track_id = excluded.track_id, identity = excluded.identity, size = excluded.size,
             local_modified = excluded.local_modified, version = excluded.version,
             gone_since = excluded.gone_since",
    )?
    .execute(params![
        target_id,
        rel_key(&file.rel),
        file.track_id,
        file.identity,
        to_i64(file.size),
        file.local_modified,
        file.version,
        file.gone_since
    ])?;
    Ok(())
}

/// The file is no longer on the Backup, or no longer this device's to look after.
pub fn forget(conn: &Connection, target_id: i64, rel: &[String]) -> Result<(), Error> {
    conn.prepare_cached("DELETE FROM backup_files WHERE target_id = ?1 AND rel = ?2")?
        .execute(params![target_id, rel_key(rel)])?;
    Ok(())
}

/// The songs left the library on purpose (deleted in the app): their files on every Backup are
/// no song's any more, so the next run sets them aside without waiting out the grace period.
pub fn songs_deleted(conn: &Connection, track_ids: &[i64]) -> Result<(), Error> {
    let mut stmt = conn
        .prepare("UPDATE backup_files SET track_id = NULL, gone_since = 0 WHERE track_id = ?1")?;
    for id in track_ids {
        stmt.execute(params![id])?;
    }
    Ok(())
}

/// A run found the file without a song for the first time: the grace period starts now.
pub fn gone_from(
    conn: &Connection,
    target_id: i64,
    rel: &[String],
    now: UnixSeconds,
) -> Result<(), Error> {
    conn.prepare_cached(
        "UPDATE backup_files SET gone_since = ?3
         WHERE target_id = ?1 AND rel = ?2 AND track_id IS NULL AND gone_since IS NULL",
    )?
    .execute(params![target_id, rel_key(rel), now])?;
    Ok(())
}

/// Remembers what the destination says of a file this device put there.
pub fn set_version(
    conn: &Connection,
    target_id: i64,
    rel: &[String],
    version: &str,
) -> Result<(), Error> {
    conn.prepare_cached("UPDATE backup_files SET version = ?3 WHERE target_id = ?1 AND rel = ?2")?
        .execute(params![target_id, rel_key(rel), version])?;
    Ok(())
}

pub fn state(conn: &Connection, target_id: i64) -> Result<State, Error> {
    let row = conn
        .query_row(
            "SELECT claim, last_run, removals_allowed, copy_checked_at, copy_hash
             FROM backup_state WHERE target_id = ?1",
            params![target_id],
            |r| {
                let last_run: Option<String> = r.get(1)?;
                let allowed: i64 = r.get(2)?;
                Ok(State {
                    claim: r.get(0)?,
                    // A record an older or newer build wrote differently is as if never run.
                    last_run: last_run.and_then(|json| serde_json::from_str(&json).ok()),
                    removals_allowed: usize::try_from(allowed).unwrap_or(0),
                    copy_checked_at: r.get(3)?,
                    copy_hash: r.get(4)?,
                })
            },
        )
        .optional()?;
    Ok(row.unwrap_or_default())
}

fn ensure_state(conn: &Connection, target_id: i64) -> Result<(), Error> {
    conn.execute(
        "INSERT OR IGNORE INTO backup_state (target_id) VALUES (?1)",
        params![target_id],
    )?;
    Ok(())
}

pub fn set_claim(conn: &Connection, target_id: i64, version: Option<&str>) -> Result<(), Error> {
    ensure_state(conn, target_id)?;
    conn.execute(
        "UPDATE backup_state SET claim = ?2 WHERE target_id = ?1",
        params![target_id, version],
    )?;
    Ok(())
}

pub fn set_last_run(conn: &Connection, target_id: i64, run: &LastRun) -> Result<(), Error> {
    ensure_state(conn, target_id)?;
    let json = serde_json::to_string(run).map_err(|e| Error::Msg(e.to_string()))?;
    conn.execute(
        "UPDATE backup_state SET last_run = ?2 WHERE target_id = ?1",
        params![target_id, json],
    )?;
    Ok(())
}

pub fn allow_removals(conn: &Connection, target_id: i64, count: usize) -> Result<(), Error> {
    ensure_state(conn, target_id)?;
    conn.execute(
        "UPDATE backup_state SET removals_allowed = ?2 WHERE target_id = ?1",
        params![target_id, to_i64(count as u64)],
    )?;
    Ok(())
}

pub fn set_copy(
    conn: &Connection,
    target_id: i64,
    at: UnixSeconds,
    hash: &str,
) -> Result<(), Error> {
    ensure_state(conn, target_id)?;
    conn.execute(
        "UPDATE backup_state SET copy_checked_at = ?2, copy_hash = ?3 WHERE target_id = ?1",
        params![target_id, at, hash],
    )?;
    Ok(())
}

/// When the last database copy was checked, without its hash: a copy is due again then.
pub fn set_copy_checked(conn: &Connection, target_id: i64, at: UnixSeconds) -> Result<(), Error> {
    ensure_state(conn, target_id)?;
    conn.execute(
        "UPDATE backup_state SET copy_checked_at = ?2 WHERE target_id = ?1",
        params![target_id, at],
    )?;
    Ok(())
}

/// Makes `synced_files` say what the Backup holds, so the songs-held count and a Jellyfin server
/// reading the folder see the songs that are there.
pub fn match_synced_files(
    conn: &Connection,
    target_id: i64,
    now: UnixSeconds,
) -> Result<(), Error> {
    conn.execute(
        "DELETE FROM synced_files WHERE target_id = ?1 AND track_id NOT IN
             (SELECT track_id FROM backup_files WHERE target_id = ?1 AND track_id IS NOT NULL)",
        params![target_id],
    )?;
    conn.execute(
        "INSERT INTO synced_files (target_id, track_id, size, synced_at)
         SELECT ?1, track_id, MAX(size), ?2 FROM backup_files
         WHERE target_id = ?1 AND track_id IS NOT NULL GROUP BY track_id
         ON CONFLICT(target_id, track_id) DO UPDATE SET size = excluded.size",
        params![target_id, now],
    )?;
    // Where a two-way sync left songs that moved since: a Backup follows its own files.
    conn.execute(
        "DELETE FROM stale_remote WHERE target_id = ?1",
        params![target_id],
    )?;
    Ok(())
}

/// Songs on the Backup that are in the library, and their bytes.
pub fn held(conn: &Connection, target_id: i64) -> Result<(usize, u64), Error> {
    let (count, bytes): (i64, i64) = conn.query_row(
        "SELECT COUNT(DISTINCT bf.track_id), IFNULL(SUM(bf.size), 0)
         FROM backup_files bf JOIN tracks t ON t.id = bf.track_id
         WHERE bf.target_id = ?1",
        params![target_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    Ok((
        usize::try_from(count).unwrap_or(0),
        u64::try_from(bytes).unwrap_or(0),
    ))
}

/// Songs this device streams: it has no file for them, so no Backup holds them.
pub fn streamed(conn: &Connection) -> Result<usize, Error> {
    let n: i64 = conn.query_row(
        "SELECT COUNT(*) FROM tracks WHERE file_state = 'streamed'",
        [],
        |r| r.get(0),
    )?;
    Ok(usize::try_from(n).unwrap_or(0))
}
