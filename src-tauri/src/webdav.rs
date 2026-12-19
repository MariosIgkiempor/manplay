//! Minimal `WebDAV` client for Taildrive, which tailscaled exposes locally.

use std::path::Path;

use percent_encoding::{NON_ALPHANUMERIC, percent_decode_str, utf8_percent_encode};
use reqwest::{Body, Client, Method, StatusCode, header};
use serde::Serialize;
use tokio::io::AsyncWriteExt;
use tokio::sync::watch;

use crate::error::Error;
use crate::sync::DownloadProgress;

const DEFAULT_BASE: &str = "http://100.100.100.100:8080";

fn base() -> String {
    #[cfg(test)]
    if let Some(base) = TEST_BASE.with(|b| b.borrow().clone()) {
        return base;
    }
    std::env::var("MANPLAY_DAV_BASE").unwrap_or_else(|_| {
        // A test never reaches a real Taildrive by accident: this port refuses connections.
        if cfg!(test) {
            "http://127.0.0.1:9".to_owned()
        } else {
            DEFAULT_BASE.to_owned()
        }
    })
}

#[cfg(test)]
thread_local! {
    /// The test server this thread's requests go to (`test_dav::TestDav::serve_here`).
    static TEST_BASE: std::cell::RefCell<Option<String>> = const { std::cell::RefCell::new(None) };
}

#[cfg(test)]
pub fn set_test_base(base: Option<String>) {
    TEST_BASE.with(|b| *b.borrow_mut() = base);
}
const DAV_NS: &str = "DAV:";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    pub is_dir: bool,
    pub size: Option<u64>,
    /// Unix seconds.
    pub modified: Option<i64>,
}

fn url(segments: &[String]) -> String {
    let mut out = base();
    for s in segments {
        out.push('/');
        out.push_str(&utf8_percent_encode(s, NON_ALPHANUMERIC).to_string());
    }
    out
}

fn method(name: &str) -> Result<Method, Error> {
    Method::from_bytes(name.as_bytes()).map_err(|e| Error::Msg(e.to_string()))
}

async fn propfind(
    client: &Client,
    segments: &[String],
    depth: &str,
) -> Result<Option<String>, Error> {
    let resp = client
        .request(method("PROPFIND")?, url(segments))
        .header("Depth", depth)
        .send()
        .await?;
    match resp.status() {
        StatusCode::NOT_FOUND => Ok(None),
        s if s.is_success() => Ok(Some(resp.text().await?)),
        s => Err(Error::Msg(format!("webdav PROPFIND {s}"))),
    }
}

/// Whether the folder exists and the Taildrive machine is reachable.
pub async fn exists(client: &Client, segments: &[String]) -> Result<bool, Error> {
    Ok(propfind(client, segments, "0").await?.is_some())
}

