//! Brings files of a Backup to this computer, and one song to its place in the library folder. A
//! download lands in a folder of its own first and is moved once whole; a different file already
//! there goes to the Trash before.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use serde::{Deserialize, Serialize};

use super::choose::Fetch;
use crate::error::Error;
use crate::sync::{self, Backend};

/// In the library folder, so a finished download is renamed and not copied. Its files have no
/// audio name, so a scan never takes one for a song.
pub const DOWNLOADS: &str = ".manplay-restoring";

/// Puts a file of the user's where they can get it back from: the system's Trash.
pub type Trash = Arc<dyn Fn(&Path) -> Result<(), Error> + Send + Sync>;

/// What a song needs to be at its place.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Placed {
    /// Downloaded, and nothing was there.
    Downloaded,
    /// Downloaded, and the different file that is there goes to the Trash.
    Replaced,
    /// The same file was there already.
    AlreadyHere,
}

/// Why a file is not at its place.
#[derive(Debug)]
pub enum Failure {
    /// This computer: the name is not allowed here, the disk is full, no permission.
    Here(Error),
    /// The destination did not send it.
    There(Error),
}

impl Failure {
    pub fn error(&self) -> &Error {
        match self {
            Self::Here(e) | Self::There(e) => e,
        }
    }

    /// No other file would fare better.
    pub fn is_disk_full(&self) -> bool {
        matches!(self, Self::Here(Error::Io(e)) if matches!(
            e.kind(),
            std::io::ErrorKind::StorageFull | std::io::ErrorKind::QuotaExceeded
        ))
    }
}

impl From<std::io::Error> for Failure {
    fn from(e: std::io::Error) -> Self {
        Self::Here(e.into())
    }
}

fn here(e: impl std::fmt::Display) -> Failure {
    Failure::Here(Error::Msg(e.to_string()))
}

/// `rel` below `root`.
pub fn path_below(root: &Path, rel: &[String]) -> PathBuf {
    rel.iter()
        .fold(root.to_path_buf(), |path, name| path.join(name))
}

/// Where downloads land: a folder in [`DOWNLOADS`] of one restore's own.
pub struct Downloads {
    dir: PathBuf,
    next: AtomicUsize,
}

impl Downloads {
    pub fn of(root: &Path, restore: &str) -> Self {
        Self {
            dir: root.join(DOWNLOADS).join(restore),
            next: AtomicUsize::new(0),
        }
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// Removes what is there, whole or cut off.
    pub fn clear(&self) {
        let _ = std::fs::remove_dir_all(&self.dir);
        if let Some(all) = self.dir.parent() {
            let _ = std::fs::remove_dir(all); // only succeeds while empty
        }
    }

    async fn get(
        &self,
        backend: &Backend<'_>,
        src: &[String],
        size: u64,
    ) -> Result<PathBuf, Failure> {
        tokio::fs::create_dir_all(&self.dir).await?;
        let tmp = self
            .dir
            .join(self.next.fetch_add(1, Ordering::Relaxed).to_string());
        let got = match backend.get(src, &tmp, None).await {
            Ok(()) => tokio::fs::metadata(&tmp).await?.len(),
            Err(e) => {
                let _ = tokio::fs::remove_file(&tmp).await;
                return Err(match e {
                    Error::Io(e) => e.into(),
                    e => Failure::There(e),
                });
            }
        };
        if got != size {
            let _ = tokio::fs::remove_file(&tmp).await;
            return Err(Failure::There(Error::Msg(format!(
                "incomplete download ({got} of {size} bytes)"
            ))));
        }
        Ok(tmp)
    }
}

/// What [`fetch`] found.
pub enum Found {
    /// The file at its place is the Backup's.
    Here,
    /// Another file is there, or none: the Backup's is downloaded to this path.
    Downloaded(PathBuf),
}

/// Brings one file from below `base` to this computer, unless `root` has it at its place.
pub async fn fetch(
    backend: &Backend<'_>,
    base: &[String],
    file: &Fetch,
    root: &Path,
    downloads: &Downloads,
) -> Result<Found, Failure> {
    if !sync::safe_rel(&file.to) {
        return Err(here("unsafe path on the Backup"));
    }
    let dest = path_below(root, &file.to);
    let src = sync::dest_of(base, &file.from);
    let there = match tokio::fs::metadata(&dest).await {
        Ok(meta) if meta.is_dir() => return Err(here("a folder is in its place")),
        Ok(meta) => Some(meta.len()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(e.into()),
    };
    if let Some(size) = there
        && size == file.size
        && is_same(backend, &src, &dest, size).await?
    {
        return Ok(Found::Here);
    }
    Ok(Found::Downloaded(
        downloads.get(backend, &src, file.size).await?,
    ))
}

/// Brings one song to its place at once, the different file that is there to the Trash first.
pub async fn place(
    backend: &Backend<'_>,
    base: &[String],
    file: &Fetch,
    root: &Path,
    trash: &Trash,
) -> Result<Placed, Failure> {
    let downloads = Downloads::of(root, "song");
    let placed = match fetch(backend, base, file, root, &downloads).await {
        Ok(Found::Here) => Ok(Placed::AlreadyHere),
        Ok(Found::Downloaded(tmp)) => {
            put(&tmp, &path_below(root, &file.to), trash).map_err(Failure::Here)
        }
        Err(failure) => Err(failure),
    };
    downloads.clear();
    placed
}

/// Never left to another thread: giving the restore up must not come between the two moves.
fn put(tmp: &Path, dest: &Path, trash: &Trash) -> Result<Placed, Error> {
    if let Some(parent) = dest.parent() {
        crate::apple_double::create_dir_all(parent)?;
    }
    let placed = if dest.try_exists()? {
        trash(dest)?;
        Placed::Replaced
    } else {
        Placed::Downloaded
    };
    // Fails rather than writes over a file that came there in the meantime.
    crate::fsops::move_to_free_place(tmp, dest)?;
    crate::apple_double::remove_sidecar(dest);
    Ok(placed)
}

/// Whether the file here holds what the destination's does, by the parts a sync compares.
async fn is_same(
    backend: &Backend<'_>,
    src: &[String],
    dest: &Path,
    size: u64,
) -> Result<bool, Failure> {
    let mine = sync::local_signature(dest, size)
        .await
        .map_err(Failure::Here)?;
    let theirs = sync::remote_signature(backend, src, size)
        .await
        .map_err(Failure::There)?;
    Ok(mine == theirs)
}
