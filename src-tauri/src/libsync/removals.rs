//! Songs removed on purpose, and what this device may do about them without asking.
//!
//! A song the user deletes in the app leaves the Remote Library and every device on its own
//! (`sync/trash.rs` moves the files). That is safe because the file stays in `.manplay/trash/` on
//! the Remote Library and in each device's system Trash, and because [`decide`] holds back every
//! removal that may not be what the user meant: it goes only when the log says that the song was
//! deleted on purpose, nobody changed it since, and no more than [`LIMIT`] are waiting at once.
//! Everything else is a question for a person, or stays as it is.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use super::clock;
use super::files::{self, LoggedRemoval, OnThisDevice, Removal, RemovalName, Trashed, UnixSeconds};
use super::membership::{self, Home};
use super::ops::F_PRESENT;
use super::recent;
use super::skew;
use super::write;
use crate::db;
use crate::error::Error;

/// Removals carried out at once up to this many go through without asking.
pub const LIMIT: usize = super::brake::LIMIT;

type AudioFp = String;
/// The stamp of a removal (`clock.rs`).
type Clock = String;
/// UTC milliseconds since 1970.
type UnixMillis = i64;

/// Why a song's file goes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WhyRemoved {
    /// The user deleted it in the app on this device.
    DeletedHere { at: UnixSeconds },
    /// The shared library says that the user deleted it on the device called `device`.
    DeletedOn { device: String, at: UnixSeconds },
}

/// Why a song's file stays although it is gone somewhere, or nobody has it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "why", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum WhyKept {
    /// The shared library has never heard of it.
    NoLogEntry,
    /// Its file is missing here, and may still come back.
    InGrace,
    /// The shared library says it is gone, but not that anyone deleted it: its file was missing
    /// for a while, or a version that could not tell the two apart said so.
    MissingOnly,
    /// Nothing would keep the file for 30 days: the library is kept in the library folder, or the
    /// Remote Library had no file of the song to move to its trash.
    NoCopyKept,
    /// It was removed before this device had a version that carries removals out, or before it
    /// joined the library.
    AlreadyWaiting,
    /// Someone changed it after it was removed.
    EditedAfter {
        // A question (`Question`) says next to these who removed the song, and when.
        #[serde(rename = "editedBy")]
        by: String,
        #[serde(rename = "editedAt")]
        at: UnixSeconds,
    },
    /// So many songs are to go at once that a person is asked first.
    TooMany { count: usize },
    /// The clock of this device or of another one is wrong, so nobody can tell what came first.
    ClockWrong,
    /// The system Trash did not take the file.
    TrashRefused { said: String },
    /// The Remote Library did not move the file to its trash.
    RemoteRefused { said: String },
    /// The file changed on this device and was not read since. Not a question: the next scan
    /// settles it.
    NotReadYet,
}

/// What becomes of a song's file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Verdict {
    /// The library has the song.
    Belongs,
    Goes(WhyRemoved),
    Stays(WhyKept),
}

/// What the shared library's log says of a song.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LogSays {
    Nothing,
    Present,
    Removed(Said),
}

/// A removal in the log, and what is known about it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Said {
    pub who: WhyRemoved,
    /// Deleted in the app, not only missing.
    pub on_purpose: bool,
    /// Who changed the song after that, and when.
    pub edited: Option<(String, UnixSeconds)>,
    /// From before this device carried removals out ([`Ledger::since`]).
    pub earlier: bool,
    pub answer: Answer,
}

/// What a person on this device said about a removal.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Answer {
    #[default]
    NotAsked,
    /// It was one of too many at once, and nobody has said anything yet.
    Awaited,
    /// It may go.
    Allowed,
}

/// Who would not take a file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Refuser {
    /// The system Trash of this device.
    Trash,
    RemoteLibrary,
}

/// A file that was not taken, and what was said.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Refused {
    pub by: Refuser,
    pub said: String,
}

/// How the song stands on this device.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Here {
    /// Its file is gone and the log has not heard of it.
    pub missing: bool,
    /// The file is not the one the library last read.
    pub unread: bool,
    /// Its file is here, and the Remote Library had none.
    pub last_copy: bool,
    /// Who last refused to take the file, until it is tried again.
    pub refused: Option<Refused>,
}

