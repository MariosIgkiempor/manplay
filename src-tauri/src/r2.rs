//! Minimal Cloudflare R2 client (S3 API, `SigV4`, unsigned payload over HTTPS).

use std::fmt::Write as _;
use std::path::Path;

use hmac::{Hmac, KeyInit, Mac};
use percent_encoding::{AsciiSet, NON_ALPHANUMERIC, utf8_percent_encode};
use reqwest::{Body, Client, Method, StatusCode, header};
use sha2::{Digest, Sha256};

use crate::error::Error;
use crate::sync::{CHANGED_WHILE_SENT, FileState};

pub const TARGET_PREFIX: &str = "r2:";
const KEYCHAIN_SERVICE: &str = "manplay-r2";
const UNSIGNED: &str = "UNSIGNED-PAYLOAD";
const ENCODE: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'.')
    .remove(b'_')
    .remove(b'~');

#[derive(Clone)]
pub struct R2 {
    pub account: String,
    pub bucket: String,
    key_id: String,
    secret: String,
}

fn hmac(key: &[u8], data: &str) -> Vec<u8> {
    // HMAC accepts keys of any length, so this cannot fail.
    let Ok(mut mac) = Hmac::<Sha256>::new_from_slice(key) else {
        return Vec::new();
    };
    mac.update(data.as_bytes());
    mac.finalize().into_bytes().to_vec()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().fold(String::new(), |mut s, b| {
        let _ = write!(s, "{b:02x}");
        s
    })
}

/// `(YYYYMMDD, YYYYMMDD'T'HHMMSS'Z')` in UTC.
fn timestamps(unix: i64) -> (String, String) {
    let days = unix.div_euclid(86_400);
    let secs = unix.rem_euclid(86_400);
    // Howard Hinnant's civil-from-days.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    let date = format!("{y:04}{m:02}{d:02}");
    let full = format!(
        "{date}T{:02}{:02}{:02}Z",
        secs / 3600,
        secs % 3600 / 60,
        secs % 60
    );
    (date, full)
}

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_secs()).unwrap_or(0))
}

/// Size and `ETag` of an object.
pub type Stat = (u64, Option<String>);

/// What moving an object takes: a bucket cannot rename.
pub trait Objects {
    async fn stat(&self, key: &[String]) -> Result<Option<Stat>, Error>;
    async fn copy(&self, from: &[String], to: &[String]) -> Result<(), Error>;
    async fn delete(&self, key: &[String]) -> Result<(), Error>;
}

impl Objects for (&R2, &Client) {
    async fn stat(&self, key: &[String]) -> Result<Option<Stat>, Error> {
        self.0.stat(self.1, key).await
    }

    async fn copy(&self, from: &[String], to: &[String]) -> Result<(), Error> {
        self.0.copy(self.1, from, to).await
    }

    async fn delete(&self, key: &[String]) -> Result<(), Error> {
        self.0.delete(self.1, key).await
    }
}

/// What sending a file to a bucket takes: an object is taken whole, in one step.
pub trait Uploads {
    async fn put(&self, key: &[String], file: &Path) -> Result<(), Error>;
    /// Only where no object is yet: `false` when one is.
    async fn put_new(&self, key: &[String], file: &Path) -> Result<bool, Error>;
}

impl Uploads for (&R2, &Client) {
    async fn put(&self, key: &[String], file: &Path) -> Result<(), Error> {
        self.0.put(self.1, key, file).await
    }

    async fn put_new(&self, key: &[String], file: &Path) -> Result<bool, Error> {
        self.0.put_new(self.1, key, file).await
    }
}

/// Tries at sending a file that changes while it goes up, before giving up on it.
const TRIES_WHILE_CHANGING: usize = 3;

