//! Songs for the player over HTTP on this computer only. The Linux webview (`WebKitGTK`) plays
//! nothing from the app's own schemes (`asset://`, `pcm://`, `remote://`), so there the player
//! loads its songs from here instead: a server on `127.0.0.1` that answers with what those
//! schemes would have.
//!
//! URLs look like `http://127.0.0.1:<port>/<token>/<kind>/<what the scheme's URL would end in>`.
//! The token is made anew each time the app starts, so another program on the computer cannot
//! ask for files by guessing.

use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use tauri::http::Response;

use crate::stream::{byte_range, mime};

/// Answers one part of a file: the kind of source (`file`, `pcm`, `remote`), the rest of the
/// URL path (starting with `/`) and the `Range` header, as the scheme handlers take them. A part
/// may be shorter than what was asked for; the server asks again for what follows.
pub type Handler = Arc<Parts>;
type Parts = dyn Fn(&str, &str, Option<&str>) -> Response<Vec<u8>> + Send + Sync;

/// A request that sends more header lines than this is dropped.
const MAX_HEADERS: usize = 100;

/// Whether the player loads songs from this server: on Linux, on a phone (whose system player knows
/// nothing of the app's schemes), and anywhere when
/// `MANPLAY_HTTP_AUDIO=1` is set (to try it on a Mac).
pub fn wanted() -> bool {
    cfg!(any(target_os = "linux", mobile))
        || std::env::var_os("MANPLAY_HTTP_AUDIO").is_some_and(|v| v == "1")
}

/// Starts the server and returns what its URLs start with: `http://127.0.0.1:<port>/<token>`.
pub fn start(handler: Handler) -> std::io::Result<String> {
    let listener = TcpListener::bind(("127.0.0.1", 0))?;
    let port = listener.local_addr()?.port();
    let token = uuid::Uuid::now_v7().simple().to_string();
    let base = format!("http://127.0.0.1:{port}/{token}");
    std::thread::Builder::new()
        .name("local-audio".to_owned())
        .spawn(move || {
            for stream in listener.incoming().flatten() {
                let handler = Arc::clone(&handler);
                let token = token.clone();
                // The player keeps a connection for as long as a song loads, and opens another
                // on each seek: one thread each, gone when the connection is.
                let spawned = std::thread::Builder::new()
                    .name("local-audio-request".to_owned())
                    .spawn(move || {
                        if let Err(e) = serve(stream, &token, &*handler) {
                            // The player hangs up mid-answer whenever it seeks or changes song.
                            log::debug!("local audio: {e}");
                        }
                    });
                if let Err(e) = spawned {
                    log::warn!("local audio: {e}");
                }
            }
        })?;
    Ok(base)
}

/// Whether the server at `base` still takes connections.
pub fn answers(base: &str) -> bool {
    base.strip_prefix("http://")
        .and_then(|rest| rest.split('/').next())
        .and_then(|at| at.parse().ok())
        .is_some_and(|at| TcpStream::connect_timeout(&at, Duration::from_millis(500)).is_ok())
}

struct Request {
    /// `HEAD`: headers only.
    head_only: bool,
    /// The URL path, still percent-encoded.
    path: String,
    range: Option<String>,
}

impl Request {
    /// Reads a request's first line and headers. `None` for anything but a `GET` or `HEAD`.
    fn read(reader: &mut impl BufRead) -> std::io::Result<Option<Self>> {
        let mut line = String::new();
        reader.read_line(&mut line)?;
        let mut words = line.split_ascii_whitespace();
        let head_only = match words.next() {
            Some("GET") => false,
            Some("HEAD") => true,
            _ => return Ok(None),
        };
        let Some(path) = words
            .next()
            .map(|p| p.split('?').next().unwrap_or(p).to_owned())
        else {
            return Ok(None);
        };
        let mut range = None;
        for _ in 0..MAX_HEADERS {
            let mut header = String::new();
            if reader.read_line(&mut header)? == 0 || header.trim().is_empty() {
                return Ok(Some(Self {
                    head_only,
                    path,
                    range,
                }));
            }
            if let Some((name, value)) = header.split_once(':')
                && name.eq_ignore_ascii_case("range")
            {
                range = Some(value.trim().to_owned());
            }
        }
        Ok(None)
    }

    /// The kind of source and the rest of the path, when the path starts with the token.
    fn target(&self, token: &str) -> Option<(&str, &str)> {
        let after_token = self.path.strip_prefix('/')?.strip_prefix(token)?;
        let after_slash = after_token.strip_prefix('/')?;
        let kind_len = after_slash.find('/')?;
        Some(after_slash.split_at(kind_len))
    }
}

