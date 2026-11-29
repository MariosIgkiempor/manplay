//! macOS keeps a file's extended attributes on a disk that cannot hold them (exFAT, FAT, many
//! network shares) in an `AppleDouble` file named `._<name>` beside it. Every file or folder a
//! process creates or writes gets `com.apple.provenance`, so without cleaning up each song a sync
//! writes would leave one behind. The system already moves the `AppleDouble` file along on a rename
//! and removes it with the file.

use std::ffi::OsString;
use std::io::{self, Read};
use std::path::{Path, PathBuf};

/// The first four bytes of every `AppleDouble` file.
const MAGIC: [u8; 4] = [0x00, 0x05, 0x16, 0x07];

/// Whether `head`, the start of a file, is the start of an `AppleDouble` file.
pub fn is_apple_double(head: &[u8]) -> bool {
    head.starts_with(&MAGIC)
}

/// The name of the `AppleDouble` file macOS keeps beside a file or folder named `name`.
pub fn sidecar_name(name: &str) -> String {
    format!("._{name}")
}

/// The `AppleDouble` file beside a file or folder, which may not exist.
pub struct Sidecar(PathBuf);

impl Sidecar {
    pub fn beside(path: &Path) -> Option<Self> {
        let (dir, name) = (path.parent()?, path.file_name()?);
        let mut sidecar = OsString::from("._");
        sidecar.push(name);
        Some(Self(dir.join(sidecar)))
    }

    /// Whether it is there and holds `AppleDouble` data. A `._` file of anything else is the
    /// user's.
    fn is_there(&self) -> bool {
        is_apple_double_file(&self.0)
    }

    /// Deletes it if it is there. Best effort: a sidecar that stays only clutters the folder.
    fn remove(&self) {
        if self.is_there() {
            let _ = std::fs::remove_file(&self.0);
        }
    }
}

/// Whether `path` is an `AppleDouble` file.
pub fn is_apple_double_file(path: &Path) -> bool {
    let mut head = [0u8; MAGIC.len()];
    std::fs::File::open(path)
        .and_then(|mut file| file.read_exact(&mut head))
        .is_ok_and(|()| is_apple_double(&head))
}

/// Whether a file name is the name macOS gives an `AppleDouble` file.
pub fn is_sidecar_name(name: &str) -> bool {
    name.starts_with("._")
}

/// Whether `path` has an `AppleDouble` file beside it.
pub fn has_sidecar(path: &Path) -> bool {
    Sidecar::beside(path).is_some_and(|sidecar| sidecar.is_there())
}

/// Deletes the `AppleDouble` file beside `path`, if there is one. Call it once the app has
/// finished writing `path`: any later write makes macOS add a new one.
pub fn remove_sidecar(path: &Path) {
    if let Some(sidecar) = Sidecar::beside(path) {
        sidecar.remove();
    }
}

/// After `from` was copied to the new file `to` and is about to be removed, as a move that a
/// rename could not do: `to` gets the attributes `from` had, as with a rename.
pub fn move_sidecar(from: &Path, to: &Path) {
    let (Some(old), Some(new)) = (Sidecar::beside(from), Sidecar::beside(to)) else {
        return;
    };
    if old.is_there() {
        if std::fs::rename(&old.0, &new.0).is_err() {
            new.remove();
        }
    } else {
        new.remove();
    }
}

