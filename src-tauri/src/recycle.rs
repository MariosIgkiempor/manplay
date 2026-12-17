//! The system's Trash (the Recycle Bin on Windows). A phone has none, so there every call says
//! so and nothing is deleted.

use std::path::Path;

#[cfg(desktop)]
pub fn delete_all<P: AsRef<Path>>(paths: impl IntoIterator<Item = P>) -> Result<(), String> {
    let paths: Vec<P> = paths.into_iter().collect();
    trash::delete_all(&paths).map_err(|e| e.to_string())
}

#[cfg(mobile)]
pub fn delete_all<P: AsRef<Path>>(_paths: impl IntoIterator<Item = P>) -> Result<(), String> {
    Err("this device has no Trash".to_owned())
}

pub fn delete(path: &Path) -> Result<(), String> {
    delete_all([path])
}
