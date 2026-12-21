//! Carrying removals out, and taking them back.
//!
//! A song removed on purpose ([`removals`]) leaves the Remote Library first: its file is moved to
//! `.manplay/trash/<day>/<removal>/<the path it had>` there ([`TrashPlace`]), never deleted, and
//! the shared library's log says where it went, so any device can put it back. Every other device
//! then moves its own copy to its system Trash. A file leaves the Remote Library's trash after
//! 30 days ([`prune()`]), which is the one thing here that cannot be undone.
//!
//! A stop of the app at any point leaves nothing lost and nothing half done for good. A file that
//! was moved without the log hearing of it is found again by the name of its removal; songs on
//! their way to the system Trash, or back, are written down first and finished by the next sync.

use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::path::Path;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use jiff::civil::Date;
use rusqlite::Connection;

use super::{Backend, Remote, base_of, fingerprint_one, lock, safe_rel};
use crate::AppState;
use crate::db::{self, SyncTarget};
use crate::error::Error;
use crate::fsops::{self, Took};
use crate::libsync::files::{self, Gone, LoggedRemoval, RelPath, RemovalName, TrashPlace, Trashed};
use crate::libsync::membership::LIBRARY_FILE;
use crate::libsync::prune::{self, SafeToPrune, UnixMillis};
use crate::libsync::remote::DIR;
use crate::libsync::{clock, removals, settings, song_tags};
use crate::sync_ignore::IgnoreList;
use crate::sync_scans::{ReadDepth, TargetId};

/// The folder of the trash in the shared library's own folder on the destination.
const TRASH: &str = "trash";
/// How long moving files may keep the destination from other devices, plus the file it is on. The
/// next sync goes on with the rest.
const PART: Duration = Duration::from_secs(60);
/// How many names are tried for a file whose place is taken.
const NAMES: usize = 50;

/// Size and version of a file on the destination.
type Stat = (u64, Option<String>);

fn conn(state: &AppState) -> Result<std::sync::MutexGuard<'_, Connection>, Error> {
    state.db.lock().map_err(|_| Error::Lock)
}

/// The Remote Library as a place files are moved about in, while this device holds its lock.
struct Shelf<'a> {
    state: &'a AppState,
    target: TargetId,
    backend: Backend<'a>,
    base: Vec<String>,
    ignored: IgnoreList,
    /// Folders that are known to be there.
    folders: HashSet<Vec<String>>,
    /// The removals in each day of the trash, once looked at.
    days: Option<BTreeMap<Date, BTreeSet<String>>>,
}

impl<'a> Shelf<'a> {
    fn of(state: &'a AppState, target: &SyncTarget) -> Result<Self, Error> {
        let base = base_of(target);
        let data = [base.clone(), vec![DIR.to_owned()]].concat();
        Ok(Self {
            state,
            target: target.id,
            backend: Backend::for_target(&state.http, target)?,
            ignored: settings::ignores(&*conn(state)?)?
                .remove(&target.id)
                .unwrap_or_default(),
            folders: HashSet::from([base.clone(), data]),
            base,
            days: None,
        })
    }

    fn at(&self, rel: &[String]) -> Vec<String> {
        [self.base.as_slice(), rel].concat()
    }

    /// The folders and name of a file in the trash, below the destination's folder.
    fn in_trash(place: &TrashPlace) -> Vec<String> {
        [trash_rel(), place.parts()].concat()
    }

    async fn stat(&self, rel: &[String]) -> Result<Option<Stat>, Error> {
        self.backend.stat(&self.at(rel)).await
    }

    /// The day a file moved at this moment is filed under, in UTC.
    async fn today(&self) -> Result<Date, Error> {
        let time_there = time_there(&self.backend, &self.base);
        let ms = prune::filed_at(&self.state.db, clock::now_ms(), time_there).await?;
        let at = jiff::Timestamp::from_millisecond(ms).map_err(|e| Error::Msg(e.to_string()))?;
        Ok(at.to_zoned(jiff::tz::TimeZone::UTC).date())
    }

