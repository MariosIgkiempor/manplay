//! What one Backup run does, worked out from the library, the files this device put on the
//! Backup and a listing of it. Reads nothing and changes nothing.
//!
//! One way only: the library's file always wins over a file this Backup uploaded, which is set aside
//! first when it is replaced or removed (`keep.rs`). A file this Backup did not upload is never
//! replaced or removed on its own: one that is the song's file at the song's path is taken as it is
//! ([`Origin::Found`]); one that differs from it waits for the user ([`Step::Differs`]).

use std::collections::{HashMap, HashSet};

use super::store::{Kept, Origin, rel_key};
use super::{RelPath, UnixSeconds};
use crate::db::Exact;
use crate::sync::{Item, Remote, folded, is_sidecar_rel, is_unfinished_upload};

/// Where a song of the library stands for this device.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Standing {
    /// Its file is in the library folder.
    Here,
    /// Its file was not found by the last scan. Not a removal while `in_grace` (the drive may be
    /// unplugged, or the folder renamed).
    Missing { in_grace: bool },
    /// Played from the shared library: this device has no file for it.
    Streamed,
}

/// What a run compares.
pub struct Inputs<'a> {
    /// The library's files that are there now.
    pub items: &'a [Item],
    /// Every song of the library, by track id.
    pub songs: &'a HashMap<i64, Standing>,
    /// The files this device put on the Backup.
    pub kept: &'a [Kept],
    /// Every file on the Backup, outside `.manplay/`.
    pub listed: &'a [Remote],
    /// Both copies of each song as an earlier two-way sync left them, by track id, so the first
    /// run over a destination that was "Files only" takes its files without reading them.
    pub synced_before: &'a HashMap<i64, Exact>,
    /// A file without a song since before this is a removal; since after, it may come back.
    pub grace_began: UnixSeconds,
}

/// One thing a run does on the Backup.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Step {
    /// Copy a song the Backup lacks.
    Upload { item: usize },
    /// This Backup's upload at the song's path differs from the library's file: set it aside,
    /// then copy the song.
    Replace { item: usize, old: RelPath },
    /// A file this Backup did not upload sits at the song's path and differs from the library's
    /// file: leave it as it is and copy nothing there, until the user lets the Backup replace it.
    Differs { item: usize, file: RelPath },
    /// The song moved in the library: rename the Backup's file of it, which is unchanged.
    Move {
        item: usize,
        from: RelPath,
        origin: Origin,
    },
    /// A file at the song's path, the same size, that may not be the song's: read a little of both
    /// to tell whether it is the same file. `origin` is the file's: it says what becomes of it when
    /// it is not ([`when_different`]).
    Compare {
        item: usize,
        file: RelPath,
        origin: Origin,
    },
    /// A file this device did not put there is the song's file, unchanged: take it as its own.
    Adopt { item: usize, file: RelPath },
    /// This Backup's upload of a song whose newer file is elsewhere on the Backup: set it aside.
    Retire { file: RelPath },
    /// The song of this Backup's upload left the library (deleted in the app, or missing for
    /// longer than the grace period): set its file aside. Counted against
    /// [`super::REMOVAL_LIMIT`].
    Remove { file: RelPath },
}

impl Step {
    /// Whether the step changes something on the Backup.
    pub fn writes(&self) -> bool {
        !matches!(self, Self::Adopt { .. } | Self::Differs { .. })
    }
}

/// What a run does about a file at a song's path that is not the song's file: this Backup's own
/// upload is replaced, any other file waits for the user.
pub fn when_different(origin: Origin, item: usize, file: RelPath) -> Step {
    match origin {
        Origin::Uploaded => Step::Replace { item, old: file },
        Origin::Found => Step::Differs { item, file },
    }
}

