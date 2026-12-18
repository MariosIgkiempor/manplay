//! The songs of a whole restore, from their download to their places.
//!
//! The library folder stays as it is until the restore has everything: a song waits in a hidden
//! folder of it (`.manplay-restoring/<id>/`). At the next start every song takes its place with a
//! rename, just before the databases are swapped, and a file that was there goes to another hidden
//! folder (`.manplay-replaced/<id>/`). From those two everything can be put back, until the
//! databases are swapped; then the replaced files go to the Trash, as one folder.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use super::choose::Fetch;
use super::place::{self, Failure, Found, Placed};
use super::{Files, Marker};
use crate::backup::RelPath;
use crate::error::Error;
use crate::fsops::Took;
use crate::sync::Backend;

/// Holds the files a restore replaced, under their own names. Nothing but the Trash ever takes
/// them from there: where there is no Trash they stay.
pub const REPLACED: &str = ".manplay-replaced";

/// Moves a file or folder below the library folder, given first, to the system's Trash.
pub type TakeToTrash<'a> = &'a dyn Fn(&Path, &Path) -> Took;

/// `placing.json`: the songs are on their way to their places, and not all of them may be there.
/// Written before the first one moves.
#[derive(Debug, Serialize, Deserialize)]
pub struct Placing {
    /// The folders that are made for them, outermost first.
    new_folders: Vec<RelPath>,
}

/// The library folder of a whole restore, and its two hidden folders.
pub struct Waiting {
    root: PathBuf,
    /// `.manplay-restoring/<id>/`.
    downloads: place::Downloads,
    /// `.manplay-replaced/<id>/`.
    replaced: PathBuf,
    /// The name the replaced files have in the Trash, together.
    replaced_name: String,
    /// The files that are some song's already, as the disk names them: two songs of the Backup
    /// whose names differ only in case are one file here.
    taken: Mutex<HashSet<PathBuf>>,
}

impl Waiting {
    pub fn of(marker: &Marker) -> Self {
        let root = marker.restore.root.clone();
        let day: String = marker.restore.copy.chars().take(10).collect();
        Self {
            downloads: place::Downloads::of(&root, &marker.id),
            replaced: root.join(REPLACED).join(&marker.id),
            replaced_name: format!("Replaced by a restore of {day}"),
            root,
            taken: Mutex::new(HashSet::new()),
        }
    }

    /// The files the songs took the place of, as they were below the library folder.
    fn replaced_files(&self) -> PathBuf {
        self.replaced.join(&self.replaced_name)
    }

    fn place_of(&self, to: &[String]) -> PathBuf {
        place::path_below(&self.root, to)
    }

    /// Where the song waits. No audio name, so nothing takes it for a song of the library.
    fn path_of(&self, to: &[String]) -> PathBuf {
        let mut path = place::path_below(&self.downloads.dir().join("songs"), to).into_os_string();
        path.push("~");
        path.into()
    }

    /// Whether an earlier go brought the song and it is still there.
    pub fn has(&self, file: &Fetch, placed: Placed) -> bool {
        let path = match placed {
            Placed::AlreadyHere => self.place_of(&file.to),
            Placed::Downloaded | Placed::Replaced => self.path_of(&file.to),
        };
        let there = std::fs::metadata(path).is_ok_and(|meta| meta.len() == file.size);
        there && self.take(&file.to).is_ok()
    }

    /// Notes that the file at `to`, and the one that waits for it, are this song's.
    fn take(&self, to: &[String]) -> Result<(), Error> {
        let files: Vec<PathBuf> = [self.place_of(to), self.path_of(to)]
            .iter()
            .filter_map(|path| path.canonicalize().ok())
            .collect();
        let mut taken = self.taken.lock().map_err(|_| Error::Lock)?;
        if files.iter().any(|file| taken.contains(file)) {
            return Err(Error::Msg(
                "another song of the Backup has this name, but for upper and lower case".to_owned(),
            ));
        }
        taken.extend(files);
        Ok(())
    }