/// [`crate::sync::Backend::put_whole`] on R2. Unless `overwrite`, the object is only made where
/// none is yet, in one step on the server, and [`Error::AlreadyThere`] says when one is. An object
/// is replaced in one step, so a file that changed while it went up is sent again, over what this
/// upload put there.
pub async fn put_whole(
    store: &impl Uploads,
    key: &[String],
    file: &Path,
    overwrite: bool,
) -> Result<(), Error> {
    let mut replace = overwrite;
    for _ in 0..TRIES_WHILE_CHANGING {
        let before = FileState::of(file).await?;
        if replace {
            store.put(key, file).await?;
        } else if !store.put_new(key, file).await? {
            return Err(Error::AlreadyThere);
        }
        if FileState::of(file).await? == before {
            return Ok(());
        }
        replace = true;
    }
    Err(Error::Msg(CHANGED_WHILE_SENT.to_owned()))
}

/// Moves an object that is as `seen`, never over another: `false` when something else is at `to`.
/// The old one goes only once the copy is there whole, so a stop in between leaves two, and the
/// next try finishes the move.
pub async fn move_new(
    store: &impl Objects,
    from: &[String],
    to: &[String],
    seen: &Stat,
) -> Result<bool, Error> {
    match store.stat(to).await? {
        Some(there) if there == *seen && seen.1.is_some() => {}
        Some(_) => return Ok(false),
        None => {
            store.copy(from, to).await?;
            let copied = store.stat(to).await?;
            if copied.as_ref().map(|(size, _)| *size) != Some(seen.0) {
                return Err(Error::Msg(
                    "r2 COPY left an object that is not whole".to_owned(),
                ));
            }
        }
    }
    store.delete(from).await?;
    Ok(true)
}

/// Moves an object as [`move_new`] does, whatever it is now, and fails when something else is at
/// `to`. There is no move that replaces: nothing that moves files wants one, and an upload that
/// replaces an object does so in one step.
pub async fn rename(store: &impl Objects, from: &[String], to: &[String]) -> Result<(), Error> {
    let Some(seen) = store.stat(from).await? else {
        return Err(Error::Msg(format!("r2 COPY: no {} there", from.join("/"))));
    };
    if move_new(store, from, to, &seen).await? {
        Ok(())
    } else {
        Err(Error::Msg(format!(
            "r2 COPY: something else is at {}",
            to.join("/")
        )))
    }
}

impl R2 {
    pub fn new(account: &str, bucket: &str, key_id: &str, secret: &str) -> Self {
        Self {
            account: account.to_owned(),
            bucket: bucket.to_owned(),
            key_id: key_id.to_owned(),
            secret: secret.to_owned(),
        }
    }

    fn host(&self) -> String {
        format!("{}.r2.cloudflarestorage.com", self.account)
    }

    /// `key` empty addresses the bucket itself.
    fn path(&self, key: &[String]) -> String {
        let mut out = format!("/{}", utf8_percent_encode(&self.bucket, ENCODE));
        for s in key {
            out.push('/');
            out.push_str(&utf8_percent_encode(s, ENCODE).to_string());
        }
        out
    }

    fn request(&self, client: &Client, method: &Method, key: &[String]) -> reqwest::RequestBuilder {
        self.signed(client, method, key, &[])
    }

    fn signed(
        &self,
        client: &Client,
        method: &Method,
        key: &[String],
        query: &[(&str, &str)],
    ) -> reqwest::RequestBuilder {
        self.signed_with(client, method, key, query, &[])
    }