/// What one run does and what it leaves alone.
#[derive(Debug, Default)]
pub struct Plan {
    pub steps: Vec<Step>,
    /// This device's files that match the library; `(rel, version)` when the listing gave a
    /// version not yet remembered.
    pub versions: Vec<(RelPath, String)>,
    /// This device's files whose song has another track id or identity now, unchanged otherwise:
    /// `(item, rel, origin)`.
    pub reassigned: Vec<(usize, RelPath, Origin)>,
    /// Files this device put on the Backup that are no longer there.
    pub gone: Vec<RelPath>,
    /// This device's files found without a song for the first time: their grace period starts.
    pub newly_without_song: Vec<RelPath>,
    /// Files this Backup found there whose song left the library or is elsewhere now: no longer
    /// this device's to look after, and left as they are.
    pub released: Vec<RelPath>,
    /// Files this device did not put there and that are no song's file, left alone.
    pub foreign: Vec<RelPath>,
    /// This device's files of songs missing for less than the grace period, or streamed now:
    /// kept as they are.
    pub held: usize,
    /// Songs whose file is on the Backup and matches.
    pub in_sync: usize,
}

impl Plan {
    pub fn removals(&self) -> usize {
        self.steps
            .iter()
            .filter(|s| matches!(s, Step::Remove { .. }))
            .count()
    }

    /// The files that differ from their songs and that this Backup did not upload, as
    /// `(item, file)`.
    pub fn differing(&self) -> Vec<(usize, RelPath)> {
        self.steps
            .iter()
            .filter_map(|s| match s {
                Step::Differs { item, file } => Some((*item, file.clone())),
                _ => None,
            })
            .collect()
    }

    pub fn writes(&self) -> bool {
        self.steps.iter().any(Step::writes)
    }
}

/// Files of the listing that are nobody's songs by construction: macOS `._` files and uploads
/// that were cut off.
fn is_noise(rel: &[String]) -> bool {
    is_sidecar_rel(rel) || is_unfinished_upload(rel)
}

