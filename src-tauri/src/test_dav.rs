//! A small `WebDAV` server for tests, on `127.0.0.1`, serving a folder on disk the way Taildrive
//! serves a share: `GET` (with a byte range), `PUT`, `DELETE`, `MOVE` (with `Overwrite`), `MKCOL`
//! and `PROPFIND` (`Depth` 0 and 1). It keeps every request it answered, and can be told to fail
//! some requests or to stop answering part way, to test what a run left half done does next, or to
//! hold whole-file downloads part way. Its answers carry a `Date`, which can be set
//! ([`ServerClock`]).
//!
//! The code under test reaches it through [`TestDav::serve_here`], which points `webdav` at it for
//! the calling thread (a `#[tokio::test]` runs every task on that thread), or through
//! `MANPLAY_DAV_BASE` set to [`TestDav::base`].
#![allow(clippy::expect_used)] // tests: panicking is the failure mode

use std::io::{BufRead, BufReader, BufWriter, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex, Weak};

use percent_encoding::{NON_ALPHANUMERIC, percent_decode_str, utf8_percent_encode};

/// A request header block longer than this many lines is refused.
const MAX_HEADERS: usize = 100;

/// The `WebDAV` methods the server knows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Method {
    Get,
    Put,
    Delete,
    Move,
    Mkcol,
    Propfind,
    Other,
}

impl Method {
    fn parse(word: &str) -> Self {
        match word {
            "GET" => Self::Get,
            "PUT" => Self::Put,
            "DELETE" => Self::Delete,
            "MOVE" => Self::Move,
            "MKCOL" => Self::Mkcol,
            "PROPFIND" => Self::Propfind,
            _ => Self::Other,
        }
    }

    /// Whether the request changes what the server holds.
    pub fn writes(self) -> bool {
        matches!(self, Self::Put | Self::Delete | Self::Move | Self::Mkcol)
    }
}

/// One request the server answered.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Logged {
    pub method: Method,
    /// The URL path, decoded, one segment each.
    pub path: Vec<String>,
    /// `MOVE` only: where to, decoded.
    pub destination: Option<Vec<String>>,
    pub status: u16,
}

impl Logged {
    /// The path as `a/b/c`, for matching in tests.
    pub fn joined(&self) -> String {
        self.path.join("/")
    }
}

/// What the server's answers say in their `Date` header.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum ServerDate {
    /// The time of this computer.
    #[default]
    Now,
    /// Unix seconds, standing still.
    At(i64),
    /// No `Date` at all.
    Untold,
}

/// The server's clock: a handle to set it by, which outlives any borrow of the server.
#[derive(Debug, Clone, Default)]
pub struct ServerClock(Arc<Mutex<ServerDate>>);

impl ServerClock {
    pub fn set(&self, date: ServerDate) {
        *self.0.lock().expect("server date") = date;
    }

    fn header(&self) -> Option<String> {
        let date = *self.0.lock().expect("server date");
        let at = match date {
            ServerDate::Now => jiff::Timestamp::now(),
            ServerDate::At(secs) => jiff::Timestamp::from_second(secs).expect("a time"),
            ServerDate::Untold => return None,
        };
        jiff::fmt::rfc2822::DateTimePrinter::new()
            .timestamp_to_rfc9110_string(&at)
            .ok()
    }
}

/// Decides whether a request fails, and with which status, before it is carried out. One that takes
/// its time holds up the request it is asked about and no other.
type Rule = Arc<dyn Fn(usize, Method, &[String]) -> Option<u16> + Send + Sync>;

struct Shared {
    root: PathBuf,
    log: Mutex<Vec<Logged>>,
    /// Requests seen, counted before the rules run: the first is 1.
    seen: AtomicUsize,
    rules: Mutex<Vec<Rule>>,
    /// Held while a request changes the folder: as on a real server, which locks the paths of a
    /// request, one `MOVE` with `Overwrite: F` of two at once finds the other's file there.
    changing: Mutex<()>,
    clock: ServerClock,
    /// Whole-file `GET` answers send this many bytes of their body, then wait for the gate.
    held: Mutex<Option<(usize, Arc<Gate>)>>,
}

