//! Files a Backup run replaces or removes are set aside, not deleted: moved to
//! `.manplay/replaced/<UTC date>/<old path>` and kept there for [`KEEP_SECS`]. Should the same
//! path be set aside twice in a day, the second goes to `<UTC date>T<HHMMSS>Z` instead, so no
//! earlier copy is overwritten. Restore reads the folder's name up to the `T` as the day.

use std::collections::HashSet;

use super::{RelPath, UnixSeconds, manplay_path};
use crate::error::Error;
use crate::sync::{Backend, ensure_dirs};

/// Under `.manplay/`.
pub const REPLACED_DIR: &str = "replaced";
/// How long what was set aside, and each database copy, is kept.
pub const KEEP_SECS: UnixSeconds = 30 * 24 * 60 * 60;

const DAY_FORMAT: &str = "%Y-%m-%d";
const MOMENT_FORMAT: &str = "%Y-%m-%dT%H%M%SZ";

fn timestamp(at: UnixSeconds) -> Result<jiff::Timestamp, Error> {
    jiff::Timestamp::from_second(at).map_err(|e| Error::Msg(e.to_string()))
}

/// `2026-12-17` for a moment of that UTC day.
pub fn day_name(at: UnixSeconds) -> Result<String, Error> {
    Ok(timestamp(at)?.strftime(DAY_FORMAT).to_string())
}

/// `2026-12-17T101500Z`.
pub fn moment_name(at: UnixSeconds) -> Result<String, Error> {
    Ok(timestamp(at)?.strftime(MOMENT_FORMAT).to_string())
}

/// The start of the UTC day a name made by [`day_name`] or [`moment_name`] begins with.
pub fn day_of(name: &str) -> Option<UnixSeconds> {
    let day = name.get(..10)?;
    let date = jiff::civil::Date::strptime(DAY_FORMAT, day).ok()?;
    let start = date
        .to_datetime(jiff::civil::Time::midnight())
        .to_zoned(jiff::tz::TimeZone::UTC)
        .ok()?;
    Some(start.timestamp().as_second())
}

/// The moment a name made by [`moment_name`] stands for.
pub fn moment_of(name: &str) -> Option<UnixSeconds> {
    let moment = name.get(..MOMENT_FORMAT.len() + 2)?;
    let at = jiff::civil::DateTime::strptime(MOMENT_FORMAT, moment).ok()?;
    Some(
        at.to_zoned(jiff::tz::TimeZone::UTC)
            .ok()?
            .timestamp()
            .as_second(),
    )
}

/// Moves the Backup's file at `rel` aside, out of the way of what replaces it. Returns where it
/// went, below the backup folder.
pub async fn set_aside(
    backend: &Backend<'_>,
    base: &[String],
    rel: &[String],
    now: UnixSeconds,
    made: &mut HashSet<Vec<String>>,
) -> Result<RelPath, Error> {
    let from: Vec<String> = base.iter().chain(rel).cloned().collect();
    let day = day_name(now)?;
    let moment = moment_name(now)?;
    let folders = [day, moment.clone()]
        .into_iter()
        .chain((2..10).map(|n| format!("{moment}-{n}")));
    for folder in folders {
        let aside: RelPath = [
            crate::libsync::remote::DIR.to_owned(),
            REPLACED_DIR.to_owned(),
            folder,
        ]
        .into_iter()
        .chain(rel.iter().cloned())
        .collect();
        let to: Vec<String> = base.iter().chain(&aside).cloned().collect();
        if backend.remote_size(&to).await?.is_some() {
            continue;
        }
        ensure_dirs(backend, base, &to, made).await?;
        backend.rename(&from, &to).await?;
        return Ok(aside);
    }
    Err(Error::Msg(format!(
        "{} was set aside too many times today",
        rel.join("/")
    )))
}

/// The days of `.manplay/replaced/` older than [`KEEP_SECS`], by their folder's path.
pub async fn old(
    backend: &Backend<'_>,
    base: &[String],
    now: UnixSeconds,
) -> Result<Vec<Vec<String>>, Error> {
    let dir = manplay_path(base, &[REPLACED_DIR]);
    Ok(backend
        .list_dir(&dir)
        .await?
        .into_iter()
        // Kept for the whole of its day and the 30 after it.
        .filter(|entry| {
            day_of(&entry.name).is_some_and(|day| day + 24 * 60 * 60 + KEEP_SECS <= now)
        })
        .map(|entry| {
            let mut folder = dir.clone();
            folder.push(entry.name);
            folder
        })
        .collect())
}

/// Deletes a folder and everything in it.
pub async fn delete_tree(backend: &Backend<'_>, folder: &[String]) -> Result<(), Error> {
    match backend {
        // A WebDAV DELETE of a folder takes what it holds along.
        Backend::Dav(_) => backend.delete(folder).await,
        Backend::R2(..) => {
            for file in backend.list(folder).await? {
                let key: Vec<String> = folder.iter().chain(&file.rel).cloned().collect();
                backend.delete(&key).await?;
            }
            Ok(())
        }
    }
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use super::*;

    #[test]
    fn names_read_back_as_the_day_and_moment_they_were_made() {
        // 2026-12-17 10:15:00 UTC.
        let at = 1_797_502_500;
        assert_eq!(day_name(at).expect("day"), "2026-12-17");
        assert_eq!(moment_name(at).expect("moment"), "2026-12-17T101500Z");
        let midnight = at - (10 * 3600 + 15 * 60);
        let cases = [
            ("2026-12-17", Some(midnight)),
            ("2026-12-17T101500Z", Some(midnight)),
            ("2026-12-17T101500Z-2", Some(midnight)),
            ("notes", None),
            ("2026-13-01", None),
        ];
        for (name, want) in cases {
            assert_eq!(day_of(name), want, "{name}");
        }
        assert_eq!(moment_of("2026-12-17T101500Z.db.gz"), Some(at));
        assert_eq!(moment_of("2026-12-17.db.gz"), None);
    }
}