    /// Whether the file at `rel` is the song: as it was when this device last saw it there, or
    /// else by its audio.
    async fn is_song(&self, rel: &[String], stat: &Stat, audio_fp: &str) -> Result<bool, Error> {
        if let (size, Some(version)) = stat {
            let seen = db::seen_copies(&*conn(self.state)?, self.target, audio_fp)?;
            if seen.iter().any(|(s, v)| s == size && v == version) {
                return Ok(true);
            }
        }
        let file = Remote {
            rel: rel.to_vec(),
            size: stat.0,
            version: stat.1.clone(),
        };
        match fingerprint_one(&self.backend, &self.base, &file).await {
            Ok(found) => Ok(found == audio_fp),
            // Too small to be told apart from another is no song of the library's.
            Err(_) if crate::scan::sample_ranges(file.size).is_none() => Ok(false),
            Err(e) => Err(e),
        }
    }

    /// Makes the folders `rel` goes through, below the destination's folder.
    async fn make_folders(&mut self, rel: &[String]) -> Result<(), Error> {
        for depth in 1..rel.len() {
            let folder = self.at(&rel[..depth]);
            if !self.folders.contains(&folder) {
                self.backend.make_folder(&folder).await?;
                self.folders.insert(folder);
            }
        }
        Ok(())
    }

    /// Moves a file, never over another: `false` when something is at `to` already.
    async fn move_new(
        &mut self,
        from: &[String],
        to: &[String],
        stat: &Stat,
    ) -> Result<bool, Error> {
        if !safe_rel(from) || !safe_rel(to) {
            return Err(Error::Msg("unsafe path there".to_owned()));
        }
        self.make_folders(to).await?;
        let (from, to) = (self.at(from), self.at(to));
        self.backend.move_new(&from, &to, stat).await
    }

    /// Where the song's file is among the library's songs, if it is there.
    async fn among_songs(
        &self,
        song: &LoggedRemoval,
    ) -> Result<Option<(Vec<String>, Stat)>, Error> {
        let mut places: Vec<Vec<String>> =
            song.path.iter().map(|path| path.parts().to_vec()).collect();
        for place in db::other_places(&*conn(self.state)?, self.target, &song.audio_fp)? {
            if !places.contains(&place) {
                places.push(place);
            }
        }
        for rel in places {
            // What the library ignores is not the app's to move, and the trash holds what it
            // moved there itself.
            if !safe_rel(&rel) || super::is_library_data(&rel) || self.ignored.covers(&rel) {
                continue;
            }
            if let Some(stat) = self.stat(&rel).await?
                && self.is_song(&rel, &stat, &song.audio_fp).await?
            {
                return Ok(Some((rel, stat)));
            }
        }
        Ok(None)
    }

    /// The removals in each day of the trash.
    async fn days(&mut self) -> Result<&BTreeMap<Date, BTreeSet<String>>, Error> {
        if self.days.is_none() {
            let mut days = BTreeMap::new();
            for day in trash_days(&self.backend, &self.base).await? {
                let folder = self.at(&[trash_rel(), vec![day.to_string()]].concat());
                let removals = self.backend.list_dir(&folder).await?;
                let names = removals.into_iter().filter(|e| e.is_dir).map(|e| e.name);
                days.insert(day, names.collect());
            }
            self.days = Some(days);
        }
        Ok(self.days.get_or_insert_default())
    }

    /// Where the song's file is in the trash, if it is there: where the log says, or where this
    /// removal would have put it, when nobody got to say so.
    async fn among_trash(
        &mut self,
        song: &LoggedRemoval,
    ) -> Result<Option<(TrashPlace, Stat)>, Error> {
        let mut places: Vec<TrashPlace> = Vec::new();
        if let Some(Trashed::At(place)) = &song.trashed {
            places.push(place.clone());
        }
        places.extend(song.earlier_place.clone());
        for place in places {
            if let Some(stat) = self.stat(&Self::in_trash(&place)).await? {
                return Ok(Some((place, stat)));
            }
        }
        let Some(path) = song.path.clone() else {
            return Ok(None);
        };
        let removal = RemovalName::of(&song.clock);
        let mut places = Vec::new();
        for (day, names) in self.days().await?.iter().rev() {
            for n in 0..NAMES {
                let removal = removal.numbered(n);
                if !names.contains(removal.as_str()) {
                    break;
                }
                places.push(TrashPlace {
                    day: *day,
                    removal,
                    path: path.clone(),
                });
            }
        }
        for place in places {
            let rel = Self::in_trash(&place);
            if let Some(stat) = self.stat(&rel).await?
                && self.is_song(&rel, &stat, &song.audio_fp).await?
            {
                return Ok(Some((place, stat)));
            }
        }
        Ok(None)
    }