    /// Downloads a song the library folder does not have.
    pub async fn bring(
        &self,
        backend: &Backend<'_>,
        base: &[String],
        file: &Fetch,
    ) -> Result<Placed, Failure> {
        match place::fetch(backend, base, file, &self.root, &self.downloads).await? {
            Found::Here => {
                self.take(&file.to).map_err(Failure::Here)?;
                Ok(Placed::AlreadyHere)
            }
            Found::Downloaded(tmp) => {
                let kept = self.keep(&tmp, &file.to).map_err(Failure::Here);
                if kept.is_err() {
                    let _ = tokio::fs::remove_file(&tmp).await;
                }
                kept
            }
        }
    }

    fn keep(&self, tmp: &Path, to: &[String]) -> Result<Placed, Error> {
        // Before the download is there: what this name finds now is another song's, or a file an
        // earlier go did not get to write down.
        self.take(to)?;
        let path = self.path_of(to);
        if let Some(parent) = path.parent() {
            crate::apple_double::create_dir_all(parent)?;
        }
        std::fs::rename(tmp, &path)?;
        crate::apple_double::remove_sidecar(&path);
        if let (Ok(path), Ok(mut taken)) = (path.canonicalize(), self.taken.lock()) {
            taken.insert(path);
        }
        Ok(if exists(&self.place_of(to)) {
            Placed::Replaced
        } else {
            Placed::Downloaded
        })
    }

    /// Removes the songs that wait.
    pub fn clear(&self) {
        self.downloads.clear();
    }

    // ---- the next start -------------------------------------------------------------------------

    /// Puts every song in its place. Goes on where an earlier start was cut off; when a song
    /// cannot be placed, [`Self::put_back`] undoes the others.
    pub fn place_all(&self, files: &Files) -> Result<(), Error> {
        let songs = files.songs()?;
        if songs.is_empty() {
            return Ok(());
        }
        self.reachable()?;
        if !files.is_placing() {
            if let Some(gone) = songs.iter().find(|to| !exists(&self.path_of(to))) {
                return Err(Error::Msg(format!(
                    "{} is no longer there: try again to download it",
                    gone.join("/")
                )));
            }
            files.write_placing(&Placing {
                new_folders: self.folders_to_make(&songs),
            })?;
        }
        for to in &songs {
            self.place(to).map_err(|e| of_song(to, &e))?;
        }
        Ok(())
    }

    fn reachable(&self) -> Result<(), Error> {
        if self.root.is_dir() {
            return Ok(());
        }
        Err(unreachable(&self.root))
    }

    fn folders_to_make(&self, songs: &[RelPath]) -> Vec<RelPath> {
        let mut seen = HashSet::new();
        let mut new = Vec::new();
        for to in songs {
            for depth in 1..to.len() {
                let folder = &to[..depth];
                if seen.insert(folder) && !exists(&self.place_of(folder)) {
                    new.push(folder.to_vec());
                }
            }
        }
        new
    }

    fn place(&self, to: &[String]) -> Result<(), Error> {
        let (from, dest) = (self.path_of(to), self.place_of(to));
        if !exists(&from) {
            // Moved before an earlier start was cut off.
            return if exists(&dest) {
                Ok(())
            } else {
                Err(Error::Msg("the download is gone".to_owned()))
            };
        }
        if exists(&dest) {
            if dest.is_dir() {
                return Err(Error::Msg("a folder is in its place".to_owned()));
            }
            let aside = self.replaced_files().join(self.name_on_disk(to));
            move_to(&dest, &free(&aside)?)?;
        }
        move_to(&from, &dest)?;
        crate::apple_double::remove_sidecar(&dest);
        Ok(())
    }

    /// The path below the library folder of the file at `to`, as the disk names it: where upper
    /// and lower case are the same it may differ, and the file is to have its own name again.
    fn name_on_disk(&self, to: &[String]) -> PathBuf {
        let dest = self.place_of(to);
        let is_link = dest
            .symlink_metadata()
            .is_ok_and(|meta| meta.file_type().is_symlink());
        let real = (!is_link).then(|| dest.canonicalize().ok()).flatten();
        self.root
            .canonicalize()
            .ok()
            .and_then(|root| Some(real?.strip_prefix(root).ok()?.to_path_buf()))
            .unwrap_or_else(|| to.iter().collect())
    }