/// What holds for every song looked at together.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Moment {
    /// The library is kept on a destination, which keeps removed files for 30 days.
    pub remote_library: bool,
    pub clock_wrong: bool,
    /// How many songs would go without anyone having been asked.
    pub unasked: usize,
}

/// What becomes of a song's file, from everything known about it. The first reason to keep it
/// wins; a person's word ([`Answer::Allowed`]) settles every doubt but a change made after the removal, a
/// Trash that refuses and a file nobody has read.
pub fn decide(log: &LogSays, here: &Here, moment: Moment) -> Verdict {
    use Verdict::{Belongs, Goes, Stays};
    let said = match log {
        LogSays::Nothing => return Stays(WhyKept::NoLogEntry),
        LogSays::Present if here.missing => return Stays(WhyKept::InGrace),
        LogSays::Present => return Belongs,
        LogSays::Removed(said) => said,
    };
    if let Some((by, at)) = said.edited.clone() {
        return Stays(WhyKept::EditedAfter { by, at });
    }
    if let Some(Refused { by, said }) = here.refused.clone() {
        return Stays(match by {
            Refuser::Trash => WhyKept::TrashRefused { said },
            Refuser::RemoteLibrary => WhyKept::RemoteRefused { said },
        });
    }
    if here.unread {
        return Stays(WhyKept::NotReadYet);
    }
    if said.answer == Answer::Allowed {
        return Goes(said.who.clone());
    }
    let doubts = [
        (moment.clock_wrong, WhyKept::ClockWrong),
        (said.earlier, WhyKept::AlreadyWaiting),
        (!said.on_purpose, WhyKept::MissingOnly),
        (
            !moment.remote_library || here.last_copy,
            WhyKept::NoCopyKept,
        ),
        (
            said.answer == Answer::Awaited || moment.unasked > LIMIT,
            WhyKept::TooMany {
                count: moment.unasked,
            },
        ),
    ];
    doubts
        .into_iter()
        .find_map(|(doubt, why)| doubt.then_some(Stays(why)))
        .unwrap_or_else(|| Goes(said.who.clone()))
}

// ---- what this device remembers ------------------------------------------------------------------

const SETTING_LEDGER: &str = "libsync_removals";

/// How long a file rests after it was first refused; twice as long each time after.
const AGAIN_SECS: i64 = 60 * 60;
const AGAIN_AT_MOST_SECS: i64 = 24 * 60 * 60;
/// How often the Remote Library's trash is looked through for files that are old enough to go.
const PRUNE_EVERY_SECS: i64 = 24 * 60 * 60;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Refusal {
    #[serde(flatten)]
    refused: Refused,
    tries: u32,
    again_at: UnixSeconds,
}

/// What this device remembers about removals from one launch to the next. It belongs to one shared
/// library: in another, or when it cannot be read, it starts again and holds every removal there
/// is for a person.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Ledger {
    library: String,
    /// Removals older than this were already waiting when this device began to carry them out.
    since: UnixMillis,
    /// The removals a person let through, by song. A later removal of the song is another one.
    #[serde(default)]
    allowed: BTreeMap<AudioFp, Clock>,
    /// The removals that were too many at once. They wait for an answer even when some of them are
    /// taken back and the rest would pass.
    #[serde(default)]
    held: BTreeMap<AudioFp, Clock>,
    #[serde(default)]
    refused: BTreeMap<AudioFp, Refusal>,
    /// Songs whose files are on their way to the Trash, in case the app stops before the library
    /// is told.
    #[serde(default)]
    leaving: BTreeSet<AudioFp>,
    /// Songs whose files are on their way back from the Remote Library's trash.
    #[serde(default)]
    returning: BTreeSet<AudioFp>,
    /// When this device last looked for old files in the Remote Library's trash.
    #[serde(default)]
    pruned_at: UnixSeconds,
}

impl Ledger {
    fn refuse(&mut self, audio_fp: &str, refused: Refused, now: UnixSeconds) {
        let tries = self.refused.get(audio_fp).map_or(0, |r| r.tries);
        let wait = AGAIN_SECS
            .saturating_mul(1_i64 << tries.min(10))
            .min(AGAIN_AT_MOST_SECS);
        self.refused.insert(
            audio_fp.to_owned(),
            Refusal {
                refused,
                tries: tries + 1,
                again_at: now + wait,
            },
        );
    }

