//! Copies playlists onto a USB drive and writes them in the formats asked for ([`Outputs`]):
//! rekordbox's two libraries (the Device Library `export.pdb` for the CDJ-3000 and older, and
//! `OneLibrary` `exportLibrary.db` for the CDJ-3000X, OPUS-QUAD, XDJ-AZ, OMNIS-DUO), Serato
//! crates, a `VirtualDJ` library, a Gemini library, and the playlists as folders. All are written from one list of the
//! drive's songs and playlists, so they hold the same tracks, ids and playlists. That list is
//! the rekordbox library when one is written, and dubpl8's own copy of it otherwise.
//!
//! The drive's existing library is kept: its tracks keep their ids (so rekordbox's beat grids and
//! `exportExt.pdb` tags still line up) and its playlists stay, except ones with the same name as
//! an exported playlist in the same folder, which are replaced ([`already_there`] decides which).
//! `Mode` can also take every other playlist and folder away, and then every song no remaining playlist holds. [`preview`] works out the same
//! changes without writing anything, for the list shown before an export. Songs already on the
//! drive, matched by path or by exact file size, are not copied again.

#![allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]

use crate::analysis::{self, Detail};
use crate::anlz;
use crate::gemini;
use crate::labels::flat_name;
use crate::onelib;
use crate::pdb::{self, Library};
use crate::playlist_folders;
use crate::serato;
use crate::smart_tree::ComputedKey;
use crate::usb::{BACKUP_DIR, ONE_LIBRARY_PATH, OWN_LIBRARY_PATH, PDB_PATH};
use crate::usb_files::{flattened, next_sort, on_drive, remove_if_there};
use crate::virtualdj;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// A library song to put on the drive.
#[derive(Debug, Clone)]
pub struct Source {
    pub id: i64,
    pub path: PathBuf,
    pub artist: String,
    pub album: String,
    pub title: String,
    pub size: u64,
    pub duration_ms: Option<i64>,
    pub bitrate: Option<i64>,
    pub sample_rate: Option<i64>,
    pub bpm: Option<f64>,
    /// As the player should show it, already in the chosen notation.
    pub key: Option<String>,
    /// `audio_fp`, under which dubpl8 keeps the song's analysis.
    pub audio_fp: Option<String>,
    /// The beat grid was set by hand: it replaces the grid in analysis files rekordbox wrote.
    pub grid_edited: bool,
    /// Cues set in dubpl8, which replace the drive's own; `None` when never set here.
    pub cues: Option<Vec<crate::db::Cue>>,
    /// The song's file name, when `path` is a copy under another name (a streamed song's file in
    /// the stream cache); `None` takes the name from `path`.
    pub name: Option<String>,
}

/// What a playlist on the drive is in the library, or where only the drive has it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Origin {
    Playlist {
        id: i64,
    },
    /// A tag, written as a playlist; its full path as the library has it.
    Tag {
        name: String,
    },
    Smart {
        id: i64,
    },
    /// A smart playlist a "Group by" folder works out.
    Computed {
        key: ComputedKey,
    },
    /// Only on the drive, inside these folders, outermost first.
    Drive {
        id: u32,
        folders: Vec<String>,
    },
}

#[derive(Debug, Clone)]
pub struct SourcePlaylist {
    pub origin: Origin,
    /// The folders it goes in, outermost first; only smart playlists are in any.
    pub folders: Vec<String>,
    /// Its name in the innermost folder.
    pub name: String,
    pub track_ids: Vec<i64>,
}

/// Where a playlist is on a drive: the folders it is in, outermost first, and its name.
type PlaylistPlace<'a> = (&'a [String], &'a str);

impl SourcePlaylist {
    /// One outside any folder.
    pub fn at_top(origin: Origin, name: impl Into<String>, track_ids: Vec<i64>) -> Self {
        Self {
            origin,
            folders: Vec::new(),
            name: name.into(),
            track_ids,
        }
    }

    fn place(&self) -> PlaylistPlace<'_> {
        (&self.folders, &self.name)
    }
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    /// Downloading the chosen songs this device streams, into the stream cache (before the
    /// export proper, by `export_to_usb` in `lib.rs`).
    Downloading,
    Copying,
    /// Working out beat grids and waveforms for songs new to the drive.
    Analyzing,
    Writing,
    /// Copying songs that are in more than one playlist into the further playlist folders.
    Folders,
    /// Writing the libraries other than rekordbox's that were asked for (see [`Outputs`]).
    Libraries,
}

/// What an export writes onto the drive besides the songs, each for the players that read it.
/// All are made from the same list of the drive's songs and playlists.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
#[allow(clippy::struct_excessive_bools)] // one switch a format, each on or off by itself
pub struct Outputs {
    /// rekordbox's libraries, for Pioneer's players (CDJ, XDJ, OPUS). Without it, one already on
    /// the drive is removed (a copy is kept), so no player reads a library that is out of date.
    pub rekordbox: bool,
    /// The playlists as Serato crates (see [`serato`]).
    pub serato: bool,
    /// The songs, their cues and the playlists as `VirtualDJ` reads them (see [`virtualdj`]).
    pub virtual_dj: bool,
    /// The library Gemini MDJ players read (see [`gemini`]).
    pub gemini: bool,
    /// Each playlist as a folder of its songs, for players that only browse folders (see
    /// [`playlist_folders`]).
    pub playlist_folders: bool,
    /// Which of rekordbox's libraries [`Outputs::rekordbox`] writes.
    pub rekordbox_formats: RekordboxFormats,
}

/// Which of rekordbox's two libraries an export writes, for the players that read each.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RekordboxFormats {
    /// `export.pdb`, the Device Library: the CDJ-3000 and older players.
    pub device_library: bool,
    /// `exportLibrary.db`, the `OneLibrary`: the CDJ-3000X, Opus Quad, XDJ-AZ and Omnis Duo.
    pub one_library: bool,
}

impl Default for RekordboxFormats {
    /// Both formats.
    fn default() -> Self {
        Self {
            device_library: true,
            one_library: true,
        }
    }
}

impl RekordboxFormats {
    /// The rekordbox libraries the drive at `mount` has; `None` when it has neither.
    pub fn on_drive(mount: &Path) -> Option<Self> {
        let formats = Self {
            device_library: mount.join(PDB_PATH).is_file(),
            one_library: mount.join(ONE_LIBRARY_PATH).is_file(),
        };
        (formats.device_library || formats.one_library).then_some(formats)
    }
}

impl Default for Outputs {
    /// rekordbox alone.
    fn default() -> Self {
        Self {
            rekordbox: true,
            serato: false,
            virtual_dj: false,
            gemini: false,
            playlist_folders: false,
            rekordbox_formats: RekordboxFormats::default(),
        }
    }
}

impl Outputs {
    /// The rekordbox libraries to write; `None` when rekordbox is off or neither is chosen.
    pub fn rekordbox_libraries(self) -> Option<RekordboxFormats> {
        let formats = self.rekordbox_formats;
        (self.rekordbox && (formats.device_library || formats.one_library)).then_some(formats)
    }

    /// Whether songs need a beat grid and waveform on the drive: rekordbox's players read them,
    /// and the Gemini library is made from them.
    fn needs_analysis(self) -> bool {
        self.rekordbox || self.gemini
    }

    /// The libraries written after the drive's own list of songs.
    fn any_other_library(self) -> bool {
        self.serato || self.virtual_dj || self.gemini
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub phase: Phase,
    pub done: usize,
    pub total: usize,
    pub current: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Failure {
    pub path: String,
    pub error: String,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    /// Songs copied onto the drive.
    pub copied: usize,
    /// Songs that were already on the drive.
    pub already_there: usize,
    pub bytes_copied: u64,
    /// Songs given a beat grid and waveform.
    pub analyzed: usize,
    /// Songs already on the drive whose beat grid changed since (edited in dubpl8) and was
    /// rewritten.
    pub regridded: usize,
    /// Playlists written (new or replaced).
    pub playlists: usize,
    /// Playlists and folders taken off the drive because they were not exported.
    pub playlists_removed: usize,
    /// Songs deleted from the drive because no playlist held them any more.
    pub songs_deleted: usize,
    pub bytes_freed: u64,
    /// Tracks in the drive's library afterwards.
    pub library_tracks: usize,
    /// Folder on the drive holding copies of both previous databases.
    pub backup: Option<String>,
    /// Whether rekordbox's libraries were written.
    pub rekordbox: bool,
    /// Whether `export.pdb`, the Device Library, was written.
    pub device_library: bool,
    /// Whether `exportLibrary.db`, the `OneLibrary`, was written.
    pub one_library: bool,
    /// Why it was not; the drive's old copy is then removed so players never read a stale one.
    pub one_library_error: Option<String>,
    /// Serato crates written; `None` when the export was not asked to write them.
    pub serato_crates: Option<usize>,
    /// Serato crates taken off the drive with their playlists.
    pub serato_crates_removed: usize,
    /// Why the Serato crates could not be written. The rekordbox libraries were written.
    pub serato_error: Option<String>,
    /// `VirtualDJ` lists written; `None` when the export was not asked to write them.
    pub virtual_dj_lists: Option<usize>,
    /// `VirtualDJ` lists taken off the drive with their playlists.
    pub virtual_dj_lists_removed: usize,
    /// Why the `VirtualDJ` library could not be written. The rekordbox libraries were written.
    pub virtual_dj_error: Option<String>,
    /// The Gemini library written; `None` when the export was not asked to write it.
    pub gemini: Option<gemini::Summary>,
    /// Why it could not be written. The rekordbox libraries were written.
    pub gemini_error: Option<String>,
    /// What the playlist folders hold; `None` when the export was not asked for them.
    pub playlist_folders: Option<playlist_folders::Summary>,
    /// Why the playlist folders could not be finished. The rekordbox libraries were written.
    pub playlist_folders_error: Option<String>,
    pub failed: Vec<Failure>,
}

/// Rekordbox's names for a song with no artist or album.
const UNKNOWN_ARTIST: &str = "UnknownArtist";
const UNKNOWN_ALBUM: &str = "UnknownAlbum";
/// Longest file or folder name written; rekordbox stays well inside FAT32's 255.
const MAX_NAME: usize = 120;
/// Room an export leaves free for the databases and analysis files.
const HEADROOM: u64 = 16 * 1024 * 1024;
/// rekordbox's newer database and its SQLite side files. The side files go before a new database
/// goes in: SQLite would replay an old `-wal` into it.
const ONE_LIBRARY: [&str; 3] = [
    "exportLibrary.db",
    "exportLibrary.db-wal",
    "exportLibrary.db-shm",
];

/// A file or folder name FAT32 and exFAT accept.
pub fn safe_name(name: &str, fallback: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    let mut out = cleaned.trim().trim_end_matches(['.', ' ']).to_owned();
    if out.len() > MAX_NAME {
        let mut cut = MAX_NAME;
        while !out.is_char_boundary(cut) {
            cut -= 1;
        }
        out.truncate(cut);
        let kept = out.trim_end_matches(['.', ' ']).len();
        out.truncate(kept);
    }
    if out.is_empty() || out.chars().all(|c| c == '.') {
        fallback.to_owned()
    } else {
        out
    }
}

/// Keeps the extension when shortening a file name.
pub(crate) fn safe_file_name(name: &str) -> String {
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() && e.len() <= 5 => (s, Some(e)),
        _ => (name, None),
    };
    let ext = ext.map(|e| safe_name(e, "")).unwrap_or_default();
    let room = MAX_NAME.saturating_sub(ext.len() + 1).max(1);
    let mut stem = safe_name(stem, "track");
    if stem.len() > room {
        let mut cut = room;
        while !stem.is_char_boundary(cut) {
            cut -= 1;
        }
        stem.truncate(cut);
    }
    if ext.is_empty() {
        stem
    } else {
        format!("{stem}.{ext}")
    }
}

/// `/Contents/Artist/Album/file.mp3`, the layout rekordbox uses.
fn content_path(s: &Source) -> String {
    let file = s.name.clone().unwrap_or_else(|| {
        s.path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default()
    });
    content_path_of(&s.artist, &s.album, &file)
}

/// Where a song with these tags and file name goes in `Contents`.
pub(crate) fn content_path_of(artist: &str, album: &str, file_name: &str) -> String {
    format!(
        "/Contents/{}/{}/{}",
        safe_name(artist, UNKNOWN_ARTIST),
        safe_name(album, UNKNOWN_ALBUM),
        safe_file_name(file_name)
    )
}

/// `/Contents/A/B/x.mp3` → `/Contents/A/B/x (2).mp3`.
pub(crate) fn numbered(path: &str, n: usize) -> String {
    match path.rsplit_once('.') {
        Some((stem, ext)) if !ext.contains('/') => format!("{stem} ({n}).{ext}"),
        _ => format!("{path} ({n})"),
    }
}

/// `YYYY-MM-DD` for a Unix time, in UTC.
pub fn date(unix: i64) -> String {
    // Howard Hinnant's days-to-civil.
    let z = unix.div_euclid(86_400) + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}")
}

/// Copies without extended attributes, so macOS leaves no `._` files on FAT drives. Writes to a
/// temporary name first so a pulled drive never holds half a song under the real name.
pub(crate) fn copy_file(from: &Path, to: &Path) -> io::Result<u64> {
    if let Some(dir) = to.parent() {
        fs::create_dir_all(dir)?;
    }
    let part = to.with_extension("manplay-part");
    let result = (|| {
        let mut src = fs::File::open(from)?;
        let mut dst = fs::File::create(&part)?;
        let n = io::copy(&mut src, &mut dst)?;
        dst.sync_all()?;
        Ok(n)
    })();
    match result {
        Ok(n) => {
            fs::rename(&part, to)?;
            Ok(n)
        }
        Err(e) => {
            let _ = fs::remove_file(&part);
            Err(e)
        }
    }
}

/// Every song the playlists hold, once, in the order they are first met.
fn chosen_songs<'a>(sources: &'a [Source], playlists: &[SourcePlaylist]) -> Vec<&'a Source> {
    let by_id: HashMap<i64, &Source> = sources.iter().map(|s| (s.id, s)).collect();
    let mut seen = HashSet::new();
    playlists
        .iter()
        .flat_map(|p| &p.track_ids)
        .filter(|id| seen.insert(**id))
        .filter_map(|id| by_id.get(id).copied())
        .collect()
}

struct Planned<'a> {
    source: &'a Source,
    /// Path on the drive.
    dest: String,
    /// Existing drive track to reuse, if the song is already there.
    existing: Option<u32>,
}

/// Decides where each song goes and which are already on the drive.
fn plan<'a>(lib: &Library, mount: &Path, sources: &[&'a Source]) -> Vec<Planned<'a>> {
    let by_path: HashMap<String, u32> = lib
        .tracks
        .iter()
        .map(|t| (t.path.to_lowercase(), t.id))
        .collect();
    let mut by_size: HashMap<u32, Vec<u32>> = HashMap::new();
    // A song in a playlist folder is not at its `Contents` path, but is known by its file name.
    let originals = playlist_folders::original_names(mount, lib);
    let mut by_name_and_size: HashMap<(String, u32), Vec<u32>> = HashMap::new();
    for t in &lib.tracks {
        by_size.entry(t.file_size).or_default().push(t.id);
        let name = playlist_folders::own_name(&originals, t).to_lowercase();
        by_name_and_size
            .entry((name, t.file_size))
            .or_default()
            .push(t.id);
    }
    let mut taken: HashSet<String> = by_path.keys().cloned().collect();
    let mut out = Vec::new();
    for &s in sources {
        let dest = content_path(s);
        let size = u32::try_from(s.size).unwrap_or(u32::MAX);
        let name = dest.rsplit('/').next().unwrap_or_default().to_lowercase();
        let only = |ids: Option<&Vec<u32>>| match ids.map(Vec::as_slice) {
            Some([only]) if size > 0 => Some(*only),
            _ => None,
        };
        let existing = by_path
            .get(&dest.to_lowercase())
            .copied()
            .or_else(|| only(by_name_and_size.get(&(name, size))))
            // rekordbox shortens long names, so fall back to an exact size match.
            .or_else(|| only(by_size.get(&size)));
        if let Some(id) = existing {
            out.push(Planned {
                source: s,
                dest: String::new(),
                existing: Some(id),
            });
            continue;
        }
        // A file already sitting at the destination with the same size is this song from an
        // earlier export that did not finish writing the database.
        let mut chosen = dest.clone();
        let mut n = 1;
        loop {
            let path = on_drive(mount, &chosen);
            let free = !taken.contains(&chosen.to_lowercase());
            let same = fs::metadata(&path).is_ok_and(|m| m.len() == s.size);
            if free && (same || !path.exists()) {
                break;
            }
            n += 1;
            chosen = numbered(&dest, n);
        }
        taken.insert(chosen.to_lowercase());
        out.push(Planned {
            source: s,
            dest: chosen,
            existing: None,
        });
    }
    out
}