    /// Puts the library folder back as it was before [`Self::place_all`], which may have been cut
    /// off anywhere. The songs wait again.
    pub fn put_back(&self, files: &Files) -> Result<(), Error> {
        let Some(placing) = files.placing()? else {
            return Ok(());
        };
        self.reachable()?;
        let mut stuck: Option<Error> = None;
        let mut note = |moved: Result<(), Error>| {
            if let Err(e) = moved {
                stuck.get_or_insert(e);
            }
        };
        for to in &files.songs()? {
            let (from, dest) = (self.path_of(to), self.place_of(to));
            if !exists(&from) && exists(&dest) {
                note(move_to(&dest, &from).map_err(|e| of_song(to, &e)));
            }
        }
        let replaced = self.replaced_files();
        for file in files_below(&replaced) {
            let Ok(rel) = file.strip_prefix(&replaced) else {
                continue;
            };
            let dest = self.root.join(rel);
            note(if exists(&dest) {
                Err(Error::Msg(format!(
                    "{}: another file is in its place; this one is in {}",
                    rel.display(),
                    file.display()
                )))
            } else {
                move_to(&file, &dest)
            });
        }
        if let Some(stuck) = stuck {
            return Err(stuck);
        }
        for folder in placing.new_folders.iter().rev() {
            let _ = std::fs::remove_dir(self.place_of(folder)); // only succeeds while empty
        }
        self.remove_empty_replaced();
        files.end_placing()
    }

    /// After the swap: what the songs replaced goes to the Trash, and the hidden folders go.
    pub fn finish(&self, files: &Files, take_to_trash: TakeToTrash<'_>) {
        if let Err(e) = files.end_placing() {
            log::warn!("placing.json of a restore that is done stays: {e}");
        }
        let replaced = self.replaced_files();
        if exists(&replaced) {
            match take_to_trash(&self.root, &replaced) {
                Took::Gone => {}
                Took::Refused(said) => log::warn!(
                    "the files a restore replaced stay in {}: {said}",
                    replaced.display()
                ),
                Took::Unknown => log::warn!(
                    "the files a restore replaced may still be in {}",
                    replaced.display()
                ),
            }
        }
        self.remove_empty_replaced();
        self.clear();
    }

    /// Never removes a file.
    fn remove_empty_replaced(&self) {
        let folders: Vec<PathBuf> = walkdir::WalkDir::new(&self.replaced)
            .contents_first(true)
            .into_iter()
            .filter_map(Result::ok)
            .filter(|entry| entry.file_type().is_dir())
            .map(walkdir::DirEntry::into_path)
            .collect();
        for folder in folders {
            let _ = std::fs::remove_dir(folder);
        }
        let _ = std::fs::remove_dir(self.root.join(REPLACED));
    }
}

/// What to say when the library folder is on a drive that is not there.
pub fn unreachable(root: &Path) -> Error {
    Error::Msg(format!(
        "The library folder {} cannot be reached.",
        root.display()
    ))
}

fn of_song(to: &[String], e: &Error) -> Error {
    Error::Msg(format!("{}: {e}", to.join("/")))
}

/// Whether anything is there, a link that leads nowhere too.
fn exists(path: &Path) -> bool {
    path.symlink_metadata().is_ok()
}

fn move_to(from: &Path, to: &Path) -> Result<(), Error> {
    #[cfg(test)]
    in_tests::one_more_move()?;
    if let Some(parent) = to.parent() {
        crate::apple_double::create_dir_all(parent)?;
    }
    Ok(std::fs::rename(from, to)?)
}

/// `path`, or the first free name after it: a file that came while a restore was cut off never
/// takes the place of one it replaced before.
fn free(path: &Path) -> Result<PathBuf, Error> {
    const NAMES: u32 = 1_000;
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    std::iter::once(path.to_path_buf())
        .chain((2..NAMES).map(|n| path.with_file_name(format!("{n} {name}"))))
        .find(|path| !exists(path))
        .ok_or_else(|| Error::Msg(format!("there is no free name for {}", path.display())))
}

fn files_below(dir: &Path) -> Vec<PathBuf> {
    walkdir::WalkDir::new(dir)
        .into_iter()
        .filter_map(Result::ok)
        .filter(|entry| !entry.file_type().is_dir())
        .map(walkdir::DirEntry::into_path)
        .collect()
}

#[cfg(test)]
pub mod in_tests {
    use std::cell::RefCell;

    use super::Error;

    thread_local! {
        /// Whether each of the next moves works, the last first. None left: they all do.
        static MOVES: RefCell<Vec<bool>> = const { RefCell::new(Vec::new()) };
    }