    fn read(conn: &Connection, now: UnixMillis) -> Result<Self, Error> {
        let library = membership::library_id(conn)?.unwrap_or_default();
        let stored: Option<Self> = db::get_setting(conn, SETTING_LEDGER)?
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .filter(|ledger: &Self| ledger.library == library);
        if let Some(mut ledger) = stored {
            // Written by a clock since put back: every removal would look older than it.
            if ledger.since > now + skew::TOLERANCE_MS {
                ledger.since = now;
                ledger.write(conn)?;
            }
            return Ok(ledger);
        }
        let ledger = Self {
            library,
            since: now,
            ..Self::default()
        };
        ledger.write(conn)?;
        Ok(ledger)
    }

    fn answer_to(&self, removal: &LoggedRemoval) -> Answer {
        let one_of = |removals: &BTreeMap<AudioFp, Clock>| {
            removals.get(&removal.audio_fp) == Some(&removal.clock)
        };
        if one_of(&self.allowed) {
            Answer::Allowed
        } else if one_of(&self.held) {
            Answer::Awaited
        } else {
            Answer::NotAsked
        }
    }

    fn write(&self, conn: &Connection) -> Result<(), Error> {
        let raw = serde_json::to_string(self).map_err(|e| Error::Msg(e.to_string()))?;
        db::set_setting(conn, SETTING_LEDGER, Some(&raw))
    }

    fn change(
        conn: &Connection,
        now: UnixMillis,
        change: impl FnOnce(&mut Self),
    ) -> Result<(), Error> {
        let before = Self::read(conn, now)?;
        let mut after = before.clone();
        change(&mut after);
        if after == before {
            return Ok(());
        }
        after.write(conn)
    }
}

/// Has every removal made until now wait for a person: this device just joined the library.
pub fn begin_again(conn: &Connection) -> Result<(), Error> {
    db::set_setting(conn, SETTING_LEDGER, None)?;
    begin(conn)
}

/// Remembers from when on this device carries removals out, unless it does already. Call it before
/// anything can be removed.
pub fn begin(conn: &Connection) -> Result<(), Error> {
    if write::active(conn)? {
        Ledger::read(conn, clock::now_ms())?;
    }
    Ok(())
}

/// Remembers that the files of these songs are about to go to the Trash.
pub fn leaving(conn: &Connection, audio_fps: &[AudioFp]) -> Result<(), Error> {
    Ledger::change(conn, clock::now_ms(), |ledger| {
        ledger.leaving.extend(audio_fps.iter().cloned());
    })
}

/// The songs whose files were on their way to the Trash when the app stopped.
pub fn cut_short(conn: &Connection) -> Result<Vec<AudioFp>, Error> {
    let ledger = Ledger::read(conn, clock::now_ms())?;
    Ok(ledger.leaving.into_iter().collect())
}

/// Remembers what the Trash did with the files of the songs that were [`leaving`]: `refused` are
/// the songs it did not take, with what it said.
pub fn left(conn: &Connection, refused: &[(AudioFp, String)]) -> Result<(), Error> {
    let now = clock::now_ms();
    Ledger::change(conn, now, |ledger| {
        for fp in std::mem::take(&mut ledger.leaving) {
            match refused.iter().find(|(of, _)| *of == fp) {
                Some((_, said)) => {
                    let by = Refuser::Trash;
                    let said = said.clone();
                    ledger.refuse(&fp, Refused { by, said }, now / 1000);
                }
                None => {
                    ledger.refused.remove(&fp);
                }
            }
        }
    })
}

/// Remembers that the Remote Library did not move a song's file to its trash.
pub fn remote_refused(conn: &Connection, audio_fp: &str, said: &str) -> Result<(), Error> {
    let now = clock::now_ms();
    Ledger::change(conn, now, |ledger| {
        let by = Refuser::RemoteLibrary;
        let said = said.to_owned();
        ledger.refuse(audio_fp, Refused { by, said }, now / 1000);
    })
}

/// Whether the Remote Library's trash is to be looked through for old files now. Never while this
/// device's clock may be wrong.
pub fn prune_due(conn: &Connection) -> Result<bool, Error> {
    let now = clock::now_ms();
    let last = Ledger::read(conn, now)?.pruned_at;
    let since = now / 1000 - last;
    Ok(!(0..PRUNE_EVERY_SECS).contains(&since) && skew::old_things_may_go(conn, now)?)
}

