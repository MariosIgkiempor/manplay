//! Removing things from a destination for good because they are old: what was replaced or removed
//! there 30 days ago, database copies, cover pictures no song has, the log of a device long gone.
//!
//! How old a thing is comes from this device's clock, and a clock set a month ahead makes all of
//! it look old at once. The device cannot always tell ([`skew::old_things_may_go`] compares with
//! the times it saw before, and a new or restored one saw none), so the destination is asked for
//! its own time first. [`SafeToPrune`] is the proof that it was, and everything that removes for
//! age takes one. A clock that is behind does the same harm later: what it files looks old once the
//! clock is right, so the time something is filed under comes from [`filed_at`].

use std::sync::Mutex;

use rusqlite::Connection;

use super::{clock, skew};
use crate::error::Error;

pub type UnixMillis = i64;

/// How far this device's time and the destination's may be apart.
const MOST_APART_MS: i64 = 24 * 60 * 60 * 1000;

/// This device's time and the destination's agree to within a day. Only [`SafeToPrune::check`]
/// makes one.
#[derive(Debug)]
pub struct SafeToPrune {
    now_ms: UnixMillis,
}

impl SafeToPrune {
    /// Looks whether things may be removed for being old. `time_there` asks the destination for
    /// its own time, and is asked last, as it costs a request. `None` when the two are more than
    /// a day apart, when the destination does not say, and while this device has reason to think
    /// its own clock is wrong.
    pub async fn check(
        db: &Mutex<Connection>,
        now_ms: UnixMillis,
        time_there: impl Future<Output = Result<Option<UnixMillis>, Error>>,
    ) -> Result<Option<Self>, Error> {
        {
            let conn = db.lock().map_err(|_| Error::Lock)?;
            if !skew::old_things_may_go(&conn, now_ms)? {
                return Ok(None);
            }
        }
        let there = match time_there.await {
            Ok(Some(there)) => there,
            Ok(None) => {
                log::warn!("nothing old is removed: the destination does not say what time it is");
                return Ok(None);
            }
            Err(e) => {
                log::warn!("nothing old is removed: could not ask the destination its time: {e}");
                return Ok(None);
            }
        };
        if now_ms.abs_diff(there) > MOST_APART_MS.unsigned_abs() {
            log::warn!(
                "nothing old is removed: it is {now_ms} here and {there} on the destination"
            );
            return Ok(None);
        }
        Ok(Some(Self {
            now_ms: now_ms.min(there),
        }))
    }

    /// The time to count ages to: the earlier of the two, so nothing goes early.
    pub fn now_ms(&self) -> UnixMillis {
        self.now_ms
    }
}

/// The time to file something under that is kept for a while from then: `now_ms`, but never before
/// the newest time this device has seen, from other devices or, through `time_there`, from the
/// destination.
pub async fn filed_at(
    db: &Mutex<Connection>,
    now_ms: UnixMillis,
    time_there: impl Future<Output = Result<Option<UnixMillis>, Error>>,
) -> Result<UnixMillis, Error> {
    let there = time_there.await?.unwrap_or(now_ms);
    let conn = db.lock().map_err(|_| Error::Lock)?;
    Ok(now_ms.max(there).max(clock::load(&conn)?.ms()))
}