    /// From now on `works` moves work and the `fail` after them do not.
    pub fn moves(works: usize, fail: usize) {
        MOVES.with_borrow_mut(|moves| {
            *moves = vec![false; fail];
            moves.extend(vec![true; works]);
        });
    }

    pub(super) fn one_more_move() -> Result<(), Error> {
        if MOVES.with_borrow_mut(Vec::pop).unwrap_or(true) {
            return Ok(());
        }
        Err(Error::Msg("this move does not work".to_owned()))
    }
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use super::super::LibraryRestore;
    use super::super::settle::Destination;
    use super::*;

    fn marker(root: &Path) -> Marker {
        let target: Destination =
            serde_json::from_str(r#"{"id":1,"tailnet":"tn","machine":"box","path":[]}"#)
                .expect("target");
        Marker {
            id: "r".to_owned(),
            restore: LibraryRestore {
                target_id: 1,
                copy: "2026-12-17T101500Z.db.gz".to_owned(),
                root: root.to_path_buf(),
            },
            target,
            owner: Vec::new(),
            saved: true,
            ready: None,
            given_up: false,
        }
    }

    /// What the start of the app waits for:
    /// `cargo test --release restore::waiting::tests::perf -- --ignored --nocapture`.
    #[test]
    #[ignore = "writes 30,000 files: run on its own"]
    fn perf_20000_songs_take_their_places() {
        const SONGS: usize = 20_000;
        let dir = std::env::temp_dir().join(format!("manplay-placing-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let root = dir.join("Music");
        let (files, waiting) = (Files::new(&dir), Waiting::of(&marker(&root)));
        let write = |path: &Path| {
            std::fs::create_dir_all(path.parent().expect("parent")).expect("folder");
            std::fs::write(path, "a song").expect("write");
        };
        let songs: Vec<RelPath> = (0..SONGS)
            .map(|n| vec![format!("Artist {:04}", n / 10), format!("{n}.mp3")])
            .collect();
        for (n, to) in songs.iter().enumerate() {
            write(&waiting.path_of(to));
            if n % 2 == 0 {
                write(&waiting.place_of(to));
            }
        }
        files.write_songs(&songs).expect("songs");
        let trash = |_: &Path, path: &Path| {
            std::fs::rename(path, dir.join("Trash")).expect("trash");
            Took::Gone
        };
        let time = |what: &str, work: &dyn Fn()| {
            let started = std::time::Instant::now();
            work();
            eprintln!("{what}: {:.2} s", started.elapsed().as_secs_f64());
        };
        time("placed", &|| waiting.place_all(&files).expect("placed"));
        time("put back", &|| waiting.put_back(&files).expect("back"));
        waiting.place_all(&files).expect("placed");
        time("finished", &|| waiting.finish(&files, &trash));
        assert_eq!(files_below(&root).len(), SONGS);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Linux keeps two songs whose names differ only in case, and many other disks one.
    #[test]
    fn two_songs_never_wait_as_one_file() {
        let root = std::env::temp_dir().join(format!("manplay-waiting-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).expect("root");
        let marker = marker(&root);
        let waiting = Waiting::of(&marker);
        let keep = |name: &str, to: [&str; 2]| {
            let tmp = root.join(name);
            std::fs::write(&tmp, name).expect("write");
            waiting.keep(&tmp, &to.map(str::to_owned))
        };
        let says = |to: [&str; 2]| std::fs::read(waiting.path_of(&to.map(str::to_owned))).ok();

        assert_eq!(keep("one", ["A", "x.wav"]).ok(), Some(Placed::Downloaded));
        std::fs::write(root.join("PROBE"), "").expect("write");
        let one_name = root.join("probe").exists();
        assert_eq!(keep("two", ["a", "X.wav"]).is_err(), one_name);
        assert_eq!(says(["A", "x.wav"]), Some(b"one".to_vec()));

        // A file an earlier go left without writing it down is written over.
        let again = Waiting::of(&marker);
        std::fs::write(root.join("three"), "three").expect("write");
        let to = ["A", "x.wav"].map(str::to_owned);
        assert!(again.keep(&root.join("three"), &to).is_ok());
        assert_eq!(says(["A", "x.wav"]), Some(b"three".to_vec()));
        let _ = std::fs::remove_dir_all(&root);
    }
}
