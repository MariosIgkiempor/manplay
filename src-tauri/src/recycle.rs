//! The system's Trash (the Recycle Bin on Windows). A phone has none, so there every call says
//! so and nothing is deleted.

use std::path::Path;

#[cfg(all(desktop, not(test)))]
pub fn delete_all<P: AsRef<Path>>(paths: impl IntoIterator<Item = P>) -> Result<(), String> {
    let paths: Vec<P> = paths.into_iter().collect();
    trash::delete_all(&paths).map_err(|e| e.to_string())
}

#[cfg(all(mobile, not(test)))]
pub fn delete_all<P: AsRef<Path>>(_paths: impl IntoIterator<Item = P>) -> Result<(), String> {
    Err("this device has no Trash".to_owned())
}

pub fn delete(path: &Path) -> Result<(), String> {
    delete_all([path])
}

/// Moves one file to the Trash when nobody pressed a button for it. On a Mac that goes past
/// Finder, which would play a sound and, on a disk without a Trash, ask about deleting for good;
/// this way such a disk is an error and the file stays.
#[cfg(all(target_os = "macos", not(test)))]
pub fn delete_unattended(path: &Path) -> Result<(), String> {
    use trash::macos::{DeleteMethod, TrashContextExtMacos};
    let mut context = trash::TrashContext::new();
    context.set_delete_method(DeleteMethod::NsFileManager);
    context.delete(path).map_err(|e| e.to_string())
}

#[cfg(any(not(target_os = "macos"), test))]
pub fn delete_unattended(path: &Path) -> Result<(), String> {
    delete(path)
}

/// In tests the Trash is a folder in the temp folder: no test may reach the one of whoever runs it.
#[cfg(test)]
pub fn delete_all<P: AsRef<Path>>(paths: impl IntoIterator<Item = P>) -> Result<(), String> {
    for path in paths {
        in_tests::take(path.as_ref())?;
    }
    Ok(())
}

#[cfg(test)]
pub mod in_tests {
    use std::path::{Path, PathBuf};
    use std::sync::Mutex;
    use std::sync::atomic::{AtomicUsize, Ordering};

    /// Folders whose files this Trash refuses, as a disk without one does.
    static REFUSED: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());
    static TAKEN: AtomicUsize = AtomicUsize::new(0);

    pub const NO_TRASH: &str = "this disk has no Trash";

    fn refused() -> std::sync::MutexGuard<'static, Vec<PathBuf>> {
        REFUSED
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn real(path: &Path) -> PathBuf {
        path.canonicalize().unwrap_or_else(|_| path.to_path_buf())
    }

    pub fn refuse_below(dir: &Path) {
        refused().push(real(dir));
    }

    pub fn accept_below(dir: &Path) {
        let dir = real(dir);
        refused().retain(|refused| *refused != dir);
    }

    pub(super) fn take(path: &Path) -> Result<(), String> {
        let path = real(path);
        if refused().iter().any(|dir| path.starts_with(dir)) {
            return Err(NO_TRASH.to_owned());
        }
        let n = TAKEN.fetch_add(1, Ordering::SeqCst);
        let folder = std::env::temp_dir()
            .join(format!("manplay-test-trash-{}", std::process::id()))
            .join(n.to_string());
        std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
        let name = path.file_name().ok_or("no name")?;
        std::fs::rename(&path, folder.join(name)).map_err(|e| e.to_string())
    }
}
