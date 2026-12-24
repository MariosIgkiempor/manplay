//! Drives on macOS: volumes under `/Volumes`, described by `diskutil`.

use super::{Drive, ONE_LIBRARY_PATH};
use crate::process::command;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant, SystemTime};

/// A drive's mount point: `/Volumes/<name>`.
pub fn is_mount_point(mount: &Path) -> bool {
    mount.starts_with("/Volumes") && mount.components().count() == 3
}

pub fn on_drive(path: &Path) -> bool {
    path.starts_with("/Volumes")
}

/// Values of a flat `diskutil info -plist` dictionary.
#[derive(Debug, Default, Clone)]
struct DiskInfo(HashMap<String, String>);

impl DiskInfo {
    fn parse(xml: &str) -> Option<Self> {
        // diskutil's output starts with a <!DOCTYPE plist …> line.
        let options = roxmltree::ParsingOptions {
            allow_dtd: true,
            ..roxmltree::ParsingOptions::default()
        };
        let doc = roxmltree::Document::parse_with_options(xml, options).ok()?;
        let dict = doc.descendants().find(|n| n.has_tag_name("dict"))?;
        let mut map = HashMap::new();
        let mut key = None;
        for child in dict.children().filter(roxmltree::Node::is_element) {
            if child.has_tag_name("key") {
                key = child.text().map(str::to_owned);
            } else if let Some(k) = key.take() {
                let value = match child.tag_name().name() {
                    "true" => "true".to_owned(),
                    "false" => "false".to_owned(),
                    _ => child.text().unwrap_or_default().to_owned(),
                };
                map.insert(k, value);
            }
        }
        Some(Self(map))
    }

    fn get(&self, key: &str) -> Option<&str> {
        self.0.get(key).map(String::as_str)
    }

    fn flag(&self, key: &str) -> bool {
        self.get(key) == Some("true")
    }

    fn number(&self, key: &str) -> u64 {
        self.get(key).and_then(|v| v.parse().ok()).unwrap_or(0)
    }

    /// External, physical, and not the startup disk or a mounted disk image.
    fn is_removable(&self) -> bool {
        let external =
            self.flag("RemovableMediaOrExternalDevice") || self.get("Internal") == Some("false");
        external
            && self.get("BusProtocol") != Some("Disk Image")
            && self.get("MountPoint") != Some("/")
    }
}

fn disk_info(mount: &Path) -> Option<DiskInfo> {
    let out = command("diskutil")
        .arg("info")
        .arg("-plist")
        .arg(mount)
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    DiskInfo::parse(&String::from_utf8_lossy(&out.stdout))
}

fn drive(mount: PathBuf, info: &DiskInfo) -> Drive {
    let name = info
        .get("VolumeName")
        .filter(|n| !n.is_empty())
        .map(str::to_owned)
        .or_else(|| mount.file_name().map(|n| n.to_string_lossy().into_owned()))
        .unwrap_or_default();
    let rekordbox = mount.join("PIONEER/rekordbox");
    let id = info
        .get("VolumeUUID")
        .filter(|u| !u.is_empty())
        .map_or_else(|| format!("name:{name}"), str::to_owned);
    Drive {
        id,
        name,
        filesystem: info.get("FilesystemType").unwrap_or_default().to_owned(),
        total_bytes: info.number("TotalSize"),
        free_bytes: info
            .number("FreeSpace")
            .max(info.number("APFSContainerFree")),
        writable: info.flag("Writable") || info.flag("WritableVolume"),
        has_library: rekordbox.join("export.pdb").is_file(),
        has_one_library: mount.join(ONE_LIBRARY_PATH).is_file(),
        mount,
    }
}

/// A mounted volume. When `/Volumes` last changed tells two volumes mounted at one path in turn
/// apart: macOS gives the second the first one's device number.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct Volume {
    mount: PathBuf,
    mounts_changed: SystemTime,
}