fn new_track(s: &Source, id: u32, dest: &str, today: &str) -> pdb::Track {
    let ext = dest.rsplit_once('.').map(|(_, e)| e).unwrap_or_default();
    let title = if s.title.is_empty() {
        dest.rsplit('/')
            .next()
            .and_then(|f| f.rsplit_once('.').map(|(stem, _)| stem))
            .unwrap_or_default()
            .to_owned()
    } else {
        s.title.clone()
    };
    pdb::Track {
        id,
        title,
        artist: s.artist.clone(),
        album: s.album.clone(),
        key: s.key.clone().unwrap_or_default(),
        path: dest.to_owned(),
        date_added: today.to_owned(),
        duration_secs: s
            .duration_ms
            .map_or(0, |ms| u16::try_from((ms + 500) / 1000).unwrap_or(u16::MAX)),
        tempo: s.bpm.map_or(0, |b| (b * 100.0).round() as u32),
        bitrate: s.bitrate.map_or(0, |b| u32::try_from(b).unwrap_or(0)),
        sample_rate: s.sample_rate.map_or(0, |r| u32::try_from(r).unwrap_or(0)),
        file_size: u32::try_from(s.size).unwrap_or(u32::MAX),
        file_type: pdb::file_type(ext),
        ..pdb::Track::default()
    }
}

/// Keeps a copy of both current databases in `PIONEER/manplay-backup/<stamp>`.
pub(crate) fn back_up(mount: &Path, stamp: &str) -> io::Result<Option<String>> {
    let rekordbox = mount.join("PIONEER/rekordbox");
    let pdb = rekordbox.join("export.pdb");
    let one: Vec<PathBuf> = ONE_LIBRARY
        .iter()
        .map(|n| rekordbox.join(n))
        .filter(|p| p.exists())
        .collect();
    if !pdb.exists() && one.is_empty() {
        return Ok(None);
    }
    let rel = format!("PIONEER/manplay-backup/{stamp}");
    let dir = mount.join(&rel);
    fs::create_dir_all(&dir)?;
    // A folder already holding a copy keeps it: that copy is the older, the one worth keeping.
    let copy = dir.join("export.pdb");
    if pdb.exists() && !copy.exists() {
        copy_file(&pdb, &copy)?;
    }
    for p in one {
        if let Some(name) = p.file_name() {
            copy_file(&p, &dir.join(name))?;
        }
    }
    Ok(Some(format!("/{rel}")))
}

/// The library database, where each song's beat grid and waveform are kept (see [`anlz::load`]).
pub type Store = std::sync::Mutex<rusqlite::Connection>;

/// A song's analysis for the drive, and a key detected along the way.
struct Analyzed {
    stored: anlz::Stored,
    key: Option<String>,
}

/// The analysis dubpl8 already keeps for the song, or a fresh one (then kept too). A kept
/// analysis without a beat grid is redone when the library has a tempo to lay one out with.
fn analyzed(source: &Source, store: Option<&Store>) -> Result<Analyzed, String> {
    let kept = store
        .zip(source.audio_fp.as_deref())
        .and_then(|(db, fp)| anlz::load(&*db.lock().ok()?, fp))
        .filter(|s| s.grid_bpm.is_some() || source.bpm.is_none());
    if let Some(stored) = kept {
        return Ok(Analyzed { stored, key: None });
    }
    let d: Detail = analysis::analyze_detail(&source.path, source.bpm)?;
    let stored = anlz::Stored::from_detail(&d);
    if let (Some(db), Some(fp)) = (store, source.audio_fp.as_deref())
        && let Ok(conn) = db.lock()
    {
        // Keeping it only saves time next export; failing to is not worth stopping for.
        if anlz::save(&conn, fp, &stored).is_ok()
            && let Ok(mut ops) = crate::libsync::Batch::new(&conn)
        {
            crate::db::share_auto_grid(&mut ops, fp, &stored);
            let _ = ops.commit(&conn);
        }
    }
    Ok(Analyzed {
        stored,
        key: d.analysis.key,
    })
}

/// Beat grid and waveform for each job's source file, on all but one core.
fn analyze_all(
    jobs: &[(usize, &Source)],
    store: Option<&Store>,
    progress: &mut impl FnMut(Progress),
) -> Vec<Result<Analyzed, String>> {
    use std::sync::atomic::{AtomicUsize, Ordering};
    let total = jobs.len();
    let mut out: Vec<Option<Result<Analyzed, String>>> = (0..total).map(|_| None).collect();
    if total == 0 {
        return Vec::new();
    }
    let workers = std::thread::available_parallelism()
        .map_or(2, std::num::NonZero::get)
        .saturating_sub(1)
        .clamp(1, 8)
        .min(total);
    let next = AtomicUsize::new(0);
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::scope(|scope| {
        for _ in 0..workers {
            let tx = tx.clone();
            let next = &next;
            scope.spawn(move || {
                loop {
                    let i = next.fetch_add(1, Ordering::SeqCst);
                    let Some((_, source)) = jobs.get(i) else {
                        break;
                    };
                    let result = analyzed(source, store);
                    if tx.send((i, result)).is_err() {
                        break;
                    }
                }
            });
        }
        drop(tx);
        for (done, (i, result)) in rx.iter().enumerate() {
            progress(Progress {
                phase: Phase::Analyzing,
                done,
                total,
                current: jobs[i].1.title.clone(),
            });
            out[i] = Some(result);
        }
    });
    out.into_iter()
        .map(|r| r.unwrap_or_else(|| Err("not analyzed".to_owned())))
        .collect()
}

/// Writes a track's `.DAT` and `.EXT` files and points the track at them; fills in a tempo and
/// key the library did not have.
fn write_analysis(
    mount: &Path,
    track: &mut pdb::Track,
    a: &Analyzed,
    source: &Source,
    camelot: bool,
) -> Result<(), String> {
    let d = &a.stored;
    let rel = anlz::dat_path(track.id, &track.path);
    let (dat, ext) = anlz::files(
        &track.path,
        d,
        source.cues.as_deref().unwrap_or_default(),
        anlz::mp3_samples(&source.path),
    );
    let dat_path = on_drive(mount, &rel);
    write_atomic(&dat_path, &dat).map_err(|e| e.to_string())?;
    write_atomic(&dat_path.with_extension("EXT"), &ext).map_err(|e| e.to_string())?;
    track.analyze_path = rel;
    if track.tempo == 0
        && let Some(bpm) = d.grid_bpm
    {
        track.tempo = (bpm * 100.0).round() as u32;
    }
    if track.key.is_empty()
        && let Some(key) = &a.key
    {
        track.key = if camelot {
            analysis::camelot(key).unwrap_or_else(|| key.clone())
        } else {
            key.clone()
        };
    }
    Ok(())
}

/// New contents for a song's analysis files on the drive, from the kept analysis: the whole files
/// when dubpl8 wrote them; when rekordbox did, just what was set by hand in dubpl8 (beat grid,
/// cues) swapped into its files, keeping the rest. `None` to leave the song alone.
fn refreshed(
    mount: &Path,
    track: &pdb::Track,
    stored: &anlz::Stored,
    source: &Source,
) -> Option<Vec<(PathBuf, Vec<u8>)>> {
    if track.analyze_path.is_empty() {
        return None;
    }
    let dat_path = on_drive(mount, &track.analyze_path);
    let ext_path = dat_path.with_extension("EXT");
    let cues = source.cues.as_deref();
    if track.analyze_path == anlz::dat_path(track.id, &track.path) {
        let (dat, ext) = anlz::files(
            &track.path,
            stored,
            cues.unwrap_or_default(),
            anlz::mp3_samples(&source.path),
        );
        return Some(vec![(dat_path, dat), (ext_path, ext)]);
    }
    let grid = source.grid_edited.then_some(stored);
    if grid.is_none() && cues.is_none() {
        return None;
    }
    let mut out = Vec::new();
    for path in [dat_path, ext_path] {
        if let Ok(old) = fs::read(&path)
            && let Some(new) = anlz::patch(&old, grid, cues)
        {
            out.push((path, new));
        }
    }
    Some(out)
}

/// Songs already on the drive get their beat grid and waveform rewritten from the kept analysis
/// when it changed since, so grid edits reach the drive (see [`refreshed`]).
fn refresh_grids(
    mount: &Path,
    lib: &mut Library,
    planned: &[Planned],
    store: Option<&Store>,
    report: &mut Report,
) {
    let Some(db) = store else { return };
    for p in planned {
        let Some(id) = p.existing else { continue };
        let Some(track) = lib.tracks.iter_mut().find(|t| t.id == id) else {
            continue;
        };
        let Some(stored) = p
            .source
            .audio_fp
            .as_deref()
            .and_then(|fp| anlz::load(&*db.lock().ok()?, fp))
        else {
            continue;
        };
        let Some(files) = refreshed(mount, track, &stored, p.source) else {
            continue;
        };
        let changed: Vec<_> = files
            .into_iter()
            .filter(|(path, bytes)| fs::read(path).ok().as_deref() != Some(bytes.as_slice()))
            .collect();
        // The tempo the player lists goes with the grid it draws (unless that grid is rekordbox's).
        if let (Some(bpm), true) = (
            stored.grid_bpm,
            p.source.grid_edited || track.analyze_path == anlz::dat_path(track.id, &track.path),
        ) {
            track.tempo = (bpm * 100.0).round() as u32;
        }
        if changed.is_empty() {
            continue;
        }
        match changed
            .iter()
            .try_for_each(|(path, bytes)| write_atomic(path, bytes))
        {
            Ok(()) => report.regridded += 1,
            Err(e) => report.failed.push(Failure {
                path: p.source.path.display().to_string(),
                error: format!("beat grid: {e}"),
            }),
        }
    }
}

/// Writes under a temporary name and renames, so a pulled drive never holds half a file.
pub(crate) fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("manplay-tmp");
    let mut f = fs::File::create(&tmp)?;
    io::Write::write_all(&mut f, bytes)?;
    f.sync_all()?;
    fs::rename(&tmp, path)
}

pub struct Options<'a> {
    pub today: &'a str,
    /// Names the backup folder, e.g. `2026-11-15-1530`.
    pub stamp: &'a str,
    pub free_bytes: u64,
    /// The library database, whose kept analyses are reused and added to; `None` to always
    /// analyse afresh.
    pub store: Option<&'a Store>,
    /// Show detected keys as Camelot codes (`8A`) rather than `Am`.
    pub camelot: bool,
    pub mode: Mode,
    pub outputs: Outputs,
    /// How songs in playlist folders are named, when [`Outputs::playlist_folders`] is on.
    pub folder_file_names: &'a playlist_folders::FileNameTemplate,
    /// The computer the `VirtualDJ` library is written for, when this one cannot run it.
    pub virtual_dj_computer: virtualdj::Computer,
}

/// What happens to what is already on the drive.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    /// Other playlists stay; same-named ones are replaced.
    #[default]
    Add,
    /// Only the exported playlists stay; every song stays.
    ReplacePlaylists,
    /// Only the exported playlists stay, and songs none of them hold are deleted.
    ReplaceAll,
}

impl Mode {
    fn removes_playlists(self) -> bool {
        self != Self::Add
    }
}

/// Removes the drive's `OneLibrary` and its side files.
fn remove_one_library(mount: &Path) -> io::Result<()> {
    let rekordbox = mount.join("PIONEER/rekordbox");
    for name in ONE_LIBRARY {
        match fs::remove_file(rekordbox.join(name)) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
            _ => {}
        }
    }
    Ok(())
}

