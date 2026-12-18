//! How long an upload may take, and what cuts one short. A destination can keep a connection open
//! and stop reading from it: such an upload never ends on its own, and all the while nothing else
//! gets to the destination, on this device or on another one that waits for its lock.

use std::future::Future;
use std::time::Duration;

use crate::error::Error;

/// How long any upload may take, however small.
const LEAST: Duration = Duration::from_secs(60);
/// Bytes a second below which an upload is taken as stalled: a big file on a slow connection may
/// take hours.
const SLOWEST: u64 = 16 * 1024;
/// How often an upload in progress looks whether it should stop.
const STOP_CHECK: Duration = Duration::from_millis(200);

/// Waits for `upload`, which sends `bytes`, for as long as those may take.
pub async fn patiently<T>(
    bytes: u64,
    upload: impl Future<Output = Result<T, Error>>,
) -> Result<T, Error> {
    let patience = LEAST + Duration::from_secs(bytes / SLOWEST);
    tokio::time::timeout(patience, upload)
        .await
        .unwrap_or(Err(Error::Stalled))
}

/// Waits for `upload` until `stop` says that something else goes first: then `None`. An upload
/// cut short leaves at most a part file ([`super::PART_SUFFIX`]), which the next one writes over.
pub async fn unless<T>(stop: impl Fn() -> bool, upload: impl Future<Output = T>) -> Option<T> {
    let stopped = async {
        loop {
            tokio::time::sleep(STOP_CHECK).await;
            if stop() {
                return;
            }
        }
    };
    tokio::select! {
        done = upload => Some(done),
        () = stopped => None,
    }
}

#[cfg(test)]
mod tests {
    use std::future::pending;

    use super::*;

    #[tokio::test(start_paused = true)]
    async fn an_upload_may_take_as_long_as_its_size_does_on_a_slow_connection() {
        const MIB: u64 = 1024 * 1024;
        for (bytes, seconds) in [(0, 60), (1, 60), (16 * 1024, 61), (30 * MIB, 60 + 1_920)] {
            let began = tokio::time::Instant::now();
            let sent = patiently(bytes, pending::<Result<(), Error>>()).await;
            assert!(matches!(sent, Err(Error::Stalled)), "{bytes} bytes");
            assert_eq!(began.elapsed().as_secs(), seconds, "{bytes} bytes");
        }
        let just_in_time = async {
            tokio::time::sleep(Duration::from_secs(59)).await;
            Ok("sent")
        };
        assert!(matches!(patiently(0, just_in_time).await, Ok("sent")));
    }

    #[tokio::test(start_paused = true)]
    async fn an_upload_stops_once_something_else_goes_first() {
        let began = tokio::time::Instant::now();
        let stop = || began.elapsed() >= Duration::from_secs(5);
        assert_eq!(unless(stop, pending::<()>()).await, None);
        assert!(began.elapsed() < Duration::from_secs(6));
        assert_eq!(unless(|| true, async { "sent" }).await, Some("sent"));
    }
}