pub fn pruned(conn: &Connection) -> Result<(), Error> {
    let now = clock::now_ms();
    Ledger::change(conn, now, |ledger| ledger.pruned_at = now / 1000)
}

/// Remembers that the file of a song is about to come back from the Remote Library's trash.
pub fn returning(conn: &Connection, audio_fp: &str) -> Result<(), Error> {
    Ledger::change(conn, clock::now_ms(), |ledger| {
        ledger.returning.insert(audio_fp.to_owned());
    })
}

/// The songs whose files were on their way back when the app stopped.
pub fn half_returned(conn: &Connection) -> Result<Vec<AudioFp>, Error> {
    let ledger = Ledger::read(conn, clock::now_ms())?;
    Ok(ledger.returning.into_iter().collect())
}

pub fn returned(conn: &Connection, audio_fp: &str) -> Result<(), Error> {
    Ledger::change(conn, clock::now_ms(), |ledger| {
        ledger.returning.remove(audio_fp);
    })
}

// ---- the removals --------------------------------------------------------------------------------

/// A copy of a removed song this device still has.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Copy {
    pub track_id: i64,
    pub path: PathBuf,
}

/// A removal that is not carried out everywhere this device can see.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Open {
    pub song: Removal,
    pub logged: LoggedRemoval,
    /// The files of the song here.
    pub copies: Vec<Copy>,
    /// Nobody has said yet what became of the file on the Remote Library.
    pub on_remote: bool,
    pub verdict: Verdict,
}

impl Open {
    /// Why a person is asked about it; `None` when it goes on its own or only needs a scan.
    pub fn question(&self) -> Option<&WhyKept> {
        match &self.verdict {
            Verdict::Belongs | Verdict::Goes(_) | Verdict::Stays(WhyKept::NotReadYet) => None,
            Verdict::Stays(why) => Some(why),
        }
    }

    pub fn goes(&self) -> bool {
        matches!(self.verdict, Verdict::Goes(_))
    }
}

/// Every removal there is still something to do about, with what becomes of it. A song this device
/// has nothing of is in it while its file may be on the Remote Library, unless it waits for a
/// person anyway: then the review of the Remote Library's files asks.
pub fn open(conn: &Connection, root: &Path) -> Result<Vec<Open>, Error> {
    if !write::active(conn)? {
        return Ok(Vec::new());
    }
    let now = clock::now_ms();
    let ledger = Ledger::read(conn, now)?;
    let remote_library = matches!(membership::home(conn)?, Some(Home::Target(_)));
    let me = write::device_id(conn)?;
    let mut found: Vec<(Open, LogSays, Here)> = Vec::new();
    for logged in files::logged_removals(conn)? {
        let on_remote = remote_library && logged.trashed.is_none();
        let song = files::removal_here(conn, root, &me, &logged.audio_fp, &logged.clock)?;
        // Being put back by this device.
        if (song.is_none() && !on_remote) || ledger.returning.contains(&logged.audio_fp) {
            continue;
        }
        let (says, standing, copies) = facts(conn, root, &ledger, &logged, song.as_ref(), now)?;
        let nothing_here = match song.as_ref().map(|song| song.on_this_device) {
            Some(OnThisDevice::File) => copies.is_empty(),
            Some(OnThisDevice::Streamed) => false,
            Some(OnThisDevice::Nothing) | None => true,
        };
        if nothing_here && !on_remote {
            continue;
        }
        let song = match song {
            Some(song) => song,
            None => files::removal_shown(conn, root, &logged)?,
        };
        let open = Open {
            song,
            logged,
            copies,
            on_remote,
            verdict: Verdict::Belongs,
        };
        found.push((open, says, standing));
    }
    let mut moment = Moment {
        remote_library,
        clock_wrong: clock_in_doubt(conn)?,
        unasked: 0,
    };
    let unasked: Vec<&Open> = found
        .iter()
        .filter(|(_, says, standing)| goes_unasked(says, standing, moment))
        .map(|(open, _, _)| open)
        .collect();
    moment.unasked = unasked.len();
    if moment.unasked > LIMIT {
        Ledger::change(conn, now, |ledger| {
            let removals = unasked.iter().map(|open| &open.logged);
            ledger
                .held
                .extend(removals.map(|logged| (logged.audio_fp.clone(), logged.clock.clone())));
        })?;
    }
    Ok(found
        .into_iter()
        .filter_map(|(mut open, says, standing)| {
            open.verdict = decide(&says, &standing, moment);
            let unknown = matches!(
                open.verdict,
                Verdict::Stays(WhyKept::AlreadyWaiting | WhyKept::MissingOnly)
            );
            let nothing_here =
                open.copies.is_empty() && open.song.on_this_device != OnThisDevice::Streamed;
            (!(unknown && nothing_here)).then_some(open)
        })
        .collect())
}