/// The drive's songs and playlists, and the sequence number to write after: its `export.pdb`
/// with what only its `OneLibrary` has added, or the list dubpl8 keeps on a drive without a
/// rekordbox library. Ids are kept.
pub(crate) fn read_libraries(mount: &Path) -> Result<(Library, u32), String> {
    let pdb_path = mount.join(PDB_PATH);
    let own_path = mount.join(OWN_LIBRARY_PATH);
    let read = |path: &Path| -> Result<Option<(Library, u32)>, String> {
        match fs::read(path) {
            Ok(bytes) => {
                let lib = pdb::read(&bytes).map_err(|e| {
                    format!("The drive's library could not be read, so it was left alone: {e}")
                })?;
                Ok(Some((lib, pdb::sequence(&bytes).unwrap_or(1))))
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(format!("{}: {e}", path.display())),
        }
    };
    let (mut lib, sequence) = match read(&pdb_path)? {
        Some(found) => found,
        None => read(&own_path)?.unwrap_or_else(|| (Library::default(), 1)),
    };
    // Tracks and playlists rekordbox put only in the newer library (it does not always write
    // the same playlists to both). An unreadable one is replaced, its copy kept in the backup.
    let one_path = mount.join(ONE_LIBRARY_PATH);
    if one_path.is_file()
        && let Ok(one) = onelib::read(&one_path)
    {
        onelib::merge(&mut lib, one);
    }
    Ok((lib, sequence))
}

/// Whether the drive at `mount` has a rekordbox library.
pub(crate) fn has_rekordbox(mount: &Path) -> bool {
    mount.join(PDB_PATH).is_file() || mount.join(ONE_LIBRARY_PATH).is_file()
}

/// Whether the drive at `mount` has a list of songs and playlists at all.
pub(crate) fn has_library(mount: &Path) -> bool {
    has_rekordbox(mount) || mount.join(OWN_LIBRARY_PATH).is_file()
}

/// Saves `lib` as the drive's list of songs and playlists, after keeping a copy of the rekordbox
/// libraries there: the rekordbox libraries `rekordbox` names (`export.pdb` and `OneLibrary`),
/// and dubpl8's own file when `export.pdb` is not one of them. A rekordbox library not written
/// is removed so no player reads one that is out of date. Returns the backup folder, and whether
/// the `OneLibrary` could be written; when it could not, the old one is removed for the same
/// reason.
pub(crate) fn write_libraries(
    mount: &Path,
    lib: &Library,
    sequence: u32,
    stamp: &str,
    today: &str,
    rekordbox: Option<RekordboxFormats>,
) -> Result<(Option<String>, Result<(), String>), String> {
    let pdb_path = mount.join(PDB_PATH);
    let one_path = mount.join(ONE_LIBRARY_PATH);
    let own_path = mount.join(OWN_LIBRARY_PATH);
    let bytes = pdb::write(lib, sequence + 1);
    let Some(formats) = rekordbox else {
        let backup =
            back_up(mount, stamp).map_err(|e| format!("backing up the old library: {e}"))?;
        write_atomic(&own_path, &bytes)
            .map_err(|e| format!("writing {}: {e}", own_path.display()))?;
        remove_if_there(&pdb_path)
            .and_then(|()| remove_one_library(mount))
            .map_err(|e| format!("removing the rekordbox library: {e}"))?;
        return Ok((backup, Ok(())));
    };
    // Built before anything on the drive changes; written after the drive's list.
    let one_bytes = formats
        .one_library
        .then(|| onelib::build(one_path.is_file().then_some(one_path.as_path()), lib, today));
    let backup = back_up(mount, stamp).map_err(|e| format!("backing up the old library: {e}"))?;
    let (list, stale) = if formats.device_library {
        (&pdb_path, &own_path)
    } else {
        (&own_path, &pdb_path)
    };
    write_atomic(list, &bytes).map_err(|e| format!("writing {}: {e}", list.display()))?;
    let one = if let Some(built) = one_bytes {
        let written = built.and_then(|b| {
            remove_one_library(mount).map_err(|e| e.to_string())?;
            write_atomic(&one_path, &b).map_err(|e| e.to_string())
        });
        written.map_err(|e| match remove_one_library(mount) {
            Ok(()) => e,
            Err(r) => format!("{e}; the old OneLibrary could not be removed either: {r}"),
        })
    } else {
        remove_one_library(mount).map_err(|e| format!("removing the OneLibrary: {e}"))?;
        Ok(())
    };
    // One list of the drive's songs is enough; a second would only go stale.
    remove_if_there(stale).map_err(|e| format!("removing {}: {e}", stale.display()))?;
    Ok((backup, one))
}

/// Puts `playlists` (with their songs from `sources`) on the drive at `mount`.
#[allow(clippy::too_many_lines)] // one pass: read, plan, copy, playlists, back up, write
pub fn export(
    mount: &Path,
    sources: &[Source],
    playlists: &[SourcePlaylist],
    opts: &Options,
    mut progress: impl FnMut(Progress),
) -> Result<Report, String> {
    let (mut lib, sequence) = read_libraries(mount)?;

    let planned = plan(&lib, mount, &chosen_songs(sources, playlists));
    let to_copy: Vec<&Planned> = planned
        .iter()
        .filter(|p| p.existing.is_none() && !on_drive(mount, &p.dest).exists())
        .collect();
    let needed: u64 = to_copy.iter().map(|p| p.source.size).sum();
    if needed + HEADROOM > opts.free_bytes {
        return Err(format!(
            "Not enough space on the drive: the songs need {} MB and {} MB is free.",
            needed / 1_000_000,
            opts.free_bytes / 1_000_000
        ));
    }

    let mut report = Report::default();
    let mut placed: HashMap<i64, u32> = HashMap::new();
    let mut next_id = lib.tracks.iter().map(|t| t.id).max().unwrap_or(0) + 1;
    let total = to_copy.len();
    let mut done = 0;
    for p in &planned {
        if let Some(id) = p.existing {
            report.already_there += 1;
            placed.insert(p.source.id, id);
            continue;
        }
        let dest = on_drive(mount, &p.dest);
        if dest.exists() {
            report.already_there += 1;
        } else {
            progress(Progress {
                phase: Phase::Copying,
                done,
                total,
                current: p.source.title.clone(),
            });
            match copy_file(&p.source.path, &dest) {
                Ok(n) => {
                    report.copied += 1;
                    report.bytes_copied += n;
                }
                Err(e) => {
                    report.failed.push(Failure {
                        path: p.source.path.display().to_string(),
                        error: e.to_string(),
                    });
                    done += 1;
                    continue;
                }
            }
            done += 1;
        }
        lib.tracks
            .push(new_track(p.source, next_id, &p.dest, opts.today));
        placed.insert(p.source.id, next_id);
        next_id += 1;
    }

    let jobs: Vec<(usize, &Source)> = lib
        .tracks
        .iter()
        .enumerate()
        .filter(|(_, t)| opts.outputs.needs_analysis() && t.analyze_path.is_empty())
        .filter_map(|(i, t)| {
            let source = planned
                .iter()
                .find(|p| placed.get(&p.source.id) == Some(&t.id))?
                .source;
            Some((i, source))
        })
        .collect();
    let results = analyze_all(&jobs, opts.store, &mut progress);
    for ((index, source), result) in jobs.iter().zip(results) {
        let track = &mut lib.tracks[*index];
        match result
            .and_then(|d| write_analysis(mount, track, &d, source, opts.camelot).map(|()| d))
        {
            Ok(_) => report.analyzed += 1,
            Err(e) => report.failed.push(Failure {
                path: source.path.display().to_string(),
                error: format!("analysis: {e}"),
            }),
        }
    }

    if opts.outputs.needs_analysis() {
        refresh_grids(mount, &mut lib, &planned, opts.store, &mut report);
    }

    progress(Progress {
        phase: Phase::Writing,
        done: total,
        total,
        current: String::new(),
    });
    let flat_names = |lib: &Library| -> Vec<String> {
        flattened(lib).into_iter().map(|(name, _)| name).collect()
    };
    let names_before = flat_names(&lib);
    let there = already_there(&lib, playlists);
    if opts.mode.removes_playlists() {
        report.playlists_removed = remove_other_playlists(&mut lib, playlists, &there).len();
    }
    put_playlists(&mut lib, playlists, &there, &placed);
    let names_after: HashSet<String> = flat_names(&lib).into_iter().collect();
    let names_gone: Vec<String> = names_before
        .into_iter()
        .filter(|name| !names_after.contains(name))
        .collect();
    report.playlists = playlists.len();

    let unheld = if opts.mode == Mode::ReplaceAll {
        take_unheld_tracks(&mut lib)
    } else {
        Vec::new()
    };
    // Songs move to where the playlists put them before the libraries are written, so the
    // libraries name the files where they are.
    let arrangement = playlist_folders::move_homes(
        mount,
        &mut lib,
        opts.outputs
            .playlist_folders
            .then_some(opts.folder_file_names),
    );
    for (path, error) in &arrangement.failed {
        report.failed.push(Failure {
            path: path.clone(),
            error: format!("could not be moved to its playlist folder: {error}"),
        });
    }
    let (backup, one) = write_libraries(
        mount,
        &lib,
        sequence,
        opts.stamp,
        opts.today,
        opts.outputs.rekordbox_libraries(),
    )?;
    report.backup = backup;
    let rekordbox = opts.outputs.rekordbox_libraries();
    report.rekordbox = rekordbox.is_some();
    report.device_library = rekordbox.is_some_and(|f| f.device_library);
    let mut gone: Vec<String> = unheld.iter().map(|t| t.path.clone()).collect();
    gone.extend(arrangement.moved_from.iter().cloned());
    let filled = arrangement.fill(mount, &lib, |done, total, name| {
        progress(Progress {
            phase: Phase::Folders,
            done,
            total,
            current: name.to_owned(),
        });
    });
    let copies = match filled {
        Ok((summary, copies)) => {
            report.playlist_folders = opts.outputs.playlist_folders.then_some(summary);
            copies
        }
        Err(e) => {
            report.playlist_folders_error = Some(e);
            Vec::new()
        }
    };
    if opts.outputs.any_other_library() {
        progress(Progress {
            phase: Phase::Libraries,
            done: 0,
            total: 0,
            current: String::new(),
        });
    }
    let removals = Removals {
        playlists: &names_gone,
        songs: &gone,
    };
    if opts.outputs.serato {
        write_serato(mount, &lib, playlists, &removals, opts.stamp, &mut report);
    }
    if opts.outputs.virtual_dj {
        let cues: HashMap<u32, &[crate::db::Cue]> = planned
            .iter()
            .filter_map(|p| Some((*placed.get(&p.source.id)?, p.source.cues.as_deref()?)))
            .collect();
        write_virtual_dj(
            mount,
            &lib,
            (playlists, &cues),
            &removals,
            (opts.stamp, opts.virtual_dj_computer),
            &mut report,
        );
    }
    if opts.outputs.gemini {
        let known: HashMap<u32, gemini::FromLibrary> = planned
            .iter()
            .filter_map(|p| {
                let from_library = gemini::FromLibrary {
                    cues: p.source.cues.clone(),
                    art_from: Some(p.source.path.clone()),
                };
                Some((*placed.get(&p.source.id)?, from_library))
            })
            .collect();
        match gemini::write(mount, &lib, &known, opts.stamp, &copies) {
            Ok(summary) => report.gemini = Some(summary),
            Err(e) => report.gemini_error = Some(e),
        }
    }
    // Only once the libraries no longer list them, so a player never sees a missing file.
    delete_track_files(mount, &lib, &unheld, &mut report);
    match one {
        Ok(()) => report.one_library = rekordbox.is_some_and(|f| f.one_library),
        Err(e) => report.one_library_error = Some(e),
    }
    report.library_tracks = lib.tracks.len();
    Ok(report)
}

/// The ids of those of `folders` the drive has, each in the one before it, up to the first it
/// has not.
fn folders_there(lib: &Library, folders: &[String]) -> Vec<u32> {
    let mut found = Vec::new();
    let mut parent = 0;
    for name in folders {
        let Some(folder) = lib
            .playlists
            .iter()
            .find(|p| p.parent_id == parent && p.is_folder && p.name == *name)
        else {
            break;
        };
        parent = folder.id;
        found.push(parent);
    }
    found
}

/// The drive's playlist at a place.
fn playlist_at<'a>(
    lib: &'a Library,
    (folders, name): PlaylistPlace<'_>,
) -> Option<&'a pdb::Playlist> {
    let there = folders_there(lib, folders);
    if there.len() < folders.len() {
        return None;
    }
    let parent = there.last().copied().unwrap_or(0);
    lib.playlists
        .iter()
        .find(|p| p.parent_id == parent && !p.is_folder && p.name == name)
}

/// Which exported playlist is written at each place: the last of several.
fn written_at(exported: &[SourcePlaylist]) -> HashMap<PlaylistPlace<'_>, usize> {
    exported
        .iter()
        .enumerate()
        .map(|(i, p)| (p.place(), i))
        .collect()
}

/// The id of the drive's playlist each exported one takes the place of; `None` for one the drive
/// gets anew. That is the one at its place, or else, for one in folders, the one at the top level
/// under its name: an export from before folders put it there, and it moves into them. Playlists
/// that are worked out came with folders, so a namesake of one at the top level is something else.
fn already_there(lib: &Library, exported: &[SourcePlaylist]) -> Vec<Option<u32>> {
    let written = written_at(exported);
    let mut moving = HashSet::new();
    exported
        .iter()
        .enumerate()
        .map(|(i, p)| {
            if let Some(there) = playlist_at(lib, p.place()) {
                return Some(there.id);
            }
            let at_top: PlaylistPlace = (&[], &p.name);
            if matches!(p.origin, Origin::Computed { .. })
                || written.get(&p.place()) != Some(&i)
                || written.contains_key(&at_top)
            {
                return None;
            }
            playlist_at(lib, at_top)
                .map(|old| old.id)
                .filter(|id| moving.insert(*id))
        })
        .collect()
}

fn next_playlist_id(lib: &Library) -> u32 {
    lib.playlists.iter().map(|p| p.id).max().unwrap_or(0) + 1
}

/// The id of the innermost of `folders`, making the ones the drive has not; 0 for none.
fn open_folders(lib: &mut Library, folders: &[String]) -> u32 {
    let there = folders_there(lib, folders);
    let mut parent = there.last().copied().unwrap_or(0);
    for name in &folders[there.len()..] {
        let folder = pdb::Playlist {
            id: next_playlist_id(lib),
            parent_id: parent,
            name: name.clone(),
            is_folder: true,
            sort_order: next_sort(lib, parent),
            track_ids: Vec::new(),
        };
        parent = folder.id;
        lib.playlists.push(folder);
    }
    parent
}

/// Writes the exported playlists into the library's list, in their folders: one that is
/// `there` (from [`already_there`]) gets the new songs, and the rest are added after what is in
/// their folder. Then what is named after tags comes in the export's order. `placed` is each
/// library song's id on the drive.
fn put_playlists(
    lib: &mut Library,
    playlists: &[SourcePlaylist],
    there: &[Option<u32>],
    placed: &HashMap<i64, u32>,
) {
    let written = written_at(playlists);
    for (i, (p, there)) in playlists.iter().zip(there).enumerate() {
        if written.get(&p.place()) != Some(&i) {
            continue;
        }
        let track_ids: Vec<u32> = p
            .track_ids
            .iter()
            .filter_map(|id| placed.get(id).copied())
            .collect();
        let parent_id = open_folders(lib, &p.folders);
        let sort_order = next_sort(lib, parent_id);
        let existing = lib.playlists.iter_mut().find(|e| Some(e.id) == *there);
        if let Some(existing) = existing {
            if existing.parent_id != parent_id {
                existing.parent_id = parent_id;
                existing.sort_order = sort_order;
            }
            existing.name.clone_from(&p.name);
            existing.track_ids = track_ids;
        } else {
            lib.playlists.push(pdb::Playlist {
                id: next_playlist_id(lib),
                parent_id,
                name: p.name.clone(),
                is_folder: false,
                sort_order,
                track_ids,
            });
        }
    }
    order_as_exported(lib, playlists);
}

/// Puts the exported tags, and what the export put in folders, in the export's order: the drive can
/// have them from an export before the tags were moved. They trade the places they have, so what
/// only the drive has stays where it is, and the rest of the top level is not touched.
fn order_as_exported(lib: &mut Library, playlists: &[SourcePlaylist]) {
    let mut held: HashMap<u32, Vec<u32>> = HashMap::new();
    for p in playlists {
        let list = playlist_at(lib, p.place()).map(|list| list.id);
        let mut parent = 0;
        for id in folders_there(lib, &p.folders).into_iter().chain(list) {
            if parent != 0 || matches!(p.origin, Origin::Tag { .. }) {
                let siblings = held.entry(parent).or_default();
                if !siblings.contains(&id) {
                    siblings.push(id);
                }
            }
            parent = id;
        }
    }
    let mut sort_orders: HashMap<u32, u32> = HashMap::new();
    for siblings in held.into_values() {
        let mut places: Vec<u32> = lib
            .playlists
            .iter()
            .filter(|p| siblings.contains(&p.id))
            .map(|p| p.sort_order)
            .collect();
        places.sort_unstable();
        sort_orders.extend(siblings.into_iter().zip(places));
    }
    for p in &mut lib.playlists {
        if let Some(sort_order) = sort_orders.get(&p.id) {
            p.sort_order = *sort_order;
        }
    }
}

/// Takes out of the library every track no playlist holds, returning them.
fn take_unheld_tracks(lib: &mut Library) -> Vec<pdb::Track> {
    let held: HashSet<u32> = lib
        .playlists
        .iter()
        .flat_map(|p| p.track_ids.iter().copied())
        .collect();
    let (keep, gone): (Vec<_>, Vec<_>) = std::mem::take(&mut lib.tracks)
        .into_iter()
        .partition(|t| held.contains(&t.id));
    lib.tracks = keep;
    gone
}

/// Deletes the song files and analysis files of tracks taken out of the library. Analysis files
/// another track still uses stay.
fn delete_track_files(mount: &Path, lib: &Library, gone: &[pdb::Track], report: &mut Report) {
    let in_use: HashSet<&str> = lib.tracks.iter().map(|t| t.analyze_path.as_str()).collect();
    for t in gone {
        let song = on_drive(mount, &t.path);
        let size = fs::metadata(&song).map_or(0, |m| m.len());
        match fs::remove_file(&song) {
            Ok(()) => {
                report.songs_deleted += 1;
                report.bytes_freed += size;
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => report.songs_deleted += 1,
            Err(e) => report.failed.push(Failure {
                path: t.path.clone(),
                error: format!("could not delete: {e}"),
            }),
        }
        if t.analyze_path.is_empty() || in_use.contains(t.analyze_path.as_str()) {
            continue;
        }
        let dat = on_drive(mount, &t.analyze_path);
        for ext in ["DAT", "EXT", "2EX"] {
            let _ = fs::remove_file(dat.with_extension(ext));
        }
    }
}

/// A song as the list of an export's changes shows it.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SongRef {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub bpm: Option<f64>,
    pub key: Option<String>,
    pub duration_secs: Option<u32>,
    /// The library song, when there is one (for its artwork).
    pub track_id: Option<i64>,
    /// The file on the drive, for a song only the drive has.
    pub file: Option<String>,
}

impl SongRef {
    pub fn of_source(s: &Source) -> Self {
        Self {
            title: s.title.clone(),
            artist: s.artist.clone(),
            album: s.album.clone(),
            bpm: s.bpm,
            key: s.key.clone(),
            duration_secs: s.duration_ms.and_then(|ms| u32::try_from(ms / 1000).ok()),
            track_id: Some(s.id),
            file: None,
        }
    }

    fn of_drive(mount: &Path, t: &pdb::Track) -> Self {
        Self {
            title: t.title.clone(),
            artist: t.artist.clone(),
            album: t.album.clone(),
            bpm: (t.tempo > 0).then(|| f64::from(t.tempo) / 100.0),
            key: (!t.key.is_empty()).then(|| t.key.clone()),
            duration_secs: (t.duration_secs > 0).then_some(u32::from(t.duration_secs)),
            track_id: None,
            file: Some(on_drive(mount, &t.path).display().to_string()),
        }
    }
}

/// What an export does to one playlist.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Change {
    /// New on the drive.
    Added,
    /// The drive's playlist of the same name gets or loses songs.
    Updated,
    /// The drive's playlist gets its folders and keeps its songs (see [`already_there`]).
    Moved,
    Unchanged,
    /// A later chosen playlist has the same name, so the drive gets that one's songs instead.
    Overwritten,
    /// Only on the drive, and stays.
    Kept,
    /// Only on the drive, and goes.
    Removed,
}

/// What an export does with one song of a playlist.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SongFate {
    /// Its file is copied onto the drive.
    Copied,
    /// The drive has it already, but not in this playlist.
    Added,
    /// The drive's playlist has it already.
    Kept,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistSong {
    #[serde(flatten)]
    pub song: SongRef,
    pub fate: SongFate,
}

/// One playlist the drive has or gets, and what an export does to it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistChange {
    pub origin: Origin,
    /// As the drive names it.
    pub name: String,
    pub change: Change,
    /// Every song in it afterwards, in order (before, for a removed one).
    pub songs: Vec<PlaylistSong>,
    /// Songs the drive's playlist has now and loses.
    pub taken_out: Vec<SongRef>,
    /// Size of its songs.
    pub bytes: u64,
    /// Size of those copied onto the drive.
    pub copy_bytes: u64,
}

