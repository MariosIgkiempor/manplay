//! Streams audio from a destination to the player through the `remote://` scheme, one range at a
//! time, so a song starts playing without downloading it first.
//!
//! URLs look like `remote://localhost/<destination id>/<folder>/<file>`.
//!
//! While a song comes down whole into the stream cache ([`fill`]), the parts the player asks for
//! near what came down so far are read from that download instead of each being a download of
//! their own, so the song crosses the network once.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use percent_encoding::percent_decode_str;
use tauri::http::Response;
use tauri::{AppHandle, Manager};
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio::sync::watch;

use crate::error::Error;
use crate::sync::DownloadProgress;
use crate::{AppState, db, sync};

/// Most bytes sent per request for a file on this device; the player asks again as it plays.
const CHUNK: u64 = 2 * 1024 * 1024;

/// Most bytes one read from a destination answers. Nothing of a part reaches the player before
/// all of it is here, and each part costs a round trip: over Tailscale a small part starts a song
/// seconds sooner, and still comes in well faster than the song plays.
const PART: u64 = 256 * 1024;

/// How far past the front of a download a part may start and still wait for the download rather
/// than be read on its own. The download is already flowing, so the bytes up to two parts ahead
/// arrive about as soon as a read of their own would, which pays a round trip and shares the
/// link with the download; a part further on (the player reads a file's end first) is read on its
/// own.
const AHEAD: u64 = 2 * PART;

/// How long a part waits for a download that brings nothing more before it is read on its own:
/// a download stuck on a dead connection must not stop the song.
const STALL: Duration = Duration::from_secs(3);

/// A download of a whole song under way or done, for the player's reads of the same file.
#[derive(Clone)]
struct Fill {
    /// Where the song ends up; it comes down into its [`sync::part_file`] first.
    dest: PathBuf,
    progress: watch::Receiver<DownloadProgress>,
}

/// The songs coming or come down into the stream cache, by destination id and file path. One
/// stays after its download is done, so the player's later reads come from the file at `dest`.
static FILLS: Mutex<BTreeMap<(i64, Vec<String>), Fill>> = Mutex::new(BTreeMap::new());

/// Downloads the file at `rel` on `target` to `dest`, as [`sync::fetch_file`] does, and answers
/// the player's reads of it ([`serve`]) from what came down as it comes.
pub(crate) async fn fill(
    http: &reqwest::Client,
    target: &db::SyncTarget,
    rel: &[String],
    dest: &Path,
    expected_audio: Option<&str>,
) -> Result<sync::Fetch, Error> {
    let key = (target.id, rel.to_vec());
    let (sender, progress) = watch::channel(DownloadProgress::default());
    if let Ok(mut fills) = FILLS.lock() {
        fills.insert(
            key.clone(),
            Fill {
                dest: dest.to_path_buf(),
                progress: progress.clone(),
            },
        );
    }
    let fetched = sync::fetch_file(http, target, rel, dest, expected_audio, Some(&sender)).await;
    // Nothing came down to read from (or it was thrown away): reads go to the destination.
    if !matches!(fetched, Ok(sync::Fetch::Downloaded))
        && let Ok(mut fills) = FILLS.lock()
        && fills
            .get(&key)
            .is_some_and(|fill| fill.progress.same_channel(&progress))
    {
        fills.remove(&key);
    }
    fetched
}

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

/// One part of the file at `rel` on `target` for a `Range` header: from its download into the
/// stream cache when the part is there or about to be ([`fill`]), else read from the destination.
/// A part from a given byte is one request: the answer says how big the file is, so nothing asks
/// for its size first.
pub(crate) async fn serve(
    http: &reqwest::Client,
    target: &db::SyncTarget,
    rel: &[String],
    range: Option<&str>,
) -> Response<Vec<u8>> {
    let fill = FILLS
        .lock()
        .ok()
        .and_then(|fills| fills.get(&(target.id, rel.to_vec())).cloned());
    if let Some(fill) = fill
        && let Some(answer) = from_fill(fill, rel, range).await
    {
        return answer;
    }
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
    if part.bytes.is_empty() {
        return status(502);
    }
    part_answer(rel, part)
}

/// What a download says of a part: send these bytes, wait for more, or read the part on its own.
#[derive(Debug, PartialEq, Eq)]
enum FromFill {
    /// The inclusive range of bytes to send, and the file's size.
    Send { start: u64, last: u64, total: u64 },
    /// The part is not all there yet.
    Wait,
    /// The part is read from the destination, as when no download is under way.
    Own,
}

/// What to do for a `Range` header given how far a download has come. A part waits until it is
/// all there (at most [`PART`] bytes) and takes what follows it that came down too, up to
/// [`CHUNK`]. A part from a byte waits for the file's size when it starts near the beginning;
/// a part of the file's end needs the size to know where it starts.
fn from_fill_now(now: DownloadProgress, range: Option<&str>) -> FromFill {
    if now.total == 0 {
        let near = from_start(range).is_some_and(|(start, _)| start <= AHEAD);
        return if near { FromFill::Wait } else { FromFill::Own };
    }
    let Some((start, end)) = byte_range(range, now.total) else {
        return FromFill::Own;
    };
    if start > now.written.saturating_add(AHEAD) {
        return FromFill::Own;
    }
    if now.written < (start + PART).min(end + 1) {
        return FromFill::Wait;
    }
    FromFill::Send {
        start,
        last: end.min(now.written - 1),
        total: now.total,
    }
}