    /// Moves the song's file to the trash. `None` when it is not to go after all.
    async fn discard(
        &mut self,
        root: &Path,
        song: &LoggedRemoval,
        day: Date,
    ) -> Result<Option<Trashed>, Error> {
        let Some((rel, stat)) = self.among_songs(song).await? else {
            let place = self.among_trash(song).await?.map(|(place, _)| place);
            return Ok(Some(place.map_or(Trashed::NothingThere, Trashed::At)));
        };
        let path = match &song.path {
            Some(path) => path.clone(),
            None => {
                RelPath::of_parts(&rel).ok_or_else(|| Error::Msg("unsafe path there".to_owned()))?
            }
        };
        // The last look: the destination was asked things since the list was made.
        let verdict = removals::verdict_now(&*conn(self.state)?, root, &song.audio_fp)?;
        if !matches!(verdict, removals::Verdict::Goes(_)) {
            return Ok(None);
        }
        let removal = RemovalName::of(&song.clock);
        for n in 0..NAMES {
            let place = TrashPlace {
                day,
                removal: removal.numbered(n),
                path: path.clone(),
            };
            if self.move_new(&rel, &Self::in_trash(&place), &stat).await? {
                return Ok(Some(Trashed::At(place)));
            }
        }
        Err(Error::Msg(format!(
            "the trash has {} already",
            rel.join("/")
        )))
    }

    /// Puts the song's file back among the library's songs and says in the log that everyone has
    /// it again. `false` when the Remote Library has no file of it.
    async fn put_back(&mut self, song: &LoggedRemoval) -> Result<bool, Error> {
        if let Some((rel, _)) = self.among_songs(song).await?
            && let Some(path) = RelPath::of_parts(&rel)
        {
            self.is_back(&song.audio_fp, &path)?;
            return Ok(true);
        }
        let Some((place, stat)) = self.among_trash(song).await? else {
            return Ok(false);
        };
        removals::returning(&*conn(self.state)?, &song.audio_fp)?;
        for n in 0..NAMES {
            let Some(path) = numbered_path(&place.path, n) else {
                break;
            };
            let there = self.stat(path.parts()).await?;
            let is_there = if let Some(stat) = &there {
                // Moved back by a run that was cut short, under another name than the log knows.
                self.is_song(path.parts(), stat, &song.audio_fp)
                    .await
                    .unwrap_or(false)
            } else {
                let from = Self::in_trash(&place);
                self.move_new(&from, path.parts(), &stat).await?
            };
            if is_there {
                self.is_back(&song.audio_fp, &path)?;
                return Ok(true);
            }
        }
        Err(Error::Msg(format!(
            "there is no free name for {}",
            place.path.parts().join("/")
        )))
    }

    /// Tells a file the destination will not move (what it said) from a destination that stopped
    /// answering (an error, which ends the run: that is no file's fault).
    async fn still_answers(&self, e: Error) -> Result<String, Error> {
        if !self.backend.exists(&self.base).await.unwrap_or(false) {
            return Err(e);
        }
        log::warn!("a removed song's file was not moved on the Remote Library: {e}");
        Ok(e.to_string())
    }

    fn is_back(&self, audio_fp: &str, path: &RelPath) -> Result<(), Error> {
        let conn = conn(self.state)?;
        let tx = conn.unchecked_transaction()?;
        files::bring_back(&tx, audio_fp, path)?;
        removals::returned(&tx, audio_fp)?;
        tx.commit()?;
        Ok(())
    }
}

fn trash_rel() -> Vec<String> {
    vec![DIR.to_owned(), TRASH.to_owned()]
}

/// `path` for the first try, then with a number before its extension: what a file is called when
/// its place is taken.
fn numbered_path(path: &RelPath, n: usize) -> Option<RelPath> {
    if n == 0 {
        return Some(path.clone());
    }
    let (name, folders) = path.parts().split_last()?;
    let name = match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => format!("{stem} ({}).{ext}", n + 1),
        _ => format!("{name} ({})", n + 1),
    };
    RelPath::of_parts(&[folders, &[name]].concat())
}

/// The Remote Library's own time, asked now.
async fn time_there(backend: &Backend<'_>, base: &[String]) -> Result<Option<UnixMillis>, Error> {
    let library = [DIR.to_owned(), LIBRARY_FILE.to_owned()];
    backend.time_there(&[base, &library].concat()).await
}

