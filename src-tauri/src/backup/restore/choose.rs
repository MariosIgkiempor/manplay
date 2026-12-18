//! Which of the Backup's files each song of a chosen database copy comes back as. Every song on
//! the Backup comes down at its place there; a song the copy has that is there no more, or was
//! replaced since the copy was made, comes from `.manplay/replaced/`.

use std::collections::{BTreeMap, HashMap};

use super::super::keep::{REPLACED_DIR, day_of};
use super::super::{RelPath, UnixSeconds, database};
use super::Aside;
use crate::libsync::remote::DIR as MANPLAY_DIR;
use crate::sync::{Remote, folded, is_audio_name, safe_rel};

/// A song the database copy has, whose file was on the device the copy was made on.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CopySong {
    /// Below the library folder.
    pub rel: RelPath,
    pub size: u64,
}

/// One file to bring into the library folder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fetch {
    /// Below the backup folder.
    pub from: RelPath,
    /// Below the library folder.
    pub to: RelPath,
    pub size: u64,
    /// What the destination said of the file's version when it was listed.
    pub version: Option<String>,
}

/// Everything below the backup folder, sorted by what it is.
#[derive(Debug, Default)]
pub struct Listing {
    pub songs: Vec<Remote>,
    pub aside: Vec<(Aside, Remote)>,
    /// The moment each database copy was made.
    pub copies: Vec<UnixSeconds>,
}

impl Listing {
    pub fn of(files: Vec<Remote>) -> Self {
        let mut listing = Self::default();
        for file in files {
            match file.rel.as_slice() {
                [manplay, dir, name] if manplay == MANPLAY_DIR && dir == database::DATABASE_DIR => {
                    listing.copies.extend(database::made_at(name));
                }
                [manplay, dir, folder, rel @ ..]
                    if manplay == MANPLAY_DIR && dir == REPLACED_DIR =>
                {
                    if let Some(aside) = Aside::of(folder, rel, file.size) {
                        listing.aside.push((aside, file));
                    }
                }
                [manplay, ..] if manplay == MANPLAY_DIR => {}
                rel if is_audio_name(rel) && safe_rel(rel) => listing.songs.push(file),
                _ => {}
            }
        }
        listing
    }
}

/// What comes back, and how many songs of the copy the Backup has no file for.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Choice {
    pub files: Vec<Fetch>,
    pub missing: usize,
}

fn fetch(file: &Remote, to: &[String]) -> Fetch {
    Fetch {
        from: file.rel.clone(),
        to: to.to_vec(),
        size: file.size,
        version: file.version.clone(),
    }
}

/// `copy_at` is when the database copy was made, `newest` whether it is the Backup's last one:
/// what is on the Backup is then the library as it was last, so its files win over earlier ones.
pub fn choose(listing: &Listing, copy: &[CopySong], copy_at: UnixSeconds, newest: bool) -> Choice {
    let mut current: BTreeMap<Vec<String>, &Remote> = BTreeMap::new();
    for song in &listing.songs {
        current.entry(folded(&song.rel)).or_insert(song);
    }
    let mut aside: HashMap<Vec<String>, Vec<&(Aside, Remote)>> = HashMap::new();
    for entry in &listing.aside {
        aside.entry(folded(&entry.0.path)).or_default().push(entry);
    }
    for versions in aside.values_mut() {
        versions.sort_by_key(|(aside, _)| (aside.at, aside.folder.clone()));
    }

    let mut choice = Choice::default();
    let mut unmatched: Vec<(&CopySong, Vec<String>)> = Vec::new();
    for song in copy {
        let place = folded(&song.rel);
        let there = current.remove(&place);
        // Set aside after the copy was made, with the size the copy knows: the song as it was.
        let as_copied = aside.get(&place).and_then(|versions| {
            versions
                .iter()
                .find(|(v, _)| v.size == song.size && is_since(v, copy_at))
        });
        match (there, as_copied) {
            (Some(there), _) if newest || there.size == song.size => {
                choice.files.push(fetch(there, &song.rel));
            }
            (_, Some((_, file))) => choice.files.push(fetch(file, &song.rel)),
            (Some(there), None) => choice.files.push(fetch(there, &song.rel)),
            (None, None) => unmatched.push((song, place)),
        }
    }

    // What is left on the Backup: songs added since the copy, and songs of the copy that moved
    // since, which the scan after the restore finds again by their audio.
    let mut moved: HashMap<u64, usize> = HashMap::new();
    for song in current.values() {
        *moved.entry(song.size).or_default() += 1;
        choice.files.push(fetch(song, &song.rel));
    }
    for (song, place) in unmatched {
        if let Some(left) = moved.get_mut(&song.size).filter(|left| **left > 0) {
            *left -= 1;
        } else if let Some((_, file)) = aside.get(&place).and_then(|versions| {
            versions
                .iter()
                .find(|(v, _)| is_since(v, copy_at))
                .or(versions.last())
        }) {
            choice.files.push(fetch(file, &song.rel));
        } else {
            choice.missing += 1;
        }
    }
    choice
}

