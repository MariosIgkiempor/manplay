use serde::{Serialize, Serializer};

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("database: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("io: {0}")]
    Io(#[from] std::io::Error),
    #[error("tauri: {0}")]
    Tauri(#[from] tauri::Error),
    #[error("http: {0}")]
    Http(#[from] reqwest::Error),
    #[error("{0}")]
    Msg(String),
    #[error("state lock poisoned")]
    Lock,
    #[error(
        "this library was set up by a newer manplay (layout {}, this one reads up to {})",
        .0.found,
        .0.supported
    )]
    NewerLibrary(crate::db::NewerLibrary),
    /// The keychain holds no key for the bucket: it was never entered on this device, e.g. the
    /// destination came with a restored library.
    #[error(
        "no access key for this bucket is saved on this device: enter it in the bucket's settings"
    )]
    NoCredentials,
    /// An upload took longer than `sync::patience` lets it.
    #[error("the destination stopped taking the file")]
    Stalled,
    /// An upload that may not replace anything found another file at its place.
    #[error("another file is already there")]
    AlreadyThere,
}

impl Serialize for Error {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}