/// The days the trash has a folder of. Anything else in it is not the app's.
async fn trash_days(backend: &Backend<'_>, base: &[String]) -> Result<Vec<Date>, Error> {
    let folder = [base, &trash_rel()].concat();
    let entries = backend.list_dir(&folder).await?;
    Ok(entries
        .into_iter()
        .filter(|entry| entry.is_dir)
        .filter_map(|entry| files::trash_day(&entry.name))
        .collect())
}

/// What a sync does on the Remote Library about removals, right after the library's data and under
/// the same lock: files of removed songs to the trash, and old ones out of it. A problem is only
/// logged, the next sync tries again.
pub async fn carry_out_there(state: &AppState, target: &SyncTarget, lock: &lock::Held) {
    let Ok(root) = crate::library_root(state) else {
        return;
    };
    match clear_remote(state, target, &root, lock).await {
        Ok(0) => {}
        // Other devices hear where the files went before they look for them.
        Ok(_) => {
            let sent = super::run_library_data(&state.http, target, &state.db).await;
            if let Some(e) = sent.error {
                log::warn!("where removed songs went is told at the next sync: {e}");
            }
        }
        Err(e) => log::warn!("removed songs stay on the Remote Library for now: {e}"),
    }
    if let Err(e) = prune(state, target, lock).await {
        log::warn!("the Remote Library's trash could not be tidied: {e}");
    }
}

/// Which removals are carried out on this device.
#[derive(Debug, Clone, Copy)]
pub enum Which<'a> {
    /// Every one that needs nobody's word: only after a sync that heard everything
    /// ([`heard_everything`]).
    All,
    /// The ones someone just let through, by audio. Others may wait for what was not heard yet.
    Answered(&'a [String]),
}

impl Which<'_> {
    fn has(self, audio_fp: &String) -> bool {
        match self {
            Self::All => true,
            Self::Answered(audio_fps) => audio_fps.contains(audio_fp),
        }
    }
}

/// Carries removals out on this device. A problem is only logged, the next sync tries again.
/// Returns how many songs left it.
pub async fn carry_out_here(state: &AppState, which: Which<'_>) -> usize {
    let mut gone = 0;
    let cleared = async {
        let root = crate::library_root(state)?;
        gone = clear_here(state, &root, which).await?;
        if gone > 0 {
            crate::refresh_after_fs_change(state, root).await;
        }
        removals::tidy(&*conn(state)?)
    };
    if let Err(e) = cleared.await {
        log::warn!("removed songs stay on this device for now: {e}");
    }
    gone
}

/// Moves the files of removed songs to the Remote Library's trash. A destination that stops
/// answering ends it with an error; a file the destination will not move rests for a while and
/// shows up under Needs you. Returns how many songs it wrote something about.
async fn clear_remote(
    state: &AppState,
    target: &SyncTarget,
    root: &Path,
    _lock: &lock::Held,
) -> Result<usize, Error> {
    let started = Instant::now();
    let mut shelf = Shelf::of(state, target)?;
    let mut settled = 0;
    let half_returned = removals::half_returned(&*conn(state)?)?;
    for fp in half_returned {
        let song = files::logged_removal(&*conn(state)?, &fp)?;
        if let Some(song) = &song {
            match shelf.put_back(song).await {
                Ok(back) => settled += usize::from(back),
                Err(e) => {
                    shelf.still_answers(e).await?;
                }
            }
        }
        removals::returned(&*conn(state)?, &fp)?;
    }
    let songs: Vec<LoggedRemoval> = removals::open(&*conn(state)?, root)?
        .into_iter()
        .filter(|open| open.on_remote && open.goes())
        .map(|open| open.logged)
        .collect();
    if songs.is_empty() {
        return Ok(settled);
    }
    let day = shelf.today().await?;
    let mut gone: Vec<Vec<String>> = Vec::new();
    for song in &songs {
        // The rest goes with the next sync, which what is written below asks for.
        if started.elapsed() >= PART {
            break;
        }
        match shelf.discard(root, song, day).await {
            Ok(Some(trashed)) => {
                let conn = conn(state)?;
                files::note_trashed(&conn, &song.audio_fp, &trashed)?;
                db::forget_synced(&conn, target.id, &song.audio_fp)?;
                settled += 1;
                if matches!(trashed, Trashed::At(_)) {
                    gone.extend(song.path.iter().map(|path| path.parts().to_vec()));
                }
            }
            Ok(None) => {}
            Err(e) => {
                let said = shelf.still_answers(e).await?;
                removals::remote_refused(&*conn(state)?, &song.audio_fp, &said)?;
            }
        }
    }
    if !gone.is_empty() {
        log::info!(
            "{} removed songs are in the Remote Library's trash",
            gone.len()
        );
        look_again(state, target.id, &gone)?;
    }
    Ok(settled)
}