#[allow(clippy::too_many_lines)]
pub fn plan(inputs: &Inputs<'_>) -> Plan {
    let Inputs {
        items,
        songs,
        kept,
        listed,
        synced_before,
        grace_began,
    } = *inputs;
    let mut out = Plan::default();
    let ours: HashMap<String, &Kept> = kept.iter().map(|k| (rel_key(&k.rel), k)).collect();
    let files: Vec<&Remote> = listed.iter().filter(|r| !is_noise(&r.rel)).collect();

    // Each song to the file at its path: the exact path first, then one that differs only in case
    // or Unicode form, which a Mac or Windows share takes as the same path.
    let exact: HashMap<&[String], usize> = files
        .iter()
        .enumerate()
        .map(|(at, r)| (r.rel.as_slice(), at))
        .collect();
    let mut claimed: HashSet<usize> = HashSet::new();
    let mut matched: HashMap<usize, usize> = HashMap::new();
    for (i, item) in items.iter().enumerate() {
        if let Some(&at) = exact.get(item.rel.as_slice()) {
            claimed.insert(at);
            matched.insert(i, at);
        }
    }
    let mut by_fold: HashMap<Vec<String>, Vec<usize>> = HashMap::new();
    for (at, r) in files
        .iter()
        .enumerate()
        .filter(|(at, _)| !claimed.contains(at))
    {
        by_fold.entry(folded(&r.rel)).or_default().push(at);
    }
    for (i, item) in items.iter().enumerate() {
        if matched.contains_key(&i) {
            continue;
        }
        if let Some(at) = by_fold.get_mut(&folded(&item.rel)).and_then(Vec::pop) {
            claimed.insert(at);
            matched.insert(i, at);
        }
    }

    let mut wanting: Vec<usize> = Vec::new();
    for (i, item) in items.iter().enumerate() {
        let Some(&at) = matched.get(&i) else {
            wanting.push(i);
            continue;
        };
        let file = files[at];
        match ours.get(&rel_key(&file.rel)) {
            Some(mine) => {
                let changed_in_library =
                    item.size != mine.size || item.modified != mine.local_modified;
                let changed_on_backup = file.size != mine.size
                    || matches!((&mine.version, &file.version), (Some(a), Some(b)) if a != b);
                // A file found there that the destination says is still the one this Backup
                // took holds only what the song held before it was edited here, so it is
                // replaced like an upload. Otherwise a folder used before Backups came, where
                // every file was found, would wait for the user after each edit of a song.
                let as_taken = !changed_on_backup
                    && matches!((&mine.version, &file.version), (Some(a), Some(b)) if a == b);
                if changed_on_backup || (changed_in_library && !as_taken) {
                    out.steps
                        .push(when_different(mine.origin, i, file.rel.clone()));
                    continue;
                }
                if changed_in_library {
                    out.steps.push(Step::Replace {
                        item: i,
                        old: file.rel.clone(),
                    });
                    continue;
                }
                // Two songs of the same size and time may have swapped names.
                if mine.track_id != Some(item.track_id) && mine.identity != item.identity {
                    out.steps.push(Step::Compare {
                        item: i,
                        file: file.rel.clone(),
                        origin: mine.origin,
                    });
                    continue;
                }
                out.in_sync += 1;
                if let (None, Some(version)) = (&mine.version, &file.version) {
                    out.versions.push((file.rel.clone(), version.clone()));
                }
                if mine.track_id != Some(item.track_id) || mine.identity != item.identity {
                    out.reassigned.push((i, file.rel.clone(), mine.origin));
                }
            }
            None if file.size != item.size => {
                out.steps
                    .push(when_different(Origin::Found, i, file.rel.clone()));
            }
            None => {
                let as_last_synced = synced_before.get(&item.track_id).is_some_and(|base| {
                    base.local_modified == item.modified
                        && base.remote_version.is_some()
                        && base.remote_version == file.version
                });
                out.steps.push(if as_last_synced {
                    Step::Adopt {
                        item: i,
                        file: file.rel.clone(),
                    }
                } else {
                    Step::Compare {
                        item: i,
                        file: file.rel.clone(),
                        origin: Origin::Found,
                    }
                });
            }
        }
    }

    // This device's files that no song's path claimed: moved, replaced elsewhere, or removed.
    let listed_at: HashMap<String, usize> = files
        .iter()
        .enumerate()
        .map(|(at, r)| (rel_key(&r.rel), at))
        .collect();
    let mut orphans: Vec<(&Kept, &Remote)> = Vec::new();
    for mine in kept {
        match listed_at.get(&rel_key(&mine.rel)) {
            None => out.gone.push(mine.rel.clone()),
            Some(&at) if !claimed.contains(&at) => orphans.push((mine, files[at])),
            Some(_) => {}
        }
    }
    let unchanged = |mine: &Kept, file: &Remote, item: &Item| {
        item.size == mine.size
            && item.modified == mine.local_modified
            && file.size == mine.size
            && !matches!((&mine.version, &file.version), (Some(a), Some(b)) if a != b)
    };
    let mut wanting_by_track: HashMap<i64, usize> = HashMap::new();
    let mut wanting_by_identity: HashMap<&str, Vec<usize>> = HashMap::new();
    for &i in &wanting {
        wanting_by_track.insert(items[i].track_id, i);
        if let Some(identity) = items[i].identity.as_deref() {
            wanting_by_identity.entry(identity).or_default().push(i);
        }
    }
    // A song's own file first, then by identity: a move the scan took as a new song. An older
    // file of a song that also changed is no move: it goes aside and the song is copied.
    let mut moved: HashSet<usize> = HashSet::new();
    let mut paired: HashSet<usize> = HashSet::new();
    for by_identity in [false, true] {
        for (o, (mine, file)) in orphans.iter().enumerate() {
            if paired.contains(&o) {
                continue;
            }
            let candidates: &[usize] = if by_identity {
                mine.identity
                    .as_deref()
                    .and_then(|identity| wanting_by_identity.get(identity))
                    .map_or(&[], Vec::as_slice)
            } else {
                mine.track_id
                    .and_then(|id| wanting_by_track.get(&id))
                    .map_or(&[], std::slice::from_ref)
            };
            let found = candidates
                .iter()
                .copied()
                .find(|i| !moved.contains(i) && unchanged(mine, file, &items[*i]));
            if let Some(i) = found {
                moved.insert(i);
                paired.insert(o);
                out.steps.push(Step::Move {
                    item: i,
                    from: file.rel.clone(),
                    origin: mine.origin,
                });
            }
        }
    }
    let present: HashSet<i64> = items.iter().map(|i| i.track_id).collect();
    for (o, (mine, file)) in orphans.iter().enumerate() {
        if paired.contains(&o) {
            continue;
        }
        let file = file.rel.clone();
        let song = mine.track_id.and_then(|id| Some((id, songs.get(&id)?)));
        let left_the_library = match (song, mine.gone_since) {
            (Some((_, Standing::Missing { in_grace })), _) => !in_grace,
            (None, Some(since)) => since <= grace_began,
            _ => false,
        };
        let copied_elsewhere = matches!(song, Some((id, Standing::Here)) if present.contains(&id));
        if (left_the_library || copied_elsewhere) && mine.origin == Origin::Found {
            out.released.push(file);
        } else if left_the_library {
            out.steps.push(Step::Remove { file });
        } else if copied_elsewhere {
            out.steps.push(Step::Retire { file });
        } else {
            // Missing for less than the grace period, streamed now, or its file could not be read
            // just now: nothing says it left.
            out.held += 1;
            if song.is_none() && mine.gone_since.is_none() {
                out.newly_without_song.push(file);
            }
        }
    }
    for i in wanting.into_iter().filter(|i| !moved.contains(i)) {
        out.steps.push(Step::Upload { item: i });
    }

    for (at, file) in files.iter().enumerate() {
        if !claimed.contains(&at) && !ours.contains_key(&rel_key(&file.rel)) {
            out.foreign.push(file.rel.clone());
        }
    }
    out.steps.sort_by_key(order);
    out
}