/// A part from `fill`'s download, waiting for its bytes to come down; `None` when it is to be read
/// from the destination instead: far ahead of the download, or the download failed or stalled.
async fn from_fill(fill: Fill, rel: &[String], range: Option<&str>) -> Option<Response<Vec<u8>>> {
    let Fill { dest, mut progress } = fill;
    let mut ended = false;
    let (start, last, total) = loop {
        match from_fill_now(*progress.borrow_and_update(), range) {
            FromFill::Send { start, last, total } => break (start, last, total),
            FromFill::Own => return None,
            FromFill::Wait if ended => return None,
            FromFill::Wait => {}
        }
        // One more look once the download ended or brought nothing for a while.
        ended = !matches!(
            tokio::time::timeout(STALL, progress.changed()).await,
            Ok(Ok(()))
        );
    };
    let len = last - start + 1;
    // The part file is renamed to `dest` once the download is complete.
    let bytes = match read_at(&sync::part_file(&dest), start, len).await {
        Ok(bytes) => bytes,
        Err(_) => read_at(&dest, start, len).await.ok()?,
    };
    Some(part_answer(
        rel,
        crate::webdav::Part {
            bytes,
            start,
            total,
        },
    ))
}

/// `len` bytes of the file at `path` from byte `start`.
async fn read_at(path: &Path, start: u64, len: u64) -> std::io::Result<Vec<u8>> {
    let mut file = tokio::fs::File::open(path).await?;
    file.seek(std::io::SeekFrom::Start(start)).await?;
    let mut bytes = vec![0; usize::try_from(len).map_err(std::io::Error::other)?];
    file.read_exact(&mut bytes).await?;
    Ok(bytes)
}