/// What the formats that are switched off take from this drive.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(clippy::struct_excessive_bools)] // each is on the drive or not by itself
pub struct FormatRemovals {
    pub device_library: bool,
    pub one_library: bool,
    /// The folders of `Playlists/`: their songs move back to `Contents`, further copies go.
    pub playlist_folders: bool,
}

/// Everything an export would change on the drive, worked out without writing.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Diff {
    /// The chosen playlists in the order they are written, then those only the drive has.
    pub playlists: Vec<PlaylistChange>,
    /// Folders of the drive's library that go with the playlists in them.
    pub folders_removed: usize,
    /// Songs copied onto the drive.
    pub copy_songs: usize,
    pub copy_bytes: u64,
    /// Size of the further copies playlist folders need, for songs in several playlists.
    pub folder_copy_bytes: u64,
    /// Songs deleted from the drive (`Mode::ReplaceAll`).
    pub delete: Vec<SongRef>,
    pub delete_bytes: u64,
    /// How much has to be free on the drive for the export to start and finish.
    pub needed_bytes: u64,
    pub format_removals: FormatRemovals,
    /// Whether a copy of the drive's rekordbox library is kept before it is written.
    pub backs_up: bool,
    /// Chosen songs Gemini's players cannot load; 0 when that format is off.
    pub gemini_unplayable: usize,
}

/// The parts of [`Options`] that change what an export does to the drive's songs and playlists.
pub struct PreviewOptions<'a> {
    pub mode: Mode,
    pub outputs: Outputs,
    pub folder_file_names: &'a playlist_folders::FileNameTemplate,
}

/// Where an export's songs are on the drive.
struct Placed<'a> {
    /// Each chosen song's id on the drive.
    ids: HashMap<i64, u32>,
    /// The chosen song each drive track is, where it is one.
    sources: HashMap<u32, &'a Source>,
    /// Tracks whose file has to be copied.
    copied: HashSet<u32>,
}

/// The drive's library with the export's songs added, and where they went.
fn place<'a>(before: &Library, mount: &Path, songs: &[&'a Source]) -> (Library, Placed<'a>) {
    let mut after = before.clone();
    let mut out = Placed {
        ids: HashMap::new(),
        sources: HashMap::new(),
        copied: HashSet::new(),
    };
    let mut next_id = before.tracks.iter().map(|t| t.id).max().unwrap_or(0) + 1;
    for p in plan(before, mount, songs) {
        let id = p.existing.unwrap_or_else(|| {
            let id = next_id;
            next_id += 1;
            if !on_drive(mount, &p.dest).exists() {
                out.copied.insert(id);
            }
            after.tracks.push(new_track(p.source, id, &p.dest, ""));
            id
        });
        out.ids.insert(p.source.id, id);
        out.sources.insert(id, p.source);
    }
    (after, out)
}

/// Describes the drive's songs for a [`Diff`].
struct Songs<'a> {
    mount: &'a Path,
    placed: &'a Placed<'a>,
    tracks: HashMap<u32, &'a pdb::Track>,
}

impl Songs<'_> {
    /// A drive song that is also in the library is described from the library, which knows more.
    fn describe(&self, id: u32) -> Option<SongRef> {
        self.placed.sources.get(&id).map_or_else(
            || {
                self.tracks
                    .get(&id)
                    .map(|t| SongRef::of_drive(self.mount, t))
            },
            |s| Some(SongRef::of_source(s)),
        )
    }

    /// Size of these songs, each counted once.
    fn size(&self, ids: &[u32]) -> u64 {
        ids.iter()
            .collect::<HashSet<_>>()
            .into_iter()
            .map(|id| match self.placed.sources.get(id) {
                Some(s) => s.size,
                None => self.tracks.get(id).map_or(0, |t| u64::from(t.file_size)),
            })
            .sum()
    }

    /// What an export does to one chosen playlist; `before` is the drive's it takes the place of.
    fn chosen(
        &self,
        p: &SourcePlaylist,
        before: Option<&pdb::Playlist>,
        overwritten: bool,
    ) -> PlaylistChange {
        let placed = &self.placed;
        let ids: Vec<u32> = p
            .track_ids
            .iter()
            .filter_map(|id| placed.ids.get(id).copied())
            .collect();
        let held: HashSet<u32> =
            before.map_or_else(HashSet::new, |b| b.track_ids.iter().copied().collect());
        let kept: HashSet<u32> = ids.iter().copied().collect();
        let songs: Vec<PlaylistSong> = ids
            .iter()
            .filter_map(|&id| {
                let fate = if placed.copied.contains(&id) {
                    SongFate::Copied
                } else if held.contains(&id) {
                    SongFate::Kept
                } else {
                    SongFate::Added
                };
                Some(PlaylistSong {
                    song: self.describe(id)?,
                    fate,
                })
            })
            .collect();
        let taken_out: Vec<SongRef> = before
            .filter(|_| !overwritten)
            .map(|b| &b.track_ids)
            .into_iter()
            .flatten()
            .filter(|id| !kept.contains(id))
            .filter_map(|&id| self.describe(id))
            .collect();
        let change = if overwritten {
            Change::Overwritten
        } else if before.is_none() {
            Change::Added
        } else if !taken_out.is_empty() || songs.iter().any(|s| s.fate != SongFate::Kept) {
            Change::Updated
        } else if !p.folders.is_empty() && before.is_some_and(|b| b.parent_id == 0) {
            Change::Moved
        } else {
            Change::Unchanged
        };
        let copied: Vec<u32> = ids
            .iter()
            .copied()
            .filter(|id| placed.copied.contains(id))
            .collect();
        PlaylistChange {
            origin: p.origin.clone(),
            name: p.name.clone(),
            change,
            bytes: self.size(&ids),
            copy_bytes: self.size(&copied),
            songs,
            taken_out,
        }
    }

    /// A playlist no chosen one takes the place of.
    fn only_on_drive(
        &self,
        p: &pdb::Playlist,
        folders: Vec<String>,
        change: Change,
    ) -> PlaylistChange {
        PlaylistChange {
            origin: Origin::Drive { id: p.id, folders },
            name: p.name.clone(),
            change,
            songs: p
                .track_ids
                .iter()
                .filter_map(|&id| {
                    Some(PlaylistSong {
                        song: self.describe(id)?,
                        fate: SongFate::Kept,
                    })
                })
                .collect(),
            taken_out: Vec::new(),
            bytes: self.size(&p.track_ids),
            copy_bytes: 0,
        }
    }
}

/// The names of the folders `playlist` is in, outermost first.
fn folders_of(lib: &Library, playlist: &pdb::Playlist) -> Vec<String> {
    let mut names = Vec::new();
    let mut parent = playlist.parent_id;
    // A damaged library can put a folder inside itself.
    while names.len() < 32
        && let Some(folder) = lib.playlists.iter().find(|p| p.id == parent)
    {
        names.push(folder.name.clone());
        parent = folder.parent_id;
    }
    names.reverse();
    names
}

/// What [`export`] would do with these playlists to the drive at `mount`, whose library is
/// `before` (from [`read_libraries`]). Nothing is written. The library afterwards is worked out
/// with the same steps as the export, so the two cannot disagree.
pub fn preview(
    mount: &Path,
    before: &Library,
    sources: &[Source],
    playlists: &[SourcePlaylist],
    opts: &PreviewOptions,
) -> Diff {
    let chosen = chosen_songs(sources, playlists);
    let (mut after, placed) = place(before, mount, &chosen);
    let songs = Songs {
        mount,
        placed: &placed,
        tracks: before.tracks.iter().map(|t| (t.id, t)).collect(),
    };
    let written = written_at(playlists);
    let there = already_there(before, playlists);
    let on_the_drive: HashMap<u32, &pdb::Playlist> =
        before.playlists.iter().map(|p| (p.id, p)).collect();
    let mut rows: Vec<PlaylistChange> = playlists
        .iter()
        .zip(&there)
        .enumerate()
        .map(|(i, (p, there))| {
            songs.chosen(
                p,
                there.and_then(|id| on_the_drive.get(&id).copied()),
                written.get(&p.place()) != Some(&i),
            )
        })
        .collect();

    let (stay_or_go, folders_removed) = if opts.mode.removes_playlists() {
        let gone = remove_other_playlists(&mut after, playlists, &there);
        (Change::Removed, gone.iter().filter(|p| p.is_folder).count())
    } else {
        (Change::Kept, 0)
    };
    let mut others: Vec<(Vec<String>, &pdb::Playlist)> = before
        .playlists
        .iter()
        .filter(|p| !p.is_folder && !there.contains(&Some(p.id)))
        .map(|p| (folders_of(before, p), p))
        .collect();
    others.sort_by(|(a, p), (b, q)| (a, p.sort_order).cmp(&(b, q.sort_order)));
    rows.extend(
        others
            .into_iter()
            .map(|(folders, p)| songs.only_on_drive(p, folders, stay_or_go)),
    );

    put_playlists(&mut after, playlists, &there, &placed.ids);
    let deleted: Vec<pdb::Track> = if opts.mode == Mode::ReplaceAll {
        take_unheld_tracks(&mut after)
            .into_iter()
            .filter(|t| !placed.copied.contains(&t.id))
            .collect()
    } else {
        Vec::new()
    };
    let copy: Vec<&Source> = chosen
        .iter()
        .copied()
        .filter(|s| {
            placed
                .ids
                .get(&s.id)
                .is_some_and(|id| placed.copied.contains(id))
        })
        .collect();
    let copy_bytes: u64 = copy.iter().map(|s| s.size).sum();
    let folders = playlist_folders::copies_cost(
        mount,
        &after,
        opts.outputs
            .playlist_folders
            .then_some(opts.folder_file_names),
    );
    let rekordbox_there = RekordboxFormats::on_drive(mount);
    Diff {
        playlists: rows,
        folders_removed,
        copy_songs: copy.len(),
        copy_bytes,
        folder_copy_bytes: folders.added,
        delete: deleted
            .iter()
            .filter_map(|t| songs.describe(t.id))
            .collect(),
        delete_bytes: deleted.iter().map(|t| u64::from(t.file_size)).sum(),
        needed_bytes: copy_bytes + HEADROOM + folders.added.saturating_sub(folders.freed),
        format_removals: FormatRemovals::of(mount, opts.outputs, rekordbox_there),
        backs_up: rekordbox_there.is_some(),
        gemini_unplayable: if opts.outputs.gemini {
            chosen
                .iter()
                .filter(|s| !gemini::is_playable(&content_path(s)))
                .count()
        } else {
            0
        },
    }
}

impl FormatRemovals {
    fn of(mount: &Path, outputs: Outputs, on_the_drive: Option<RekordboxFormats>) -> Self {
        let neither = RekordboxFormats {
            device_library: false,
            one_library: false,
        };
        let has = on_the_drive.unwrap_or(neither);
        let writes = outputs.rekordbox_libraries().unwrap_or(neither);
        Self {
            device_library: has.device_library && !writes.device_library,
            one_library: has.one_library && !writes.one_library,
            playlist_folders: playlist_folders::is_on(mount) && !outputs.playlist_folders,
        }
    }
}

/// Keeps only the playlists this export rewrites (so they keep their ids and place) and the
/// folders it writes into, and drops every other playlist and folder. `there` is from
/// [`already_there`]. Returns the ones that went.
fn remove_other_playlists(
    lib: &mut Library,
    exported: &[SourcePlaylist],
    there: &[Option<u32>],
) -> Vec<pdb::Playlist> {
    let mut stay: HashSet<u32> = there.iter().copied().flatten().collect();
    for p in exported {
        stay.extend(folders_there(lib, &p.folders));
    }
    let (keep, gone) = std::mem::take(&mut lib.playlists)
        .into_iter()
        .partition(|p| stay.contains(&p.id));
    lib.playlists = keep;
    gone
}

/// The exported playlists as the drive's library now has them, for a library without folders:
/// each one's flat name and its songs in order. A name exported twice is given once, with the
/// songs of the last.
fn exported_on_drive<'a>(
    lib: &'a Library,
    exported: &[SourcePlaylist],
) -> Vec<(String, Vec<&'a pdb::Track>)> {
    let tracks: HashMap<u32, &pdb::Track> = lib.tracks.iter().map(|t| (t.id, t)).collect();
    let mut out: Vec<(String, Vec<&pdb::Track>)> = Vec::new();
    for p in exported {
        let Some(on_drive) = playlist_at(lib, p.place()) else {
            continue;
        };
        let held = on_drive
            .track_ids
            .iter()
            .filter_map(|id| tracks.get(id).copied())
            .collect();
        let name = flat_name(&p.folders, &p.name);
        match out.iter_mut().find(|(earlier, _)| *earlier == name) {
            Some((_, songs)) => *songs = held,
            None => out.push((name, held)),
        }
    }
    out
}

/// The tempo the drive's library holds for a song; `None` when it has none.
fn tempo_of(track: &pdb::Track) -> Option<f64> {
    (track.tempo > 0).then(|| f64::from(track.tempo) / 100.0)
}

/// The exported playlists as Serato crates, with their songs as the drive's library now has
/// them, and every song they hold.
fn serato_library(
    lib: &Library,
    exported: &[SourcePlaylist],
) -> (Vec<serato::Crate>, Vec<serato::Song>) {
    let mut seen_songs = HashSet::new();
    let mut songs = Vec::new();
    let crates = exported_on_drive(lib, exported)
        .into_iter()
        .map(|(name, held)| {
            for t in &held {
                if seen_songs.insert(t.id) {
                    songs.push(serato::Song {
                        path: serato::SeratoPath::from_drive_path(&t.path),
                        title: t.title.clone(),
                        artist: t.artist.clone(),
                        album: t.album.clone(),
                        bpm: tempo_of(t),
                    });
                }
            }
            serato::Crate {
                name,
                tracks: held
                    .iter()
                    .map(|t| serato::SeratoPath::from_drive_path(&t.path))
                    .collect(),
            }
        })
        .collect();
    (crates, songs)
}

/// What an export changes on the drive besides the exported playlists, which the libraries
/// written after the drive's own follow.
struct Removals<'a> {
    /// Playlists that are gone from the drive or moved into folders, by the flat names they had.
    playlists: &'a [String],
    /// Paths of the songs this export deleted from the drive or moved on it.
    songs: &'a [String],
}

/// Seconds since 1970, UTC.
fn unix_seconds_now() -> u32 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| u32::try_from(d.as_secs()).unwrap_or(u32::MAX))
}

/// Writes the exported playlists to the drive as Serato crates with their songs in Serato's
/// `database V2`, and takes away the crates of playlists and the songs this export removed.
fn write_serato(
    mount: &Path,
    lib: &Library,
    exported: &[SourcePlaylist],
    removals: &Removals,
    stamp: &str,
    report: &mut Report,
) {
    let deleted: Vec<serato::SeratoPath> = removals
        .songs
        .iter()
        .map(|path| serato::SeratoPath::from_drive_path(path))
        .collect();
    let (crates, songs) = serato_library(lib, exported);
    let update = serato::Update {
        crates: &crates,
        songs: &songs,
        remove_crates: removals.playlists,
        deleted: &deleted,
        now: serato::UnixSeconds(unix_seconds_now()),
    };
    let backup_rel = format!("{BACKUP_DIR}/{stamp}");
    match serato::write(mount, &update, &mount.join(&backup_rel)) {
        Ok(written) => {
            report.serato_crates = Some(written.crates);
            report.serato_crates_removed = written.removed;
            if written.backed_up && report.backup.is_none() {
                report.backup = Some(format!("/{backup_rel}"));
            }
        }
        Err(e) => report.serato_error = Some(e.to_string()),
    }
}

/// The exported playlists as `VirtualDJ` lists, with their songs as the drive's library now has
/// them, and every song they hold. `cues` are the cues set in dubpl8, by drive track id.
fn virtual_dj_library(
    lib: &Library,
    exported: &[SourcePlaylist],
    cues: &HashMap<u32, &[crate::db::Cue]>,
) -> (Vec<virtualdj::List>, Vec<virtualdj::Song>) {
    let mut seen_songs = HashSet::new();
    let mut songs = Vec::new();
    let lists = exported_on_drive(lib, exported)
        .into_iter()
        .map(|(name, held)| {
            for t in &held {
                if seen_songs.insert(t.id) {
                    songs.push(virtualdj::Song {
                        path: virtualdj::VirtualDjPath::from_drive_path(&t.path),
                        size_bytes: u64::from(t.file_size),
                        title: t.title.clone(),
                        artist: t.artist.clone(),
                        album: t.album.clone(),
                        genre: t.genre.clone(),
                        bpm: tempo_of(t).map(virtualdj::BeatsPerMinute),
                        key: t.key.clone(),
                        length: (t.duration_secs > 0)
                            .then(|| virtualdj::Seconds(f64::from(t.duration_secs))),
                        cues: cues
                            .get(&t.id)
                            .map(|cues| virtualdj::cue_points(cues))
                            .unwrap_or_default(),
                    });
                }
            }
            virtualdj::List {
                name,
                tracks: held
                    .iter()
                    .map(|t| virtualdj::VirtualDjPath::from_drive_path(&t.path))
                    .collect(),
            }
        })
        .collect();
    (lists, songs)
}