fn serve(stream: TcpStream, token: &str, handler: &Parts) -> std::io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(10)))?;
    let mut reader = BufReader::new(stream.try_clone()?);
    let request = Request::read(&mut reader)?;
    let mut out = stream;
    let Some(request) = request else {
        return write_head(&mut out, "400 Bad Request", &[], 0);
    };
    let Some((kind, rest)) = request.target(token) else {
        return write_head(&mut out, "404 Not Found", &[], 0);
    };
    answer(
        &mut out,
        request.head_only,
        request.range.as_deref(),
        |range| handler(kind, rest, range),
    )
}

/// `(start, end, total)` of a part's `Content-Range: bytes <start>-<end>/<total>`.
fn content_range(part: &Response<Vec<u8>>) -> Option<(u64, u64, u64)> {
    let value = part.headers().get("Content-Range")?.to_str().ok()?;
    let (range, total) = value.strip_prefix("bytes ")?.split_once('/')?;
    let (start, end) = range.split_once('-')?;
    Some((start.parse().ok()?, end.parse().ok()?, total.parse().ok()?))
}

/// The last byte a `Range: bytes=<from>-<to>` header asks for, when it names one.
fn asked_end(range: Option<&str>) -> Option<u64> {
    let (from, to) = range?
        .strip_prefix("bytes=")?
        .split(',')
        .next()?
        .split_once('-')?;
    (!from.is_empty()).then(|| to.parse().ok()).flatten()
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "200 OK",
        206 => "206 Partial Content",
        400 => "400 Bad Request",
        403 => "403 Forbidden",
        404 => "404 Not Found",
        416 => "416 Range Not Satisfiable",
        502 => "502 Bad Gateway",
        _ => "500 Internal Server Error",
    }
}

fn write_head(
    out: &mut impl Write,
    status: &str,
    headers: &[(&str, String)],
    length: u64,
) -> std::io::Result<()> {
    write!(out, "HTTP/1.1 {status}\r\n")?;
    for (name, value) in headers {
        write!(out, "{name}: {value}\r\n")?;
    }
    write!(
        out,
        "Content-Length: {length}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n"
    )?;
    out.flush()
}

/// Writes the answer to one request. `part` gives a part of the file for a `Range` header, as
/// the scheme handlers do: at most a few megabytes, saying in `Content-Range` which bytes they
/// are and how many the file has. The player here expects everything it asked for in one
/// answer, so the parts are asked for one after another and sent as they come.
fn answer(
    out: &mut impl Write,
    head_only: bool,
    range: Option<&str>,
    part: impl Fn(Option<&str>) -> Response<Vec<u8>>,
) -> std::io::Result<()> {
    let first = part(range);
    let status = first.status().as_u16();
    let Some((start, mut end, total)) = content_range(&first).filter(|_| status == 206) else {
        // Not a part of a file: refused, missing, or a range past the end.
        let headers: Vec<(&str, String)> = first
            .headers()
            .get("Content-Range")
            .and_then(|v| v.to_str().ok())
            .map(|v| ("Content-Range", v.to_owned()))
            .into_iter()
            .collect();
        return write_head(out, reason(status), &headers, 0);
    };
    let last = asked_end(range)
        .map_or(total - 1, |e| e.min(total - 1))
        .max(end);
    let mut headers = vec![("Accept-Ranges", "bytes".to_owned())];
    if let Some(kind) = first
        .headers()
        .get("Content-Type")
        .and_then(|v| v.to_str().ok())
    {
        headers.push(("Content-Type", kind.to_owned()));
    }
    // Without a `Range` header the answer is the whole file.
    if range.is_some() {
        headers.push(("Content-Range", format!("bytes {start}-{last}/{total}")));
    }
    let status = if range.is_some() { 206 } else { 200 };
    write_head(out, reason(status), &headers, last - start + 1)?;
    if head_only {
        return Ok(());
    }
    out.write_all(first.body())?;
    while end < last {
        let next = part(Some(&format!("bytes={}-{last}", end + 1)));
        match content_range(&next) {
            Some((from, to, _))
                if next.status().as_u16() == 206 && from == end + 1 && to >= from =>
            {
                out.write_all(next.body())?;
                end = to;
            }
            // The headers are sent, so all that is left is to stop short: the player sees the
            // song break off.
            _ => return Err(std::io::Error::other("a song could not be read to its end")),
        }
    }
    out.flush()
}

fn status(code: u16) -> Response<Vec<u8>> {
    Response::builder()
        .status(code)
        .body(Vec::new())
        .unwrap_or_default()
}