    /// `query` pairs must already be sorted by name, as `SigV4` requires. `extra` are additional
    /// headers to sign and send (lower-case names).
    fn signed_with(
        &self,
        client: &Client,
        method: &Method,
        key: &[String],
        query: &[(&str, &str)],
        extra: &[(&str, &str)],
    ) -> reqwest::RequestBuilder {
        let host = self.host();
        let path = self.path(key);
        let query = query
            .iter()
            .map(|(k, v)| {
                format!(
                    "{}={}",
                    utf8_percent_encode(k, ENCODE),
                    utf8_percent_encode(v, ENCODE)
                )
            })
            .collect::<Vec<_>>()
            .join("&");
        let (date, stamp) = timestamps(now());
        let mut headers: Vec<(&str, &str)> = vec![
            ("host", host.as_str()),
            ("x-amz-content-sha256", UNSIGNED),
            ("x-amz-date", stamp.as_str()),
        ];
        headers.extend_from_slice(extra);
        headers.sort_by(|a, b| a.0.cmp(b.0));
        let canonical_headers: String = headers.iter().fold(String::new(), |mut lines, (k, v)| {
            let _ = writeln!(lines, "{k}:{v}");
            lines
        });
        let signed_headers = headers
            .iter()
            .map(|(k, _)| *k)
            .collect::<Vec<_>>()
            .join(";");
        let canonical =
            format!("{method}\n{path}\n{query}\n{canonical_headers}\n{signed_headers}\n{UNSIGNED}");
        let scope = format!("{date}/auto/s3/aws4_request");
        let to_sign = format!(
            "AWS4-HMAC-SHA256\n{stamp}\n{scope}\n{}",
            hex(&Sha256::digest(canonical.as_bytes()))
        );
        let k = hmac(format!("AWS4{}", self.secret).as_bytes(), &date);
        let k = hmac(&k, "auto");
        let k = hmac(&k, "s3");
        let k = hmac(&k, "aws4_request");
        let sig = hex(&hmac(&k, &to_sign));
        let auth = format!(
            "AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders={signed_headers}, Signature={sig}",
            self.key_id
        );
        let url = if query.is_empty() {
            format!("https://{host}{path}")
        } else {
            format!("https://{host}{path}?{query}")
        };
        let mut req = client
            .request(method.clone(), url)
            .header("x-amz-date", stamp)
            .header("x-amz-content-sha256", UNSIGNED)
            .header(header::AUTHORIZATION, auth);
        for (k, v) in extra {
            req = req.header(*k, *v);
        }
        req
    }

    /// Server-side copy of `from` to `to` inside the bucket.
    pub async fn copy(&self, client: &Client, from: &[String], to: &[String]) -> Result<(), Error> {
        let source = self.path(from);
        let resp = self
            .signed_with(
                client,
                &Method::PUT,
                to,
                &[],
                &[("x-amz-copy-source", source.as_str())],
            )
            .header(header::CONTENT_LENGTH, 0)
            .send()
            .await?;
        if resp.status().is_success() {
            Ok(())
        } else {
            Err(Error::Msg(format!("r2 COPY {}", resp.status())))
        }
    }

    /// Verifies credentials and that the bucket exists.
    pub async fn check(&self, client: &Client) -> Result<(), Error> {
        self.time_there(client).await.map(|_| ())
    }

    /// R2's own time in Unix seconds, from asking for the bucket; `None` when the answer does not
    /// say.
    pub async fn time_there(&self, client: &Client) -> Result<Option<i64>, Error> {
        let resp = self.request(client, &Method::HEAD, &[]).send().await?;
        match resp.status() {
            s if s.is_success() => Ok(crate::webdav::date_of(&resp)),
            StatusCode::NOT_FOUND => Err(Error::Msg("bucket not found".to_owned())),
            StatusCode::FORBIDDEN | StatusCode::UNAUTHORIZED => Err(Error::Msg(
                "access denied: check the account ID, keys and bucket permissions".to_owned(),
            )),
            s => Err(Error::Msg(format!("r2 HEAD bucket {s}"))),
        }
    }

    pub async fn remote_size(&self, client: &Client, key: &[String]) -> Result<Option<u64>, Error> {
        Ok(self.stat(client, key).await?.map(|(size, _)| size))
    }

    /// Size and `ETag` of an object, or `None` when there is none.
    pub async fn stat(
        &self,
        client: &Client,
        key: &[String],
    ) -> Result<Option<(u64, Option<String>)>, Error> {
        let resp = self.request(client, &Method::HEAD, key).send().await?;
        match resp.status() {
            StatusCode::NOT_FOUND => Ok(None),
            s if s.is_success() => {
                let text = |name| resp.headers().get(name).and_then(|v| v.to_str().ok());
                let size = text(header::CONTENT_LENGTH).and_then(|v| v.parse().ok());
                let etag = text(header::ETAG).map(str::to_owned);
                Ok(size.map(|size| (size, etag)))
            }
            s => Err(Error::Msg(format!("r2 HEAD {s}"))),
        }
    }

