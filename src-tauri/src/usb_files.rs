//! What the writers of a USB drive's libraries share: paths on the drive, careful file writes,
//! and the drive's playlists as a flat list of names that work as file and folder names.

use crate::labels::flat_name;
use crate::pdb::{self, Library};
use crate::usb_export::{safe_name, write_atomic};
use std::collections::HashSet;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// The file a drive path (`/Contents/Artist/Album/Song.mp3`) names on the drive at `mount`.
pub fn on_drive(mount: &Path, path: &str) -> PathBuf {
    mount.join(path.trim_start_matches('/'))
}

/// Playlists in the order rekordbox shows them, with the folders they are in put into their names
/// ([`flat_name`]), for players and formats without folders.
pub fn flattened(lib: &Library) -> Vec<(String, &pdb::Playlist)> {
    fn walk<'a>(
        lib: &'a Library,
        parent: u32,
        folders: &mut Vec<String>,
        seen: &mut HashSet<u32>,
        out: &mut Vec<(String, &'a pdb::Playlist)>,
    ) {
        let mut children: Vec<&pdb::Playlist> = lib
            .playlists
            .iter()
            .filter(|p| p.parent_id == parent)
            .collect();
        children.sort_by_key(|p| p.sort_order);
        for p in children {
            // A library whose folders loop is not walked forever.
            if !seen.insert(p.id) {
                continue;
            }
            if p.is_folder {
                folders.push(p.name.clone());
                walk(lib, p.id, folders, seen, out);
                folders.pop();
            } else {
                out.push((flat_name(folders, &p.name), p));
            }
        }
    }
    let mut out = Vec::new();
    walk(lib, 0, &mut Vec::new(), &mut HashSet::new(), &mut out);
    out
}

/// The place after everything in the folder `parent` (0 for the top level).
pub fn next_sort(lib: &Library, parent: u32) -> u32 {
    lib.playlists
        .iter()
        .filter(|p| p.parent_id == parent)
        .map(|p| p.sort_order + 1)
        .max()
        .unwrap_or(0)
}

/// A name per playlist that works as a file or folder name, unique ignoring case (FAT32 does).
pub fn playlist_file_names<'a>(names: impl Iterator<Item = &'a str>) -> Vec<String> {
    let mut used = HashSet::new();
    names
        .map(|name| {
            let base = safe_name(name, "playlist");
            let mut candidate = base.clone();
            let mut n = 1;
            while !used.insert(candidate.to_lowercase()) {
                n += 1;
                candidate = format!("{base} ({n})");
            }
            candidate
        })
        .collect()
}

/// Names of the plain files in `dir`.
pub fn file_names(dir: &Path) -> Vec<String> {
    fs::read_dir(dir)
        .map(|entries| {
            entries
                .filter_map(Result::ok)
                .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
                .filter_map(|e| e.file_name().into_string().ok())
                .collect()
        })
        .unwrap_or_default()
}

/// Skips rewriting an identical file: a stick writes slowly and wears.
pub fn write_if_changed(path: &Path, bytes: &[u8]) -> io::Result<()> {
    if fs::metadata(path).is_ok_and(|m| m.len() == bytes.len() as u64)
        && fs::read(path).is_ok_and(|old| old == bytes)
    {
        return Ok(());
    }
    write_atomic(path, bytes)
}

pub fn remove_if_there(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// macOS leaves `._name` files on FAT drives; a player reads `._x.m3u` as a playlist.
pub fn remove_mac_files(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.filter_map(Result::ok) {
        let path = entry.path();
        if entry.file_type().is_ok_and(|t| t.is_dir()) {
            remove_mac_files(&path);
        } else if entry
            .file_name()
            .to_str()
            .is_some_and(|n| n.starts_with("._") || n == ".DS_Store")
        {
            let _ = fs::remove_file(path);
        }
    }
}

/// Copies a file of one of the drive's libraries into `backup` (the folder an export keeps the
/// old libraries in) at the same place, unless an earlier copy is there: that one is older, the
/// one worth keeping.
pub fn back_up(mount: &Path, path: &Path, backup: &Path) -> io::Result<bool> {
    let Ok(rel) = path.strip_prefix(mount) else {
        return Ok(false);
    };
    let copy = backup.join(rel);
    if copy.exists() {
        return Ok(true);
    }
    if let Some(dir) = copy.parent() {
        fs::create_dir_all(dir)?;
    }
    fs::copy(path, copy)?;
    Ok(true)
}

/// macOS keeps a file's extended attributes on FAT and exFAT in a `._<name>` file beside it.
/// DJ software would list `._Funk.crate` as a broken crate, so it goes.
pub fn remove_apple_double(path: &Path) {
    if let (Some(dir), Some(name)) = (path.parent(), path.file_name()) {
        let mut sidecar = std::ffi::OsString::from("._");
        sidecar.push(name);
        let _ = fs::remove_file(dir.join(sidecar));
    }
}

/// Replaces `path` with `bytes` unless it already holds them, backing up what it held. Returns
/// whether a copy was kept.
pub fn replace(mount: &Path, path: &Path, bytes: &[u8], backup: &Path) -> io::Result<bool> {
    let backed_up = match fs::read(path) {
        Ok(old) if old == bytes => return Ok(false),
        Ok(_) => back_up(mount, path, backup)?,
        Err(e) if e.kind() == io::ErrorKind::NotFound => false,
        Err(e) => return Err(e),
    };
    write_atomic(path, bytes)?;
    remove_apple_double(path);
    Ok(backed_up)
}
