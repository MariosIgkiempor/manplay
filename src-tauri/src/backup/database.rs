//! The copy of the library database a Backup keeps, for Restore to bring back playlists, private
//! tags, cues and grids: `.manplay/database/<UTC time>.db.gz`, a gzip of a `VACUUM INTO` copy.
//!
//! Waveforms are left out (`analysis.waveform`, about 1 GB for 20,000 songs; analysis makes them
//! again). Nothing secret is in the database (credentials live in the keychain), and a setting
//! whose name says it is one is removed from the copy all the same. The copy is not encrypted:
//! anyone who can read the folder or bucket can read it.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use rusqlite::{Connection, params};

use super::keep::{KEEP_SECS, moment_name, moment_of};
use super::{UnixSeconds, manplay_path};
use crate::error::Error;
use crate::sync::Backend;

/// Under `.manplay/`.
pub const DATABASE_DIR: &str = "database";
/// At most one copy this often, and only when the database changed.
pub const COPY_EVERY: UnixSeconds = 24 * 60 * 60;
const SUFFIX: &str = ".db.gz";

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

/// Copies the database into `scratch` without waveforms or secrets, and gzips it. The library's
/// connection is held only while SQLite copies it.
pub fn make(db: &Mutex<Connection>, scratch: &Path) -> Result<Copy, Error> {
    std::fs::create_dir_all(scratch)?;
    let plain = scratch.join(format!("backup-{}.db", uuid::Uuid::now_v7().simple()));
    let made = copy_plain(db, &plain);
    let out = made.and_then(|hash| {
        let bytes = std::fs::read(&plain)?;
        let path = plain.with_extension("db.gz");
        let mut gz = flate2::write::GzEncoder::new(
            std::fs::File::create(&path)?,
            flate2::Compression::default(),
        );
        gz.write_all(&bytes)?;
        gz.finish()?.sync_all()?;
        Ok(Copy { path, hash })
    });
    let _ = std::fs::remove_file(&plain);
    out
}

/// Makes the plain copy, and returns the hash of what it holds.
fn copy_plain(db: &Mutex<Connection>, plain: &Path) -> Result<String, Error> {
    {
        let conn = db.lock().map_err(|_| Error::Lock)?;
        conn.execute("VACUUM INTO ?1", params![plain.to_string_lossy()])?;
    }
    let copy = Connection::open(plain)?;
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

/// Uploads a copy as `.manplay/database/<UTC time>.db.gz`.
pub async fn upload(
    backend: &Backend<'_>,
    base: &[String],
    copy: &Copy,
    at: UnixSeconds,
) -> Result<(), Error> {
    backend.mkdir(&manplay_path(base, &[DATABASE_DIR])).await?;
    let dest = manplay_path(base, &[DATABASE_DIR, &name(at)?]);
    backend.put_whole(&dest, &copy.path, true).await
}

/// Deletes uploads of a copy that were cut off. Only this device writes here, and only under the
/// lock, so an unfinished one is not being written now.
pub async fn tidy(backend: &Backend<'_>, base: &[String]) -> Result<(), Error> {
    let dir = manplay_path(base, &[DATABASE_DIR]);
    for entry in backend.list_dir(&dir).await? {
        if !entry.is_dir && entry.name.ends_with(crate::sync::PART_SUFFIX) {
            let mut path = dir.clone();
            path.push(entry.name);
            backend.delete(&path).await?;
        }
    }
    Ok(())
}

/// The copies older than [`KEEP_SECS`], never the newest one, by their path.
pub async fn old(
    backend: &Backend<'_>,
    base: &[String],
    now: UnixSeconds,
) -> Result<Vec<Vec<String>>, Error> {
    let dir = manplay_path(base, &[DATABASE_DIR]);
    let mut copies: Vec<(UnixSeconds, String)> = backend
        .list_dir(&dir)
        .await?
        .into_iter()
        .filter(|e| !e.is_dir && e.name.ends_with(SUFFIX))
        .filter_map(|e| Some((moment_of(&e.name)?, e.name)))
        .collect();
    copies.sort();
    copies.pop();
    Ok(copies
        .into_iter()
        .filter(|(at, _)| at + KEEP_SECS <= now)
        .map(|(_, name)| {
            let mut path = dir.clone();
            path.push(name);
            path
        })
        .collect())
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use std::io::Read;

    use super::*;
    use crate::db;

    fn library() -> Mutex<Connection> {
        let conn = db::open(Path::new(":memory:")).expect("db");
        conn.execute_batch(
            "INSERT INTO tracks (id, path, artist, album, title, size, audio_fp)
                 VALUES (1, '/m/a.mp3', 'a', 'b', 't', 1, 'fp');
             INSERT INTO analysis (audio_fp, version, analyzed_at, waveform)
                 VALUES ('fp', 1, 1, zeroblob(100000));
             INSERT INTO playlists (id, name) VALUES (1, 'Friday');",
        )
        .expect("rows");
        Mutex::new(conn)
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

    fn scratch(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("manplay-dbcopy-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn the_copy_holds_the_library_without_waveforms() {
        let db = library();
        let dir = scratch("waveforms");
        let copy = make(&db, &dir).expect("copy");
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
        let kept: i64 = db
            .lock()
            .expect("db")
            .query_row(
                "SELECT COUNT(*) FROM analysis WHERE waveform IS NOT NULL",
                [],
                |r| r.get(0),
            )
            .expect("count");
        assert_eq!(kept, 1);
        drop(copy);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Every setting the app writes, by name, against the words that mark a secret: none of the
    /// names today is one, and one that were would never leave the device.
    #[test]
    fn no_secret_leaves_the_device() {
        let db = library();
        {
            let conn = db.lock().expect("db");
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
        }
        let dir = scratch("secrets");
        let copy = make(&db, &dir).expect("copy");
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
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_unchanged_library_makes_the_same_copy() {
        let db = library();
        let dir = scratch("same");
        let first = make(&db, &dir).expect("first").hash.clone();
        let second = make(&db, &dir).expect("second").hash.clone();
        assert_eq!(first, second);
        db::set_setting(&db.lock().expect("db"), "device_name", Some("New name")).expect("edit");
        let third = make(&db, &dir).expect("third").hash.clone();
        assert_ne!(first, third);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