/// Takes files that are gone out of the review of the destination, and has it read again.
fn look_again(state: &AppState, target: TargetId, gone: &[Vec<String>]) -> Result<(), Error> {
    if crate::device::this().streams_everything() {
        return Ok(());
    }
    let mut scans = state.scans.lock().map_err(|_| Error::Lock)?;
    let done = scans.latest(target).map(|read| {
        let of_gone = read.plan.actions.iter().filter(|a| gone.contains(&a.rel));
        (read.plan_id.clone(), of_gone.map(|a| a.id).collect())
    });
    if let Some((plan, done)) = done {
        scans.settle(&plan, &done);
    }
    scans.enqueue(&[target], false, ReadDepth::Full);
    state.scan_wake.notify_one();
    Ok(())
}

/// Deletes what has been in the Remote Library's trash for 30 days, once a day, while its lock is
/// held. Only whole day folders, by the day in their name, and not while this device's clock may
/// be wrong ([`SafeToPrune`]).
async fn prune(state: &AppState, target: &SyncTarget, _lock: &lock::Held) -> Result<usize, Error> {
    if !removals::prune_due(&*conn(state)?)? {
        return Ok(0);
    }
    let backend = Backend::for_target(&state.http, target)?;
    let base = base_of(target);
    let time_there = time_there(&backend, &base);
    let Some(safe) = SafeToPrune::check(&state.db, clock::now_ms(), time_there).await? else {
        return Ok(0);
    };
    let now = safe.now_ms() / 1000;
    let mut went = 0;
    for day in trash_days(&backend, &base).await? {
        if removals::kept_until(day).is_some_and(|until| until <= now) {
            let folder = [base.clone(), trash_rel(), vec![day.to_string()]].concat();
            backend.prune_folder(&folder, &safe).await?;
            went += 1;
        }
    }
    removals::pruned(&*conn(state)?)?;
    Ok(went)
}

/// Moves this device's copies of removed songs to the system Trash, and takes the songs it only
/// streams out of its list. Returns how many songs went. What the Trash does not take stays, and
/// shows up under Needs you.
async fn clear_here(state: &AppState, root: &Path, which: Which<'_>) -> Result<usize, Error> {
    // Not beside a tag edit: it writes the same files.
    if state.fixing.swap(true, Ordering::SeqCst) {
        return Ok(0);
    }
    let _guard = crate::SyncGuard(&state.fixing);
    let streams = crate::device::this().streams_everything();
    if !streams && !root.is_dir() {
        return Ok(0);
    }
    let now = crate::unix_now();
    let leaving = {
        let conn = conn(state)?;
        let cut_short = removals::cut_short(&conn)?;
        if !cut_short.is_empty() {
            if !files::finish_leaving(&conn, root, &cut_short, now)? {
                return Ok(0);
            }
            removals::left(&conn, &[])?;
        }
        // What was done to a song here since its removal counts before it is looked at.
        if !streams {
            files::record(&conn, root, now - crate::GRACE_SECS)?;
            song_tags::record(&conn, root)?;
        }
        let mut leaving = removals::open(&conn, root)?;
        leaving.retain(|open| {
            let here = open.song.on_this_device != files::OnThisDevice::Nothing;
            here && open.goes() && which.has(&open.logged.audio_fp)
        });
        let with_files = leaving.iter().filter(|open| !open.copies.is_empty());
        let with_files: Vec<String> = with_files.map(|o| o.logged.audio_fp.clone()).collect();
        if !with_files.is_empty() {
            removals::leaving(&conn, &with_files)?;
        }
        leaving
    };
    if leaving.is_empty() {
        return Ok(0);
    }
    let songs: Vec<(String, Vec<removals::Copy>)> = leaving
        .into_iter()
        .map(|open| (open.logged.audio_fp, open.copies))
        .collect();
    let trash = {
        let (root, songs) = (root.to_path_buf(), songs.clone());
        tauri::async_runtime::spawn_blocking(move || trash_copies(&root, &songs))
    };
    let tried = trash.await.map_err(|e| Error::Msg(e.to_string()))?;
    let went = {
        let conn = conn(state)?;
        files::deleted_here(&conn, root, &tried.gone, now, Gone::AsTheLibrarySays)?;
        let stay: Vec<&String> = tried.refused.iter().map(|(fp, _)| fp).collect();
        let went: Vec<String> = songs
            .into_iter()
            .map(|(fp, _)| fp)
            .filter(|fp| !stay.contains(&fp))
            .collect();
        if !tried.cut_short {
            files::streamed_left(&conn, &went, now)?;
            // Last: until then the next launch finishes what is missing above.
            removals::left(&conn, &tried.refused)?;
        }
        went.len()
    };
    if tried.cut_short {
        return Ok(0);
    }
    for (_, said) in &tried.refused {
        log::warn!("a removed song stays here, the Trash did not take it: {said}");
    }
    if went > 0 {
        log::info!("{went} songs removed as the shared library says");
    }
    Ok(went)
}