/// Whether nothing but the number of removals at once could keep this song, and nobody was asked.
fn goes_unasked(says: &LogSays, here: &Here, moment: Moment) -> bool {
    let LogSays::Removed(said) = says else {
        return false;
    };
    let alone = LogSays::Removed(Said {
        answer: Answer::NotAsked,
        ..said.clone()
    });
    said.answer != Answer::Allowed && matches!(decide(&alone, here, moment), Verdict::Goes(_))
}

/// Whether this device's clock is wrong, or another's is and its edits are held back: one of them
/// may be to a song that is to go.
fn clock_in_doubt(conn: &Connection) -> Result<bool, Error> {
    Ok(skew::clock_wrong(conn)? || !skew::skewed_devices(conn)?.is_empty())
}

/// What becomes of one song as things stand now: the last look before a file of it is touched, as
/// the list it is on may be some minutes old. `unasked` is how many songs go with it.
pub fn verdict_now(conn: &Connection, root: &Path, audio_fp: &str) -> Result<Verdict, Error> {
    let now = clock::now_ms();
    let moment = Moment {
        remote_library: matches!(membership::home(conn)?, Some(Home::Target(_))),
        clock_wrong: clock_in_doubt(conn)?,
        unasked: 1,
    };
    let Some(logged) = files::logged_removal(conn, audio_fp)? else {
        let known = super::state::get(conn, files::E_FILE, audio_fp, F_PRESENT)?.is_some();
        let says = if known {
            LogSays::Present
        } else {
            LogSays::Nothing
        };
        let here = Here {
            missing: files::copies_here(conn, &[audio_fp.to_owned()])?.is_empty(),
            ..Here::default()
        };
        return Ok(decide(&says, &here, moment));
    };
    let ledger = Ledger::read(conn, now)?;
    let me = write::device_id(conn)?;
    let song = files::removal_here(conn, root, &me, audio_fp, &logged.clock)?;
    let (says, here, _) = facts(conn, root, &ledger, &logged, song.as_ref(), now)?;
    Ok(decide(&says, &here, moment))
}

/// What [`decide`] goes by for one removed song, and the files of it here.
fn facts(
    conn: &Connection,
    root: &Path,
    ledger: &Ledger,
    logged: &LoggedRemoval,
    song: Option<&Removal>,
    now: UnixMillis,
) -> Result<(LogSays, Here, Vec<Copy>), Error> {
    let removed_at = clock::parse(&logged.clock).map_or(0, |(ms, _)| ms);
    let me = write::device_id(conn)?;
    let who_at = |clock: &str| {
        let device = clock::device_of(clock).unwrap_or_default();
        let at = clock::parse(clock).map_or(0, |(ms, _)| ms / 1000);
        (recent::name_of(conn, &me, device), at)
    };
    let (device, at) = who_at(&logged.clock);
    let who = if clock::device_of(&logged.clock) == Some(me.as_str()) {
        WhyRemoved::DeletedHere { at }
    } else {
        WhyRemoved::DeletedOn { device, at }
    };
    let mut edited =
        files::edited_after(conn, &logged.audio_fp, &logged.clock)?.map(|clock| who_at(&clock));
    let mut standing = Here {
        refused: ledger
            .refused
            .get(&logged.audio_fp)
            .filter(|refusal| now / 1000 < refusal.again_at)
            .map(|refusal| refusal.refused.clone()),
        ..Here::default()
    };
    let mut copies = Vec::new();
    if song.is_some_and(|song| song.on_this_device == OnThisDevice::File) {
        for copy in copies_of(conn, root, &logged.audio_fp)? {
            standing.unread |= copy.unread;
            // Put into the library again after the removal, by someone who wants it.
            if copy.added_at.saturating_mul(1000) > removed_at && edited.is_none() {
                edited = Some((recent::THIS_DEVICE.to_owned(), copy.added_at));
            }
            copies.push(copy.copy);
        }
    }
    standing.last_copy = !copies.is_empty() && logged.trashed == Some(Trashed::NothingThere);
    let said = Said {
        who,
        on_purpose: logged.on_purpose,
        edited,
        earlier: removed_at < ledger.since,
        answer: ledger.answer_to(logged),
    };
    Ok((LogSays::Removed(said), standing, copies))
}