fn volumes() -> Vec<Volume> {
    let Ok(entries) = std::fs::read_dir("/Volumes") else {
        return Vec::new();
    };
    // Unknown is taken as changed just now, so nothing said before is gone by.
    let mounts_changed = std::fs::metadata("/Volumes")
        .and_then(|m| m.modified())
        .unwrap_or_else(|_| SystemTime::now());
    entries
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| {
            // The startup disk appears here as a symlink to "/".
            !p.file_name()
                .is_some_and(|n| n.to_string_lossy().starts_with('.'))
                && std::fs::canonicalize(p).is_ok_and(|c| c != Path::new("/"))
        })
        .map(|mount| Volume {
            mount,
            mounts_changed,
        })
        .collect()
}

/// The removable ones of these volumes, by name.
fn removable(described: impl Iterator<Item = (PathBuf, DiskInfo)>) -> Vec<Drive> {
    let mut drives: Vec<Drive> = described
        .filter(|(_, info)| info.is_removable())
        .map(|(mount, info)| drive(mount, &info))
        .collect();
    drives.sort_by_key(|d| d.name.to_lowercase());
    drives
}

/// Every mounted removable drive, by name, as it is now.
pub fn list() -> Vec<Drive> {
    removable(
        volumes()
            .into_iter()
            .filter_map(|v| disk_info(&v.mount).map(|info| (v.mount, info))),
    )
}

/// How long the page goes by what `diskutil` said of a volume. Each question starts a program,
/// and the page looks every 3 s for as long as the app is open.
const DESCRIBED_FOR: Duration = Duration::from_secs(30);

/// What `diskutil` said of the mounted volumes, and when; `None` where it could not say.
#[derive(Default)]
struct Descriptions(HashMap<Volume, (Instant, Option<DiskInfo>)>);

impl Descriptions {
    /// What `ask` says of each of `mounted`, or said a moment ago. All are asked again once a
    /// volume came or went.
    fn of(
        &mut self,
        mounted: Vec<Volume>,
        now: Instant,
        ask: impl Fn(&Path) -> Option<DiskInfo>,
    ) -> Vec<(PathBuf, DiskInfo)> {
        if mounted.len() != self.0.len() || mounted.iter().any(|v| !self.0.contains_key(v)) {
            self.0.clear();
        }
        mounted
            .into_iter()
            .filter_map(|volume| {
                let known = self
                    .0
                    .get(&volume)
                    .filter(|(asked_at, _)| now.duration_since(*asked_at) < DESCRIBED_FOR)
                    .and_then(|(_, info)| info.clone());
                let info = known.or_else(|| {
                    let info = ask(&volume.mount);
                    self.0.insert(volume.clone(), (now, info.clone()));
                    info
                })?;
                Some((volume.mount, info))
            })
            .collect()
    }
}

static DESCRIPTIONS: LazyLock<Mutex<Descriptions>> = LazyLock::new(Mutex::default);

fn descriptions() -> MutexGuard<'static, Descriptions> {
    DESCRIPTIONS.lock().unwrap_or_else(PoisonError::into_inner)
}

/// [`list`] for the page, which asks again every few seconds: the free space can be up to
/// [`DESCRIBED_FOR`] old, unless [`free_space_changed`] was called since.
pub fn list_for_page() -> Vec<Drive> {
    let described = descriptions().of(volumes(), Instant::now(), disk_info);
    removable(described.into_iter())
}

/// Something was written to a drive or removed from it: the page's next look asks afresh.
pub fn free_space_changed() {
    descriptions().0.clear();
}