/// Whether a file was set aside on the copy's day or later: the day's folder does not say when.
fn is_since(aside: &Aside, copy_at: UnixSeconds) -> bool {
    const DAY: UnixSeconds = 24 * 60 * 60;
    day_of(&aside.folder).is_some_and(|day| day + DAY > copy_at)
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use super::*;

    fn rel(path: &str) -> RelPath {
        path.split('/').map(str::to_owned).collect()
    }

    fn remote(path: &str, size: u64) -> Remote {
        Remote {
            rel: rel(path),
            size,
            version: Some("v1".to_owned()),
        }
    }

    /// 2026-12-10 10:00:00 UTC.
    const COPY_AT: UnixSeconds = 1_796_896_800;

    #[test]
    #[allow(clippy::too_many_lines)] // one row per case
    fn each_song_comes_back_as_the_copy_knows_it() {
        // (case, files on the Backup, songs of the copy, whether the copy is the newest, what
        // comes down as "from > to", songs with no file)
        type Case<'a> = (
            &'a str,
            &'a [(&'a str, u64)],
            &'a [(&'a str, u64)],
            bool,
            &'a [&'a str],
            usize,
        );
        let cases: &[Case<'_>] = &[
            (
                "as it was",
                &[("A/x.mp3", 10)],
                &[("A/x.mp3", 10)],
                true,
                &["A/x.mp3 > A/x.mp3"],
                0,
            ),
            (
                "added since the copy",
                &[("A/x.mp3", 10), ("A/new.mp3", 20)],
                &[("A/x.mp3", 10)],
                true,
                &["A/x.mp3 > A/x.mp3", "A/new.mp3 > A/new.mp3"],
                0,
            ),
            (
                "another case on the Backup: the copy's name is the library's",
                &[("a/X.mp3", 10)],
                &[("A/x.mp3", 10)],
                true,
                &["a/X.mp3 > A/x.mp3"],
                0,
            ),
            (
                "retagged since, the newest copy: the file there now",
                &[
                    ("A/x.mp3", 12),
                    (".manplay/replaced/2026-12-11/A/x.mp3", 10),
                ],
                &[("A/x.mp3", 10)],
                true,
                &["A/x.mp3 > A/x.mp3"],
                0,
            ),
            (
                "retagged since, an older copy: the file it knew",
                &[
                    ("A/x.mp3", 12),
                    (".manplay/replaced/2026-12-09/A/x.mp3", 10),
                    (".manplay/replaced/2026-12-11/A/x.mp3", 10),
                    (".manplay/replaced/2026-12-12/A/x.mp3", 11),
                ],
                &[("A/x.mp3", 10)],
                false,
                &[".manplay/replaced/2026-12-11/A/x.mp3 > A/x.mp3"],
                0,
            ),
            (
                "retagged since, what it knew is gone: the file there now",
                &[
                    ("A/x.mp3", 12),
                    (".manplay/replaced/2026-12-12/A/x.mp3", 11),
                ],
                &[("A/x.mp3", 10)],
                false,
                &["A/x.mp3 > A/x.mp3"],
                0,
            ),
            (
                "removed since",
                &[(".manplay/replaced/2026-12-11T101500Z-2/A/x.mp3", 10)],
                &[("A/x.mp3", 10)],
                true,
                &[".manplay/replaced/2026-12-11T101500Z-2/A/x.mp3 > A/x.mp3"],
                0,
            ),
            (
                "retagged and then removed since: the first version after the copy",
                &[
                    (".manplay/replaced/2026-12-08/A/x.mp3", 9),
                    (".manplay/replaced/2026-12-11/A/x.mp3", 11),
                    (".manplay/replaced/2026-12-12/A/x.mp3", 12),
                ],
                &[("A/x.mp3", 10)],
                false,
                &[".manplay/replaced/2026-12-11/A/x.mp3 > A/x.mp3"],
                0,
            ),
            (
                "moved since: where it is now, and the scan follows it",
                &[("B/x.mp3", 10)],
                &[("A/x.mp3", 10)],
                false,
                &["B/x.mp3 > B/x.mp3"],
                0,
            ),
            (
                "nowhere on the Backup",
                &[("B/other.mp3", 11)],
                &[("A/x.mp3", 10)],
                true,
                &["B/other.mp3 > B/other.mp3"],
                1,
            ),
            (
                "other files are no songs",
                &[
                    ("notes.txt", 3),
                    ("A/._x.mp3", 4),
                    (".manplay/backup.json", 5),
                    (".manplay/replaced/notes/A/x.mp3", 10),
                ],
                &[],
                true,
                &[],
                0,
            ),
        ];
        for (case, files, songs, newest, want, missing) in cases {
            let listing = Listing::of(files.iter().map(|(p, size)| remote(p, *size)).collect());
            let copy: Vec<CopySong> = songs
                .iter()
                .map(|(path, size)| CopySong {
                    rel: rel(path),
                    size: *size,
                })
                .collect();
            let choice = choose(&listing, &copy, COPY_AT, *newest);
            let got: Vec<String> = choice
                .files
                .iter()
                .map(|f| format!("{} > {}", f.from.join("/"), f.to.join("/")))
                .collect();
            assert_eq!(got, *want, "{case}");
            assert_eq!(choice.missing, *missing, "{case}");
        }
    }

    #[test]
    fn a_listing_names_the_copies_there_are() {
        let listing = Listing::of(vec![
            remote(".manplay/database/2026-12-10T100000Z.db.gz", 5),
            remote(".manplay/database/2026-12-11T100000Z.db.gz.part", 5),
            remote(".manplay/database/readme.txt", 5),
        ]);
        assert_eq!(listing.copies, [COPY_AT]);
        assert!(listing.songs.is_empty() && listing.aside.is_empty());
    }
}