struct CopyHere {
    copy: Copy,
    added_at: UnixSeconds,
    unread: bool,
}

/// The files of a song below the library folder that are on disk now.
fn copies_of(conn: &Connection, root: &Path, audio_fp: &str) -> Result<Vec<CopyHere>, Error> {
    let mut stmt = conn.prepare_cached(
        "SELECT t.id, t.path, t.added_at, t.size, t.mtime_ms,
                EXISTS (SELECT 1 FROM tags_read r
                        WHERE r.track_id = t.id AND r.size = t.size AND r.mtime_ms IS t.mtime_ms)
         FROM tracks t
         WHERE t.audio_fp = ?1 AND t.missing_since IS NULL AND t.file_state = 'here'",
    )?;
    let rows = stmt.query_map(params![audio_fp], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            PathBuf::from(r.get::<_, String>(1)?),
            r.get::<_, Option<UnixSeconds>>(2)?,
            r.get::<_, i64>(3)?,
            r.get::<_, Option<UnixMillis>>(4)?,
            r.get::<_, bool>(5)?,
        ))
    })?;
    let mut out = Vec::new();
    for row in rows {
        let (track_id, path, added_at, size, mtime_ms, tags_read) = row?;
        if !path.starts_with(root) {
            continue;
        }
        let Ok(meta) = std::fs::metadata(&path) else {
            continue;
        };
        let as_read = u64::try_from(size).is_ok_and(|size| size == meta.len())
            && crate::scan::modified_ms(&meta) == mtime_ms;
        out.push(CopyHere {
            copy: Copy { track_id, path },
            added_at: added_at.unwrap_or(0),
            unread: !(as_read && tags_read),
        });
    }
    Ok(out)
}

/// A removal that waits for a person, and why.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Question {
    #[serde(flatten)]
    pub song: Removal,
    #[serde(flatten)]
    pub why: WhyKept,
}

/// The removals waiting for a person, by path.
pub fn questions(conn: &Connection, root: &Path) -> Result<Vec<Question>, Error> {
    let mut out: Vec<Question> = open(conn, root)?
        .into_iter()
        .filter_map(|open| {
            let why = open.question()?.clone();
            Some(Question {
                song: open.song,
                why,
            })
        })
        .collect();
    out.sort_by(|a, b| a.song.path.cmp(&b.song.path));
    Ok(out)
}

/// The songs whose removal is under way or asked about here, so nothing else has to ask.
pub fn spoken_for(conn: &Connection, root: &Path) -> Result<BTreeSet<AudioFp>, Error> {
    Ok(open(conn, root)?
        .into_iter()
        .map(|open| open.logged.audio_fp)
        .collect())
}

/// A person said these removals may go. One of a song that was changed since is made again, as of
/// now, so it holds for that change on every device. Returns how many there were.
pub fn allow(conn: &Connection, root: &Path, audio_fps: &[AudioFp]) -> Result<usize, Error> {
    let tx = conn.unchecked_transaction()?;
    let asked: Vec<Open> = open(&tx, root)?
        .into_iter()
        .filter(|open| open.question().is_some() && audio_fps.contains(&open.logged.audio_fp))
        .collect();
    let changed_since: Vec<AudioFp> = asked
        .iter()
        .filter(|open| matches!(open.question(), Some(WhyKept::EditedAfter { .. })))
        .map(|open| open.logged.audio_fp.clone())
        .collect();
    files::remove_again(&tx, &changed_since)?;
    let mut allowed: BTreeMap<AudioFp, Clock> = BTreeMap::new();
    let wanted: BTreeSet<&AudioFp> = asked.iter().map(|open| &open.logged.audio_fp).collect();
    for logged in files::logged_removals(&tx)? {
        if wanted.contains(&logged.audio_fp) {
            allowed.insert(logged.audio_fp, logged.clock);
        }
    }
    let count = allowed.len();
    Ledger::change(&tx, clock::now_ms(), |ledger| {
        for fp in allowed.keys() {
            ledger.refused.remove(fp);
            ledger.held.remove(fp);
        }
        ledger.allowed.extend(allowed);
    })?;
    tx.commit()?;
    Ok(count)
}