/// What became of the copies of songs that were to go.
#[derive(Debug, Default)]
struct Tried {
    /// The tracks whose file is gone.
    gone: Vec<i64>,
    /// The songs with a file that stays, and what was said.
    refused: Vec<(String, String)>,
    /// The library folder went away: the rest was not tried.
    cut_short: bool,
}

fn trash_copies(root: &Path, songs: &[(String, Vec<removals::Copy>)]) -> Tried {
    let mut out = Tried::default();
    for (fp, copies) in songs {
        for copy in copies {
            match fsops::trash_unattended(root, &copy.path) {
                Took::Gone => out.gone.push(copy.track_id),
                Took::Refused(said) => {
                    out.refused.push((fp.clone(), said));
                    break;
                }
                Took::Unknown => {
                    out.cut_short = true;
                    return out;
                }
            }
        }
    }
    out
}

/// What [`restore`] did.
#[derive(Debug, Default, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Restored {
    /// Songs every device has again after its next sync.
    pub restored: usize,
    /// Songs no file is left of, by title: removed songs are kept for 30 days.
    pub gone: Vec<String>,
}

/// Takes the removal of songs back for everyone: each file goes back to its place on the Remote
/// Library, and the log says the song is in the library again, with the tags, playlists and cues
/// it had. A song whose file is still here is kept even when the Remote Library has none: it is
/// uploaded again.
pub async fn restore(state: &AppState, audio_fps: &[String]) -> Result<Restored, Error> {
    crate::not_while_restoring(state)?;
    let root = crate::library_root(state)?;
    let target = crate::library_destination(&*conn(state)?)?
        .ok_or_else(|| Error::Msg("there is no Remote Library to restore songs from".to_owned()))?;
    // The destination's lock keeps other devices out, not this device's own syncs.
    let _io = state.libsync_io.lock().await;
    let owner = crate::lock_owner(state)?;
    let held = super::lock_for_files(&state.http, &target, &owner).await?;
    let restored = restore_under(state, &target, &root, audio_fps).await;
    held.release().await;
    restored
}

async fn restore_under(
    state: &AppState,
    target: &SyncTarget,
    root: &Path,
    audio_fps: &[String],
) -> Result<Restored, Error> {
    let sync_data = || super::run_library_data(&state.http, target, &state.db);
    // First what other devices did: one may have restored the songs already.
    if let Some(e) = sync_data().await.error {
        return Err(Error::Msg(e));
    }
    let mut shelf = Shelf::of(state, target)?;
    let mut out = Restored::default();
    for fp in audio_fps {
        let song = files::logged_removal(&*conn(state)?, fp)?;
        let back = match &song {
            Some(song) => shelf.put_back(song).await?,
            None => true,
        };
        if back {
            out.restored += 1;
            continue;
        }
        let conn = conn(state)?;
        removals::returned(&conn, fp)?;
        if files::has_file(&conn, fp)? {
            out.restored += files::keep(&conn, root, std::slice::from_ref(fp))?;
        } else {
            out.gone.push(removals::title(&conn, fp)?);
        }
    }
    if let Some(e) = sync_data().await.error {
        log::warn!("other devices hear of the restored songs at the next sync: {e}");
    }
    Ok(out)
}

/// Whether the library's word about its songs is complete, so a removal in it can be acted on:
/// everything other devices wrote was read, and nothing waits to be let in.
pub fn heard_everything(outcome: &super::LibraryOutcome) -> bool {
    outcome.error.is_none() && outcome.unreadable == 0 && outcome.delete_hold.is_none()
}

#[cfg(test)]
mod tests;