    pub async fn put(&self, client: &Client, key: &[String], file: &Path) -> Result<(), Error> {
        let handle = tokio::fs::File::open(file).await?;
        let len = handle.metadata().await?.len();
        let resp = self
            .request(client, &Method::PUT, key)
            .header(header::CONTENT_LENGTH, len)
            .body(Body::from(handle))
            .send()
            .await?;
        if resp.status().is_success() {
            Ok(())
        } else {
            Err(Error::Msg(format!("r2 PUT {}", resp.status())))
        }
    }

    /// Uploads `file` only if no object is at `key` yet, in one step on the server
    /// (`If-None-Match: *`). Returns `false` (412) when one already is.
    pub async fn put_new(
        &self,
        client: &Client,
        key: &[String],
        file: &Path,
    ) -> Result<bool, Error> {
        let handle = tokio::fs::File::open(file).await?;
        let len = handle.metadata().await?.len();
        let resp = self
            .signed_with(client, &Method::PUT, key, &[], &[("if-none-match", "*")])
            .header(header::CONTENT_LENGTH, len)
            .body(Body::from(handle))
            .send()
            .await?;
        match resp.status() {
            StatusCode::PRECONDITION_FAILED => Ok(false),
            s if s.is_success() => Ok(true),
            s => Err(Error::Msg(format!("r2 PUT {s}"))),
        }
    }

    /// Every object below `prefix` as `(full key, size, ETag)`.
    pub async fn list(
        &self,
        client: &Client,
        prefix: &[String],
    ) -> Result<Vec<(String, u64, Option<String>)>, Error> {
        let prefix = if prefix.is_empty() {
            String::new()
        } else {
            format!("{}/", prefix.join("/"))
        };
        let mut out = Vec::new();
        let mut token = String::new();
        loop {
            let mut query = Vec::new();
            if !token.is_empty() {
                query.push(("continuation-token", token.as_str()));
            }
            query.push(("list-type", "2"));
            if !prefix.is_empty() {
                query.push(("prefix", prefix.as_str()));
            }
            let resp = self
                .signed(client, &Method::GET, &[], &query)
                .send()
                .await?;
            if !resp.status().is_success() {
                return Err(Error::Msg(format!("r2 LIST {}", resp.status())));
            }
            let body = resp.text().await?;
            let doc = roxmltree::Document::parse(&body).map_err(|e| Error::Msg(e.to_string()))?;
            let text = |n: roxmltree::Node<'_, '_>, tag: &str| {
                n.children()
                    .find(|c| c.has_tag_name(tag))
                    .and_then(|c| c.text())
                    .map(str::to_owned)
            };
            for c in doc.descendants().filter(|n| n.has_tag_name("Contents")) {
                if let Some(key) = text(c, "Key") {
                    let size = text(c, "Size").and_then(|s| s.parse().ok()).unwrap_or(0);
                    out.push((key, size, text(c, "ETag")));
                }
            }
            let root = doc.root_element();
            let truncated = text(root, "IsTruncated").is_some_and(|t| t == "true");
            match text(root, "NextContinuationToken") {
                Some(next) if truncated => token = next,
                _ => break,
            }
        }
        Ok(out)
    }