/// One part of the file at `path` for a `Range` header.
fn file_part(path: &Path, range: Option<&str>) -> std::io::Result<Response<Vec<u8>>> {
    let mut file = std::fs::File::open(path)?;
    let size = file.metadata()?.len();
    let Some((start, end)) = byte_range(range, size) else {
        return Ok(Response::builder()
            .status(416)
            .header("Content-Range", format!("bytes */{size}"))
            .body(Vec::new())
            .unwrap_or_default());
    };
    let mut bytes = Vec::new();
    file.seek(SeekFrom::Start(start))?;
    file.take(end - start + 1).read_to_end(&mut bytes)?;
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy())
        .unwrap_or_default();
    Ok(Response::builder()
        .status(206)
        .header("Content-Type", mime(&name))
        .header("Content-Range", format!("bytes {start}-{end}/{size}"))
        .body(bytes)
        .unwrap_or_default())
}

/// Serves a song's own file, as the asset protocol does elsewhere. The path is
/// `/<percent-encoded absolute path>`; `allowed` says whether the player may load it at all
/// (the asset protocol's scope: the library folder and plugged-in drives).
pub fn respond_file(
    uri_path: &str,
    range: Option<&str>,
    allowed: impl Fn(&Path) -> bool,
) -> Response<Vec<u8>> {
    let raw = uri_path.strip_prefix('/').unwrap_or(uri_path);
    let Ok(decoded) = percent_encoding::percent_decode_str(raw).decode_utf8() else {
        return status(400);
    };
    let path = PathBuf::from(decoded.as_ref());
    if !path.is_absolute() {
        return status(400);
    }
    if !crate::scan::is_audio(&path) || !allowed(&path) {
        return status(403);
    }
    match file_part(&path, range) {
        Ok(part) => part,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => status(404),
        Err(e) => {
            log::warn!("local audio {}: {e}", path.display());
            status(500)
        }
    }
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use super::*;

    /// A handler over `bytes` that sends at most `chunk` bytes a time, as the schemes do.
    fn parts(bytes: Vec<u8>, chunk: u64) -> impl Fn(Option<&str>) -> Response<Vec<u8>> {
        move |range| {
            let total = bytes.len() as u64;
            let Some((start, end)) = byte_range(range, total) else {
                return Response::builder()
                    .status(416)
                    .header("Content-Range", format!("bytes */{total}"))
                    .body(Vec::new())
                    .expect("response");
            };
            let end = end.min(start + chunk - 1);
            let from = usize::try_from(start).expect("start");
            let to = usize::try_from(end).expect("end");
            Response::builder()
                .status(206)
                .header("Content-Type", "audio/wav")
                .header("Content-Range", format!("bytes {start}-{end}/{total}"))
                .body(bytes[from..=to].to_vec())
                .expect("response")
        }
    }

    fn song() -> Vec<u8> {
        (0..=250).collect()
    }

    /// The answer's head as text and its body.
    fn split(answer: &[u8]) -> (String, Vec<u8>) {
        let at = answer
            .windows(4)
            .position(|w| w == b"\r\n\r\n")
            .expect("a blank line ends the head");
        (
            String::from_utf8_lossy(&answer[..at]).into_owned(),
            answer[at + 4..].to_vec(),
        )
    }

    #[test]
    fn a_request_without_a_range_gets_the_whole_file_from_its_parts() {
        let mut out = Vec::new();
        answer(&mut out, false, None, parts(song(), 100)).expect("answer");
        let (head, body) = split(&out);
        assert!(head.starts_with("HTTP/1.1 200 OK\r\n"), "{head}");
        assert!(head.contains("Content-Length: 251"), "{head}");
        assert!(head.contains("Content-Type: audio/wav"), "{head}");
        assert!(!head.contains("Content-Range"), "{head}");
        assert_eq!(body, song());
    }

    #[test]
    fn a_range_is_answered_in_full_however_short_the_parts() {
        let mut out = Vec::new();
        answer(&mut out, false, Some("bytes=40-"), parts(song(), 64)).expect("answer");
        let (head, body) = split(&out);
        assert!(
            head.starts_with("HTTP/1.1 206 Partial Content\r\n"),
            "{head}"
        );
        assert!(head.contains("Content-Range: bytes 40-250/251"), "{head}");
        assert!(head.contains("Content-Length: 211"), "{head}");
        assert_eq!(body, song()[40..]);

        let mut out = Vec::new();
        answer(&mut out, false, Some("bytes=10-19"), parts(song(), 4)).expect("answer");
        let (head, body) = split(&out);
        assert!(head.contains("Content-Range: bytes 10-19/251"), "{head}");
        assert_eq!(body, song()[10..20]);
    }

    #[test]
    fn a_range_past_the_end_and_a_head_request_send_no_body() {
        let mut out = Vec::new();
        answer(&mut out, false, Some("bytes=900-"), parts(song(), 64)).expect("answer");
        let (head, body) = split(&out);
        assert!(head.starts_with("HTTP/1.1 416 "), "{head}");
        assert!(head.contains("Content-Range: bytes */251"), "{head}");
        assert_eq!(body, Vec::<u8>::new());

        let mut out = Vec::new();
        answer(&mut out, true, None, parts(song(), 64)).expect("answer");
        let (head, body) = split(&out);
        assert!(head.contains("Content-Length: 251"), "{head}");
        assert_eq!(body, Vec::<u8>::new());
    }

    #[test]
    fn a_song_that_stops_arriving_ends_the_answer_as_an_error() {
        let good = parts(song(), 100);
        let breaks = |range: Option<&str>| {
            if range.is_some_and(|r| r.starts_with("bytes=100-")) {
                status(502)
            } else {
                good(range)
            }
        };
        let mut out = Vec::new();
        assert!(answer(&mut out, false, None, breaks).is_err());
        assert_eq!(split(&out).1, song()[..100]);
    }

    #[test]
    fn only_paths_under_the_token_are_served() {
        let request = |path: &str| Request {
            head_only: false,
            path: path.to_owned(),
            range: None,
        };
        assert_eq!(
            request("/tok/file/%2Fmusic%2Fa.mp3").target("tok"),
            Some(("file", "/%2Fmusic%2Fa.mp3"))
        );
        assert_eq!(
            request("/tok/remote/7/a.mp3").target("tok"),
            Some(("remote", "/7/a.mp3"))
        );
        for path in [
            "/other/file/a.mp3",
            "/tok",
            "/tok/file",
            "/file/tok/a.mp3",
            "tok/file/a",
        ] {
            assert_eq!(request(path).target("tok"), None, "{path}");
        }
    }

    #[test]
    fn reads_the_range_header_whatever_its_case() {
        let raw =
            b"GET /t/file/%2Fa.mp3?x=1 HTTP/1.1\r\nHost: 127.0.0.1\r\nrange: bytes=5-\r\n\r\n";
        let request = Request::read(&mut &raw[..]).expect("read").expect("a GET");
        assert_eq!(request.path, "/t/file/%2Fa.mp3");
        assert_eq!(request.range.as_deref(), Some("bytes=5-"));
        assert!(!request.head_only);
        assert!(
            Request::read(&mut &b"POST / HTTP/1.1\r\n\r\n"[..])
                .expect("read")
                .is_none()
        );
    }

    #[test]
    fn serves_a_file_over_a_real_connection() {
        let dir =
            std::env::temp_dir().join(format!("manplay-local-audio-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir_all(&dir).expect("mkdir");
        let file = dir.join("a b.mp3");
        std::fs::write(&file, song()).expect("write");
        let outside = dir.join("secret.mp3");
        std::fs::write(&outside, b"no").expect("write");
        let allowed = file.clone();
        let base = start(Arc::new(move |kind, rest, range| match kind {
            "file" => respond_file(rest, range, |p| p == allowed),
            _ => status(404),
        }))
        .expect("start");
        let address = base
            .trim_start_matches("http://")
            .split('/')
            .next()
            .expect("address")
            .to_owned();
        let token = base.rsplit('/').next().expect("token").to_owned();
        let get = |path: &str, range: &str| {
            let mut stream = TcpStream::connect(&address).expect("connect");
            write!(
                stream,
                "GET {path} HTTP/1.1\r\nHost: {address}\r\n{range}\r\n"
            )
            .expect("send");
            let mut answer = Vec::new();
            stream.read_to_end(&mut answer).expect("receive");
            split(&answer)
        };
        let encoded = |p: &Path| {
            percent_encoding::utf8_percent_encode(
                &p.to_string_lossy(),
                percent_encoding::NON_ALPHANUMERIC,
            )
            .to_string()
        };

        let (head, body) = get(
            &format!("/{token}/file/{}", encoded(&file)),
            "Range: bytes=200-\r\n",
        );
        assert!(head.starts_with("HTTP/1.1 206 "), "{head}");
        assert!(head.contains("Content-Type: audio/mpeg"), "{head}");
        assert_eq!(body, song()[200..]);

        let (head, _) = get(&format!("/{token}/file/{}", encoded(&outside)), "");
        assert!(
            head.starts_with("HTTP/1.1 403 "),
            "outside what the player may load: {head}"
        );
        let (head, _) = get(&format!("/wrong/file/{}", encoded(&file)), "");
        assert!(
            head.starts_with("HTTP/1.1 404 "),
            "without the token: {head}"
        );
        let (head, _) = get(
            &format!("/{token}/file/{}", encoded(&dir.join("gone.mp3"))),
            "",
        );
        assert!(head.starts_with("HTTP/1.1 403 "), "{head}");

        std::fs::remove_dir_all(&dir).expect("cleanup");
    }
}