/// Shut until opened, once.
#[derive(Default)]
struct Gate {
    open: Mutex<bool>,
    opened: Condvar,
}

impl Gate {
    fn wait(&self) {
        let mut open = self.open.lock().expect("gate");
        while !*open {
            open = self.opened.wait(open).expect("gate");
        }
    }

    fn open(&self) {
        *self.open.lock().expect("gate") = true;
        self.opened.notify_all();
    }
}

/// Holds whole-file downloads part way ([`TestDav::hold_downloads_after`]) until released or
/// dropped.
pub struct Held(Arc<Gate>);

impl Held {
    pub fn release(&self) {
        self.0.open();
    }
}

impl Drop for Held {
    fn drop(&mut self) {
        self.release();
    }
}

/// A running test server. Stops taking connections when dropped.
pub struct TestDav {
    shared: Arc<Shared>,
    base: String,
    _root_dir: Option<TempDir>,
}

/// A folder removed when dropped.
struct TempDir(PathBuf);

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Points `webdav` at a test server for the current thread, until dropped.
pub struct ServingHere(());

impl Drop for ServingHere {
    fn drop(&mut self) {
        crate::webdav::set_test_base(None);
    }
}

impl TestDav {
    /// Serves a new, empty folder of its own.
    pub fn start() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let root = std::env::temp_dir().join(format!(
            "manplay-test-dav-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).expect("server folder");
        Self::serving(root.clone(), Some(TempDir(root)))
    }

    fn serving(root: PathBuf, root_dir: Option<TempDir>) -> Self {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind");
        let port = listener.local_addr().expect("address").port();
        let shared = Arc::new(Shared {
            root,
            log: Mutex::new(Vec::new()),
            seen: AtomicUsize::new(0),
            rules: Mutex::new(Vec::new()),
            changing: Mutex::new(()),
            clock: ServerClock::default(),
            held: Mutex::new(None),
        });
        let serving = Arc::downgrade(&shared);
        std::thread::Builder::new()
            .name("test-dav".to_owned())
            .spawn(move || {
                for stream in listener.incoming().flatten() {
                    // Gone once the test that started it dropped it.
                    if serving.strong_count() == 0 {
                        return;
                    }
                    let serving = serving.clone();
                    std::thread::spawn(move || {
                        let _ = answer_all(&serving, stream);
                    });
                }
            })
            .expect("server thread");
        Self {
            shared,
            base: format!("http://127.0.0.1:{port}"),
            _root_dir: root_dir,
        }
    }

    /// What URLs on the server start with, e.g. for `MANPLAY_DAV_BASE`.
    pub fn base(&self) -> &str {
        &self.base
    }

    /// The folder the server serves.
    pub fn root(&self) -> &Path {
        &self.shared.root
    }

    /// The folder on disk a path on the server is.
    pub fn disk(&self, segments: &[&str]) -> PathBuf {
        segments
            .iter()
            .fold(self.shared.root.clone(), |p, s| p.join(s))
    }

    /// What sets the `Date` of the server's answers.
    pub fn clock(&self) -> ServerClock {
        self.shared.clock.clone()
    }

    /// Points the `webdav` client at this server for the calling thread, until the guard drops.
    pub fn serve_here(&self) -> ServingHere {
        crate::webdav::set_test_base(Some(self.base.clone()));
        ServingHere(())
    }

    /// Every request answered so far, oldest first.
    pub fn requests(&self) -> Vec<Logged> {
        self.shared.log.lock().expect("log").clone()
    }

    /// How many requests were answered so far.
    pub fn count(&self) -> usize {
        self.shared.log.lock().expect("log").len()
    }

    /// The requests answered so far that change something on the server.
    pub fn writes(&self) -> Vec<Logged> {
        self.requests()
            .into_iter()
            .filter(|r| r.method.writes())
            .collect()
    }

    /// Forgets the requests answered so far, and starts counting from one again.
    pub fn reset_log(&self) {
        self.shared.log.lock().expect("log").clear();
        self.shared.seen.store(0, Ordering::SeqCst);
    }

    /// Answers every request after the next `n` with 503, as a server that went away part way.
    pub fn stop_after(&self, n: usize) {
        let from = self.shared.seen.load(Ordering::SeqCst) + n;
        self.fail_when(move |seen, _, _| (seen > from).then_some(503));
    }

    /// Answers with `status` every request of `method` whose decoded path contains `needle`.
    pub fn fail_requests(&self, method: Method, needle: &str, status: u16) {
        let needle = needle.to_owned();
        self.fail_when(move |_, m, path| {
            (m == method && path.join("/").contains(&needle)).then_some(status)
        });
    }

    /// Adds a rule: given the request's number (from 1), method and path, a status to fail with.
    pub fn fail_when(
        &self,
        rule: impl Fn(usize, Method, &[String]) -> Option<u16> + Send + Sync + 'static,
    ) {
        self.shared
            .rules
            .lock()
            .expect("rules")
            .push(Arc::new(rule));
    }

    /// Sends the first `bytes` of each whole-file download (a `GET` without a range), then the rest
    /// only once the returned handle is released, as a slow download part way. Reads of a range
    /// are answered at once.
    pub fn hold_downloads_after(&self, bytes: usize) -> Held {
        let gate = Arc::new(Gate::default());
        *self.shared.held.lock().expect("held") = Some((bytes, Arc::clone(&gate)));
        Held(gate)
    }

    /// Answers every request normally again.
    pub fn clear_faults(&self) {
        self.shared.rules.lock().expect("rules").clear();
    }
}

struct Request {
    method: Method,
    path: Vec<String>,
    destination: Option<Vec<String>>,
    overwrite: bool,
    depth: String,
    range: Option<(u64, Option<u64>)>,
    body: Vec<u8>,
}

/// The decoded segments of a URL's path, without any scheme and host. `None` for `..`.
fn segments(url: &str) -> Option<Vec<String>> {
    let path = url
        .strip_prefix("http://")
        .map_or(url, |rest| rest.find('/').map_or("", |at| &rest[at..]));
    let path = path.split('?').next().unwrap_or(path);
    let out: Vec<String> = path
        .split('/')
        .filter(|s| !s.is_empty())
        .map(|s| percent_decode_str(s).decode_utf8_lossy().into_owned())
        .collect();
    out.iter()
        .all(|s| s != ".." && s != "." && !s.contains(['/', '\\']))
        .then_some(out)
}

fn read_request(reader: &mut BufReader<TcpStream>) -> std::io::Result<Option<Request>> {
    let mut line = String::new();
    if reader.read_line(&mut line)? == 0 {
        return Ok(None);
    }
    let mut words = line.split_ascii_whitespace();
    let method = Method::parse(words.next().unwrap_or_default());
    let Some(path) = words.next().and_then(segments) else {
        return Ok(None);
    };
    let mut request = Request {
        method,
        path,
        destination: None,
        overwrite: true,
        depth: "infinity".to_owned(),
        range: None,
        body: Vec::new(),
    };
    let mut length = 0_usize;
    let mut chunked = false;
    for _ in 0..MAX_HEADERS {
        let mut header = String::new();
        if reader.read_line(&mut header)? == 0 || header.trim().is_empty() {
            break;
        }
        let Some((name, value)) = header.split_once(':') else {
            continue;
        };
        let value = value.trim();
        match name.trim().to_ascii_lowercase().as_str() {
            "content-length" => length = value.parse().unwrap_or(0),
            "transfer-encoding" => chunked = value.eq_ignore_ascii_case("chunked"),
            "destination" => request.destination = segments(value),
            "overwrite" => request.overwrite = !value.eq_ignore_ascii_case("F"),
            "depth" => value.clone_into(&mut request.depth),
            "range" => request.range = parse_range(value),
            _ => {}
        }
    }
    if chunked {
        loop {
            let mut size = String::new();
            reader.read_line(&mut size)?;
            let n = usize::from_str_radix(size.trim().split(';').next().unwrap_or("0"), 16)
                .unwrap_or(0);
            let mut chunk = vec![0; n + 2];
            reader.read_exact(&mut chunk)?;
            if n == 0 {
                break;
            }
            request.body.extend_from_slice(&chunk[..n]);
        }
    } else {
        request.body = vec![0; length];
        reader.read_exact(&mut request.body)?;
    }
    Ok(Some(request))
}

/// `bytes=a-b` or `bytes=a-`.
fn parse_range(value: &str) -> Option<(u64, Option<u64>)> {
    let (start, end) = value.strip_prefix("bytes=")?.split_once('-')?;
    Some((start.parse().ok()?, end.parse().ok()))
}

/// One response. The connection stays open for the next request.
struct Response {
    status: u16,
    headers: Vec<(&'static str, String)>,
    body: Vec<u8>,
}

impl Response {
    fn status(status: u16) -> Self {
        Self {
            status,
            headers: Vec::new(),
            body: Vec::new(),
        }
    }
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        201 => "Created",
        204 => "No Content",
        206 => "Partial Content",
        207 => "Multi-Status",
        404 => "Not Found",
        405 => "Method Not Allowed",
        409 => "Conflict",
        412 => "Precondition Failed",
        416 => "Range Not Satisfiable",
        503 => "Service Unavailable",
        _ => "Error",
    }
}

/// Answers every request a client sends on one connection, until it closes it or the server is
/// dropped. A connection for each request would use up a Windows machine's ports (about 16,000,
/// each held for minutes after it closes) part way through the tests.
///
/// An answer leaves in one piece and at once. Written a line at a time into a socket that waits
/// to fill a packet, each answer after the first on a connection is held about 40 ms on Linux,
/// until the client acknowledges the line before, and the tests make many thousands of requests.
fn answer_all(serving: &Weak<Shared>, stream: TcpStream) -> std::io::Result<()> {
    let mut reader = BufReader::new(stream.try_clone()?);
    stream.set_nodelay(true)?;
    let mut out = BufWriter::new(stream);
    while let Some(request) = read_request(&mut reader)? {
        let Some(shared) = serving.upgrade() else {
            break;
        };
        answer(&shared, &request, &mut out)?;
    }
    Ok(())
}

fn answer(shared: &Shared, request: &Request, out: &mut impl Write) -> std::io::Result<()> {
    let seen = shared.seen.fetch_add(1, Ordering::SeqCst) + 1;
    let rules: Vec<Rule> = shared
        .rules
        .lock()
        .map_or_else(|_| Vec::new(), |r| r.clone());
    let failed = rules
        .iter()
        .find_map(|rule| rule(seen, request.method, &request.path));
    let response = failed.map_or_else(
        || {
            let _one_at_a_time = request.method.writes().then(|| shared.changing.lock());
            carry_out(&shared.root, request)
        },
        Response::status,
    );
    if let Ok(mut log) = shared.log.lock() {
        log.push(Logged {
            method: request.method,
            path: request.path.clone(),
            destination: request.destination.clone(),
            status: response.status,
        });
    }
    write!(
        out,
        "HTTP/1.1 {} {}\r\nContent-Length: {}\r\n",
        response.status,
        reason(response.status),
        response.body.len()
    )?;
    if let Some(date) = shared.clock.header() {
        write!(out, "Date: {date}\r\n")?;
    }
    for (name, value) in &response.headers {
        write!(out, "{name}: {value}\r\n")?;
    }
    out.write_all(b"\r\n")?;
    let held = if request.method == Method::Get && response.status == 200 {
        shared.held.lock().ok().and_then(|held| held.clone())
    } else {
        None
    };
    match held {
        Some((sent, gate)) if sent < response.body.len() => {
            out.write_all(&response.body[..sent])?;
            out.flush()?;
            gate.wait();
            out.write_all(&response.body[sent..])?;
        }
        _ => out.write_all(&response.body)?,
    }
    out.flush()
}

fn on_disk(root: &Path, segments: &[String]) -> PathBuf {
    segments.iter().fold(root.to_path_buf(), |p, s| p.join(s))
}

fn carry_out(root: &Path, request: &Request) -> Response {
    let path = on_disk(root, &request.path);
    let parent_exists = path.parent().is_some_and(Path::is_dir);
    match request.method {
        Method::Get => get(&path, request.range),
        Method::Put if path.is_dir() => Response::status(405),
        Method::Put if !parent_exists => Response::status(409),
        Method::Put => {
            let existed = path.exists();
            match std::fs::write(&path, &request.body) {
                Ok(()) => Response::status(if existed { 204 } else { 201 }),
                Err(_) => Response::status(500),
            }
        }
        Method::Delete => {
            let removed = if path.is_dir() {
                std::fs::remove_dir_all(&path)
            } else {
                std::fs::remove_file(&path)
            };
            match removed {
                Ok(()) => Response::status(204),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Response::status(404),
                Err(_) => Response::status(500),
            }
        }
        Method::Mkcol if path.exists() => Response::status(405),
        Method::Mkcol if !parent_exists => Response::status(409),
        Method::Mkcol => match std::fs::create_dir(&path) {
            Ok(()) => Response::status(201),
            // Made by another request a moment ago, as two clients racing on a real server see.
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Response::status(405),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Response::status(409),
            Err(_) => Response::status(500),
        },
        Method::Move => {
            let Some(to) = request.destination.as_deref().map(|d| on_disk(root, d)) else {
                return Response::status(400);
            };
            move_path(&path, &to, request.overwrite)
        }
        Method::Propfind => propfind(&request.path, &path, &request.depth),
        Method::Other => Response::status(405),
    }
}

fn get(path: &Path, range: Option<(u64, Option<u64>)>) -> Response {
    let Ok(bytes) = std::fs::read(path) else {
        return Response::status(404);
    };
    let len = bytes.len() as u64;
    let Some((start, end)) = range else {
        return Response {
            status: 200,
            headers: Vec::new(),
            body: bytes,
        };
    };
    if start >= len {
        return Response::status(416);
    }
    let end = end.map_or(len - 1, |e| e.min(len - 1));
    let (from, to) = (
        usize::try_from(start).unwrap_or(usize::MAX),
        usize::try_from(end).unwrap_or(usize::MAX),
    );
    Response {
        status: 206,
        headers: vec![("Content-Range", format!("bytes {start}-{end}/{len}"))],
        body: bytes[from..=to].to_vec(),
    }
}

fn move_path(from: &Path, to: &Path, overwrite: bool) -> Response {
    if !from.exists() {
        return Response::status(404);
    }
    if !to.parent().is_some_and(Path::is_dir) {
        return Response::status(409);
    }
    let existed = to.exists();
    if existed && !overwrite {
        return Response::status(412);
    }
    if existed && to.is_dir() && std::fs::remove_dir_all(to).is_err() {
        return Response::status(500);
    }
    match std::fs::rename(from, to) {
        Ok(()) => Response::status(if existed { 204 } else { 201 }),
        Err(_) => Response::status(500),
    }
}

fn href(segments: &[String], dir: bool) -> String {
    let mut out = String::new();
    for s in segments {
        out.push('/');
        out.push_str(&utf8_percent_encode(s, NON_ALPHANUMERIC).to_string());
    }
    if dir || out.is_empty() {
        out.push('/');
    }
    out
}

fn entry_xml(segments: &[String], path: &Path) -> String {
    let meta = std::fs::metadata(path).ok();
    let dir = meta.as_ref().is_some_and(std::fs::Metadata::is_dir);
    let modified = meta
        .as_ref()
        .and_then(|m| m.modified().ok())
        .and_then(|t| jiff::Timestamp::try_from(t).ok())
        .and_then(|t| {
            jiff::fmt::rfc2822::DateTimePrinter::new()
                .timestamp_to_rfc9110_string(&t)
                .ok()
        })
        .unwrap_or_default();
    let kind = if dir {
        "<D:resourcetype><D:collection/></D:resourcetype>".to_owned()
    } else {
        format!(
            "<D:resourcetype/><D:getcontentlength>{}</D:getcontentlength>",
            meta.as_ref().map_or(0, std::fs::Metadata::len)
        )
    };
    format!(
        "<D:response><D:href>{}</D:href><D:propstat><D:prop>{kind}\
         <D:getlastmodified>{modified}</D:getlastmodified></D:prop>\
         <D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>",
        href(segments, dir)
    )
}

fn propfind(segments: &[String], path: &Path, depth: &str) -> Response {
    if !path.exists() {
        return Response::status(404);
    }
    let mut body =
        String::from("<?xml version=\"1.0\" encoding=\"utf-8\"?><D:multistatus xmlns:D=\"DAV:\">");
    body.push_str(&entry_xml(segments, path));
    if depth != "0" && path.is_dir() {
        let mut children: Vec<_> = std::fs::read_dir(path)
            .map(|d| d.filter_map(Result::ok).collect())
            .unwrap_or_default();
        children.sort_by_key(std::fs::DirEntry::file_name);
        for child in children {
            let mut below = segments.to_vec();
            below.push(child.file_name().to_string_lossy().into_owned());
            body.push_str(&entry_xml(&below, &child.path()));
        }
    }
    body.push_str("</D:multistatus>");
    Response {
        status: 207,
        headers: vec![("Content-Type", "application/xml; charset=utf-8".to_owned())],
        body: body.into_bytes(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::webdav;

    fn seg(parts: &[&str]) -> Vec<String> {
        parts.iter().map(|s| (*s).to_owned()).collect()
    }

    #[tokio::test]
    async fn the_client_reads_and_writes_through_it() {
        let dav = TestDav::start();
        assert!(
            dav.base().starts_with("http://127.0.0.1:"),
            "{}",
            dav.base()
        );
        let _here = dav.serve_here();
        let client = reqwest::Client::new();
        let file = dav.root().join("upload.bin");
        std::fs::write(&file, b"0123456789").expect("file");

        webdav::mkcol(&client, &seg(&["share"]))
            .await
            .expect("mkcol");
        webdav::mkcol(&client, &seg(&["share", "Ärtist"]))
            .await
            .expect("mkcol");
        let song = seg(&["share", "Ärtist", "a b#1.mp3"]);
        webdav::put(&client, &song, &file).await.expect("put");
        assert_eq!(
            webdav::remote_size(&client, &song).await.expect("size"),
            Some(10)
        );
        assert_eq!(
            webdav::get_range(&client, &song, 2, 3)
                .await
                .expect("range"),
            b"234"
        );
        let moved = seg(&["share", "Ärtist", "moved.mp3"]);
        assert!(
            webdav::move_new(&client, &song, &moved)
                .await
                .expect("move")
        );
        webdav::put(&client, &song, &file).await.expect("put again");
        assert!(
            !webdav::move_new(&client, &song, &moved)
                .await
                .expect("taken")
        );
        webdav::move_file(&client, &song, &moved, true)
            .await
            .expect("overwrite");
        let listed = webdav::list(&client, &seg(&["share", "Ärtist"]))
            .await
            .expect("list");
        assert_eq!(
            listed.iter().map(|e| e.name.as_str()).collect::<Vec<_>>(),
            ["moved.mp3"]
        );
        assert!(listed[0].modified.is_some());
        webdav::delete(&client, &seg(&["share", "Ärtist"]))
            .await
            .expect("delete folder");
        assert!(!dav.disk(&["share", "Ärtist"]).exists());
        assert!(dav.requests().iter().all(|r| r.status < 500));
    }

    #[tokio::test]
    async fn it_fails_on_request_and_counts_what_it_answered() {
        let dav = TestDav::start();
        let _here = dav.serve_here();
        let client = reqwest::Client::new();
        webdav::mkcol(&client, &seg(&["a"])).await.expect("mkcol");
        // A made folder is followed by a look for the `._` file a Mac share leaves beside it.
        assert_eq!(dav.count(), 2);
        dav.stop_after(1);
        webdav::mkcol(&client, &seg(&["a", "b"]))
            .await
            .expect("one more");
        assert!(webdav::mkcol(&client, &seg(&["a", "c"])).await.is_err());
        let writes = dav.writes();
        assert_eq!(
            writes
                .iter()
                .map(|w| (w.joined(), w.status))
                .collect::<Vec<_>>(),
            [
                ("a".to_owned(), 201),
                ("a/b".to_owned(), 201),
                ("a/c".to_owned(), 503)
            ]
        );
        dav.reset_log();
        assert_eq!(dav.count(), 0);
        dav.clear_faults();
        dav.fail_requests(Method::Mkcol, "a/d", 507);
        assert!(webdav::mkcol(&client, &seg(&["a", "d"])).await.is_err());
        webdav::mkcol(&client, &seg(&["a", "e"]))
            .await
            .expect("others pass");
        assert_eq!(
            dav.writes().last().map(Logged::joined),
            Some("a/e".to_owned())
        );
    }
}
