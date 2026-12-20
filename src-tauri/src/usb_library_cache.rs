//! The libraries of the drives plugged in, as last read, so the list of what an export would
//! change can follow every tick: reading and parsing them is most of the work of a preview.

use crate::pdb::Library;
use crate::usb::{ONE_LIBRARY_PATH, OWN_LIBRARY_PATH, PDB_PATH};
use crate::usb_export::read_libraries;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::SystemTime;

/// How a library file was when it was read; `None` when it was not there.
type Stamp = Option<(u64, SystemTime)>;

struct Kept {
    stamps: Vec<Stamp>,
    library: Arc<Library>,
}

#[derive(Default)]
pub struct UsbLibraryCache(Mutex<HashMap<PathBuf, Kept>>);

/// The files a drive's library is read from.
fn stamps(mount: &Path) -> Vec<Stamp> {
    [PDB_PATH, OWN_LIBRARY_PATH, ONE_LIBRARY_PATH]
        .iter()
        .map(|file| {
            let meta = fs::metadata(mount.join(file)).ok()?;
            Some((meta.len(), meta.modified().ok()?))
        })
        .collect()
}

impl UsbLibraryCache {
    /// The library of the drive at `mount`, read again only when one of its files changed.
    pub fn read(&self, mount: &Path) -> Result<Arc<Library>, String> {
        let mut kept = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let stamps = stamps(mount);
        if let Some(found) = kept.get(mount)
            && found.stamps == stamps
        {
            return Ok(Arc::clone(&found.library));
        }
        kept.remove(mount);
        let library = Arc::new(read_libraries(mount)?.0);
        kept.insert(
            mount.to_path_buf(),
            Kept {
                stamps,
                library: Arc::clone(&library),
            },
        );
        Ok(library)
    }

    /// Reads the drive's library again next time. Called after dubpl8 writes it: a FAT drive's
    /// times are two seconds apart, so two writes can leave the same stamp.
    pub fn forget(&self, mount: &Path) {
        self.0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(mount);
    }

    /// Lets go of drives that were unplugged.
    pub fn keep_only<'a>(&self, plugged_in: impl Iterator<Item = &'a Path>) {
        let mut kept = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let plugged_in: Vec<&Path> = plugged_in.collect();
        kept.retain(|mount, _| plugged_in.contains(&mount.as_path()));
    }
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use super::*;
    use crate::pdb;

    fn write(mount: &Path, titles: &[&str]) {
        let lib = Library {
            tracks: titles
                .iter()
                .zip(1..)
                .map(|(title, id)| pdb::Track {
                    id,
                    title: (*title).to_owned(),
                    ..pdb::Track::default()
                })
                .collect(),
            ..Library::default()
        };
        let file = mount.join(OWN_LIBRARY_PATH);
        fs::create_dir_all(file.parent().expect("folder")).expect("folder");
        fs::write(file, pdb::write(&lib, 1)).expect("library");
    }

    #[test]
    fn a_library_is_read_again_only_after_it_changed_or_was_let_go() {
        let mount =
            std::env::temp_dir().join(format!("manplay-usb-cache-{}", uuid::Uuid::now_v7()));
        let other = mount.join("other");
        write(&mount, &["One"]);
        let cache = UsbLibraryCache::default();
        let first = cache.read(&mount).expect("reads");
        assert_eq!(first.tracks.len(), 1);
        let same = cache.read(&mount).expect("reads");
        assert!(Arc::ptr_eq(&first, &same), "nothing changed");

        write(&mount, &["One", "Two"]);
        let file = fs::File::options()
            .write(true)
            .open(mount.join(OWN_LIBRARY_PATH));
        file.expect("library")
            .set_modified(SystemTime::UNIX_EPOCH)
            .expect("another time");
        let changed = cache.read(&mount).expect("reads");
        assert_eq!(changed.tracks.len(), 2);

        cache.keep_only([mount.as_path()].into_iter());
        let kept = cache.read(&mount).expect("reads");
        assert!(Arc::ptr_eq(&changed, &kept), "still plugged in");
        cache.keep_only([other.as_path()].into_iter());
        let replugged = cache.read(&mount).expect("reads");
        assert!(!Arc::ptr_eq(&kept, &replugged), "unplugged since");
        cache.forget(&mount);
        let again = cache.read(&mount).expect("reads");
        assert!(!Arc::ptr_eq(&replugged, &again), "written since");
        let _ = fs::remove_dir_all(&mount);
    }
}