/// Forgets what was said about removals that are over.
pub fn tidy(conn: &Connection) -> Result<(), Error> {
    let standing: BTreeMap<AudioFp, Clock> = files::logged_removals(conn)?
        .into_iter()
        .map(|logged| (logged.audio_fp, logged.clock))
        .collect();
    Ledger::change(conn, clock::now_ms(), |ledger| {
        for of_removals in [&mut ledger.allowed, &mut ledger.held] {
            of_removals.retain(|fp, clock| standing.get(fp) == Some(clock));
        }
        ledger.refused.retain(|fp, _| standing.contains_key(fp));
    })
}

// ---- recently removed ----------------------------------------------------------------------------

/// How many whole days a file stays in the Remote Library's trash.
pub const KEPT_DAYS: i64 = 30;
/// How long a removed song is listed.
const LISTED_MS: i64 = super::snapshot::TOMBSTONE_MS;
const DAY_SECS: i64 = 24 * 60 * 60;

/// A song that was removed for everyone and can be restored, or could be.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemovedSong {
    #[serde(flatten)]
    pub song: Removal,
    /// Songs deleted together have the same.
    pub deletion: RemovalName,
    /// Until when the Remote Library keeps the file; `None` when it has none any more.
    pub kept_until: Option<UnixSeconds>,
}

/// From when on a file moved to the trash on `day` may go for good (Unix seconds, UTC): it has
/// been there for at least [`KEPT_DAYS`] days then, whatever the time it was moved.
pub fn kept_until(day: jiff::civil::Date) -> Option<UnixSeconds> {
    let midnight = day.to_zoned(jiff::tz::TimeZone::UTC).ok()?;
    Some(midnight.timestamp().as_second() + (KEPT_DAYS + 1) * DAY_SECS)
}

/// The songs removed for everyone in the last 90 days, newest first. A song whose removal waits
/// for a person is not one.
pub fn recently_removed(conn: &Connection, root: &Path) -> Result<Vec<RemovedSong>, Error> {
    if !matches!(membership::home(conn)?, Some(Home::Target(_))) {
        return Ok(Vec::new());
    }
    let now = clock::now_ms();
    let since = clock::before_ms(now - LISTED_MS);
    let asked: BTreeSet<AudioFp> = questions(conn, root)?
        .into_iter()
        .map(|question| question.song.audio_fp)
        .collect();
    let mut out = Vec::new();
    for logged in files::logged_removals(conn)? {
        let moved_on = match &logged.trashed {
            Some(Trashed::At(place)) => {
                clock::before_ms(kept_until(place.day).map_or(0, |until| until * 1000))
            }
            Some(Trashed::NothingThere) | None => logged.clock.clone(),
        };
        let listed = moved_on >= since && (logged.on_purpose || logged.trashed.is_some());
        if !listed || asked.contains(&logged.audio_fp) {
            continue;
        }
        let song = files::removal_shown(conn, root, &logged)?;
        let until = match &logged.trashed {
            Some(Trashed::At(place)) => kept_until(place.day),
            Some(Trashed::NothingThere) => None,
            // Still at its place: the next sync moves it, and it is kept from then on.
            None => Some(song.at + KEPT_DAYS * DAY_SECS),
        };
        out.push(RemovedSong {
            deletion: RemovalName::of(&logged.clock),
            kept_until: until.filter(|until| *until > now / 1000),
            song,
        });
    }
    out.reverse();
    Ok(out)
}

/// The title of a song to name it in a message, or the name of its file.
pub fn title(conn: &Connection, audio_fp: &str) -> Result<String, Error> {
    let row: Option<String> = conn
        .query_row(
            "SELECT title FROM tracks WHERE audio_fp = ?1 AND title <> '' LIMIT 1",
            params![audio_fp],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(title) = row {
        return Ok(title);
    }
    let tag = super::state::get_str(conn, super::song_tags::E_SONG_TAGS, audio_fp, "title")?;
    Ok(tag.unwrap_or_else(|| audio_fp.to_owned()))
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests;