/// Unmounts the drive so it can be unplugged. Fails while another app has a file on it open.
pub fn eject(mount: &Path) -> Result<(), String> {
    let out = command("diskutil")
        .arg("eject")
        .arg(mount)
        .output()
        .map_err(|e| format!("diskutil: {e}"))?;
    if out.status.success() {
        return Ok(());
    }
    let why = String::from_utf8_lossy(&out.stderr).trim().to_owned();
    Err(if why.is_empty() {
        "The drive could not be ejected. Close any app using it and try again.".to_owned()
    } else {
        why
    })
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use super::*;

    const PLIST: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>BusProtocol</key><string>USB</string>
  <key>FilesystemType</key><string>msdos</string>
  <key>FreeSpace</key><integer>23035772928</integer>
  <key>Internal</key><false/>
  <key>MountPoint</key><string>/Volumes/NOCTURN</string>
  <key>RemovableMediaOrExternalDevice</key><true/>
  <key>TotalSize</key><integer>30769053696</integer>
  <key>VolumeName</key><string>NOCTURN</string>
  <key>Writable</key><true/>
</dict></plist>"#;

    #[test]
    fn reads_diskutil_output() {
        let info = DiskInfo::parse(PLIST).expect("parses");
        assert!(info.is_removable());
        let d = drive(PathBuf::from("/Volumes/NOCTURN"), &info);
        assert_eq!(d.name, "NOCTURN");
        assert_eq!(d.filesystem, "msdos");
        assert_eq!(d.free_bytes, 23_035_772_928);
        assert_eq!(d.total_bytes, 30_769_053_696);
        assert!(d.writable);
    }

    fn volume(name: &str, mounts_changed_at: u64) -> Volume {
        Volume {
            mount: Path::new("/Volumes").join(name),
            mounts_changed: SystemTime::UNIX_EPOCH + Duration::from_secs(mounts_changed_at),
        }
    }

    #[test]
    fn a_volume_is_asked_about_again_only_when_it_may_have_changed() {
        let (one, two) = (volume("ONE", 1), volume("TWO", 1));
        let mounted = vec![one.clone(), two.clone()];
        // (name, the volumes at the second look, seconds since the first, volumes asked about)
        let cases = [
            ("the next look", mounted.clone(), 3, 0),
            ("just before it is too old", mounted.clone(), 29, 0),
            ("too old", mounted.clone(), 30, 2),
            ("one gone", vec![one.clone()], 3, 1),
            (
                "one came",
                vec![one.clone(), two.clone(), volume("THREE", 3)],
                3,
                3,
            ),
            (
                "another drive of the same name",
                vec![volume("ONE", 9), volume("TWO", 9)],
                3,
                2,
            ),
        ];
        for (name, second, seconds, questions) in cases {
            let asked = std::cell::Cell::new(0);
            let ask = |_: &Path| {
                asked.set(asked.get() + 1);
                DiskInfo::parse(PLIST)
            };
            let mut known = Descriptions::default();
            let start = Instant::now();
            known.of(mounted.clone(), start, ask);
            assert_eq!(asked.replace(0), 2, "{name}: the first look");
            let found = known.of(second.clone(), start + Duration::from_secs(seconds), ask);
            assert_eq!(asked.get(), questions, "{name}");
            assert_eq!(found.len(), second.len(), "{name}");
        }
    }

    #[test]
    fn a_volume_diskutil_could_not_describe_is_asked_about_at_every_look() {
        let asked = std::cell::Cell::new(0);
        let ask = |_: &Path| {
            asked.set(asked.get() + 1);
            None
        };
        let mut known = Descriptions::default();
        for _ in 0..2 {
            let found = known.of(vec![volume("ONE", 1)], Instant::now(), ask);
            assert!(found.is_empty());
        }
        assert_eq!(asked.get(), 2);
    }

    #[test]
    fn skips_disk_images_and_internal_disks() {
        let image = PLIST.replace("<string>USB</string>", "<string>Disk Image</string>");
        assert!(!DiskInfo::parse(&image).expect("parses").is_removable());
        let internal = PLIST
            .replace("<key>Internal</key><false/>", "<key>Internal</key><true/>")
            .replace(
                "<key>RemovableMediaOrExternalDevice</key><true/>",
                "<key>RemovableMediaOrExternalDevice</key><false/>",
            );
        assert!(!DiskInfo::parse(&internal).expect("parses").is_removable());
    }
}