/// Writes the exported playlists to the drive as `VirtualDJ` lists with their songs in the
/// drive's `database.xml`, and takes away the lists of playlists and the songs this export
/// removed. `cues` are the cues set in dubpl8, by drive track id.
fn write_virtual_dj(
    mount: &Path,
    lib: &Library,
    (exported, cues): (&[SourcePlaylist], &HashMap<u32, &[crate::db::Cue]>),
    removals: &Removals,
    (stamp, computer): (&str, virtualdj::Computer),
    report: &mut Report,
) {
    let deleted: Vec<virtualdj::VirtualDjPath> = removals
        .songs
        .iter()
        .map(|path| virtualdj::VirtualDjPath::from_drive_path(path))
        .collect();
    let (lists, songs) = virtual_dj_library(lib, exported, cues);
    let update = virtualdj::Update {
        lists: &lists,
        songs: &songs,
        remove_lists: removals.playlists,
        deleted: &deleted,
        root: &virtualdj::DriveRoot::for_computer(mount, computer),
        now: virtualdj::UnixSeconds(unix_seconds_now()),
    };
    let backup_rel = format!("{BACKUP_DIR}/{stamp}");
    match virtualdj::write(mount, &update, &mount.join(&backup_rel)) {
        Ok(written) => {
            report.virtual_dj_lists = Some(written.lists);
            report.virtual_dj_lists_removed = written.removed;
            if written.backed_up && report.backup.is_none() {
                report.backup = Some(format!("/{backup_rel}"));
            }
        }
        Err(e) => report.virtual_dj_error = Some(e.to_string()),
    }
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use super::*;

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("manplay-usb-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).expect("temp dir");
        d
    }

    fn source(dir: &Path, id: i64, artist: &str, album: &str, file: &str, bytes: usize) -> Source {
        let path = dir.join(file);
        fs::write(&path, vec![id as u8; bytes]).expect("song");
        Source {
            id,
            path,
            artist: artist.into(),
            album: album.into(),
            title: format!("Song {id}"),
            size: bytes as u64,
            duration_ms: Some(200_400),
            bitrate: Some(320),
            sample_rate: Some(44_100),
            bpm: Some(140.0),
            key: Some("8A".into()),
            audio_fp: None,
            grid_edited: false,
            cues: None,
            name: None,
        }
    }

    /// A streamed song is read from the stream cache but lands on the drive under its own name.
    #[test]
    fn a_song_read_from_a_copy_keeps_its_own_name_on_the_drive() {
        let dir = std::env::temp_dir().join(format!("manplay-usb-name-{}", std::process::id()));
        fs::create_dir_all(&dir).expect("dir");
        let cases = [
            (None, "/Contents/Artist/Album/a1_00ff.mp3"),
            (
                Some("01 Night Drive.mp3"),
                "/Contents/Artist/Album/01 Night Drive.mp3",
            ),
        ];
        for (name, want) in cases {
            let mut s = source(&dir, 1, "Artist", "Album", "a1_00ff.mp3", 4);
            s.name = name.map(str::to_owned);
            assert_eq!(content_path(&s), want, "{name:?}");
        }
        let _ = fs::remove_dir_all(&dir);
    }

    fn test_store() -> Store {
        std::sync::Mutex::new(crate::db::open(Path::new(":memory:")).expect("db"))
    }

    static FILE_NAMES: std::sync::LazyLock<playlist_folders::FileNameTemplate> =
        std::sync::LazyLock::new(playlist_folders::FileNameTemplate::default);

    fn opts(free: u64) -> Options<'static> {
        Options {
            today: "2026-11-15",
            stamp: "2026-11-15-1200",
            free_bytes: free,
            store: None,
            camelot: true,
            mode: Mode::Add,
            outputs: Outputs::default(),
            folder_file_names: &FILE_NAMES,
            virtual_dj_computer: virtualdj::Computer::default(),
        }
    }

    /// What a preview is asked, with the formats an export writes by default.
    fn looking(mode: Mode) -> PreviewOptions<'static> {
        PreviewOptions {
            mode,
            outputs: Outputs::default(),
            folder_file_names: &FILE_NAMES,
        }
    }

    #[test]
    fn names_are_safe_for_fat_drives() {
        assert_eq!(safe_name("AC/DC: Live?", "x"), "AC_DC_ Live_");
        assert_eq!(safe_name("  ...  ", "Unknown"), "Unknown");
        assert_eq!(safe_name("Trailing dot.", "x"), "Trailing dot");
        let long = safe_file_name(&format!("{}.flac", "é".repeat(200)));
        assert!(
            long.len() <= MAX_NAME && long.to_lowercase().ends_with(".flac"),
            "{long}"
        );
    }

    #[test]
    fn dates_are_utc_days() {
        assert_eq!(date(0), "1970-01-01");
        assert_eq!(date(1_763_208_000), "2025-11-15");
        assert_eq!(date(951_782_400), "2000-02-29");
    }

    #[test]
    #[allow(clippy::too_many_lines)] // one drive taken through every export mode in turn
    fn exports_then_reexports_without_copying_again() {
        let lib_dir = dir("lib");
        let usb = dir("usb");
        let sources = vec![
            source(&lib_dir, 1, "Burial", "Untrue", "01 Archangel.mp3", 1000),
            source(&lib_dir, 2, "", "", "loose.wav", 2000),
            source(&lib_dir, 3, "Burial", "Untrue", "02 Near Dark.mp3", 3000),
        ];
        let playlists = vec![
            SourcePlaylist::at_top(Origin::Playlist { id: 1 }, "Warm up", vec![3, 1]),
            SourcePlaylist::at_top(Origin::Playlist { id: 1 }, "Odd", vec![2, 99]),
        ];
        let report = export(&usb, &sources, &playlists, &opts(1 << 40), |_| {}).expect("exports");
        assert_eq!(
            (report.copied, report.already_there, report.playlists),
            (3, 0, 2)
        );
        assert_eq!(report.backup, None);
        assert!(report.one_library, "{:?}", report.one_library_error);
        assert!(
            usb.join("Contents/Burial/Untrue/01 Archangel.mp3")
                .is_file()
        );
        assert!(
            usb.join("Contents/UnknownArtist/UnknownAlbum/loose.wav")
                .is_file()
        );

        let lib = crate::usb::library(&usb).expect("reads back");
        assert_eq!(lib.tracks.len(), 3);
        let warm = lib
            .playlists
            .iter()
            .find(|p| p.name == "Warm up")
            .expect("playlist");
        let titles: Vec<&str> = warm
            .track_ids
            .iter()
            .map(|id| {
                lib.tracks
                    .iter()
                    .find(|t| t.id == *id)
                    .expect("track")
                    .title
                    .as_str()
            })
            .collect();
        assert_eq!(titles, ["Song 3", "Song 1"]);
        let t = &lib.tracks[0];
        assert_eq!(
            (t.tempo, t.key.as_str(), t.duration_secs, t.file_type),
            (14000, "8A", 200, 1)
        );

        // Again, with one playlist changed: nothing is copied and the playlist is replaced.
        let again = vec![SourcePlaylist::at_top(
            Origin::Playlist { id: 1 },
            "Warm up",
            vec![1],
        )];
        let report = export(&usb, &sources, &again, &opts(1 << 40), |_| {}).expect("exports");
        assert_eq!((report.copied, report.already_there), (0, 1));
        assert!(report.backup.is_some());
        let lib = crate::usb::library(&usb).expect("reads back");
        assert_eq!(lib.tracks.len(), 3);
        assert_eq!(lib.playlists.len(), 2);
        let warm = lib
            .playlists
            .iter()
            .find(|p| p.name == "Warm up")
            .expect("playlist");
        assert_eq!(warm.track_ids.len(), 1);
        let one = onelib::read(&usb.join(ONE_LIBRARY_PATH)).expect("OneLibrary");
        assert_eq!(one, lib, "both databases agree");

        // Removing the rest leaves only what this export writes, keeping its playlist's id.
        let only = Options {
            mode: Mode::ReplacePlaylists,
            ..opts(1 << 40)
        };
        let report = export(&usb, &sources, &again, &only, |_| {}).expect("exports");
        assert_eq!((report.playlists, report.playlists_removed), (1, 1));
        let after = crate::usb::library(&usb).expect("reads back");
        assert_eq!(after.tracks.len(), 3, "songs stay");
        assert_eq!(
            after
                .playlists
                .iter()
                .map(|p| (p.id, p.name.as_str()))
                .collect::<Vec<_>>(),
            [(warm.id, "Warm up")]
        );
        let one = onelib::read(&usb.join(ONE_LIBRARY_PATH)).expect("OneLibrary");
        assert_eq!(one, after, "both databases agree");

        // The review sees what replacing everything would do: song 1 stays, two go, and a new
        // playlist with a new song is added.
        let lib_dir2 = dir("lib-extra");
        let mut more = sources.clone();
        more.push(source(&lib_dir2, 4, "Kode9", "Memories", "new.mp3", 4000));
        let last = vec![
            SourcePlaylist::at_top(Origin::Playlist { id: 1 }, "Warm up", vec![1, 4]),
            SourcePlaylist::at_top(Origin::Playlist { id: 1 }, "Fresh", vec![4]),
        ];
        let before = read_libraries(&usb).expect("library").0;
        let diff = preview(&usb, &before, &more, &last, &looking(Mode::ReplaceAll));
        let changes: Vec<_> = diff
            .playlists
            .iter()
            .map(|p| {
                (
                    p.name.as_str(),
                    p.change,
                    p.songs.len(),
                    p.songs
                        .iter()
                        .filter(|s| s.fate == SongFate::Copied)
                        .count(),
                    p.taken_out.len(),
                )
            })
            .collect();
        assert_eq!(
            changes,
            [
                ("Warm up", Change::Updated, 2, 1, 0),
                ("Fresh", Change::Added, 1, 1, 0)
            ]
        );
        assert_eq!((diff.copy_songs, diff.copy_bytes), (1, 4000));
        assert_eq!((diff.delete.len(), diff.delete_bytes), (2, 5000));
        let untouched = crate::usb::library(&usb).expect("reads back");
        assert_eq!(untouched, after, "a preview writes nothing");

        let all = Options {
            mode: Mode::ReplaceAll,
            ..opts(1 << 40)
        };
        let report = export(&usb, &more, &last, &all, |_| {}).expect("exports");
        assert_eq!((report.songs_deleted, report.bytes_freed), (2, 5000));
        let end = crate::usb::library(&usb).expect("reads back");
        assert_eq!(end.tracks.len(), 2, "song 1 and the new one");
        assert!(!usb.join("Contents/Burial/Untrue/02 Near Dark.mp3").exists());
        assert!(
            !usb.join("Contents/UnknownArtist/UnknownAlbum/loose.wav")
                .exists()
        );
        assert!(
            usb.join("Contents/Burial/Untrue/01 Archangel.mp3")
                .is_file()
        );
    }

    #[test]
    fn keeps_rekordbox_tracks_and_replaces_an_unreadable_one_library() {
        let lib_dir = dir("lib2");
        let usb = dir("usb2");
        // A drive rekordbox wrote, with a shortened file name for our song.
        let existing = Library {
            tracks: vec![pdb::Track {
                id: 7,
                title: "Archangel".into(),
                path: "/Contents/Burial/Untrue/Burial - Untrue - 02 Arch.mp3".into(),
                analyze_path: "/PIONEER/USBANLZ/P001/0001/ANLZ0000.DAT".into(),
                tempo: 13900,
                file_size: 1234,
                ..pdb::Track::default()
            }],
            playlists: vec![pdb::Playlist {
                id: 1,
                name: "Theirs".into(),
                track_ids: vec![7],
                ..pdb::Playlist::default()
            }],
            ..Library::default()
        };
        let rb = usb.join("PIONEER/rekordbox");
        fs::create_dir_all(&rb).expect("dir");
        fs::write(rb.join("export.pdb"), pdb::write(&existing, 40)).expect("pdb");
        fs::write(rb.join("exportLibrary.db"), b"one library").expect("db");
        fs::write(rb.join("exportLibrary.db-wal"), b"stale").expect("wal");

        let sources = vec![source(
            &lib_dir,
            1,
            "Burial",
            "Untrue",
            "Archangel.mp3",
            1234,
        )];
        let playlists = vec![SourcePlaylist::at_top(
            Origin::Playlist { id: 1 },
            "Mine",
            vec![1],
        )];
        let report = export(&usb, &sources, &playlists, &opts(1 << 40), |_| {}).expect("exports");
        assert_eq!((report.copied, report.already_there), (0, 1));
        let backup = usb.join(report.backup.expect("backup").trim_start_matches('/'));
        assert_eq!(
            fs::read(backup.join("exportLibrary.db")).expect("kept"),
            b"one library"
        );
        assert!(backup.join("export.pdb").is_file());
        assert!(report.one_library);
        assert!(!rb.join("exportLibrary.db-wal").exists());

        let bytes = fs::read(rb.join("export.pdb")).expect("pdb");
        assert_eq!(pdb::sequence(&bytes), Some(41));
        let lib = pdb::read(&bytes).expect("reads");
        assert_eq!(
            lib.tracks, existing.tracks,
            "rekordbox's track is untouched"
        );
        let mine = lib
            .playlists
            .iter()
            .find(|p| p.name == "Mine")
            .expect("playlist");
        assert_eq!(mine.track_ids, [7]);
        assert!(lib.playlists.iter().any(|p| p.name == "Theirs"));
        let one = onelib::read(&rb.join("exportLibrary.db")).expect("OneLibrary");
        assert_eq!(one, lib, "both databases agree");
    }

    #[test]
    fn keeps_what_only_rekordbox_one_library_has() {
        let lib_dir = dir("lib6");
        let usb = dir("usb6");
        let rb = usb.join("PIONEER/rekordbox");
        fs::create_dir_all(&rb).expect("dir");
        // rekordbox's real export: 41 tracks, 5 playlists in OneLibrary; export.pdb with one.
        let one_path = rb.join("exportLibrary.db");
        fs::write(&one_path, include_bytes!("onelib/testdata/rekordbox7.db")).expect("db");
        let theirs = onelib::read(&one_path).expect("reads");
        let pdb_lib = Library {
            tracks: theirs.tracks.clone(),
            playlists: vec![pdb::Playlist {
                id: 1,
                name: "Analyse".into(),
                track_ids: (34..=41).collect(),
                ..pdb::Playlist::default()
            }],
            artwork: theirs.artwork.clone(),
        };
        fs::write(rb.join("export.pdb"), pdb::write(&pdb_lib, 5)).expect("pdb");

        let sources = vec![source(&lib_dir, 1, "Sully", "Swandiving", "new.mp3", 5555)];
        let playlists = vec![SourcePlaylist::at_top(
            Origin::Playlist { id: 1 },
            "UKG",
            vec![1],
        )];
        let report = export(&usb, &sources, &playlists, &opts(1 << 40), |_| {}).expect("exports");
        assert!(report.one_library, "{:?}", report.one_library_error);
        assert_eq!(report.library_tracks, 42);

        let lib = crate::usb::library(&usb).expect("pdb");
        let one = onelib::read(&one_path).expect("OneLibrary");
        assert_eq!(one, lib, "both databases agree");
        let names: Vec<_> = lib.playlists.iter().map(|p| p.name.as_str()).collect();
        assert_eq!(
            names,
            ["Analyse", "UKG", "Jungle / DnB", "Grime", "Dubstep"]
        );
        let ukg = &lib.playlists[1];
        assert_eq!(
            ukg.track_ids,
            [42],
            "replaced by dubpl8's playlist of the same name"
        );
        assert_eq!(
            &lib.tracks[..41],
            &theirs.tracks[..],
            "rekordbox's tracks are untouched"
        );
    }

    #[test]
    fn uses_the_analysis_the_library_keeps() {
        let lib_dir = dir("lib5");
        let usb = dir("usb5");
        let store = test_store();
        // The "song" is not real audio, so only the kept analysis can give it a grid.
        let mut song = source(&lib_dir, 1, "A", "B", "a.mp3", 100);
        song.audio_fp = Some("ab12".into());
        song.bpm = Some(128.0);
        let kept = anlz::Stored {
            grid_bpm: Some(128.0),
            first_beat: 0.25,
            bar_offset: 0,
            duration: 30.0,
            detail: vec![0x5f; 4500],
        };
        anlz::save(&store.lock().expect("db"), "ab12", &kept).expect("saves");
        let playlists = [SourcePlaylist::at_top(
            Origin::Playlist { id: 1 },
            "P",
            vec![1],
        )];
        let mut o = opts(1 << 40);
        o.store = Some(&store);
        let report = export(&usb, &[song], &playlists, &o, |_| {}).expect("exports");
        assert_eq!((report.analyzed, report.failed.len()), (1, 0));
        let lib = crate::usb::library(&usb).expect("reads");
        let t = &lib.tracks[0];
        let written = fs::read(on_drive(&usb, &t.analyze_path)).expect("dat");
        assert_eq!(written, anlz::files(&t.path, &kept, &[], None).0);
    }

    #[test]
    fn an_edited_grid_reaches_songs_already_on_the_drive() {
        let lib_dir = dir("lib7");
        let usb = dir("usb7");
        let store = test_store();
        let mut song = source(&lib_dir, 1, "A", "B", "a.mp3", 100);
        song.audio_fp = Some("cd34".into());
        let mut kept = anlz::Stored {
            grid_bpm: Some(128.0),
            first_beat: 0.25,
            bar_offset: 0,
            duration: 30.0,
            detail: vec![0x5f; 4500],
        };
        anlz::save(&store.lock().expect("db"), "cd34", &kept).expect("saves");
        let playlists = [SourcePlaylist::at_top(
            Origin::Playlist { id: 1 },
            "P",
            vec![1],
        )];
        let mut o = opts(1 << 40);
        o.store = Some(&store);
        export(&usb, std::slice::from_ref(&song), &playlists, &o, |_| {}).expect("first");

        // Same again: nothing changed, nothing rewritten.
        let again =
            export(&usb, std::slice::from_ref(&song), &playlists, &o, |_| {}).expect("again");
        assert_eq!((again.analyzed, again.regridded), (0, 0));

        kept.set_grid(Some(126.0), 0.3, 1);
        anlz::save(&store.lock().expect("db"), "cd34", &kept).expect("edits");
        let edited = export(&usb, &[song], &playlists, &o, |_| {}).expect("edited");
        assert_eq!(edited.regridded, 1);
        let lib = crate::usb::library(&usb).expect("reads");
        let t = &lib.tracks[0];
        assert_eq!(t.tempo, 12_600);
        let written = fs::read(on_drive(&usb, &t.analyze_path)).expect("dat");
        assert_eq!(written, anlz::files(&t.path, &kept, &[], None).0);
    }

    #[test]
    fn writes_serato_crates_beside_the_rekordbox_library() {
        let lib_dir = dir("serato-lib");
        let usb = dir("serato-usb");
        let sources = vec![
            source(&lib_dir, 1, "Burial", "Untrue", "01 Archangel.mp3", 1000),
            source(&lib_dir, 2, "Burial", "Untrue", "02 Near Dark.mp3", 2000),
        ];
        let warm = SourcePlaylist::at_top(Origin::Playlist { id: 1 }, "Warm up", vec![2, 1]);
        let peak = SourcePlaylist::at_top(Origin::Playlist { id: 1 }, "Peak", vec![1]);
        let with_serato = Options {
            outputs: Outputs {
                serato: true,
                ..Outputs::default()
            },
            ..opts(1 << 40)
        };
        let report =
            export(&usb, &sources, &[warm.clone(), peak], &with_serato, |_| {}).expect("exports");
        assert_eq!(report.serato_crates, Some(2));
        let crate_of = |name: &str| {
            let bytes = fs::read(usb.join(serato::SUBCRATES_DIR).join(name)).expect("crate");
            serato::decode_crate(&bytes).expect("decodes")
        };
        let paths: Vec<String> = crate_of("Warm up.crate")
            .iter()
            .map(|p| p.as_str().to_owned())
            .collect();
        assert_eq!(
            paths,
            [
                "Contents/Burial/Untrue/02 Near Dark.mp3",
                "Contents/Burial/Untrue/01 Archangel.mp3"
            ]
        );
        assert!(
            usb.join(&paths[0]).is_file(),
            "crate paths are from the drive root"
        );
        let database = fs::read(usb.join(serato::DATABASE_PATH)).expect("database V2");
        assert_eq!(serato::database_songs(&database).expect("reads").len(), 2);

        let replace = Options {
            mode: Mode::ReplacePlaylists,
            stamp: "2026-11-15-1300",
            ..with_serato
        };
        let report = export(&usb, &sources, &[warm], &replace, |_| {}).expect("replaces");
        assert_eq!(
            (report.serato_crates, report.serato_crates_removed),
            (Some(1), 1)
        );
        assert!(!usb.join(serato::SUBCRATES_DIR).join("Peak.crate").exists());
        assert!(
            usb.join("PIONEER/manplay-backup/2026-11-15-1300")
                .join(serato::SUBCRATES_DIR)
                .join("Peak.crate")
                .is_file()
        );

        let without = export(&usb, &sources, &[], &opts(1 << 40), |_| {}).expect("rekordbox only");
        assert_eq!(without.serato_crates, None);
    }

    #[test]
    fn writes_a_virtualdj_library_with_the_cues_set_in_manplay() {
        let lib_dir = dir("virtualdj-lib");
        let usb = dir("virtualdj-usb");
        let mut cued = source(&lib_dir, 1, "Burial", "Untrue", "01 Archangel.mp3", 1000);
        cued.cues = Some(vec![crate::db::Cue {
            slot: Some(0),
            start: 12.5,
            name: "Drop".into(),
            color: String::new(),
            main: false,
        }]);
        let sources = vec![
            cued,
            source(&lib_dir, 2, "Burial", "Untrue", "02 Near Dark.mp3", 2000),
        ];
        let warm = SourcePlaylist::at_top(Origin::Playlist { id: 1 }, "Warm up", vec![2, 1]);
        let peak = SourcePlaylist::at_top(Origin::Playlist { id: 1 }, "Peak", vec![1]);
        let with_virtual_dj = Options {
            outputs: Outputs {
                virtual_dj: true,
                ..Outputs::default()
            },
            ..opts(1 << 40)
        };
        let both = [warm.clone(), peak];
        let report = export(&usb, &sources, &both, &with_virtual_dj, |_| {}).expect("exports");
        assert_eq!(
            (report.virtual_dj_lists, report.virtual_dj_error),
            (Some(2), None)
        );
        let list = fs::read_to_string(usb.join(virtualdj::LISTS_DIR).join("Warm up.vdjfolder"))
            .expect("list");
        let in_list = virtualdj::decode_list(&list).expect("decodes");
        assert_eq!(in_list.len(), 2);
        // Linux writes the paths a Mac would find the songs by, which are no files here.
        if !cfg!(target_os = "linux") {
            for path in &in_list {
                assert!(Path::new(path).is_file(), "{path} is the song's full path");
            }
        }
        assert!(in_list[0].ends_with("02 Near Dark.mp3"));
        let database =
            fs::read_to_string(usb.join(virtualdj::DATABASE_PATH)).expect("database.xml");
        assert_eq!(
            virtualdj::database_songs(&database).expect("reads").len(),
            2
        );
        assert!(database.contains("Author=\"Burial\" Title=\"Song 1\" Album=\"Untrue\""));
        assert!(database.contains("Bpm=\"0.428571\" Key=\"8A\""));
        assert!(database.contains("<Infos SongLength=\"200.000000\""));
        assert!(
            database.contains("<Poi Name=\"Drop\" Pos=\"12.500000\" Num=\"1\" Type=\"cue\" />")
        );

        let replace = Options {
            mode: Mode::ReplaceAll,
            stamp: "2026-11-15-1300",
            ..with_virtual_dj
        };
        let only_first = SourcePlaylist::at_top(Origin::Playlist { id: 1 }, "Peak", vec![1]);
        let report = export(&usb, &sources, &[only_first], &replace, |_| {}).expect("replaces");
        assert_eq!(
            (report.virtual_dj_lists, report.virtual_dj_lists_removed),
            (Some(1), 1)
        );
        assert!(
            !usb.join(virtualdj::LISTS_DIR)
                .join("Warm up.vdjfolder")
                .exists()
        );
        assert!(
            usb.join("PIONEER/manplay-backup/2026-11-15-1300")
                .join(virtualdj::LISTS_DIR)
                .join("Warm up.vdjfolder")
                .is_file()
        );
        let database =
            fs::read_to_string(usb.join(virtualdj::DATABASE_PATH)).expect("database.xml");
        let left = virtualdj::database_songs(&database).expect("reads");
        assert_eq!(left.len(), 1, "the deleted song left the database");
        assert!(left[0].ends_with("01 Archangel.mp3"));

        let without = export(&usb, &sources, &[], &opts(1 << 40), |_| {}).expect("rekordbox only");
        assert_eq!(without.virtual_dj_lists, None);
    }

    #[test]
    fn writes_a_gemini_library_only_when_asked() {
        let lib_dir = dir("gemini-lib");
        let usb = dir("gemini-usb");
        let mut cued = source(&lib_dir, 1, "Burial", "Untrue", "01 Archangel.mp3", 1000);
        cued.cues = Some(vec![crate::db::Cue {
            slot: Some(0),
            start: 2.0,
            name: String::new(),
            color: String::new(),
            main: false,
        }]);
        let sources = vec![cued, source(&lib_dir, 2, "", "", "loose.flac", 2000)];
        let playlists = vec![SourcePlaylist::at_top(
            Origin::Playlist { id: 1 },
            "Warm up",
            vec![2, 1],
        )];
        let report = export(&usb, &sources, &playlists, &opts(1 << 40), |_| {}).expect("exports");
        assert_eq!((report.gemini, report.gemini_error), (None, None));
        assert!(!gemini::present(&usb));

        let with_gemini = Options {
            outputs: Outputs {
                gemini: true,
                ..Outputs::default()
            },
            ..opts(1 << 40)
        };
        let report = export(&usb, &sources, &playlists, &with_gemini, |_| {}).expect("exports");
        assert_eq!(report.gemini_error, None);
        let summary = report.gemini.expect("gemini summary");
        assert_eq!(
            (summary.tracks, summary.playlists, summary.unplayable),
            (2, 1, 1)
        );
        assert_eq!(
            fs::read_to_string(usb.join("GEMINI/Playlists/Warm up.m3u")).expect("playlist"),
            "/Contents/UnknownArtist/UnknownAlbum/loose.flac\n\
             /Contents/Burial/Untrue/01 Archangel.mp3\n"
        );
        let conn = rusqlite::Connection::open(usb.join("GEMINI/gemini_bd.sqlite")).expect("open");
        let hot_cue: String = conn
            .query_row(
                "SELECT hcue1 FROM outer_table WHERE absolute_path LIKE '%Archangel.mp3'",
                [],
                |r| r.get(0),
            )
            .expect("row");
        assert_eq!(hot_cue, "0:0:600");
    }

    /// Every library on the drive shows these songs (by title) and this many playlists.
    fn every_library_browses(usb: &Path, songs: &[&str], playlists: usize) {
        use crate::usb_browse::Format;
        for format in [
            Format::DeviceLibrary,
            Format::OneLibrary,
            Format::Serato,
            Format::VirtualDj,
            Format::Gemini,
            Format::PlaylistFolders,
        ] {
            let lib = crate::usb_browse::library(usb, format).expect("browse");
            let mut titles: Vec<&str> = lib.tracks.iter().map(|t| t.title.as_str()).collect();
            titles.sort_unstable();
            assert_eq!(titles, songs, "{format:?}");
            assert_eq!(lib.playlists.len(), playlists, "{format:?}");
        }
    }

    #[test]
    fn playlist_folders_hold_each_song_once_for_every_library() {
        let lib_dir = dir("folders-lib");
        let usb = dir("folders-usb");
        let sources = vec![
            source(&lib_dir, 1, "Burial", "Untrue", "01 Archangel.mp3", 1000),
            source(&lib_dir, 2, "Burial", "Untrue", "02 Near Dark.mp3", 2000),
        ];
        let playlists = vec![
            SourcePlaylist::at_top(Origin::Playlist { id: 1 }, "Warm up", vec![2, 1]),
            SourcePlaylist::at_top(Origin::Playlist { id: 1 }, "Peak", vec![1]),
        ];
        let everything = Options {
            outputs: EVERYTHING,
            ..opts(1 << 40)
        };
        let report = export(&usb, &sources, &playlists, &everything, |_| {}).expect("exports");
        assert_eq!(report.playlist_folders_error, None);
        let folders = report.playlist_folders.expect("folders summary");
        assert_eq!(
            (folders.songs, folders.copies, folders.bytes_copied),
            (3, 1, 1000)
        );
        assert!(usb.join("Playlists/Warm up/01 02 Near Dark.mp3").is_file());
        assert!(usb.join("Playlists/Warm up/02 01 Archangel.mp3").is_file());
        assert!(usb.join("Playlists/Peak/01 01 Archangel.mp3").is_file());
        assert!(!usb.join("Contents").exists(), "each song is stored once");

        // Every library names the files where they now are.
        let lib = crate::usb::library(&usb).expect("reads back");
        let mut paths: Vec<&str> = lib.tracks.iter().map(|t| t.path.as_str()).collect();
        paths.sort_unstable();
        assert_eq!(
            paths,
            [
                "/Playlists/Warm up/01 02 Near Dark.mp3",
                "/Playlists/Warm up/02 01 Archangel.mp3"
            ]
        );
        let crate_bytes =
            fs::read(usb.join(serato::SUBCRATES_DIR).join("Peak.crate")).expect("crate");
        let in_crate: Vec<String> = serato::decode_crate(&crate_bytes)
            .expect("decodes")
            .iter()
            .map(|p| p.as_str().to_owned())
            .collect();
        assert_eq!(in_crate, ["Playlists/Warm up/02 01 Archangel.mp3"]);
        assert_eq!(report.gemini.expect("gemini").tracks, 2);
        let conn = rusqlite::Connection::open(usb.join("GEMINI/gemini_bd.sqlite")).expect("open");
        let rows: i64 = conn
            .query_row("SELECT count(*) FROM outer_table", [], |r| r.get(0))
            .expect("count");
        assert_eq!(rows, 3, "the copy in the second playlist has a row too");
        drop(conn);

        // The drive lists every format it holds.
        let formats = crate::usb::formats(&usb);
        let size = |s: Option<crate::usb::Summary>| s.map(|s| (s.tracks, s.playlists));
        assert_eq!(size(formats.device_library), Some((2, 2)));
        assert_eq!(size(formats.one_library), Some((2, 2)));
        assert_eq!(size(formats.serato), Some((2, 2)));
        assert_eq!(size(formats.virtual_dj), Some((2, 2)));
        assert_eq!(formats.virtual_dj_error, None);
        assert_eq!(
            size(formats.gemini),
            Some((2, 2)),
            "a song's copy is not counted twice"
        );
        assert_eq!(size(formats.playlist_folders), Some((3, 2)));
        assert_eq!((formats.serato_error, formats.gemini_error), (None, None));

        // Each library can be browsed with the same songs and playlists, a copy counting once.
        every_library_browses(&usb, &["Song 1", "Song 2"], 2);

        // Exporting again finds the songs where they are: nothing is copied or added.
        let again = export(&usb, &sources, &playlists, &everything, |_| {}).expect("exports");
        assert_eq!((again.copied, again.already_there), (0, 2));
        assert_eq!(again.library_tracks, 2);
        let folders = again.playlist_folders.expect("folders summary");
        assert_eq!((folders.moved, folders.bytes_copied), (0, 0));

        // Without the folders the songs go back to Contents.
        let back = export(&usb, &sources, &playlists, &opts(1 << 40), |_| {}).expect("exports");
        assert_eq!((back.copied, back.already_there), (0, 2));
        assert_eq!(back.playlist_folders, None);
        assert!(
            usb.join("Contents/Burial/Untrue/01 Archangel.mp3")
                .is_file()
        );
        assert!(!usb.join("Playlists").exists());
    }

    /// A drive with three songs: "Set" of the first two, "Old" of the second and third, and
    /// "Deep" in a folder, holding the third. Returns the library folder, the drive, the songs
    /// (a fourth and a fifth are not on the drive) and what was exported.
    fn drive_with_a_set(name: &str, outputs: Outputs) -> (PathBuf, Vec<Source>) {
        let lib_dir = dir(&format!("{name}-lib"));
        let usb = dir(&format!("{name}-usb"));
        let sources = vec![
            source(&lib_dir, 1, "Burial", "Untrue", "one.mp3", 1000),
            source(&lib_dir, 2, "Burial", "Untrue", "two.mp3", 2000),
            source(&lib_dir, 3, "Burial", "Untrue", "three.mp3", 3000),
            source(&lib_dir, 4, "Kode9", "Memories", "four.flac", 4000),
            source(&lib_dir, 5, "Kode9", "Memories", "five.mp3", 5000),
        ];
        let first = Options {
            stamp: "first",
            outputs,
            ..opts(1 << 40)
        };
        let held = [list("Set", 1, &[1, 2]), list("Old", 2, &[2, 3])];
        export(&usb, &sources, &held, &first, |_| {}).expect("first export");
        let (mut lib, sequence) = read_libraries(&usb).expect("library");
        for (id, parent_id, name, is_folder) in [(10, 0, "Sets", true), (11, 10, "Deep", false)] {
            lib.playlists.push(pdb::Playlist {
                id,
                parent_id,
                name: name.into(),
                is_folder,
                sort_order: id,
                track_ids: if is_folder { vec![] } else { vec![3] },
            });
        }
        let rekordbox = outputs.rekordbox_libraries();
        write_libraries(&usb, &lib, sequence, "first", "2026-11-15", rekordbox)
            .expect("writes")
            .1
            .expect("OneLibrary");
        (usb, sources)
    }

    fn list(name: &str, id: i64, track_ids: &[i64]) -> SourcePlaylist {
        SourcePlaylist::at_top(Origin::Playlist { id }, name, track_ids.to_vec())
    }

    /// The list, the footer and the question all show the preview, so what it says is what the
    /// export then does, in every mode and whichever formats are switched off.
    #[test]
    fn a_preview_says_what_the_export_then_does() {
        let both = Outputs::default();
        let one_only = Outputs {
            rekordbox_formats: RekordboxFormats {
                device_library: false,
                one_library: true,
            },
            ..both
        };
        let folders = Outputs {
            playlist_folders: true,
            ..both
        };
        let none = Outputs {
            rekordbox: false,
            serato: true,
            ..both
        };
        let mut case = 0;
        for mode in [Mode::Add, Mode::ReplacePlaylists, Mode::ReplaceAll] {
            for (was, now) in [
                (both, both),
                (both, one_only),
                (both, none),
                (none, both),
                (both, folders),
                (folders, folders),
                (folders, both),
            ] {
                case += 1;
                let what = format!("case {case}: {mode:?}, {was:?} to {now:?}");
                let (usb, sources) = drive_with_a_set(&format!("agree-{case}"), was);
                // Song 2 leaves "Set", 4 and 5 are new, and 4 is in both playlists.
                let chosen = [list("Set", 1, &[1, 4]), list("Fresh", 3, &[4, 5])];
                let before = read_libraries(&usb).expect("library").0;
                let looked = PreviewOptions {
                    mode,
                    outputs: now,
                    folder_file_names: &FILE_NAMES,
                };
                let diff = preview(&usb, &before, &sources, &chosen, &looked);
                assert_eq!(
                    read_libraries(&usb).expect("library").0,
                    before,
                    "nothing is written, {what}"
                );
                let run = Options {
                    stamp: "second",
                    mode,
                    outputs: now,
                    ..opts(diff.needed_bytes)
                };
                let report = export(&usb, &sources, &chosen, &run, |_| {}).expect("exports");
                assert_eq!(report.copied, diff.copy_songs, "{what}");
                assert_eq!(report.bytes_copied, diff.copy_bytes, "{what}");
                assert_eq!(
                    (report.songs_deleted, report.bytes_freed),
                    (diff.delete.len(), diff.delete_bytes),
                    "{what}"
                );
                let gone = diff
                    .playlists
                    .iter()
                    .filter(|p| p.change == Change::Removed)
                    .count();
                assert_eq!(
                    report.playlists_removed,
                    gone + diff.folders_removed,
                    "{what}"
                );
                assert_eq!(
                    report.playlist_folders.map_or(0, |f| f.bytes_copied),
                    diff.folder_copy_bytes,
                    "{what}"
                );
                assert_eq!(report.backup.is_some(), diff.backs_up, "{what}");
                assert_eq!(
                    diff.format_removals,
                    FormatRemovals {
                        device_library: was.rekordbox && !usb.join(PDB_PATH).exists(),
                        one_library: was.rekordbox && !usb.join(ONE_LIBRARY_PATH).exists(),
                        playlist_folders: was.playlist_folders && !playlist_folders::is_on(&usb),
                    },
                    "{what}"
                );
            }
        }
    }

    const EVERYTHING: Outputs = Outputs {
        rekordbox: true,
        serato: true,
        virtual_dj: true,
        gemini: true,
        playlist_folders: true,
        rekordbox_formats: RekordboxFormats {
            device_library: true,
            one_library: true,
        },
    };

    /// A smart playlist in folders.
    fn smart(id: i64, folders: &[&str], name: &str, songs: &[i64]) -> SourcePlaylist {
        SourcePlaylist {
            origin: Origin::Smart { id },
            folders: folders.iter().map(|f| (*f).to_owned()).collect(),
            name: name.into(),
            track_ids: songs.to_vec(),
        }
    }

    /// The playlists of one of the drive's libraries as a player shows them, `folder/playlist:
    /// songs`: rekordbox's in their order, the others' by name.
    fn shown(usb: &Path, format: crate::usb_browse::Format) -> Vec<String> {
        use crate::usb_browse::Format;
        let lib = crate::usb_browse::library(usb, format).expect("browse");
        let titles: HashMap<u32, &str> = lib
            .tracks
            .iter()
            .map(|t| (t.id, t.title.as_str()))
            .collect();
        let mut out: Vec<String> = flattened(&lib)
            .into_iter()
            .map(|(_, p)| {
                let mut path = folders_of(&lib, p);
                path.push(p.name.clone());
                let songs: Vec<&str> = p
                    .track_ids
                    .iter()
                    .map(|id| titles[id].trim_start_matches("Song "))
                    .collect();
                format!("{}: {}", path.join("/"), songs.join(" "))
            })
            .collect();
        if !matches!(format, Format::DeviceLibrary | Format::OneLibrary) {
            out.sort();
        }
        out
    }

    fn four_songs(name: &str) -> (PathBuf, Vec<Source>) {
        let lib_dir = dir(&format!("{name}-lib"));
        let sources = (1..=4)
            .map(|id| {
                let bytes = 1000 * usize::try_from(id).expect("small");
                source(
                    &lib_dir,
                    id,
                    "Burial",
                    "Untrue",
                    &format!("{id}.mp3"),
                    bytes,
                )
            })
            .collect();
        (dir(&format!("{name}-usb")), sources)
    }

    #[test]
    fn smart_playlists_are_in_their_folders_or_named_with_them() {
        use crate::usb_browse::Format;
        let (usb, sources) = four_songs("nested");
        let chosen = [
            list("Warm up", 1, &[1]),
            smart(1, &["By genre", "House"], "Peak", &[2, 1]),
            smart(2, &["By genre", "House"], "Mellow?", &[3]),
            smart(3, &["By genre"], "House", &[4]),
            smart(4, &[], "Peak", &[4, 1]),
            // Beside the first once there are no folders: numbered where a file is named after it.
            list("By genre › House › Peak", 2, &[4]),
        ];
        let everything = Options {
            outputs: EVERYTHING,
            ..opts(1 << 40)
        };
        let report = export(&usb, &sources, &chosen, &everything, |_| {}).expect("exports");
        assert_eq!(report.one_library_error, None);

        let nested = [
            "Warm up: 1",
            "By genre/House/Peak: 2 1",
            "By genre/House/Mellow?: 3",
            "By genre/House: 4",
            "Peak: 4 1",
            "By genre › House › Peak: 4",
        ];
        // As two chosen ones with one name always were: the later one's songs.
        let one_a_name = [
            "By genre › House › Mellow_: 3",
            "By genre › House › Peak: 4",
            "By genre › House: 4",
            "Peak: 4 1",
            "Warm up: 1",
        ];
        let numbered = [
            "By genre › House › Mellow_: 3",
            "By genre › House › Peak (2): 4",
            "By genre › House › Peak: 2 1",
            "By genre › House: 4",
            "Peak: 4 1",
            "Warm up: 1",
        ];
        for (format, want) in [
            (Format::DeviceLibrary, &nested[..]),
            (Format::OneLibrary, &nested),
            (Format::Serato, &one_a_name),
            (Format::VirtualDj, &one_a_name),
            (Format::Gemini, &numbered),
            (Format::PlaylistFolders, &numbered),
        ] {
            assert_eq!(shown(&usb, format), want, "{format:?}");
        }
    }

    #[test]
    fn a_drive_exported_to_before_takes_the_new_order_of_the_tags() {
        use crate::usb_browse::Format;
        let (usb, sources) = four_songs("reordered");
        let tag = |name: &str, songs: &[i64]| {
            SourcePlaylist::at_top(Origin::Tag { name: name.into() }, name, songs.to_vec())
        };
        let house = |name: &str| smart(1, &["By genre", "House"], name, &[1]);
        let techno = smart(2, &["By genre"], "Techno", &[2]);
        let zouk = smart(3, &["By genre"], "Zouk", &[4]);
        let acid = smart(4, &["By genre"], "Acid", &[3]);
        let (vocal, dub) = (tag("Vocal", &[1]), tag("Dub", &[2]));
        let warm_up = list("Warm up", 1, &[1]);
        let first = [
            vocal.clone(),
            warm_up.clone(),
            dub.clone(),
            house("House"),
            house("Deep"),
            zouk,
            techno.clone(),
        ];
        // The tags were moved since, Acid is new and Zouk is not chosen.
        let again = [
            warm_up,
            dub,
            vocal,
            acid,
            techno,
            house("Deep"),
            house("House"),
        ];
        let rekordbox = |stamp| Options {
            stamp,
            ..opts(1 << 40)
        };
        for (chosen, stamp, want) in [
            (
                &first,
                "first",
                &[
                    "Vocal: 1",
                    "Warm up: 1",
                    "Dub: 2",
                    "By genre/House/House: 1",
                    "By genre/House/Deep: 1",
                    "By genre/Zouk: 4",
                    "By genre/Techno: 2",
                ][..],
            ),
            (
                &again,
                "second",
                &[
                    "Dub: 2",
                    "Warm up: 1",
                    "Vocal: 1",
                    "By genre/Acid: 3",
                    "By genre/Zouk: 4",
                    "By genre/Techno: 2",
                    "By genre/House/Deep: 1",
                    "By genre/House/House: 1",
                ],
            ),
        ] {
            export(&usb, &sources, chosen, &rekordbox(stamp), |_| {}).expect("exports");
            for format in [Format::DeviceLibrary, Format::OneLibrary] {
                assert_eq!(shown(&usb, format), want, "{stamp}, {format:?}");
            }
        }
    }

    /// A drive exported before smart playlists had folders: they are at the top level. The next
    /// export puts each into its folders, once, and touches nothing of the user's own that the way
    /// it is exported does not say goes.
    #[test]
    #[expect(
        clippy::too_many_lines,
        reason = "one story: an old drive, the first export, then a second"
    )]
    fn a_drive_from_before_folders_gets_them_without_doubles() {
        use crate::usb_browse::Format;
        let everything = Options {
            outputs: EVERYTHING,
            stamp: "old",
            ..opts(1 << 40)
        };
        let chosen = [
            list("Warm up", 1, &[1]),
            smart(1, &["By genre", "House"], "Peak", &[1, 2]),
            smart(2, &["By genre", "Techno"], "Techno", &[3, 1]),
            smart(3, &["By genre"], "Loose", &[2]),
        ];
        let written = ["By genre › House › Peak: 1 2", "By genre › Loose: 2"];
        let written: Vec<&str> = written
            .into_iter()
            .chain(["By genre › Techno › Techno: 3 1", "Warm up: 1"])
            .collect();
        let with_users: Vec<&str> = written[..3]
            .iter()
            .copied()
            .chain(["Mine: 4", "Sets › Techno: 4", "Warm up: 1"])
            .collect();
        for (mode, rekordbox, others, users) in [
            (
                Mode::Add,
                vec![
                    "Warm up: 1",
                    "Sets/Techno: 4",
                    "Mine: 4",
                    "By genre/House/Peak: 1 2",
                    "By genre/Techno/Techno: 3 1",
                    "By genre/Loose: 2",
                ],
                with_users,
                Change::Kept,
            ),
            (
                Mode::ReplacePlaylists,
                vec![
                    "Warm up: 1",
                    "By genre/House/Peak: 1 2",
                    "By genre/Techno/Techno: 3 1",
                    "By genre/Loose: 2",
                ],
                written.clone(),
                Change::Removed,
            ),
        ] {
            let (usb, sources) = four_songs(&format!("old-{mode:?}"));
            let old = [
                list("Warm up", 1, &[1]),
                smart(1, &[], "Peak", &[1, 2]),
                smart(2, &[], "Techno", &[3, 2]),
            ];
            // Song 4 is there for the user's own playlists.
            let four = [list("Gone", 9, &[4])];
            export(&usb, &sources, &four, &opts(1 << 40), |_| {}).expect("a first export");
            export(&usb, &sources, &old, &everything, |_| {}).expect("the old export");
            let (mut lib, sequence) = read_libraries(&usb).expect("library");
            let gone = lib.playlists.iter().position(|p| p.name == "Gone");
            let four = lib.playlists.remove(gone.expect("there")).track_ids;
            for (id, parent_id, name, is_folder) in [
                (20, 0, "Sets", true),
                (21, 20, "Techno", false),
                (22, 0, "Mine", false),
            ] {
                lib.playlists.push(pdb::Playlist {
                    id,
                    parent_id,
                    name: name.into(),
                    is_folder,
                    sort_order: id,
                    track_ids: if is_folder { vec![] } else { four.clone() },
                });
            }
            let formats = EVERYTHING.rekordbox_libraries();
            write_libraries(&usb, &lib, sequence, "old", "2026-11-15", formats)
                .expect("writes")
                .1
                .expect("OneLibrary");
            let before = read_libraries(&usb).expect("library").0;
            let id_of = |lib: &Library, place| playlist_at(lib, place).map(|p| p.id);

            let diff = preview(&usb, &before, &sources, &chosen, &looking(mode));
            let rows: Vec<(&str, Change)> = diff
                .playlists
                .iter()
                .map(|p| (p.name.as_str(), p.change))
                .collect();
            assert_eq!(
                rows,
                [
                    ("Warm up", Change::Unchanged),
                    ("Peak", Change::Moved),
                    ("Techno", Change::Updated),
                    ("Loose", Change::Added),
                    ("Mine", users),
                    ("Techno", users),
                ],
                "{mode:?}"
            );
            let next = Options {
                mode,
                stamp: "new",
                ..everything
            };
            // Twice: the second has nothing left to move.
            for run in ["first", "second"] {
                let report = export(&usb, &sources, &chosen, &next, |_| {}).expect("exports");
                assert_eq!(report.copied, 0, "{mode:?}, {run}");
                for format in [Format::DeviceLibrary, Format::OneLibrary] {
                    assert_eq!(
                        shown(&usb, format),
                        rekordbox,
                        "{mode:?}, {format:?}, {run}"
                    );
                }
                for format in [Format::Serato, Format::VirtualDj] {
                    assert_eq!(shown(&usb, format), written, "{mode:?}, {format:?}, {run}");
                }
                for format in [Format::Gemini, Format::PlaylistFolders] {
                    assert_eq!(shown(&usb, format), others, "{mode:?}, {format:?}, {run}");
                }
            }
            let after = read_libraries(&usb).expect("library").0;
            let peak = ["By genre".to_owned(), "House".to_owned()];
            assert_eq!(
                id_of(&after, (&peak, "Peak")),
                id_of(&before, (&[], "Peak")),
                "it is the same playlist, moved"
            );
            assert!(
                usb.join("PIONEER/manplay-backup/new")
                    .join(serato::SUBCRATES_DIR)
                    .join("Peak.crate")
                    .is_file(),
                "the crate that went is kept"
            );
            let again = preview(&usb, &after, &sources, &chosen, &looking(Mode::Add));
            assert!(
                again.playlists[..4]
                    .iter()
                    .all(|p| p.change == Change::Unchanged)
            );
        }
    }

    /// Only an export from before folders is moved: a playlist the user makes later under a
    /// smart playlist's name is theirs, and so is a folder of the same name.
    #[test]
    fn the_users_own_playlists_and_folders_stay_beside_the_exported_ones() {
        let (usb, sources) = four_songs("beside");
        let chosen = [smart(1, &["By genre"], "Peak", &[1, 2])];
        export(&usb, &sources, &chosen, &opts(1 << 40), |_| {}).expect("exports");
        let (mut lib, sequence) = read_libraries(&usb).expect("library");
        let folder = folders_there(&lib, &chosen[0].folders)[0];
        let song = lib.tracks[0].id;
        for (id, parent_id, name) in [(30, 0, "Peak"), (31, folder, "Mine")] {
            lib.playlists.push(pdb::Playlist {
                id,
                parent_id,
                name: name.into(),
                is_folder: false,
                sort_order: id,
                track_ids: vec![song],
            });
        }
        let formats = Outputs::default().rekordbox_libraries();
        write_libraries(&usb, &lib, sequence, "x", "2026-11-15", formats)
            .expect("writes")
            .1
            .expect("OneLibrary");
        export(&usb, &sources, &chosen, &opts(1 << 40), |_| {}).expect("exports");
        assert_eq!(
            shown(&usb, crate::usb_browse::Format::DeviceLibrary),
            ["By genre/Peak: 1 2", "By genre/Mine: 1", "Peak: 1"]
        );
    }

    /// A drive v0.46.0 wrote has the user's own smart playlists inside the "Group by" folder that
    /// showed them, by the names they had there. The next export writes each at its own place, and
    /// the copy in the folder stays or goes as the way it is exported says. A worked-out playlist
    /// takes the one at its own place, and never one of the same name at the top level.
    #[test]
    fn a_drive_from_v0_46_0_gets_the_users_playlists_back_at_their_own_place() {
        let was = [
            smart(1, &["By genre", "House"], "Peak", &[1, 2]),
            smart(2, &["By genre", "Techno"], "Dub", &[3]),
            list("House", 1, &[4]),
        ];
        let key = ComputedKey::try_from("g.house".to_owned()).expect("a key");
        let worked_out = |name: &str, songs: &[i64]| SourcePlaylist {
            origin: Origin::Computed { key: key.clone() },
            ..smart(0, &["By genre"], name, songs)
        };
        let next = [
            smart(1, &[], "House + Peak", &[1, 2]),
            smart(2, &["Friday"], "Dub", &[3]),
            worked_out("House", &[1, 2]),
        ];
        let put_back = ["House + Peak: 1 2", "Friday/Dub: 3", "By genre/House: 1 2"];
        for (mode, others, want) in [
            (
                Mode::Add,
                Change::Kept,
                vec![
                    "By genre/House/Peak: 1 2",
                    "By genre/Techno/Dub: 3",
                    "By genre/House: 1 2",
                    "House: 4",
                    "House + Peak: 1 2",
                    "Friday/Dub: 3",
                ],
            ),
            (
                Mode::ReplacePlaylists,
                Change::Removed,
                vec![put_back[2], put_back[0], put_back[1]],
            ),
        ] {
            let (usb, sources) = four_songs(&format!("v046-{mode:?}"));
            export(&usb, &sources, &was, &opts(1 << 40), |_| {}).expect("as v0.46.0 did");
            let before = read_libraries(&usb).expect("library").0;
            let diff = preview(&usb, &before, &sources, &next, &looking(mode));
            let rows: Vec<(&str, Change)> = diff
                .playlists
                .iter()
                .map(|p| (p.name.as_str(), p.change))
                .collect();
            assert_eq!(
                rows,
                [
                    ("House + Peak", Change::Added),
                    ("Dub", Change::Added),
                    ("House", Change::Added),
                    ("House", others),
                    ("Peak", others),
                    ("Dub", others),
                ],
                "{mode:?}"
            );
            let run = Options {
                mode,
                stamp: "next",
                ..opts(1 << 40)
            };
            export(&usb, &sources, &next, &run, |_| {}).expect("exports");
            assert_eq!(
                shown(&usb, crate::usb_browse::Format::DeviceLibrary),
                want,
                "{mode:?}"
            );
        }
    }

    #[test]
    #[expect(
        clippy::too_many_lines,
        reason = "a table: one drive, and every row of each preview of it"
    )]
    fn a_preview_names_each_playlist_and_what_becomes_of_it() {
        use SongFate::{Added, Copied, Kept};
        let (usb, sources) = drive_with_a_set("rows", Outputs::default());
        let before = read_libraries(&usb).expect("library").0;
        let tag = SourcePlaylist {
            origin: Origin::Tag {
                name: "Mood/Set".into(),
            },
            ..list("Set", 0, &[4, 5])
        };
        let drive = |name: &str, folders: &[&str]| Origin::Drive {
            id: before
                .playlists
                .iter()
                .find(|p| p.name == name)
                .expect("on the drive")
                .id,
            folders: folders.iter().map(|f| (*f).to_owned()).collect(),
        };
        let cases = [
            (
                "a changed, a new and an unchanged one, beside what stays",
                Mode::Add,
                vec![
                    list("Set", 1, &[1, 3, 5]),
                    list("Fresh", 3, &[4]),
                    list("Old", 2, &[2, 3]),
                ],
                vec![
                    (
                        Origin::Playlist { id: 1 },
                        Change::Updated,
                        vec![Kept, Added, Copied],
                        1,
                        9000,
                        5000,
                    ),
                    (
                        Origin::Playlist { id: 3 },
                        Change::Added,
                        vec![Copied],
                        0,
                        4000,
                        4000,
                    ),
                    (
                        Origin::Playlist { id: 2 },
                        Change::Unchanged,
                        vec![Kept, Kept],
                        0,
                        5000,
                        0,
                    ),
                    (
                        drive("Deep", &["Sets"]),
                        Change::Kept,
                        vec![Kept],
                        0,
                        3000,
                        0,
                    ),
                ],
            ),
            (
                "two with one name: the later is written",
                Mode::ReplacePlaylists,
                vec![list("Set", 1, &[1, 2]), tag.clone()],
                vec![
                    (
                        Origin::Playlist { id: 1 },
                        Change::Overwritten,
                        vec![Kept, Kept],
                        0,
                        3000,
                        0,
                    ),
                    (
                        tag.origin.clone(),
                        Change::Updated,
                        vec![Copied, Copied],
                        2,
                        9000,
                        9000,
                    ),
                    (
                        drive("Old", &[]),
                        Change::Removed,
                        vec![Kept, Kept],
                        0,
                        5000,
                        0,
                    ),
                    (
                        drive("Deep", &["Sets"]),
                        Change::Removed,
                        vec![Kept],
                        0,
                        3000,
                        0,
                    ),
                ],
            ),
            (
                "nothing chosen yet: only what the drive has",
                Mode::Add,
                vec![],
                vec![
                    (
                        drive("Set", &[]),
                        Change::Kept,
                        vec![Kept, Kept],
                        0,
                        3000,
                        0,
                    ),
                    (
                        drive("Old", &[]),
                        Change::Kept,
                        vec![Kept, Kept],
                        0,
                        5000,
                        0,
                    ),
                    (
                        drive("Deep", &["Sets"]),
                        Change::Kept,
                        vec![Kept],
                        0,
                        3000,
                        0,
                    ),
                ],
            ),
        ];
        for (what, mode, chosen, want) in cases {
            let diff = preview(&usb, &before, &sources, &chosen, &looking(mode));
            let got: Vec<_> = diff
                .playlists
                .into_iter()
                .map(|p| {
                    (
                        p.origin,
                        p.change,
                        p.songs.iter().map(|s| s.fate).collect::<Vec<_>>(),
                        p.taken_out.len(),
                        p.bytes,
                        p.copy_bytes,
                    )
                })
                .collect();
            assert_eq!(got, want, "{what}");
        }
    }

    #[test]
    fn a_preview_counts_the_chosen_songs_gemini_cannot_load() {
        let (usb, sources) = drive_with_a_set("gemini-limit", Outputs::default());
        let before = read_libraries(&usb).expect("library").0;
        for (gemini, chosen, count) in [
            (true, vec![list("A", 1, &[1, 4]), list("B", 2, &[4])], 1),
            (true, vec![list("A", 1, &[1, 2])], 0),
            (false, vec![list("A", 1, &[4])], 0),
        ] {
            let looked = PreviewOptions {
                outputs: Outputs {
                    gemini,
                    ..Outputs::default()
                },
                ..looking(Mode::Add)
            };
            let diff = preview(&usb, &before, &sources, &chosen, &looked);
            assert_eq!(diff.gemini_unplayable, count, "{gemini}, {chosen:?}");
        }
    }

    #[test]
    fn rekordbox_writes_only_the_libraries_chosen() {
        let lib_dir = dir("rb-formats-lib");
        let usb = dir("rb-formats-usb");
        let sources = vec![source(
            &lib_dir,
            1,
            "Burial",
            "Untrue",
            "01 Archangel.mp3",
            1000,
        )];
        let playlists = vec![SourcePlaylist::at_top(
            Origin::Playlist { id: 1 },
            "Warm up",
            vec![1],
        )];
        let with = |device_library, one_library, stamp| Options {
            stamp,
            outputs: Outputs {
                rekordbox_formats: RekordboxFormats {
                    device_library,
                    one_library,
                },
                ..Outputs::default()
            },
            ..opts(1 << 40)
        };
        // (Device Library, OneLibrary) asked for, then what the drive holds afterwards.
        let cases = [
            ((true, true), (true, true, false)),
            ((false, true), (false, true, true)),
            ((true, false), (true, false, false)),
            ((true, true), (true, true, false)),
        ];
        for (i, ((device, one), (has_pdb, has_one, has_own))) in cases.into_iter().enumerate() {
            let stamp: &'static str = ["s0", "s1", "s2", "s3"][i];
            let report = export(
                &usb,
                &sources,
                &playlists,
                &with(device, one, stamp),
                |_| {},
            )
            .expect("exports");
            let case = format!("device {device}, one {one}");
            assert!(report.rekordbox, "{case}");
            assert_eq!(
                (report.device_library, report.one_library),
                (device, one),
                "{case}"
            );
            assert_eq!(
                (report.copied, report.already_there),
                (usize::from(i == 0), usize::from(i > 0)),
                "{case}"
            );
            assert_eq!(
                (
                    usb.join(PDB_PATH).is_file(),
                    usb.join(ONE_LIBRARY_PATH).is_file(),
                    usb.join(OWN_LIBRARY_PATH).is_file()
                ),
                (has_pdb, has_one, has_own),
                "{case}"
            );
            assert_eq!(
                RekordboxFormats::on_drive(&usb).map(|f| (f.device_library, f.one_library)),
                Some((has_pdb, has_one)),
                "{case}"
            );
            let held = crate::usb::library(&usb).expect("the drive's list");
            assert_eq!((held.tracks.len(), held.playlists.len()), (1, 1), "{case}");
        }
    }

    #[test]
    fn rekordbox_is_one_format_among_the_others() {
        let lib_dir = dir("formats-lib");
        let usb = dir("formats-usb");
        let sources = vec![
            source(&lib_dir, 1, "Burial", "Untrue", "01 Archangel.mp3", 1000),
            source(&lib_dir, 2, "Burial", "Untrue", "02 Near Dark.mp3", 2000),
        ];
        let playlists = vec![SourcePlaylist::at_top(
            Origin::Playlist { id: 1 },
            "Warm up",
            vec![2, 1],
        )];
        let serato_only = Options {
            outputs: Outputs {
                rekordbox: false,
                serato: true,
                virtual_dj: false,
                gemini: false,
                playlist_folders: false,
                rekordbox_formats: RekordboxFormats::default(),
            },
            ..opts(1 << 40)
        };
        let report = export(&usb, &sources, &playlists, &serato_only, |_| {}).expect("exports");
        assert_eq!((report.copied, report.playlists), (2, 1));
        assert!(!report.rekordbox && !report.one_library);
        assert_eq!(report.one_library_error, None);
        assert_eq!(
            report.analyzed, 0,
            "nothing that reads beat grids was asked for"
        );
        assert_eq!(report.serato_crates, Some(1));
        assert!(!usb.join("PIONEER").exists(), "no rekordbox files at all");
        let formats = crate::usb::formats(&usb);
        assert_eq!(
            (formats.device_library, formats.one_library, formats.gemini),
            (None, None, None)
        );
        assert_eq!(
            formats.serato.map(|s| (s.tracks, s.playlists)),
            Some((2, 1))
        );
        assert_eq!(formats.playlist_folders, None);
        assert!(
            usb.join("Contents/Burial/Untrue/01 Archangel.mp3")
                .is_file()
        );

        // The drive still knows its songs and playlists: nothing is copied twice.
        let held = crate::usb::library(&usb).expect("the drive's own list");
        assert_eq!((held.tracks.len(), held.playlists.len()), (2, 1));
        let again = export(&usb, &sources, &playlists, &serato_only, |_| {}).expect("exports");
        assert_eq!((again.copied, again.already_there), (0, 2));

        // Switching rekordbox on writes its libraries from that list, keeping the ids.
        let with_rekordbox = Options {
            outputs: Outputs {
                serato: true,
                ..Outputs::default()
            },
            ..opts(1 << 40)
        };
        let report = export(&usb, &sources, &playlists, &with_rekordbox, |_| {}).expect("exports");
        assert!(report.rekordbox && report.one_library);
        assert_eq!((report.copied, report.already_there), (0, 2));
        assert!(usb.join(PDB_PATH).is_file());
        assert!(!usb.join(OWN_LIBRARY_PATH).exists());
        let now = crate::usb::library(&usb).expect("rekordbox library");
        let ids = |lib: &Library| lib.tracks.iter().map(|t| t.id).collect::<Vec<_>>();
        assert_eq!(ids(&now), ids(&held));

        // Switching it off again removes it, with a copy kept, so no player reads a stale one.
        let off = Options {
            stamp: "2026-11-15-1300",
            ..serato_only
        };
        let report = export(&usb, &sources, &playlists, &off, |_| {}).expect("exports");
        assert_eq!(
            report.backup.as_deref(),
            Some("/PIONEER/manplay-backup/2026-11-15-1300")
        );
        assert!(!has_rekordbox(&usb));
        assert!(
            usb.join("PIONEER/manplay-backup/2026-11-15-1300/export.pdb")
                .is_file()
        );
        assert!(usb.join(OWN_LIBRARY_PATH).is_file());
    }

    #[test]
    fn refuses_when_the_drive_is_too_full() {
        let lib_dir = dir("lib3");
        let usb = dir("usb3");
        let sources = vec![source(&lib_dir, 1, "A", "B", "a.mp3", 10)];
        let playlists = vec![SourcePlaylist::at_top(
            Origin::Playlist { id: 1 },
            "P",
            vec![1],
        )];
        let err = export(&usb, &sources, &playlists, &opts(1000), |_| {}).expect_err("too full");
        assert!(err.contains("Not enough space"), "{err}");
        assert!(!usb.join("Contents").exists());
    }

    #[test]
    fn leaves_an_unreadable_library_alone() {
        let usb = dir("usb4");
        let rb = usb.join("PIONEER/rekordbox");
        fs::create_dir_all(&rb).expect("dir");
        fs::write(rb.join("export.pdb"), b"garbage").expect("pdb");
        let err = export(&usb, &[], &[], &opts(1 << 40), |_| {}).expect_err("refuses");
        assert!(err.contains("left alone"), "{err}");
        assert_eq!(fs::read(rb.join("export.pdb")).expect("pdb"), b"garbage");
    }

    /// Exports one real song into a copy of a real drive:
    /// `MANPLAY_USB_DIR=/tmp/copy MANPLAY_SONG=/path/song.mp3 cargo test -- --ignored real_drive_copy`.
    #[test]
    #[ignore = "needs a copy of a real drive"]
    fn real_drive_copy() {
        let usb = PathBuf::from(std::env::var("MANPLAY_USB_DIR").expect("MANPLAY_USB_DIR"));
        let song = PathBuf::from(std::env::var("MANPLAY_SONG").expect("MANPLAY_SONG"));
        let before = crate::usb::library(&usb).expect("reads");
        let source = Source {
            id: 1,
            size: fs::metadata(&song).expect("song").len(),
            path: song,
            artist: "dubpl8 test".into(),
            album: "Dry run".into(),
            title: "Dry run song".into(),
            duration_ms: Some(180_000),
            bitrate: Some(320),
            sample_rate: Some(44_100),
            bpm: Some(128.0),
            key: Some("8A".into()),
            audio_fp: None,
            grid_edited: false,
            cues: None,
            name: None,
        };
        let playlists = [SourcePlaylist::at_top(
            Origin::Playlist { id: 1 },
            "dubpl8 dry run",
            vec![1],
        )];
        let report = export(&usb, &[source], &playlists, &opts(1 << 40), |_| {}).expect("exports");
        println!("{report:?}");
        let after = crate::usb::library(&usb).expect("reads");
        assert_eq!(&after.tracks[..before.tracks.len()], &before.tracks[..]);
        assert!(after.playlists.iter().any(|p| p.name == "dubpl8 dry run"));
        if report.one_library {
            let one = onelib::read(&usb.join(ONE_LIBRARY_PATH)).expect("OneLibrary");
            assert_eq!(one, after, "both databases agree");
        }
    }
}
