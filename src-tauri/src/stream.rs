//! Streams audio from a destination to the player through the `remote://` scheme, one range at a
//! time, so a song starts playing without downloading it first.
//!
//! URLs look like `remote://localhost/<destination id>/<folder>/<file>`.

use percent_encoding::percent_decode_str;
use tauri::http::Response;
use tauri::{AppHandle, Manager};

use crate::{AppState, db, sync};

/// Most bytes sent per request for a file on this device; the player asks again as it plays.
const CHUNK: u64 = 2 * 1024 * 1024;

/// Most bytes one read from a destination answers. Nothing of a part reaches the player before
/// all of it is here, and each part costs a round trip: over Tailscale a small part starts a song
/// seconds sooner, and still comes in well faster than the song plays.
const PART: u64 = 256 * 1024;

/// Destination id and file path (relative to the destination folder) from a request path.
fn parse_path(uri_path: &str) -> Option<(i64, Vec<String>)> {
    let decoded = percent_decode_str(uri_path.trim_start_matches('/'))
        .decode_utf8()
        .ok()?;
    let mut parts = decoded.split('/');
    let id = parts.next()?.parse().ok()?;
    let rel: Vec<String> = parts.map(str::to_owned).collect();
    let safe = !rel.is_empty() && rel.iter().all(|s| !s.is_empty() && s != "." && s != "..");
    safe.then_some((id, rel))
}

/// The inclusive byte range to serve for a `Range` header on a file of `size` bytes, capped to
/// [`CHUNK`]. `None` when the range cannot be satisfied.
pub(crate) fn byte_range(header: Option<&str>, size: u64) -> Option<(u64, u64)> {
    if size == 0 {
        return None;
    }
    let spec = header.and_then(|h| h.strip_prefix("bytes="));
    let (start, wanted_end) = match spec.and_then(|s| s.split(',').next()?.split_once('-')) {
        // No (usable) header: serve from the start.
        None => (0, u64::MAX),
        Some(("", suffix)) => (size.saturating_sub(suffix.parse().ok()?), u64::MAX),
        Some((from, to)) => (
            from.parse().ok()?,
            if to.is_empty() {
                u64::MAX
            } else {
                to.parse().ok()?
            },
        ),
    };
    if start >= size || wanted_end < start {
        return None;
    }
    let end = wanted_end.min(start + CHUNK - 1).min(size - 1);
    Some((start, end))
}

pub(crate) fn mime(name: &str) -> &'static str {
    match name
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "mp3" => "audio/mpeg",
        "flac" => "audio/flac",
        "wav" => "audio/wav",
        "aif" | "aiff" => "audio/aiff",
        "m4a" => "audio/mp4",
        _ => "application/octet-stream",
    }
}

fn status(code: u16) -> Response<Vec<u8>> {
    Response::builder()
        .status(code)
        .body(Vec::new())
        .unwrap_or_default()
}

pub async fn respond(app: &AppHandle, uri_path: &str, range: Option<&str>) -> Response<Vec<u8>> {
    let Some((id, rel)) = parse_path(uri_path) else {
        return status(400);
    };
    let state = app.state::<AppState>();
    let target = {
        let Ok(conn) = state.db.lock() else {
            return status(500);
        };
        match db::get_targets(&conn, Some(&[id])) {
            Ok(t) => t.into_iter().next(),
            Err(_) => return status(500),
        }
    };
    let Some(target) = target else {
        return status(404);
    };
    serve(&state.http, &target, &rel, range).await
}

/// Where a `Range` header asks to start and how many bytes to send, capped to [`PART`], when
/// that does not depend on the file's size. `None` for the last bytes (`bytes=-<n>`) and for what
/// cannot be satisfied, which [`byte_range`] settles once the size is known.
fn from_start(header: Option<&str>) -> Option<(u64, u64)> {
    let spec = header.and_then(|h| h.strip_prefix("bytes="));
    let Some((from, to)) = spec.and_then(|s| s.split(',').next()?.split_once('-')) else {
        // No (usable) header: serve from the start.
        return Some((0, PART));
    };
    let start: u64 = from.parse().ok()?;
    let end = if to.is_empty() {
        u64::MAX
    } else {
        to.parse().ok()?
    };
    (end >= start).then(|| (start, (end - start).saturating_add(1).min(PART)))
}

