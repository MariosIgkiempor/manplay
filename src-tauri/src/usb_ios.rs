//! Drives on iOS: the ones the person picked in the system's picker. They are plain folders to
//! Rust once picked, and cannot be ejected from an app.

use super::{Drive, ONE_LIBRARY_PATH, PDB_PATH};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Where the picked drives are, as last listed: [`on_drive`] is asked for every request and
/// must not wait for the main thread.
static MOUNTS: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

pub fn is_mount_point(mount: &Path) -> bool {
    mount.is_dir()
}

pub fn on_drive(path: &Path) -> bool {
    MOUNTS
        .lock()
        .is_ok_and(|mounts| mounts.iter().any(|mount| path.starts_with(mount)))
}

pub fn list() -> Vec<Drive> {
    let picked = manplay_phone::drives().unwrap_or_else(|e| {
        log::warn!("could not list the picked drives: {e}");
        Vec::new()
    });
    if let Ok(mut mounts) = MOUNTS.lock() {
        *mounts = picked.iter().map(|drive| drive.mount.clone()).collect();
    }
    let mut drives: Vec<Drive> = picked.into_iter().map(Drive::from).collect();
    drives.sort_by_key(|d| d.name.to_lowercase());
    drives
}

impl From<manplay_phone::Drive> for Drive {
    fn from(picked: manplay_phone::Drive) -> Self {
        Self {
            has_library: picked.mount.join(PDB_PATH).is_file(),
            has_one_library: picked.mount.join(ONE_LIBRARY_PATH).is_file(),
            id: picked.id,
            name: picked.name,
            mount: picked.mount,
            filesystem: picked.filesystem,
            total_bytes: picked.total_bytes,
            free_bytes: picked.free_bytes,
            writable: picked.writable,
        }
    }
}

/// An app cannot unmount a drive on iOS.
pub fn eject(_mount: &Path) -> Result<(), String> {
    Err("An iPhone has no eject: unplug the drive once nothing is being copied.".to_owned())
}