/// The answer for a part of the file at `rel`, which must hold at least one byte.
fn part_answer(rel: &[String], part: crate::webdav::Part) -> Response<Vec<u8>> {
    let last = part.start + (part.bytes.len() as u64).saturating_sub(1);
    Response::builder()
        .status(206)
        .header("Content-Type", mime(rel.last().map_or("", String::as_str)))
        .header("Accept-Ranges", "bytes")
        .header(
            "Content-Range",
            format!("bytes {}-{last}/{}", part.start, part.total),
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

    /// Whether the song at `rel` on [`target`] is coming down to `dest`.
    fn filling_into(rel: &[String], dest: &Path) -> bool {
        FILLS
            .lock()
            .expect("fills")
            .get(&(target().id, rel.to_vec()))
            .is_some_and(|f| f.dest == dest)
    }

    /// A song of `len` bytes at `name` in the destination folder of [`target`].
    fn song_there(dav: &crate::test_dav::TestDav, name: &str, len: u64) -> Vec<u8> {
        let song = dav.disk(&["tailnet", "machine", name]);
        std::fs::create_dir_all(song.parent().expect("folder")).expect("folder");
        let bytes: Vec<u8> = (0..len).map(|i| (i % 251) as u8).collect();
        std::fs::write(&song, &bytes).expect("song");
        bytes
    }

    /// The bytes an answer says it holds, from the song it is a part of.
    fn said<'a>(answer: &Response<Vec<u8>>, song: &'a [u8]) -> &'a [u8] {
        let range = content_range(answer).expect("a part");
        let (span, total) = range
            .strip_prefix("bytes ")
            .and_then(|r| r.split_once('/'))
            .expect("a range");
        assert_eq!(total, song.len().to_string());
        let (from, to) = span.split_once('-').expect("a span");
        &song[from.parse::<usize>().expect("from")..=to.parse::<usize>().expect("to")]
    }

    fn gets(dav: &crate::test_dav::TestDav) -> usize {
        dav.requests()
            .iter()
            .filter(|r| r.method == crate::test_dav::Method::Get)
            .count()
    }

    #[tokio::test]
    async fn parts_near_a_download_under_way_come_from_it_and_the_rest_from_the_destination() {
        let dav = crate::test_dav::TestDav::start();
        let _here = dav.serve_here();
        let song = song_there(&dav, "filling.mp3", PART * 8);
        let total = song.len();
        let held = dav.hold_downloads_after(usize::try_from(PART * 3).expect("small"));
        let http = reqwest::Client::new();
        let rel = vec!["filling.mp3".to_owned()];
        let dest = dav.disk(&["cache", "filling.mp3"]);
        let filling = tokio::spawn({
            let (http, rel, dest) = (http.clone(), rel.clone(), dest.clone());
            async move { fill(&http, &target(), &rel, &dest, None).await }
        });
        // As in the app, the download is under way before the player asks for a part.
        while !filling_into(&rel, &dest) {
            tokio::task::yield_now().await;
        }

        let first = serve(&http, &target(), &rel, Some("bytes=0-")).await;
        assert_eq!(first.status(), 206);
        assert!(
            content_range(&first)
                .expect("a part")
                .starts_with("bytes 0-")
        );
        assert!(first.body().len() as u64 >= PART, "a whole part at least");
        assert_eq!(first.body(), said(&first, &song));

        // Starts past what came down, and waits for it.
        let near = serve(
            &http,
            &target(),
            &rel,
            Some(&format!("bytes={}-", PART * 2)),
        )
        .await;
        assert_eq!(
            content_range(&near),
            Some(format!("bytes {}-{}/{total}", PART * 2, PART * 3 - 1).as_str())
        );
        assert_eq!(near.body(), said(&near, &song));
        assert_eq!(gets(&dav), 1, "only the download itself");

        let far = serve(
            &http,
            &target(),
            &rel,
            Some(&format!("bytes={}-", PART * 7)),
        )
        .await;
        assert_eq!(
            content_range(&far),
            Some(format!("bytes {}-{}/{total}", PART * 7, total - 1).as_str())
        );
        assert_eq!(
            far.body(),
            &song[usize::try_from(PART * 7).expect("small")..]
        );
        assert_eq!(gets(&dav), 2, "a read of its own");

        held.release();
        let fetched = filling.await.expect("joined").expect("downloaded");
        assert_eq!(fetched, sync::Fetch::Downloaded);
        assert_eq!(std::fs::read(&dest).expect("cached"), song);

        dav.reset_log();
        let after = serve(
            &http,
            &target(),
            &rel,
            Some(&format!("bytes={}-", PART * 4)),
        )
        .await;
        assert_eq!(
            content_range(&after),
            Some(format!("bytes {}-{}/{total}", PART * 4, total - 1).as_str())
        );
        assert_eq!(after.body(), said(&after, &song));
        let end = serve(&http, &target(), &rel, Some("bytes=-10")).await;
        assert_eq!(end.body(), &song[total - 10..]);
        let past = serve(&http, &target(), &rel, Some(&format!("bytes={total}-"))).await;
        assert_eq!(past.status(), 416);
        assert_eq!(
            dav.count(),
            1,
            "parts of the downloaded song come from it; only a range past its end asks"
        );
    }

    #[tokio::test]
    async fn a_download_that_fails_leaves_parts_read_from_the_destination() {
        let dav = crate::test_dav::TestDav::start();
        let _here = dav.serve_here();
        let song = song_there(&dav, "failing.mp3", PART * 2);
        let http = reqwest::Client::new();
        let rel = vec!["failing.mp3".to_owned()];
        let dest = dav.disk(&["cache", "failing.mp3"]);
        // The size is read; the download is refused.
        dav.stop_after(1);
        assert!(fill(&http, &target(), &rel, &dest, None).await.is_err());
        assert!(!dest.exists());
        dav.clear_faults();
        dav.reset_log();

        let first = serve(&http, &target(), &rel, Some("bytes=0-")).await;
        assert_eq!(
            content_range(&first),
            Some(format!("bytes 0-{}/{}", PART - 1, song.len()).as_str())
        );
        assert_eq!(first.body(), said(&first, &song));
        assert_eq!(gets(&dav), 1);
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
    /// songs load from, then answers until killed. A song asked for as `fill-<run>/<song>` also
    /// comes down whole as the first part is asked for, the way `fill_stream_cache` brings it
    /// into the stream cache, into a cache folder of the run's own so each run starts empty.
    #[test]
    #[ignore = "run by scripts/stream-bench"]
    fn serve_for_the_stream_bench() {
        let target = target();
        let http = reqwest::Client::new();
        let caches = std::env::temp_dir().join("stream-bench-caches");
        let _ = std::fs::remove_dir_all(&caches);
        let runs = Mutex::new(std::collections::HashSet::new());
        // The last run's download, stopped when the next run starts, as the bench's curl
        // downloads are, so no run shares the link with an earlier one.
        let last = Mutex::new(None::<tauri::async_runtime::JoinHandle<_>>);
        let handler: crate::local_audio::Handler = std::sync::Arc::new(move |_, rest, range| {
            let mut rel: Vec<String> = rest
                .trim_start_matches('/')
                .split('/')
                .map(str::to_owned)
                .collect();
            if let Some(run) = rel
                .first()
                .and_then(|s| s.strip_prefix("fill-"))
                .map(str::to_owned)
            {
                rel.remove(0);
                let dest = rel.iter().fold(caches.join(&run), |p, s| p.join(s));
                let mut runs = runs.lock().expect("runs");
                if runs.insert(run) {
                    let job = (http.clone(), target.clone(), rel.clone(), dest.clone());
                    let started = tauri::async_runtime::spawn(async move {
                        let (http, target, rel, dest) = job;
                        fill(&http, &target, &rel, &dest, None).await
                    });
                    if let Some(earlier) = last.lock().expect("last").replace(started) {
                        earlier.abort();
                    }
                    // In the app the download is under way before the player asks for a part.
                    while !filling_into(&rel, &dest) {
                        std::thread::sleep(Duration::from_millis(1));
                    }
                }
            }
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