/// One part of the file at `rel` on `target` for a `Range` header. A part from a given byte is
/// one request: the answer says how big the file is, so nothing asks for its size first.
pub(crate) async fn serve(
    http: &reqwest::Client,
    target: &db::SyncTarget,
    rel: &[String],
    range: Option<&str>,
) -> Response<Vec<u8>> {
    let (start, len) = if let Some(span) = from_start(range) {
        span
    } else {
        let size = match sync::remote_file_size(http, target, rel).await {
            Ok(Some(size)) => size,
            Ok(None) => return status(404),
            Err(e) => {
                log::warn!("remote stream size: {e}");
                return status(502);
            }
        };
        let Some((start, end)) = byte_range(range, size) else {
            return Response::builder()
                .status(416)
                .header("Content-Range", format!("bytes */{size}"))
                .body(Vec::new())
                .unwrap_or_default();
        };
        (start, (end - start + 1).min(PART))
    };
    let part = match sync::read_remote_part(http, target, rel, start, len).await {
        Ok(Some(part)) => part,
        Ok(None) => return status(416),
        Err(e) => {
            log::warn!("remote stream read: {e}");
            return status(502);
        }
    };
    let Some(last) = (part.bytes.len() as u64).checked_sub(1) else {
        return status(502);
    };
    Response::builder()
        .status(206)
        .header("Content-Type", mime(rel.last().map_or("", String::as_str)))
        .header("Accept-Ranges", "bytes")
        .header(
            "Content-Range",
            format!("bytes {}-{}/{}", part.start, part.start + last, part.total),
        )
        .header("Access-Control-Allow-Origin", "*")
        .body(part.bytes)
        .unwrap_or_default()
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use super::*;

    /// A Taildrive folder at `tailnet/machine/`.
    fn target() -> db::SyncTarget {
        db::SyncTarget {
            id: 1,
            tailnet: "tailnet".to_owned(),
            machine: "machine".to_owned(),
            path: Vec::new(),
            service: db::TargetService::Tailscale {
                tailnet: "tailnet".to_owned(),
                machine: "machine".to_owned(),
            },
            synced_tracks: 0,
            role: None,
            library_name: None,
        }
    }

    fn content_range(answer: &Response<Vec<u8>>) -> Option<&str> {
        answer.headers().get("Content-Range")?.to_str().ok()
    }

    #[tokio::test]
    async fn a_part_of_a_streamed_song_is_one_request_that_says_how_big_the_song_is() {
        let dav = crate::test_dav::TestDav::start();
        let _here = dav.serve_here();
        let song = dav.disk(&["tailnet", "machine", "song.mp3"]);
        std::fs::create_dir_all(song.parent().expect("folder")).expect("folder");
        let bytes: Vec<u8> = (0..PART * 3).map(|i| (i % 251) as u8).collect();
        std::fs::write(&song, &bytes).expect("song");
        let http = reqwest::Client::new();
        let rel = ["song.mp3".to_owned()];
        let total = bytes.len();

        let first = serve(&http, &target(), &rel, Some("bytes=0-")).await;
        assert_eq!(first.status(), 206);
        assert_eq!(
            content_range(&first),
            Some(format!("bytes 0-{}/{total}", PART - 1).as_str())
        );
        assert_eq!(
            first.body(),
            &bytes[..usize::try_from(PART).expect("small")]
        );
        assert_eq!(dav.count(), 1, "no PROPFIND before the read");

        let tail = serve(
            &http,
            &target(),
            &rel,
            Some(&format!("bytes={}-", total - 10)),
        )
        .await;
        assert_eq!(
            content_range(&tail),
            Some(format!("bytes {}-{}/{total}", total - 10, total - 1).as_str())
        );
        assert_eq!(tail.body(), &bytes[total - 10..]);

        let last = serve(&http, &target(), &rel, Some("bytes=-10")).await;
        assert_eq!(last.body(), &bytes[total - 10..]);

        let past = serve(&http, &target(), &rel, Some(&format!("bytes={total}-"))).await;
        assert_eq!(past.status(), 416);
    }

    #[test]
    fn a_range_from_a_byte_needs_no_size() {
        assert_eq!(from_start(None), Some((0, PART)));
        assert_eq!(from_start(Some("bytes=0-1")), Some((0, 2)));
        assert_eq!(from_start(Some("bytes=100-")), Some((100, PART)));
        assert_eq!(from_start(Some("bytes=10-19")), Some((10, 10)));
        assert_eq!(from_start(Some("bytes=-10")), None);
        assert_eq!(from_start(Some("bytes=20-10")), None);
    }

    /// Serves streamed songs the way a phone does (the local server in front of [`serve`]) from
    /// the `WebDAV` server at `MANPLAY_DAV_BASE`, for `scripts/stream-bench`. Prints the address
    /// songs load from, then answers until killed.
    #[test]
    #[ignore = "run by scripts/stream-bench"]
    fn serve_for_the_stream_bench() {
        let target = target();
        let http = reqwest::Client::new();
        let handler: crate::local_audio::Handler = std::sync::Arc::new(move |_, rest, range| {
            let rel: Vec<String> = rest
                .trim_start_matches('/')
                .split('/')
                .map(str::to_owned)
                .collect();
            tauri::async_runtime::block_on(serve(&http, &target, &rel, range))
        });
        let base = crate::local_audio::start(handler).expect("local server");
        println!("STREAM_BENCH_BASE={base}/remote");
        std::thread::park();
    }

    #[test]
    fn parses_destination_and_path() {
        assert_eq!(
            parse_path("/7/Techno%20Set/a%26b.mp3"),
            Some((7, vec!["Techno Set".into(), "a&b.mp3".into()]))
        );
        assert_eq!(parse_path("/7"), None);
        assert_eq!(parse_path("/x/a.mp3"), None);
        assert_eq!(parse_path("/7/../a.mp3"), None);
        assert_eq!(parse_path("/7/a//b.mp3"), None);
    }

    #[test]
    fn ranges_are_capped_and_clamped() {
        let size = 10 * CHUNK;
        assert_eq!(byte_range(Some("bytes=0-"), size), Some((0, CHUNK - 1)));
        assert_eq!(byte_range(None, 100), Some((0, 99)));
        assert_eq!(byte_range(Some("bytes=10-19"), 100), Some((10, 19)));
        assert_eq!(byte_range(Some("bytes=90-500"), 100), Some((90, 99)));
        assert_eq!(byte_range(Some("bytes=-10"), 100), Some((90, 99)));
        assert_eq!(byte_range(Some("bytes=100-"), 100), None);
        assert_eq!(byte_range(Some("bytes=20-10"), 100), None);
        assert_eq!(byte_range(Some("bytes=0-"), 0), None);
    }

    #[test]
    fn knows_audio_types() {
        assert_eq!(mime("a.FLAC"), "audio/flac");
        assert_eq!(mime("a.txt"), "application/octet-stream");
    }
}