/// Moves first, so nothing uploads again that only moved; then what is set aside, which frees
/// paths; then copies.
fn order(step: &Step) -> u8 {
    match step {
        Step::Move { .. } => 0,
        Step::Retire { .. } => 1,
        Step::Remove { .. } => 2,
        Step::Replace { .. } => 3,
        Step::Compare { .. } => 4,
        Step::Upload { .. } => 5,
        Step::Adopt { .. } | Step::Differs { .. } => 6,
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;

    fn rel(path: &str) -> RelPath {
        path.split('/').map(str::to_owned).collect()
    }

    fn item(track_id: i64, path: &str, size: u64, modified: i64) -> Item {
        Item {
            track_id,
            local: PathBuf::from(format!("/music/{path}")),
            rel: rel(path),
            size,
            identity: Some(format!("print-{track_id}")),
            modified,
        }
    }

    fn remote(path: &str, size: u64, version: &str) -> Remote {
        Remote {
            rel: rel(path),
            size,
            version: Some(version.to_owned()),
        }
    }

    fn kept(track_id: Option<i64>, path: &str, size: u64, modified: i64) -> Kept {
        Kept {
            rel: rel(path),
            track_id,
            identity: track_id.map(|id| format!("print-{id}")),
            size,
            local_modified: modified,
            version: Some("v1".to_owned()),
            gone_since: None,
            origin: Origin::Uploaded,
        }
    }

    /// A file this Backup took as the song's without uploading it.
    fn found(track_id: Option<i64>, path: &str, size: u64, modified: i64) -> Kept {
        Kept {
            origin: Origin::Found,
            ..kept(track_id, path, size, modified)
        }
    }

    /// A file of this device without a song, found so at `since`.
    fn without_song(path: &str, since: Option<UnixSeconds>) -> Kept {
        Kept {
            gone_since: since,
            ..kept(None, path, 10, 5)
        }
    }

    fn synced(modified: UnixSeconds, version: &str) -> Exact {
        Exact {
            content: "hash".to_owned(),
            local_modified: modified,
            remote_version: Some(version.to_owned()),
        }
    }

    /// When the grace period of every case began.
    const GRACE_BEGAN: UnixSeconds = 100;

    #[derive(Default)]
    struct Case {
        name: &'static str,
        items: Vec<Item>,
        songs: Vec<(i64, Standing)>,
        kept: Vec<Kept>,
        listed: Vec<Remote>,
        synced: Vec<(i64, Exact)>,
        steps: Vec<Step>,
        released: Vec<RelPath>,
    }

    fn run(case: &Case) -> Plan {
        let mut songs: HashMap<i64, Standing> = case.songs.iter().copied().collect();
        for i in &case.items {
            songs.entry(i.track_id).or_insert(Standing::Here);
        }
        plan(&Inputs {
            items: &case.items,
            songs: &songs,
            kept: &case.kept,
            listed: &case.listed,
            synced_before: &case.synced.iter().cloned().collect(),
            grace_began: GRACE_BEGAN,
        })
    }

    #[test]
    #[allow(clippy::too_many_lines)] // one case a row
    fn each_change_in_the_library_becomes_one_step() {
        let cases = vec![
            Case {
                name: "a new song uploads",
                items: vec![item(1, "A/a.mp3", 10, 5)],
                steps: vec![Step::Upload { item: 0 }],
                ..Case::default()
            },
            Case {
                name: "an unchanged song does nothing",
                items: vec![item(1, "A/a.mp3", 10, 5)],
                kept: vec![kept(Some(1), "A/a.mp3", 10, 5)],
                listed: vec![remote("A/a.mp3", 10, "v1")],
                ..Case::default()
            },
            Case {
                name: "a song edited here replaces its file",
                items: vec![item(1, "A/a.mp3", 10, 6)],
                kept: vec![kept(Some(1), "A/a.mp3", 10, 5)],
                listed: vec![remote("A/a.mp3", 10, "v1")],
                steps: vec![Step::Replace {
                    item: 0,
                    old: rel("A/a.mp3"),
                }],
                ..Case::default()
            },
            Case {
                name: "a file edited on the Backup is replaced by the library's",
                items: vec![item(1, "A/a.mp3", 10, 5)],
                kept: vec![kept(Some(1), "A/a.mp3", 10, 5)],
                listed: vec![remote("A/a.mp3", 10, "v2")],
                steps: vec![Step::Replace {
                    item: 0,
                    old: rel("A/a.mp3"),
                }],
                ..Case::default()
            },
            Case {
                name: "a moved song renames its file",
                items: vec![item(1, "B/a.mp3", 10, 5)],
                kept: vec![kept(Some(1), "A/a.mp3", 10, 5)],
                listed: vec![remote("A/a.mp3", 10, "v1")],
                steps: vec![Step::Move {
                    item: 0,
                    from: rel("A/a.mp3"),
                    origin: Origin::Uploaded,
                }],
                ..Case::default()
            },
            Case {
                name: "a move the scan took as a new song is found by its audio",
                items: vec![item(2, "B/a.mp3", 10, 5)],
                songs: vec![(1, Standing::Missing { in_grace: true })],
                kept: vec![Kept {
                    identity: Some("print-2".to_owned()),
                    ..kept(Some(1), "A/a.mp3", 10, 5)
                }],
                listed: vec![remote("A/a.mp3", 10, "v1")],
                steps: vec![Step::Move {
                    item: 0,
                    from: rel("A/a.mp3"),
                    origin: Origin::Uploaded,
                }],
                ..Case::default()
            },
            Case {
                name: "a moved and edited song sets its old file aside and uploads",
                items: vec![item(1, "B/a.mp3", 12, 6)],
                kept: vec![kept(Some(1), "A/a.mp3", 10, 5)],
                listed: vec![remote("A/a.mp3", 10, "v1")],
                steps: vec![
                    Step::Retire {
                        file: rel("A/a.mp3"),
                    },
                    Step::Upload { item: 0 },
                ],
                ..Case::default()
            },
            Case {
                name: "a song deleted in the app is set aside",
                kept: vec![without_song("A/a.mp3", Some(0))],
                listed: vec![remote("A/a.mp3", 10, "v1")],
                steps: vec![Step::Remove {
                    file: rel("A/a.mp3"),
                }],
                ..Case::default()
            },
            Case {
                name: "a song missing for longer than the grace period is set aside",
                songs: vec![(1, Standing::Missing { in_grace: false })],
                kept: vec![kept(Some(1), "A/a.mp3", 10, 5)],
                listed: vec![remote("A/a.mp3", 10, "v1")],
                steps: vec![Step::Remove {
                    file: rel("A/a.mp3"),
                }],
                ..Case::default()
            },
            Case {
                name: "a song missing for a while (an unplugged drive) is kept",
                songs: vec![(1, Standing::Missing { in_grace: true })],
                kept: vec![kept(Some(1), "A/a.mp3", 10, 5)],
                listed: vec![remote("A/a.mp3", 10, "v1")],
                ..Case::default()
            },
            Case {
                name: "a file whose song's record is gone (a library reset) is kept",
                kept: vec![without_song("A/a.mp3", None)],
                listed: vec![remote("A/a.mp3", 10, "v1")],
                ..Case::default()
            },
            Case {
                name: "and kept for as long as a missing one",
                kept: vec![without_song("A/a.mp3", Some(GRACE_BEGAN + 1))],
                listed: vec![remote("A/a.mp3", 10, "v1")],
                ..Case::default()
            },
            Case {
                name: "and then set aside",
                kept: vec![without_song("A/a.mp3", Some(GRACE_BEGAN))],
                listed: vec![remote("A/a.mp3", 10, "v1")],
                steps: vec![Step::Remove {
                    file: rel("A/a.mp3"),
                }],
                ..Case::default()
            },
            Case {
                name: "a file found there whose song was deleted in the app is left alone",
                kept: vec![Kept {
                    origin: Origin::Found,
                    ..without_song("A/a.mp3", Some(0))
                }],
                listed: vec![remote("A/a.mp3", 10, "v1")],
                released: vec![rel("A/a.mp3")],
                ..Case::default()
            },
            Case {
                name: "and so is one whose song is missing for longer than the grace period",
                songs: vec![(1, Standing::Missing { in_grace: false })],
                kept: vec![found(Some(1), "A/a.mp3", 10, 5)],
                listed: vec![remote("A/a.mp3", 10, "v1")],
                released: vec![rel("A/a.mp3")],
                ..Case::default()
            },
            Case {
                name: "and one whose song moved and changed, which uploads where it is now",
                items: vec![item(1, "B/a.mp3", 12, 6)],
                kept: vec![found(Some(1), "A/a.mp3", 10, 5)],
                listed: vec![remote("A/a.mp3", 10, "v1")],
                steps: vec![Step::Upload { item: 0 }],
                released: vec![rel("A/a.mp3")],
                ..Case::default()
            },
            Case {
                name: "a file found there follows its song when it moves, and stays found",
                items: vec![item(1, "B/a.mp3", 10, 5)],
                kept: vec![found(Some(1), "A/a.mp3", 10, 5)],
                listed: vec![remote("A/a.mp3", 10, "v1")],
                steps: vec![Step::Move {
                    item: 0,
                    from: rel("A/a.mp3"),
                    origin: Origin::Found,
                }],
                ..Case::default()
            },
            Case {
                name: "a song read again after a reset takes its file back",
                items: vec![item(7, "A/a.mp3", 10, 5)],
                kept: vec![Kept {
                    identity: Some("print-7".to_owned()),
                    ..without_song("A/a.mp3", Some(0))
                }],
                listed: vec![remote("A/a.mp3", 10, "v1")],
                ..Case::default()
            },
            Case {
                name: "two songs of one size and time that swapped names are compared",
                items: vec![item(2, "A/a.mp3", 10, 5), item(1, "A/b.mp3", 10, 5)],
                kept: vec![
                    kept(Some(1), "A/a.mp3", 10, 5),
                    kept(Some(2), "A/b.mp3", 10, 5),
                ],
                listed: vec![remote("A/a.mp3", 10, "v1"), remote("A/b.mp3", 10, "v1")],
                steps: vec![
                    Step::Compare {
                        item: 0,
                        file: rel("A/a.mp3"),
                        origin: Origin::Uploaded,
                    },
                    Step::Compare {
                        item: 1,
                        file: rel("A/b.mp3"),
                        origin: Origin::Uploaded,
                    },
                ],
                ..Case::default()
            },
            Case {
                name: "a song now streamed is kept",
                songs: vec![(1, Standing::Streamed)],
                kept: vec![kept(Some(1), "A/a.mp3", 10, 5)],
                listed: vec![remote("A/a.mp3", 10, "v1")],
                ..Case::default()
            },
            Case {
                name: "someone else's file is left alone",
                listed: vec![remote("Theirs/b.mp3", 10, "v1")],
                ..Case::default()
            },
            Case {
                name: "a file at a song's path from an earlier sync is taken as it is",
                items: vec![item(1, "A/a.mp3", 10, 5)],
                listed: vec![remote("A/a.mp3", 10, "v1")],
                synced: vec![(1, synced(5, "v1"))],
                steps: vec![Step::Adopt {
                    item: 0,
                    file: rel("A/a.mp3"),
                }],
                ..Case::default()
            },
            Case {
                name: "one edited there since that sync is compared",
                items: vec![item(1, "A/a.mp3", 10, 5)],
                listed: vec![remote("A/a.mp3", 10, "v2")],
                synced: vec![(1, synced(5, "v1"))],
                steps: vec![Step::Compare {
                    item: 0,
                    file: rel("A/a.mp3"),
                    origin: Origin::Found,
                }],
                ..Case::default()
            },
            Case {
                name: "one whose song was edited here since is compared",
                items: vec![item(1, "A/a.mp3", 10, 5)],
                listed: vec![remote("A/a.mp3", 10, "v1")],
                synced: vec![(1, synced(4, "v1"))],
                steps: vec![Step::Compare {
                    item: 0,
                    file: rel("A/a.mp3"),
                    origin: Origin::Found,
                }],
                ..Case::default()
            },
            Case {
                name: "someone else's different file at a song's path waits for the user",
                items: vec![item(1, "A/a.mp3", 10, 5)],
                listed: vec![remote("A/a.mp3", 99, "v1")],
                steps: vec![Step::Differs {
                    item: 0,
                    file: rel("A/a.mp3"),
                }],
                ..Case::default()
            },
            Case {
                name: "and so does one at the song's path in other letters",
                items: vec![item(1, "A/Song.mp3", 10, 5)],
                listed: vec![remote("a/song.mp3", 99, "v1")],
                steps: vec![Step::Differs {
                    item: 0,
                    file: rel("a/song.mp3"),
                }],
                ..Case::default()
            },
            Case {
                name: "and a file it found there that was edited there since",
                items: vec![item(1, "A/a.mp3", 10, 5)],
                kept: vec![found(Some(1), "A/a.mp3", 10, 5)],
                listed: vec![remote("A/a.mp3", 10, "v2")],
                steps: vec![Step::Differs {
                    item: 0,
                    file: rel("A/a.mp3"),
                }],
                ..Case::default()
            },
            Case {
                name: "a file it found there, still as it was, is replaced when its song is edited here",
                items: vec![item(1, "A/a.mp3", 12, 6)],
                kept: vec![found(Some(1), "A/a.mp3", 10, 5)],
                listed: vec![remote("A/a.mp3", 10, "v1")],
                steps: vec![Step::Replace {
                    item: 0,
                    old: rel("A/a.mp3"),
                }],
                ..Case::default()
            },
            Case {
                name: "a path that differs only in case is the same file",
                items: vec![item(1, "A/Song.mp3", 10, 5)],
                kept: vec![kept(Some(1), "a/song.mp3", 10, 5)],
                listed: vec![remote("a/song.mp3", 10, "v1")],
                ..Case::default()
            },
            Case {
                name: "macOS files and cut-off uploads are nobody's songs",
                listed: vec![
                    remote("A/._a.mp3", 4096, "v1"),
                    remote("A/a.mp3.part", 3, "v1"),
                ],
                ..Case::default()
            },
        ];
        for case in cases {
            let plan = run(&case);
            assert_eq!(plan.steps, case.steps, "{}", case.name);
            assert_eq!(plan.released, case.released, "{}", case.name);
        }
    }

    #[test]
    fn what_is_left_alone_is_counted() {
        let case = Case {
            name: "counts",
            items: vec![item(1, "A/a.mp3", 10, 5)],
            songs: vec![(2, Standing::Missing { in_grace: true })],
            kept: vec![
                Kept {
                    version: None,
                    ..kept(Some(1), "A/a.mp3", 10, 5)
                },
                kept(Some(2), "A/b.mp3", 10, 5),
                kept(Some(3), "A/gone.mp3", 10, 5),
                without_song("A/reset.mp3", None),
            ],
            listed: vec![
                remote("A/a.mp3", 10, "v1"),
                remote("A/b.mp3", 10, "v1"),
                remote("A/reset.mp3", 10, "v1"),
                remote("Theirs/c.mp3", 7, "v1"),
                remote("A/._a.mp3", 4096, "v1"),
            ],
            ..Case::default()
        };
        let plan = run(&case);
        assert_eq!(plan.steps, []);
        assert_eq!(plan.in_sync, 1);
        assert_eq!(plan.held, 2);
        assert_eq!(plan.newly_without_song, [rel("A/reset.mp3")]);
        assert_eq!(plan.gone, [rel("A/gone.mp3")]);
        assert_eq!(plan.foreign, [rel("Theirs/c.mp3")]);
        assert_eq!(plan.versions, [(rel("A/a.mp3"), "v1".to_owned())]);
    }
}