    /// The folders and objects directly inside `prefix`; R2 has no real folders, so a folder is a
    /// shared key prefix.
    pub async fn list_dir(
        &self,
        client: &Client,
        prefix: &[String],
    ) -> Result<Vec<crate::webdav::Entry>, Error> {
        let prefix = if prefix.is_empty() {
            String::new()
        } else {
            format!("{}/", prefix.join("/"))
        };
        let mut out = Vec::new();
        let mut token = String::new();
        loop {
            // Pairs must stay sorted by name.
            let mut query = Vec::new();
            if !token.is_empty() {
                query.push(("continuation-token", token.as_str()));
            }
            query.push(("delimiter", "/"));
            query.push(("list-type", "2"));
            if !prefix.is_empty() {
                query.push(("prefix", prefix.as_str()));
            }
            let resp = self
                .signed(client, &Method::GET, &[], &query)
                .send()
                .await?;
            if !resp.status().is_success() {
                return Err(Error::Msg(format!("r2 LIST {}", resp.status())));
            }
            let body = resp.text().await?;
            let doc = roxmltree::Document::parse(&body).map_err(|e| Error::Msg(e.to_string()))?;
            let text = |n: roxmltree::Node<'_, '_>, tag: &str| {
                n.children()
                    .find(|c| c.has_tag_name(tag))
                    .and_then(|c| c.text())
                    .map(str::to_owned)
            };
            let name_of = |key: &str| {
                key.strip_prefix(prefix.as_str())
                    .unwrap_or(key)
                    .trim_end_matches('/')
                    .to_owned()
            };
            for c in doc
                .descendants()
                .filter(|n| n.has_tag_name("CommonPrefixes"))
            {
                if let Some(p) = text(c, "Prefix") {
                    out.push(crate::webdav::Entry {
                        name: name_of(&p),
                        is_dir: true,
                        size: None,
                        modified: None,
                    });
                }
            }
            for c in doc.descendants().filter(|n| n.has_tag_name("Contents")) {
                let Some(key) = text(c, "Key") else { continue };
                let name = name_of(&key);
                // The folder's own placeholder key, if one exists.
                if key.ends_with('/') || name.is_empty() {
                    continue;
                }
                out.push(crate::webdav::Entry {
                    name,
                    is_dir: false,
                    size: text(c, "Size").and_then(|s| s.parse().ok()),
                    modified: text(c, "LastModified")
                        .and_then(|t| t.parse::<jiff::Timestamp>().ok())
                        .map(jiff::Timestamp::as_second),
                });
            }
            let root = doc.root_element();
            let truncated = text(root, "IsTruncated").is_some_and(|t| t == "true");
            match text(root, "NextContinuationToken") {
                Some(next) if truncated => token = next,
                _ => break,
            }
        }
        Ok(out)
    }

    /// Reads at most `len` bytes starting at `start`, fewer where the object ends: `None` when it
    /// ends before `start`.
    pub async fn get_part(
        &self,
        client: &Client,
        key: &[String],
        start: u64,
        len: u64,
    ) -> Result<Option<crate::webdav::Part>, Error> {
        let end = start + len.saturating_sub(1);
        let resp = self
            .request(client, &Method::GET, key)
            .header(header::RANGE, format!("bytes={start}-{end}"))
            .send()
            .await?;
        match resp.status() {
            StatusCode::PARTIAL_CONTENT => Ok(Some(crate::webdav::part_of(resp).await?)),
            StatusCode::RANGE_NOT_SATISFIABLE => Ok(None),
            s => Err(Error::Msg(format!("r2 range read {s}"))),
        }
    }

    /// Reads `len` bytes starting at `start`.
    pub async fn get_range(
        &self,
        client: &Client,
        key: &[String],
        start: u64,
        len: u64,
    ) -> Result<Vec<u8>, Error> {
        self.get_part(client, key, start, len)
            .await?
            .map(|part| part.bytes)
            .ok_or_else(|| Error::Msg("r2 range read past the end".to_owned()))
    }

    /// Downloads an object to `dest`, counting what came down in `progress`.
    pub async fn get(
        &self,
        client: &Client,
        key: &[String],
        dest: &Path,
        progress: Option<&tokio::sync::watch::Sender<crate::sync::DownloadProgress>>,
    ) -> Result<(), Error> {
        let resp = self.request(client, &Method::GET, key).send().await?;
        if !resp.status().is_success() {
            return Err(Error::Msg(format!("r2 GET {}", resp.status())));
        }
        crate::webdav::save(resp, dest, progress).await
    }

