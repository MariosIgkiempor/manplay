//! The copy of the library database a Backup keeps, for Restore to bring back playlists, private
//! tags, cues and grids: `.manplay/database/<UTC time>.db.gz`, a gzip of a `VACUUM INTO` copy.
//!
//! Waveforms are left out (`analysis.waveform`, about 1 GB for 20,000 songs; analysis makes them
//! again). Nothing secret is in the database (credentials live in the keychain), and a setting
//! whose name says it is one is removed from the copy all the same. The copy is not encrypted:
//! anyone who can read the folder or bucket can read it.

use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::{Connection, OpenFlags, params};
use serde::{Deserialize, Serialize};

use super::keep::{KEEP_SECS, moment_name, moment_of};
use super::{UnixSeconds, manplay_path};
use crate::error::Error;
use crate::libsync::prune::SafeToPrune;
use crate::sync::Backend;

/// Under `.manplay/`.
pub const DATABASE_DIR: &str = "database";
/// At most one copy this often, and only when the database changed.
pub const COPY_EVERY: UnixSeconds = 24 * 60 * 60;
const SUFFIX: &str = ".db.gz";
/// How long to wait for the app to finish a write before a copy begins.
const BUSY: Duration = Duration::from_secs(30);

/// Words in a setting's name that mark a secret, which never leaves this device.
const SECRET_WORDS: [&str; 8] = [
    "token",
    "secret",
    "password",
    "passwd",
    "apikey",
    "api_key",
    "credential",
    "private_key",
];

/// A copy made on this device, ready to upload.
pub struct Copy {
    /// The gzip file.
    pub path: PathBuf,
    /// The hash of the database the copy holds, to tell whether anything changed since the last.
    pub hash: String,
}

impl Drop for Copy {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

/// Removes every setting whose name marks a secret. Returns how many there were.
pub fn strip_secrets(conn: &Connection) -> Result<usize, Error> {
    let mut removed = 0;
    for word in SECRET_WORDS {
        removed += conn.execute(
            "DELETE FROM settings WHERE instr(lower(key), ?1) > 0",
            params![word],
        )?;
    }
    Ok(removed)
}

/// How long a copy that failed rests before it is tried again: this, twice as long each time
/// after, and never longer than [`COPY_EVERY`]. Runs come every ten minutes, and the copy of a big
/// library takes a while to make.
const FIRST_REST: UnixSeconds = 60 * 60;

/// The last tries at a copy, none of which made it to the Backup.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Failed {
    /// How many, one after another.
    pub times: u32,
    /// When the last of them was.
    pub at: UnixSeconds,
    pub error: String,
}

impl Failed {
    pub fn rests(&self, now: UnixSeconds) -> bool {
        let doubled = self.times.saturating_sub(1).min(UnixSeconds::BITS - 2);
        let rest = FIRST_REST.saturating_mul(1 << doubled).min(COPY_EVERY);
        // A time still to come is a clock that was wrong.
        (self.at..self.at.saturating_add(rest)).contains(&now)
    }
}

/// Copies the database at `source` into `scratch` without waveforms or secrets, and gzips it. On a
/// thread and a connection of its own: a library with its waveforms takes a while to copy, and the
/// app goes on reading and writing meanwhile.
pub async fn make(source: PathBuf, scratch: PathBuf) -> Result<Copy, Error> {
    tokio::task::spawn_blocking(move || make_now(&source, &scratch))
        .await
        .map_err(|e| Error::Msg(e.to_string()))?
}

fn make_now(source: &Path, scratch: &Path) -> Result<Copy, Error> {
    // What a copy cut off by the app closing left there.
    let _ = std::fs::remove_dir_all(scratch);
    std::fs::create_dir_all(scratch)?;
    let plain = scratch.join("library.db");
    let made = copy_plain(source, &plain).and_then(|hash| {
        let copy = Copy {
            path: plain.with_extension("db.gz"),
            hash,
        };
        let mut gz = flate2::write::GzEncoder::new(
            std::fs::File::create(&copy.path)?,
            flate2::Compression::default(),
        );
        std::io::copy(&mut std::fs::File::open(&plain)?, &mut gz)?;
        gz.finish()?.sync_all()?;
        Ok(copy)
    });
    let _ = std::fs::remove_file(&plain);
    made
}

