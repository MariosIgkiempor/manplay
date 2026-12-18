//! Puts files of a Backup into the library folder. A download lands in a folder of its own first
//! and is moved to its place once whole; a different file already there goes to the Trash before.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};

use super::choose::Fetch;
use crate::error::Error;
use crate::sync::{self, Backend};

/// In the library folder, so a finished download is renamed and not copied. Its files have no
/// audio name, so a scan never takes one for a song.
const DOWNLOADS: &str = ".manplay-restoring";

/// Puts a file of the user's where they can get it back from: the system's Trash.
pub type Trash = Arc<dyn Fn(&Path) -> Result<(), Error> + Send + Sync>;

/// How a file came to be at its place.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Placed {
    Downloaded,
    /// Downloaded, and the different file that was there is in the Trash.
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

/// The library folder files are restored into.
pub struct Folder {
    root: PathBuf,
    trash: Trash,
    next: AtomicUsize,
    /// Files this restore put there, as the disk names them: never replaced by another of its own
    /// files, whose name may differ only in case.
    ours: Mutex<HashSet<PathBuf>>,
}

impl Folder {
    pub fn new(root: &Path, trash: Trash) -> Self {
        Self {
            root: root.to_path_buf(),
            trash,
            next: AtomicUsize::new(0),
            ours: Mutex::new(HashSet::new()),
        }
    }

    pub fn path_of(&self, rel: &[String]) -> PathBuf {
        rel.iter()
            .fold(self.root.clone(), |path, name| path.join(name))
    }

    /// The file at `rel` was put there by this restore, in an earlier go.
    pub fn is_ours(&self, rel: &[String]) {
        self.note(&self.path_of(rel));
    }

    fn note(&self, path: &Path) {
        if let (Ok(path), Ok(mut ours)) = (path.canonicalize(), self.ours.lock()) {
            ours.insert(path);
        }
    }

    /// Removes what downloads that were cut off left.
    pub fn clear_downloads(&self) {
        let _ = std::fs::remove_dir_all(self.root.join(DOWNLOADS));
    }

    /// Brings one file from below `base` to its place.
    pub async fn place(
        &self,
        backend: &Backend<'_>,
        base: &[String],
        file: &Fetch,
    ) -> Result<Placed, Failure> {
        if !sync::safe_rel(&file.to) {
            return Err(here("unsafe path on the Backup"));
        }
        let dest = self.path_of(&file.to);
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
            self.note(&dest);
            return Ok(Placed::AlreadyHere);
        }
        let tmp = self.download(backend, &src, file.size).await?;
        let placed = self.put(&tmp, &dest).map_err(Failure::Here);
        if placed.is_err() {
            let _ = tokio::fs::remove_file(&tmp).await;
        }
        placed
    }

    async fn download(
        &self,
        backend: &Backend<'_>,
        src: &[String],
        size: u64,
    ) -> Result<PathBuf, Failure> {
        let downloads = self.root.join(DOWNLOADS);
        tokio::fs::create_dir_all(&downloads).await?;
        let tmp = downloads.join(self.next.fetch_add(1, Ordering::Relaxed).to_string());
        let got = match backend.get(src, &tmp).await {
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

    /// Moves a whole download to its place, the file that is there to the Trash first. Never left
    /// to another thread: giving the restore up must not come between the two.
    fn put(&self, tmp: &Path, dest: &Path) -> Result<Placed, Error> {
        let ours = dest
            .canonicalize()
            .is_ok_and(|path| self.ours.lock().is_ok_and(|ours| ours.contains(&path)));
        if ours {
            return Err(Error::Msg(
                "another song of the Backup has this name, but for upper and lower case".to_owned(),
            ));
        }
        if let Some(parent) = dest.parent() {
            crate::apple_double::create_dir_all(parent)?;
        }
        let placed = if dest.try_exists()? {
            (self.trash)(dest)?;
            Placed::Replaced
        } else {
            Placed::Downloaded
        };
        // Fails rather than writes over a file that came there in the meantime.
        crate::fsops::move_to_free_place(tmp, dest)?;
        crate::apple_double::remove_sidecar(dest);
        self.note(dest);
        Ok(placed)
    }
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