/// [`std::fs::create_dir_all`], without `AppleDouble` files beside the folders it made.
pub fn create_dir_all(dir: &Path) -> io::Result<()> {
    let made: Vec<&Path> = dir
        .ancestors()
        .take_while(|folder| !folder.as_os_str().is_empty() && !folder.exists())
        .collect();
    std::fs::create_dir_all(dir)?;
    for folder in made {
        remove_sidecar(folder);
    }
    Ok(())
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use super::*;

    const APPLE_DOUBLE: &[u8] = &[0x00, 0x05, 0x16, 0x07, 0x00, 0x02, 0x00, 0x00];

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!(
            "manplay-apple-double-{name}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).expect("temp dir");
        d
    }

    fn sidecar_path(path: &Path) -> PathBuf {
        Sidecar::beside(path).expect("has a name").0
    }

    #[test]
    fn recognises_apple_double_data() {
        for (head, expected) in [
            (APPLE_DOUBLE, true),
            (&[0x00, 0x05, 0x16][..], false),
            (b"ID3\x03", false),
            (&[][..], false),
        ] {
            assert_eq!(is_apple_double(head), expected, "{head:?}");
        }
    }

    #[test]
    fn names_the_sidecar_beside_the_file() {
        assert_eq!(sidecar_name("Song.mp3"), "._Song.mp3");
        assert_eq!(
            sidecar_path(Path::new("/music/Artist/Song.mp3")),
            Path::new("/music/Artist/._Song.mp3")
        );
    }

    #[test]
    fn removes_only_apple_double_sidecars() {
        let folder = dir("removes");
        let ours = folder.join("Song.mp3");
        let theirs = folder.join("Notes.txt");
        std::fs::write(&ours, b"audio").expect("song");
        std::fs::write(&theirs, b"text").expect("notes");
        std::fs::write(sidecar_path(&ours), APPLE_DOUBLE).expect("sidecar");
        std::fs::write(sidecar_path(&theirs), b"a file of the user's").expect("user file");

        remove_sidecar(&ours);
        remove_sidecar(&theirs);

        assert!(!sidecar_path(&ours).exists());
        assert!(sidecar_path(&theirs).exists());
        assert!(ours.exists());
    }

    #[test]
    fn a_moved_file_keeps_its_attributes_and_loses_new_ones() {
        let folder = dir("moved");
        let (from, to) = (folder.join("a.mp3"), folder.join("b.mp3"));
        std::fs::write(sidecar_path(&from), [APPLE_DOUBLE, &b"tags"[..]].concat()).expect("old");
        std::fs::write(sidecar_path(&to), APPLE_DOUBLE).expect("new");
        move_sidecar(&from, &to);
        assert!(!sidecar_path(&from).exists());
        assert_eq!(
            std::fs::read(sidecar_path(&to)).expect("moved"),
            [APPLE_DOUBLE, &b"tags"[..]].concat()
        );

        let (plain, copy) = (folder.join("c.mp3"), folder.join("d.mp3"));
        std::fs::write(sidecar_path(&copy), APPLE_DOUBLE).expect("new");
        move_sidecar(&plain, &copy);
        assert!(!sidecar_path(&copy).exists());
    }

    #[test]
    fn made_folders_lose_their_sidecars_and_others_keep_theirs() {
        let folder = dir("made");
        let old = folder.join("Artist");
        std::fs::create_dir(&old).expect("old folder");
        std::fs::write(sidecar_path(&old), APPLE_DOUBLE).expect("old sidecar");
        let new = old.join("Album");
        // Stands in for the sidecar macOS would make while the folder is created.
        std::fs::write(sidecar_path(&new), APPLE_DOUBLE).expect("new sidecar");
        create_dir_all(&new.join("Disc 1")).expect("made");
        assert!(new.join("Disc 1").is_dir());
        assert!(!sidecar_path(&new).exists());
        assert!(sidecar_path(&old).exists());
    }

    /// Runs only when `MANPLAY_EXFAT_DIR` points at a folder on an exFAT disk mounted on a Mac,
    /// where macOS really makes the sidecars.
    #[test]
    fn a_download_leaves_no_sidecars_on_a_real_exfat_disk() {
        let Ok(root) = std::env::var("MANPLAY_EXFAT_DIR") else {
            return;
        };
        let root = PathBuf::from(root).join(format!("manplay-{}", std::process::id()));
        let album = root.join("Artist").join("Album");
        create_dir_all(&album).expect("folders");
        let part = album.join("Song.mp3.manplay-part");
        std::fs::write(&part, b"audio").expect("download");
        let song = album.join("Song.mp3");
        crate::fsops::move_to_free_place(&part, &song).expect("placed");
        remove_sidecar(&song);

        let left: Vec<PathBuf> = walkdir::WalkDir::new(&root)
            .into_iter()
            .filter_map(Result::ok)
            .map(walkdir::DirEntry::into_path)
            .filter(|p| {
                p.file_name()
                    .is_some_and(|n| n.to_string_lossy().starts_with("._"))
            })
            .collect();
        let _ = std::fs::remove_dir_all(&root);
        remove_sidecar(&root);
        assert!(left.is_empty(), "{left:?}");
    }
}