/// Makes the plain copy, and returns the hash of what it holds.
fn copy_plain(source: &Path, plain: &Path) -> Result<String, Error> {
    let library = Connection::open_with_flags(source, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    library.busy_timeout(BUSY)?;
    library.execute("VACUUM INTO ?1", params![plain.to_string_lossy()])?;
    let copy = Connection::open(plain)?;
    #[cfg(test)]
    crate::db::commit_without_waiting_for_the_disk(&copy)?;
    copy.execute(
        "UPDATE analysis SET waveform = NULL WHERE waveform IS NOT NULL",
        [],
    )?;
    strip_secrets(&copy)?;
    // What this device keeps of its Backups' runs changes with every run and is no part of the
    // library: left out, an unchanged library makes the same copy.
    copy.execute_batch(
        "DELETE FROM backup_files;
         DELETE FROM backup_state;
         DELETE FROM sync_run_files WHERE run_id IN (SELECT r.id FROM sync_runs r
             JOIN sync_targets t ON t.id = r.target_id WHERE t.role = 'backup');
         DELETE FROM sync_runs
             WHERE target_id IN (SELECT id FROM sync_targets WHERE role = 'backup');
         DELETE FROM synced_files
             WHERE target_id IN (SELECT id FROM sync_targets WHERE role = 'backup');",
    )?;
    crate::libsync::skew::forget_clock(&copy)?;
    // Back to the smallest file, now the waveforms are out, and in the rollback journal mode a
    // single file restores in.
    copy.execute_batch("PRAGMA journal_mode = DELETE; VACUUM;")?;
    content_hash(&copy)
}

/// The hash of every table's rows, in the order the table keeps them. Not of the file: SQLite
/// counts each change in the file's header, so the same rows can make different bytes.
fn content_hash(conn: &Connection) -> Result<String, Error> {
    use rusqlite::types::ValueRef;
    let mut hasher = blake3::Hasher::new();
    let tables: Vec<(String, String)> = conn
        .prepare(
            "SELECT name, IFNULL(sql, '') FROM sqlite_master
             WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    for (name, sql) in tables {
        hasher.update(sql.as_bytes());
        let mut stmt = conn.prepare(&format!("SELECT * FROM \"{}\"", name.replace('"', "\"\"")))?;
        let columns = stmt.column_count();
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            for i in 0..columns {
                match row.get_ref(i)? {
                    ValueRef::Null => hasher.update(&[0]),
                    ValueRef::Integer(n) => hasher.update(&[1]).update(&n.to_le_bytes()),
                    ValueRef::Real(x) => hasher.update(&[2]).update(&x.to_bits().to_le_bytes()),
                    ValueRef::Text(bytes) => hasher
                        .update(&[3])
                        .update(&(bytes.len() as u64).to_le_bytes())
                        .update(bytes),
                    ValueRef::Blob(bytes) => hasher
                        .update(&[4])
                        .update(&(bytes.len() as u64).to_le_bytes())
                        .update(bytes),
                };
            }
        }
    }
    Ok(hasher.finalize().to_hex().to_string())
}

/// The copy's name on the Backup.
pub fn name(at: UnixSeconds) -> Result<String, Error> {
    Ok(format!("{}{SUFFIX}", moment_name(at)?))
}

/// When a copy on a Backup was made, from its name; `None` for a file that is no copy.
pub fn made_at(name: &str) -> Option<UnixSeconds> {
    name.ends_with(SUFFIX).then(|| moment_of(name)).flatten()
}

/// Makes the folder the copies are in, if it is not there yet.
pub async fn make_folder(backend: &Backend<'_>, base: &[String]) -> Result<(), Error> {
    backend.mkdir(&manplay_path(base, &[DATABASE_DIR])).await
}

/// Uploads a copy as `.manplay/database/<UTC time>.db.gz`, into the folder that is there.
pub async fn upload(
    backend: &Backend<'_>,
    base: &[String],
    copy: &Copy,
    at: UnixSeconds,
) -> Result<(), Error> {
    let dest = manplay_path(base, &[DATABASE_DIR, &name(at)?]);
    backend.put_whole(&dest, &copy.path, true).await
}

/// What `.manplay/database/` holds.
pub struct Copies {
    /// Uploads that were cut off, by path. Only this device writes there, one run at a time.
    pub unfinished: Vec<Vec<String>>,
    /// When each copy was made and its path, the oldest first.
    made: Vec<(UnixSeconds, Vec<String>)>,
}

impl Copies {
    pub async fn read(backend: &Backend<'_>, base: &[String]) -> Result<Self, Error> {
        let mut copies = Self {
            unfinished: Vec::new(),
            made: Vec::new(),
        };
        for entry in backend
            .list_dir(&manplay_path(base, &[DATABASE_DIR]))
            .await?
        {
            let path = manplay_path(base, &[DATABASE_DIR, &entry.name]);
            if entry.is_dir {
                continue;
            }
            if entry.name.ends_with(crate::sync::PART_SUFFIX) {
                copies.unfinished.push(path);
            } else if let Some(at) = made_at(&entry.name) {
                copies.made.push((at, path));
            }
        }
        copies.made.sort();
        Ok(copies)
    }

    /// The copies older than [`KEEP_SECS`], never the newest one.
    pub fn old(mut self, safe: &SafeToPrune) -> Vec<Vec<String>> {
        let now = safe.now_ms() / 1000;
        self.made.pop();
        self.made.retain(|(at, _)| at + KEEP_SECS <= now);
        self.made.into_iter().map(|(_, path)| path).collect()
    }
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use std::io::Read;

    use super::*;
    use crate::db;

    /// A library in a folder of its own, and where its copies are made.
    fn library(name: &str) -> (Connection, PathBuf, PathBuf) {
        let dir =
            std::env::temp_dir().join(format!("manplay-dbcopy-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("folder");
        let path = dir.join("library.db");
        let conn = db::open(&path).expect("db");
        conn.execute_batch(
            "INSERT INTO tracks (id, path, artist, album, title, size, audio_fp)
                 VALUES (1, '/m/a.mp3', 'a', 'b', 't', 1, 'fp');
             INSERT INTO analysis (audio_fp, version, analyzed_at, waveform)
                 VALUES ('fp', 1, 1, zeroblob(100000));
             INSERT INTO playlists (id, name) VALUES (1, 'Friday');",
        )
        .expect("rows");
        (conn, path, dir.join("scratch"))
    }

    fn unzip(copy: &Copy, scratch: &Path) -> Connection {
        let mut bytes = Vec::new();
        flate2::read::GzDecoder::new(std::fs::File::open(&copy.path).expect("copy"))
            .read_to_end(&mut bytes)
            .expect("gunzip");
        let plain = scratch.join("restored.db");
        std::fs::write(&plain, bytes).expect("write");
        Connection::open(plain).expect("open")
    }

    #[test]
    fn the_copy_holds_the_library_without_waveforms() {
        let (conn, db, dir) = library("waveforms");
        let copy = make_now(&db, &dir).expect("copy");
        let restored = unzip(&copy, &dir);
        let (playlists, waveforms): (i64, i64) = restored
            .query_row(
                "SELECT (SELECT COUNT(*) FROM playlists),
                        (SELECT COUNT(*) FROM analysis WHERE waveform IS NOT NULL)",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("counts");
        assert_eq!((playlists, waveforms), (1, 0));
        let gz = std::fs::metadata(&copy.path).expect("size").len();
        assert!(gz < 20_000, "{gz} bytes: the waveform went along");
        // The library itself still has its waveform.
        let kept: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM analysis WHERE waveform IS NOT NULL",
                [],
                |r| r.get(0),
            )
            .expect("count");
        assert_eq!(kept, 1);
        drop(copy);
        let _ = std::fs::remove_dir_all(dir.parent().expect("parent"));
    }

    /// Every setting the app writes, by name, against the words that mark a secret: none of the
    /// names today is one, and one that were would never leave the device.
    #[test]
    fn no_secret_leaves_the_device() {
        let (conn, db, dir) = library("secrets");
        for (key, value) in [
            ("device_name", "Studio Mac"),
            ("library_root", "/Users/dj/Music"),
            ("ui.discogsToken", "abc"),
            ("jellyfin_api_key", "abc"),
            ("r2_secret", "abc"),
            ("ui.sort", "{}"),
        ] {
            db::set_setting(&conn, key, Some(value)).expect("setting");
        }
        let copy = make_now(&db, &dir).expect("copy");
        let restored = unzip(&copy, &dir);
        let keys: Vec<String> = restored
            .prepare("SELECT key FROM settings ORDER BY key")
            .expect("prepare")
            .query_map([], |r| r.get(0))
            .expect("query")
            .collect::<Result<_, _>>()
            .expect("rows");
        for key in &keys {
            assert!(
                SECRET_WORDS.iter().all(|w| !key.to_lowercase().contains(w)),
                "{key} reached the copy"
            );
        }
        assert!(keys.contains(&"device_name".to_owned()));
        assert!(keys.contains(&"ui.sort".to_owned()));
        drop(copy);
        let _ = std::fs::remove_dir_all(dir.parent().expect("parent"));
    }

    #[test]
    fn an_unchanged_library_makes_the_same_copy() {
        let (conn, db, dir) = library("same");
        let first = make_now(&db, &dir).expect("first").hash.clone();
        let second = make_now(&db, &dir).expect("second").hash.clone();
        assert_eq!(first, second);
        db::set_setting(&conn, "device_name", Some("New name")).expect("edit");
        let third = make_now(&db, &dir).expect("third").hash.clone();
        assert_ne!(first, third);
        let _ = std::fs::remove_dir_all(dir.parent().expect("parent"));
    }
}