    /// A file that is already gone counts as success.
    pub async fn delete(&self, client: &Client, key: &[String]) -> Result<(), Error> {
        let resp = self.request(client, &Method::DELETE, key).send().await?;
        match resp.status() {
            StatusCode::NOT_FOUND => Ok(()),
            s if s.is_success() => Ok(()),
            s => Err(Error::Msg(format!("r2 DELETE {s}"))),
        }
    }

    pub fn save_credentials(&self, target_id: i64) -> Result<(), Error> {
        let value = format!("{}\n{}", self.key_id, self.secret);
        entry(target_id)?
            .set_password(&value)
            .map_err(|e| Error::Msg(format!("keychain: {e}")))?;
        if let Ok(mut c) = cache().lock() {
            c.insert(target_id, value);
        }
        Ok(())
    }

    pub fn load(account: &str, bucket: &str, target_id: i64) -> Result<Self, Error> {
        // Read the keychain once per launch; macOS prompts on every read otherwise.
        let cached = cache().lock().ok().and_then(|c| c.get(&target_id).cloned());
        let stored = if let Some(s) = cached {
            s
        } else {
            let s = entry(target_id)?.get_password().map_err(unreadable)?;
            if let Ok(mut c) = cache().lock() {
                c.insert(target_id, s.clone());
            }
            s
        };
        let (key_id, secret) = stored
            .split_once('\n')
            .ok_or_else(|| Error::Msg("keychain: malformed R2 credentials".to_owned()))?;
        Ok(Self::new(account, bucket, key_id, secret))
    }
}

fn cache() -> &'static std::sync::Mutex<std::collections::HashMap<i64, String>> {
    static CACHE: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<i64, String>>> =
        std::sync::OnceLock::new();
    CACHE.get_or_init(Default::default)
}

pub fn forget_credentials(target_id: i64) {
    if let Ok(mut c) = cache().lock() {
        c.remove(&target_id);
    }
    if let Ok(e) = entry(target_id) {
        let _ = e.delete_credential();
    }
}

fn unreadable(e: keyring::Error) -> Error {
    match e {
        keyring::Error::NoEntry => Error::NoCredentials,
        e => Error::Msg(format!("keychain: {e}")),
    }
}

