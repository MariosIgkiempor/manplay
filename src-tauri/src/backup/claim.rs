//! Which device writes to a Backup: the one `.manplay/backup.json` names. A device claims a
//! folder by creating that file only if it is absent, in one step on the server and under the
//! destination's lock, so two devices racing for one folder cannot both win. A folder that holds
//! a shared library (`.manplay/library.json`) is never claimed or written to.

use std::path::Path;

use reqwest::Client;
use serde::{Deserialize, Serialize};

use super::{UnixSeconds, manplay_path};
use crate::db::SyncTarget;
use crate::error::Error;
use crate::libsync::membership::{IGNORE_FILE, LIBRARY_FILE};
use crate::sync::Backend;
use crate::sync::lock::{DeviceId, Owner};

/// Names the device that writes to the Backup.
pub const BACKUP_FILE: &str = "backup.json";
/// The `format` this build writes and reads. A newer one is left alone.
pub const FORMAT: u32 = 1;

/// `.manplay/backup.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupFile {
    pub format: u32,
    pub device_id: DeviceId,
    pub device_name: String,
    pub created_at: UnixSeconds,
}

/// Who a Backup folder belongs to, as far as this device is concerned.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Claim {
    /// `backup.json` names this device.
    Ours,
    /// Nobody has claimed it yet.
    Free,
    /// `backup.json` names another device, or is one this build cannot read.
    Theirs { device_name: String },
    /// `.manplay/library.json` is there: the folder holds a shared library.
    SharedLibrary,
}

/// What a listing of `.manplay` says about the claim: whether `library.json` is there, and
/// `backup.json` if it is.
#[derive(Debug, Clone, Default)]
pub struct Seen {
    pub library: bool,
    pub backup: Option<Listed>,
}

/// A file as the listing showed it.
#[derive(Debug, Clone)]
pub struct Listed {
    /// What the destination said of the file's version; `None` when it gives none.
    pub version: Option<String>,
}

/// A file of its own for each use, so two runs at once never share one.
fn scratch(target_id: i64, what: &str) -> std::path::PathBuf {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    std::env::temp_dir().join(format!(
        "manplay-backup-{}-{target_id}-{what}-{n}.json",
        std::process::id()
    ))
}

async fn read_file(
    backend: &Backend<'_>,
    base: &[String],
    target_id: i64,
) -> Result<Option<Result<BackupFile, String>>, Error> {
    let path = manplay_path(base, &[BACKUP_FILE]);
    if backend.remote_size(&path).await?.is_none() {
        return Ok(None);
    }
    let tmp = scratch(target_id, "read");
    backend.get(&path, &tmp, None).await?;
    let bytes = tokio::fs::read(&tmp).await;
    let _ = tokio::fs::remove_file(&tmp).await;
    Ok(Some(
        serde_json::from_slice::<BackupFile>(&bytes?).map_err(|e| e.to_string()),
    ))
}

fn judge(found: Option<Result<BackupFile, String>>, me: &DeviceId) -> Claim {
    match found {
        None => Claim::Free,
        Some(Ok(file)) if file.format > FORMAT => Claim::Theirs {
            device_name: format!("{} (a newer dubpl8)", file.device_name),
        },
        Some(Ok(file)) if file.device_id == *me => Claim::Ours,
        Some(Ok(file)) => Claim::Theirs {
            device_name: file.device_name,
        },
        Some(Err(_)) => Claim::Theirs {
            device_name: "Another device".to_owned(),
        },
    }
}

/// Who the folder belongs to, from what its listing showed. `known` is the version of
/// `backup.json` this device last read as its own: when the listing shows that same version, the
/// file is not read again.
pub async fn read(
    backend: &Backend<'_>,
    base: &[String],
    target_id: i64,
    seen: &Seen,
    known: Option<&str>,
    me: &DeviceId,
) -> Result<(Claim, Option<String>), Error> {
    if seen.library {
        return Ok((Claim::SharedLibrary, None));
    }
    let Some(Listed { version }) = &seen.backup else {
        return Ok((Claim::Free, None));
    };
    if version.is_some() && version.as_deref() == known {
        return Ok((Claim::Ours, version.clone()));
    }
    let claim = judge(read_file(backend, base, target_id).await?, me);
    Ok((claim, version.clone()))
}

/// Who the folder belongs to now, under the destination's lock: what its listing showed may be
/// old by the time the lock is there.
pub async fn read_again(
    backend: &Backend<'_>,
    base: &[String],
    target_id: i64,
    me: &DeviceId,
) -> Result<Claim, Error> {
    if backend
        .remote_size(&manplay_path(base, &[LIBRARY_FILE]))
        .await?
        .is_some()
    {
        return Ok(Claim::SharedLibrary);
    }
    Ok(judge(read_file(backend, base, target_id).await?, me))
}