pub async fn list(client: &Client, segments: &[String]) -> Result<Vec<Entry>, Error> {
    let Some(body) = propfind(client, segments, "1").await? else {
        return Ok(Vec::new());
    };
    let doc = roxmltree::Document::parse(&body).map_err(|e| Error::Msg(e.to_string()))?;
    let own = segments.join("/");
    let mut entries: Vec<Entry> = doc
        .descendants()
        .filter(|n| n.has_tag_name((DAV_NS, "response")))
        .filter_map(|resp| {
            let href = resp
                .children()
                .find(|n| n.has_tag_name((DAV_NS, "href")))?
                .text()?;
            let decoded = percent_decode_str(href).decode_utf8_lossy().into_owned();
            let trimmed = decoded.trim_matches('/');
            if trimmed == own {
                return None;
            }
            let name = trimmed.rsplit('/').next()?.to_owned();
            let is_dir = resp
                .descendants()
                .any(|n| n.has_tag_name((DAV_NS, "collection")));
            let size = resp
                .descendants()
                .find(|n| n.has_tag_name((DAV_NS, "getcontentlength")))
                .and_then(|n| n.text())
                .and_then(|t| t.trim().parse().ok());
            let modified = resp
                .descendants()
                .find(|n| n.has_tag_name((DAV_NS, "getlastmodified")))
                .and_then(|n| n.text())
                .and_then(http_date);
            Some(Entry {
                name,
                is_dir,
                size,
                modified,
            })
        })
        .collect();
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then(a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}

/// Every file below `base` as `(path relative to base, size, modified)`, walking folders one
/// level at a time. The folder `skip` directly below `base` is not walked.
pub async fn list_files(
    client: &Client,
    base: &[String],
    skip: Option<&str>,
) -> Result<Vec<(Vec<String>, u64, Option<i64>)>, Error> {
    const MAX_DEPTH: usize = 12;
    let mut out = Vec::new();
    let mut stack: Vec<Vec<String>> = vec![Vec::new()];
    while let Some(rel) = stack.pop() {
        let dir: Vec<String> = base.iter().chain(rel.iter()).cloned().collect();
        for e in list(client, &dir).await? {
            if rel.is_empty() && e.is_dir && Some(e.name.as_str()) == skip {
                continue;
            }
            let mut child = rel.clone();
            child.push(e.name);
            if e.is_dir {
                if child.len() < MAX_DEPTH {
                    stack.push(child);
                }
            } else {
                out.push((child, e.size.unwrap_or(0), e.modified));
            }
        }
    }
    Ok(out)
}

/// Downloads a remote file to `dest`, counting what came down in `progress`.
pub async fn get(
    client: &Client,
    segments: &[String],
    dest: &Path,
    progress: Option<&watch::Sender<DownloadProgress>>,
) -> Result<(), Error> {
    let resp = client.get(url(segments)).send().await?;
    if !resp.status().is_success() {
        return Err(Error::Msg(format!("webdav GET {}", resp.status())));
    }
    save(resp, dest, progress).await
}

/// Writes a download's body to `dest` as it comes. With `progress`, each piece is in the file
/// before `written` counts it, so another reader of the file can read up to `written`.
pub(crate) async fn save(
    mut resp: reqwest::Response,
    dest: &Path,
    progress: Option<&watch::Sender<DownloadProgress>>,
) -> Result<(), Error> {
    let mut out = tokio::fs::File::create(dest).await?;
    while let Some(chunk) = resp.chunk().await? {
        out.write_all(&chunk).await?;
        if let Some(progress) = progress {
            // Writes are queued: only a flush puts them in the file for other readers.
            out.flush().await?;
            progress.send_modify(|p| p.written += chunk.len() as u64);
        }
    }
    out.flush().await?;
    Ok(())
}

/// Bytes read from a file with a `Range` header, and where they sit in it.
#[derive(Debug)]
pub struct Part {
    pub bytes: Vec<u8>,
    /// Where the first byte is in the file.
    pub start: u64,
    /// How many bytes the whole file has.
    pub total: u64,
}

/// What a `206` answer carries, placed by its `Content-Range: bytes <start>-<end>/<total>`.
pub(crate) async fn part_of(resp: reqwest::Response) -> Result<Part, Error> {
    let (start, total) = resp
        .headers()
        .get(header::CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| {
            let (span, total) = v.strip_prefix("bytes ")?.split_once('/')?;
            Some((span.split_once('-')?.0.parse().ok()?, total.parse().ok()?))
        })
        .ok_or_else(|| Error::Msg("a range read came back without its place".to_owned()))?;
    Ok(Part {
        bytes: resp.bytes().await?.to_vec(),
        start,
        total,
    })
}

/// Reads at most `len` bytes starting at `start`, fewer where the file ends: `None` when it ends
/// before `start`. One request, with no need to know the file's size first.
pub async fn get_part(
    client: &Client,
    segments: &[String],
    start: u64,
    len: u64,
) -> Result<Option<Part>, Error> {
    let end = start + len.saturating_sub(1);
    let resp = client
        .get(url(segments))
        .header(header::RANGE, format!("bytes={start}-{end}"))
        .send()
        .await?;
    match resp.status() {
        StatusCode::PARTIAL_CONTENT => Ok(Some(part_of(resp).await?)),
        StatusCode::RANGE_NOT_SATISFIABLE => Ok(None),
        // A 200 means the server ignored the range and would send the whole file.
        s => Err(Error::Msg(format!(
            "webdav range read {s} (server may not support ranges)"
        ))),
    }
}

/// Reads `len` bytes starting at `start`.
pub async fn get_range(
    client: &Client,
    segments: &[String],
    start: u64,
    len: u64,
) -> Result<Vec<u8>, Error> {
    get_part(client, segments, start, len)
        .await?
        .map(|part| part.bytes)
        .ok_or_else(|| Error::Msg("webdav range read past the end".to_owned()))
}

/// Size of the remote file, or `None` if it does not exist.
pub async fn remote_size(client: &Client, segments: &[String]) -> Result<Option<u64>, Error> {
    Ok(stat(client, segments).await?.map(|(size, _)| size))
}

/// Size of the remote file and when it was last written (Unix seconds), or `None` if it does not
/// exist.
pub async fn stat(
    client: &Client,
    segments: &[String],
) -> Result<Option<(u64, Option<i64>)>, Error> {
    let Some(body) = propfind(client, segments, "0").await? else {
        return Ok(None);
    };
    let doc = roxmltree::Document::parse(&body).map_err(|e| Error::Msg(e.to_string()))?;
    let text = |name: &str| {
        doc.descendants()
            .find(|n| n.has_tag_name((DAV_NS, name)))
            .and_then(|n| n.text())
            .map(str::trim)
    };
    let Some(size) = text("getcontentlength").and_then(|t| t.parse().ok()) else {
        return Ok(None);
    };
    Ok(Some((size, text("getlastmodified").and_then(http_date))))
}

/// The server's own time in Unix seconds, from reading a byte of a file that is there. A `GET`
/// and not a `PROPFIND`: Tailscale answers those from what it remembers, on this device, and
/// with this device's time. `None` when the file is not there or the answer has no `Date`.
pub async fn time_there(client: &Client, segments: &[String]) -> Result<Option<i64>, Error> {
    let resp = client
        .get(url(segments))
        .header(header::RANGE, "bytes=0-0")
        .send()
        .await?;
    match resp.status() {
        StatusCode::NOT_FOUND => Ok(None),
        s if s.is_success() => Ok(date_of(&resp)),
        s => Err(Error::Msg(format!("webdav GET {s}"))),
    }
}

/// When the server that sent a response says it did.
pub fn date_of(resp: &reqwest::Response) -> Option<i64> {
    resp.headers()
        .get(header::DATE)
        .and_then(|date| date.to_str().ok())
        .and_then(http_date)
}

/// An HTTP date as Unix seconds.
fn http_date(text: &str) -> Option<i64> {
    let at = jiff::fmt::rfc2822::parse(text.trim()).ok()?;
    Some(at.timestamp().as_second())
}

pub async fn mkcol(client: &Client, segments: &[String]) -> Result<(), Error> {
    if make_folder(client, segments).await? {
        tidy_sidecar(client, segments).await;
    }
    Ok(())
}

/// Makes a folder and leaves what a Mac puts beside it; `false` when it is there already.
pub async fn make_folder(client: &Client, segments: &[String]) -> Result<bool, Error> {
    let resp = client
        .request(method("MKCOL")?, url(segments))
        .send()
        .await?;
    match resp.status() {
        // 405 = already exists
        StatusCode::METHOD_NOT_ALLOWED => Ok(false),
        s if s.is_success() => Ok(true),
        s => Err(Error::Msg(format!("webdav MKCOL {s}"))),
    }
}

/// Deletes a single remote file. A file that is already gone counts as success.
pub async fn delete(client: &Client, segments: &[String]) -> Result<(), Error> {
    let resp = client.delete(url(segments)).send().await?;
    match resp.status() {
        StatusCode::NOT_FOUND => Ok(()),
        s if s.is_success() => Ok(()),
        s => Err(Error::Msg(format!("webdav DELETE {s}"))),
    }
}

/// Moves a remote file. Unless `overwrite`, fails (412) rather than replace something already
/// at `to`.
pub async fn move_file(
    client: &Client,
    from: &[String],
    to: &[String],
    overwrite: bool,
) -> Result<(), Error> {
    let resp = client
        .request(method("MOVE")?, url(from))
        .header("Destination", url(to))
        .header("Overwrite", if overwrite { "T" } else { "F" })
        .send()
        .await?;
    match resp.status() {
        s if s.is_success() => Ok(()),
        s => Err(Error::Msg(format!("webdav MOVE {s}"))),
    }
}

/// Moves a remote file only if nothing is at `to` yet, in one step on the server. Returns `false`
/// (412) when something already is.
pub async fn move_new(client: &Client, from: &[String], to: &[String]) -> Result<bool, Error> {
    let resp = client
        .request(method("MOVE")?, url(from))
        .header("Destination", url(to))
        .header("Overwrite", "F")
        .send()
        .await?;
    match resp.status() {
        StatusCode::PRECONDITION_FAILED => Ok(false),
        s if s.is_success() => Ok(true),
        s => Err(Error::Msg(format!("webdav MOVE {s}"))),
    }
}

pub async fn put(client: &Client, segments: &[String], file: &Path) -> Result<(), Error> {
    let handle = tokio::fs::File::open(file).await?;
    let len = handle.metadata().await?.len();
    let resp = client
        .put(url(segments))
        .header(header::CONTENT_LENGTH, len)
        .body(Body::from(handle))
        .send()
        .await?;
    if resp.status().is_success() {
        tidy_sidecar(client, segments).await;
        Ok(())
    } else {
        Err(Error::Msg(format!("webdav PUT {}", resp.status())))
    }
}

/// Where a Mac sharing the folder keeps the `AppleDouble` file of `segments` (see
/// [`crate::apple_double`]).
fn sidecar_of(segments: &[String]) -> Option<Vec<String>> {
    let (name, folder) = segments.split_last()?;
    let mut sidecar = folder.to_vec();
    sidecar.push(crate::apple_double::sidecar_name(name));
    Some(sidecar)
}

/// Deletes the `AppleDouble` file a Mac sharing the folder made when it wrote `segments`. A `._`
/// file of anything else stays. A move on the server carries the sidecar along, so removing it
/// from a part file before the move keeps the final name clean too.
async fn remove_sidecar(client: &Client, segments: &[String]) -> Result<(), Error> {
    let Some(sidecar) = sidecar_of(segments) else {
        return Ok(());
    };
    let resp = client
        .get(url(&sidecar))
        .header(header::RANGE, "bytes=0-3")
        .send()
        .await?;
    match resp.status() {
        StatusCode::NOT_FOUND => Ok(()),
        s if s.is_success() => {
            if crate::apple_double::is_apple_double(&resp.bytes().await?) {
                delete(client, &sidecar).await
            } else {
                Ok(())
            }
        }
        s => Err(Error::Msg(format!("webdav GET {s}"))),
    }
}

/// [`remove_sidecar`], best effort: a sidecar that stays only clutters the folder.
async fn tidy_sidecar(client: &Client, segments: &[String]) {
    if let Err(e) = remove_sidecar(client, segments).await {
        log::warn!(
            "could not remove the macOS sidecar of {}: {e}",
            segments.join("/")
        );
    }
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use super::*;

    #[test]
    fn the_sidecar_sits_beside_the_file() {
        let seg = |parts: &[&str]| parts.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();
        for (path, sidecar) in [
            (
                seg(&["tn", "m", "share", "Artist", "Song.mp3.part"]),
                Some(seg(&["tn", "m", "share", "Artist", "._Song.mp3.part"])),
            ),
            (seg(&["Artist"]), Some(seg(&["._Artist"]))),
            (seg(&[]), None),
        ] {
            assert_eq!(sidecar_of(&path), sidecar, "{path:?}");
        }
    }

    /// Runs only when `MANPLAY_DAV_SIDECAR_DIR` is the folder a scratch `WebDAV` server at
    /// `MANPLAY_DAV_BASE` serves from an exFAT disk on a Mac, where macOS makes the sidecars.
    #[tokio::test]
    async fn an_upload_leaves_no_sidecars_on_a_mac_share() {
        let (Ok(_), Ok(served)) = (
            std::env::var("MANPLAY_DAV_BASE"),
            std::env::var("MANPLAY_DAV_SIDECAR_DIR"),
        ) else {
            return;
        };
        let client = Client::new();
        let folder = format!("manplay-{}", std::process::id());
        let seg = |parts: &[&str]| parts.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();
        let song = std::env::temp_dir().join("manplay-dav-sidecar.mp3");
        std::fs::write(&song, b"audio").expect("song");

        mkcol(&client, &seg(&[&folder])).await.expect("folder");
        mkcol(&client, &seg(&[&folder, "Artist"]))
            .await
            .expect("folder");
        let part = seg(&[&folder, "Artist", "Song.mp3.part"]);
        put(&client, &part, &song).await.expect("upload");
        move_file(
            &client,
            &part,
            &seg(&[&folder, "Artist", "Song.mp3"]),
            false,
        )
        .await
        .expect("move");

        let root = std::path::Path::new(&served).join(&folder);
        let left: Vec<_> = walkdir::WalkDir::new(&root)
            .into_iter()
            .filter_map(Result::ok)
            .filter(|e| e.file_name().to_string_lossy().starts_with("._"))
            .map(walkdir::DirEntry::into_path)
            .collect();
        let folder_sidecar = std::path::Path::new(&served).join(format!("._{folder}"));
        let folder_sidecar_left = folder_sidecar.exists();
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_file(&folder_sidecar);
        assert!(left.is_empty(), "{left:?}");
        assert!(!folder_sidecar_left, "{}", folder_sidecar.display());
    }

    /// Runs only when `MANPLAY_DAV_BASE` points at a scratch `WebDAV` server.
    #[tokio::test]
    async fn roundtrip_against_local_server() {
        if std::env::var("MANPLAY_DAV_BASE").is_err() {
            return;
        }
        let client = Client::new();
        let seg = |parts: &[&str]| parts.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();
        let dir = std::env::temp_dir().join("manplay-dav-test.txt");
        std::fs::write(&dir, "hello").unwrap_or_default();

        mkcol(&client, &seg(&["tn", "m", "share", "Ärtist"]))
            .await
            .unwrap_or_default();
        mkcol(&client, &seg(&["tn", "m", "share", "Ärtist"]))
            .await
            .unwrap_or_default(); // idempotent
        let file = seg(&["tn", "m", "share", "Ärtist", "a b#1.txt"]);
        assert_eq!(remote_size(&client, &file).await.ok(), Some(None));
        put(&client, &file, &dir).await.unwrap_or_default();
        assert_eq!(remote_size(&client, &file).await.ok(), Some(Some(5)));

        let shares = list(&client, &seg(&["tn", "m"])).await.unwrap_or_default();
        assert_eq!(
            shares.iter().map(|e| e.name.as_str()).collect::<Vec<_>>(),
            ["share"]
        );
        let inner = list(&client, &seg(&["tn", "m", "share", "Ärtist"]))
            .await
            .unwrap_or_default();
        assert_eq!(inner.len(), 1);
        assert_eq!(inner.first().map(|e| e.name.as_str()), Some("a b#1.txt"));

        delete(&client, &file).await.unwrap_or_default();
        assert_eq!(remote_size(&client, &file).await.ok(), Some(None));
        // Deleting something already gone is fine, and leaves the folder alone.
        assert!(delete(&client, &file).await.is_ok());
        assert!(
            exists(&client, &seg(&["tn", "m", "share", "Ärtist"]))
                .await
                .unwrap_or(false)
        );
    }
}