fn entry(target_id: i64) -> Result<keyring::Entry, Error> {
    keyring::Entry::new(
        &crate::device::keychain_service(KEYCHAIN_SERVICE),
        &format!("target-{target_id}"),
    )
    .map_err(|e| Error::Msg(format!("keychain: {e}")))
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use super::*;

    use std::future::{Future, ready};

    /// A bucket in memory that counts what it is asked, and can stop part way.
    #[derive(Default)]
    struct Bucket {
        objects: std::cell::RefCell<std::collections::BTreeMap<String, Stat>>,
        asked: std::cell::Cell<usize>,
        /// How many requests it answers before it goes away.
        answers: Option<usize>,
        /// A copy that comes out shorter than what was copied.
        cuts_copies: bool,
    }

    impl Bucket {
        fn with(objects: &[(&str, u64, &str)]) -> Self {
            let objects = objects
                .iter()
                .map(|(key, size, etag)| ((*key).to_owned(), (*size, Some((*etag).to_owned()))));
            Self {
                objects: std::cell::RefCell::new(objects.collect()),
                ..Self::default()
            }
        }

        fn ask(&self) -> Result<(), Error> {
            self.asked.set(self.asked.get() + 1);
            if self
                .answers
                .is_some_and(|answers| self.asked.get() > answers)
            {
                return Err(Error::Msg("gone".to_owned()));
            }
            Ok(())
        }

        fn keys(&self) -> Vec<String> {
            self.objects.borrow().keys().cloned().collect()
        }
    }

    impl Objects for Bucket {
        fn stat(&self, key: &[String]) -> impl Future<Output = Result<Option<Stat>, Error>> {
            ready(
                self.ask()
                    .map(|()| self.objects.borrow().get(&key.join("/")).cloned()),
            )
        }

        fn copy(&self, from: &[String], to: &[String]) -> impl Future<Output = Result<(), Error>> {
            ready(self.ask().and_then(|()| {
                let from = self.objects.borrow().get(&from.join("/")).cloned();
                let (size, etag) = from.ok_or_else(|| Error::Msg("no such key".to_owned()))?;
                let size = if self.cuts_copies { size - 1 } else { size };
                self.objects.borrow_mut().insert(to.join("/"), (size, etag));
                Ok(())
            }))
        }

        fn delete(&self, key: &[String]) -> impl Future<Output = Result<(), Error>> {
            ready(self.ask().map(|()| {
                self.objects.borrow_mut().remove(&key.join("/"));
            }))
        }
    }

    /// What this device sends: the object is named `ETag` "mine", whatever the file holds.
    impl Uploads for Bucket {
        fn put(&self, key: &[String], file: &Path) -> impl Future<Output = Result<(), Error>> {
            ready(self.ask().and_then(|()| {
                let size = std::fs::metadata(file)?.len();
                let object = (size, Some("mine".to_owned()));
                self.objects.borrow_mut().insert(key.join("/"), object);
                Ok(())
            }))
        }

        fn put_new(
            &self,
            key: &[String],
            file: &Path,
        ) -> impl Future<Output = Result<bool, Error>> {
            ready(self.ask().and_then(|()| {
                if self.objects.borrow().contains_key(&key.join("/")) {
                    return Ok(false);
                }
                let size = std::fs::metadata(file)?.len();
                let object = (size, Some("mine".to_owned()));
                self.objects.borrow_mut().insert(key.join("/"), object);
                Ok(true)
            }))
        }
    }

    /// An upload that may not replace anything (a Backup's copy of a song, a chunk of the shared
    /// library's log) leaves an object that appeared at its key since it looked, as on `WebDAV`.
    #[test]
    fn an_upload_that_may_not_replace_leaves_what_is_there() {
        let file = std::env::temp_dir().join(format!("manplay-r2-put-{}", std::process::id()));
        std::fs::write(&file, b"the song").expect("file");
        let key = ["a.mp3".to_owned()];
        // (what is at the key, whether the upload may replace it, what is there after, sent)
        let cases = [
            (None, false, "mine", true),
            (Some("theirs"), false, "theirs", false),
            (Some("theirs"), true, "mine", true),
        ];
        for (there, overwrite, after, sent) in cases {
            let objects: Vec<_> = there.map(|etag| ("a.mp3", 9, etag)).into_iter().collect();
            let bucket = Bucket::with(&objects);
            let put = tauri::async_runtime::block_on(put_whole(&bucket, &key, &file, overwrite));
            assert_eq!(put.is_ok(), sent, "{there:?}, {overwrite}: {put:?}");
            if !sent {
                assert!(matches!(put, Err(Error::AlreadyThere)), "{put:?}");
            }
            let object = bucket.objects.borrow().get("a.mp3").cloned();
            let etag = object.and_then(|(_, etag)| etag);
            assert_eq!(etag.as_deref(), Some(after), "{there:?}, {overwrite}");
        }
        let _ = std::fs::remove_file(&file);
    }

    fn move_a_to_trash(bucket: &Bucket) -> Result<bool, Error> {
        let key = |text: &str| text.split('/').map(str::to_owned).collect::<Vec<_>>();
        let seen = (9, Some("a".to_owned()));
        tauri::async_runtime::block_on(move_new(bucket, &key("a.mp3"), &key("trash/a.mp3"), &seen))
    }

    #[test]
    fn an_object_moves_by_a_copy_that_is_whole_before_the_old_one_goes() {
        let bucket = Bucket::with(&[("a.mp3", 9, "a")]);
        assert!(move_a_to_trash(&bucket).expect("move"));
        assert_eq!(bucket.keys(), ["trash/a.mp3"]);
        // With the look at the object that goes before it, 5 for each song.
        assert_eq!(bucket.asked.get(), 4);

        let cut = Bucket {
            cuts_copies: true,
            ..Bucket::with(&[("a.mp3", 9, "a")])
        };
        assert!(move_a_to_trash(&cut).is_err());
        assert_eq!(cut.keys(), ["a.mp3", "trash/a.mp3"], "the old one stays");
    }

    #[test]
    fn an_object_is_never_moved_over_another() {
        let bucket = Bucket::with(&[("a.mp3", 9, "a"), ("trash/a.mp3", 9, "other")]);
        assert!(!move_a_to_trash(&bucket).expect("move"));
        assert_eq!(bucket.keys(), ["a.mp3", "trash/a.mp3"]);
    }

    #[test]
    fn a_move_that_stops_anywhere_keeps_the_object_and_is_finished_by_the_next() {
        for answers in 0..4 {
            let mut bucket = Bucket {
                answers: Some(answers),
                ..Bucket::with(&[("a.mp3", 9, "a")])
            };
            assert!(move_a_to_trash(&bucket).is_err());
            assert!(bucket.keys().contains(&"a.mp3".to_owned()), "{answers}");
            bucket.answers = None;
            assert!(move_a_to_trash(&bucket).expect("move"));
            assert_eq!(bucket.keys(), ["trash/a.mp3"], "{answers}");
        }
    }

    /// What a Backup sets aside, and every other move on a bucket, goes the same checked way.
    #[test]
    fn a_rename_never_loses_the_object_or_the_one_in_its_way() {
        let key = |text: &str| text.split('/').map(str::to_owned).collect::<Vec<_>>();
        let rename = |bucket: &Bucket| {
            tauri::async_runtime::block_on(rename(bucket, &key("a.mp3"), &key("b/a.mp3")))
        };
        let only = Bucket::with(&[("a.mp3", 9, "a")]);
        assert!(rename(&only).is_ok());
        assert_eq!(only.keys(), ["b/a.mp3"]);

        let refused = [
            (
                "a copy that is not whole",
                Bucket {
                    cuts_copies: true,
                    ..Bucket::with(&[("a.mp3", 9, "a")])
                },
                vec![("a.mp3", 9)],
            ),
            (
                "something else there",
                Bucket::with(&[("a.mp3", 9, "a"), ("b/a.mp3", 7, "b")]),
                vec![("a.mp3", 9), ("b/a.mp3", 7)],
            ),
            ("nothing to move", Bucket::with(&[]), vec![]),
        ];
        for (what, bucket, kept) in refused {
            assert!(rename(&bucket).is_err(), "{what}");
            let objects = bucket.objects.borrow();
            for (key, size) in kept {
                assert_eq!(objects.get(key).map(|o| o.0), Some(size), "{what}: {key}");
            }
        }

        // Stopped between the copy and the delete: the next try finishes it.
        let mut stopped = Bucket {
            answers: Some(4),
            ..Bucket::with(&[("a.mp3", 9, "a")])
        };
        assert!(rename(&stopped).is_err());
        assert_eq!(stopped.keys(), ["a.mp3", "b/a.mp3"]);
        stopped.answers = None;
        assert!(rename(&stopped).is_ok());
        assert_eq!(stopped.keys(), ["b/a.mp3"]);
    }

    #[test]
    fn a_bucket_without_a_saved_key_asks_for_one() {
        assert!(matches!(
            unreadable(keyring::Error::NoEntry),
            Error::NoCredentials
        ));
        assert!(matches!(
            unreadable(keyring::Error::Invalid(
                "target".to_owned(),
                "bad".to_owned()
            )),
            Error::Msg(_)
        ));
    }

    #[test]
    fn timestamps_format() {
        assert_eq!(
            timestamps(1_440_938_160),
            ("20150830".to_owned(), "20150830T123600Z".to_owned())
        );
        assert_eq!(timestamps(0).0, "19700101");
    }

    #[test]
    fn encodes_keys() {
        let r2 = R2::new("a", "b", "k", "s");
        assert_eq!(
            r2.path(&["Ärtist".to_owned(), "a b#1.wav".to_owned()]),
            "/b/%C3%84rtist/a%20b%231.wav"
        );
    }
}