/// Claims the folder for this device, under the destination's lock: checks again that it holds no
/// shared library, then creates `backup.json` only if nobody else did first. Also leaves
/// `.manplay/.ignore`, so a Jellyfin server reading the folder skips `.manplay`.
pub async fn take(
    backend: &Backend<'_>,
    base: &[String],
    target_id: i64,
    owner: &Owner,
    now: UnixSeconds,
) -> Result<Claim, Error> {
    if backend
        .remote_size(&manplay_path(base, &[LIBRARY_FILE]))
        .await?
        .is_some()
    {
        return Ok(Claim::SharedLibrary);
    }
    backend.mkdir(&manplay_path(base, &[])).await?;
    let file = BackupFile {
        format: FORMAT,
        device_id: owner.device.clone(),
        device_name: owner.name.clone(),
        created_at: now,
    };
    let tmp = scratch(target_id, "claim");
    let bytes = serde_json::to_vec_pretty(&file).map_err(|e| Error::Msg(e.to_string()))?;
    tokio::fs::write(&tmp, bytes).await?;
    let created = backend
        .put_new(&manplay_path(base, &[BACKUP_FILE]), &tmp, &owner.device.0)
        .await;
    let _ = tokio::fs::remove_file(&tmp).await;
    if !created? {
        return Ok(judge(
            read_file(backend, base, target_id).await?,
            &owner.device,
        ));
    }
    put_ignore(backend, base, target_id).await?;
    Ok(Claim::Ours)
}

/// Who `backup.json` names, when it is there and can be read.
pub async fn owner(
    backend: &Backend<'_>,
    base: &[String],
    target_id: i64,
) -> Result<Option<BackupFile>, Error> {
    Ok(read_file(backend, base, target_id)
        .await?
        .and_then(Result::ok))
}

/// Writes this device into `backup.json` in place of one of `from`, under the destination's lock.
/// `false`, with nothing written, when the file names any other device by then, or is of a newer
/// format.
pub async fn hand_over(
    client: &Client,
    target: &SyncTarget,
    from: &[DeviceId],
    owner: &Owner,
) -> Result<bool, Error> {
    let backend = Backend::for_target(client, target)?;
    let base = crate::sync::base_of(target);
    let may_take = |file: &BackupFile| file.format <= FORMAT && from.contains(&file.device_id);
    // Looked at before the lock is taken, which writes to the folder.
    if !self::owner(&backend, &base, target.id)
        .await?
        .is_some_and(|file| may_take(&file))
    {
        return Ok(false);
    }
    let held = crate::sync::lock::acquire(client, target, owner).await?;
    let written = async {
        let Some(file) = self::owner(&backend, &base, target.id)
            .await?
            .filter(may_take)
        else {
            return Ok(false);
        };
        let tmp = scratch(target.id, "claim");
        let bytes = serde_json::to_vec_pretty(&BackupFile {
            device_id: owner.device.clone(),
            device_name: owner.name.clone(),
            ..file
        })
        .map_err(|e| Error::Msg(e.to_string()))?;
        tokio::fs::write(&tmp, bytes).await?;
        let put = backend
            .put_whole(&manplay_path(&base, &[BACKUP_FILE]), &tmp, true)
            .await;
        let _ = tokio::fs::remove_file(&tmp).await;
        put.map(|()| true)
    }
    .await;
    held.release().await;
    written
}

/// `.manplay/.ignore`, empty: a Jellyfin server reading the folder skips `.manplay`.
pub async fn put_ignore(
    backend: &Backend<'_>,
    base: &[String],
    target_id: i64,
) -> Result<(), Error> {
    let tmp = scratch(target_id, "ignore");
    tokio::fs::write(&tmp, b"").await?;
    let put = backend
        .put_whole(&manplay_path(base, &[IGNORE_FILE]), Path::new(&tmp), true)
        .await;
    let _ = tokio::fs::remove_file(&tmp).await;
    put
}

/// Whether the folder holds a Backup, for refusing to start or join a shared library there: its
/// private copies of the database would then be in a folder every member reads.
pub async fn holds_backup(backend: &Backend<'_>, base: &[String]) -> Result<bool, Error> {
    Ok(backend
        .remote_size(&manplay_path(base, &[BACKUP_FILE]))
        .await?
        .is_some())
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use super::*;

    fn file(device: &str, format: u32) -> BackupFile {
        BackupFile {
            format,
            device_id: DeviceId(device.to_owned()),
            device_name: format!("{device}'s Mac"),
            created_at: 1,
        }
    }

    #[test]
    fn only_a_backup_json_naming_this_device_is_ours() {
        let me = DeviceId("me".to_owned());
        let cases = [
            ("absent", None, Claim::Free),
            ("this device", Some(Ok(file("me", FORMAT))), Claim::Ours),
            (
                "another device",
                Some(Ok(file("other", FORMAT))),
                Claim::Theirs {
                    device_name: "other's Mac".to_owned(),
                },
            ),
            (
                "a newer format, even naming this device",
                Some(Ok(file("me", FORMAT + 1))),
                Claim::Theirs {
                    device_name: "me's Mac (a newer dubpl8)".to_owned(),
                },
            ),
            (
                "unreadable",
                Some(Err("bad json".to_owned())),
                Claim::Theirs {
                    device_name: "Another device".to_owned(),
                },
            ),
        ];
        for (case, found, want) in cases {
            assert_eq!(judge(found, &me), want, "{case}");
        }
    }

    #[test]
    fn backup_json_is_written_as_the_plan_names_it() {
        let json = serde_json::to_value(file("dev-1", 1)).expect("json");
        assert_eq!(
            json,
            serde_json::json!({
                "format": 1,
                "deviceId": "dev-1",
                "deviceName": "dev-1's Mac",
                "createdAt": 1
            })
        );
    }
}
