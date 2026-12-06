//! Drives on Linux: removable or USB disks the desktop mounted under `/run/media/<user>` or
//! `/media/<user>`, described by `lsblk`.

use super::{Drive, ONE_LIBRARY_PATH};
use crate::process::command;
use serde_json::Value;
use std::path::{Component, Path, PathBuf};

/// Folders the desktop mounts drives in, with how many folders deep a drive sits in each:
/// `/run/media/<user>/<name>`, `/media/<user>/<name>`, and `/media/<name>` or `/mnt/<name>` for
/// a drive mounted by hand.
const MOUNT_ROOTS: [(&str, &[usize]); 3] =
    [("/run/media", &[2]), ("/media", &[1, 2]), ("/mnt", &[1])];

/// A drive's mount point: a folder at the right depth below one of [`MOUNT_ROOTS`].
pub fn is_mount_point(mount: &Path) -> bool {
    MOUNT_ROOTS.iter().any(|(root, depths)| {
        mount.strip_prefix(root).is_ok_and(|rest| {
            let names = rest.components().count();
            rest.components().all(|c| matches!(c, Component::Normal(_))) && depths.contains(&names)
        })
    })
}

pub fn on_drive(path: &Path) -> bool {
    MOUNT_ROOTS.iter().any(|(root, _)| path.starts_with(root))
}

/// One mounted filesystem from `lsblk`, with what it inherits from the disk it is on.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Volume {
    /// `/dev/sdb1`.
    device: String,
    /// The whole disk the filesystem is on (`/dev/sdb`), which is what gets powered off.
    disk: String,
    mount: PathBuf,
    label: String,
    uuid: String,
    filesystem: String,
    total_bytes: u64,
    free_bytes: u64,
    read_only: bool,
    /// Removable media, hot-pluggable, or attached over USB.
    removable: bool,
}

/// `lsblk` prints flags as `true` or `"1"` and numbers as numbers or text, by version.
fn flag(node: &Value, key: &str) -> bool {
    match &node[key] {
        Value::Bool(b) => *b,
        Value::String(s) => s == "1" || s == "true",
        Value::Number(n) => n.as_u64() == Some(1),
        _ => false,
    }
}

fn number(node: &Value, key: &str) -> u64 {
    match &node[key] {
        Value::Number(n) => n.as_u64().unwrap_or(0),
        Value::String(s) => s.parse().unwrap_or(0),
        _ => 0,
    }
}

fn text(node: &Value, key: &str) -> String {
    node[key].as_str().unwrap_or_default().to_owned()
}

/// The mounted filesystems below `node`. `disk` and `removable` come from the disk above.
fn volumes_below(node: &Value, disk: Option<&str>, removable: bool, out: &mut Vec<Volume>) {
    let device = text(node, "path");
    let removable = removable
        || flag(node, "rm")
        || flag(node, "hotplug")
        || node["tran"].as_str() == Some("usb");
    let disk = disk.unwrap_or(&device);
    if let Some(mount) = node["mountpoint"].as_str().filter(|m| m.starts_with('/')) {
        let fs_size = number(node, "fssize");
        out.push(Volume {
            device: device.clone(),
            disk: disk.to_owned(),
            mount: PathBuf::from(mount),
            label: text(node, "label"),
            uuid: text(node, "uuid"),
            filesystem: text(node, "fstype"),
            total_bytes: if fs_size > 0 {
                fs_size
            } else {
                number(node, "size")
            },
            free_bytes: number(node, "fsavail"),
            read_only: flag(node, "ro"),
            removable,
        });
    }
    for child in node["children"].as_array().into_iter().flatten() {
        volumes_below(child, Some(disk), removable, out);
    }
}

/// Every mounted filesystem in `lsblk --json` output.
fn parse(json: &str) -> Vec<Volume> {
    let mut out = Vec::new();
    if let Ok(root) = serde_json::from_str::<Value>(json) {
        for device in root["blockdevices"].as_array().into_iter().flatten() {
            volumes_below(device, None, false, &mut out);
        }
    }
    out
}

fn volumes() -> Vec<Volume> {
    // Without `--tree`, `lsblk` nests partitions below their disk only when the `NAME` column
    // is asked for; with these columns it would print one flat list, and a partition would no
    // longer know its disk.
    let out = command("lsblk")
        .args(["--json", "--bytes", "--tree", "--output"])
        .arg("PATH,MOUNTPOINT,LABEL,UUID,FSTYPE,SIZE,FSSIZE,FSAVAIL,RM,HOTPLUG,TRAN,RO")
        .output();
    match out {
        Ok(out) if out.status.success() => parse(&String::from_utf8_lossy(&out.stdout)),
        _ => Vec::new(),
    }
}

/// Whether the filesystem at `mount` is mounted read-only, from the system's list of mounts
/// (a damaged FAT stick is mounted that way although the disk itself can be written).
fn mounted_read_only(mount: &Path, mounts: &str) -> bool {
    mounts.lines().any(|line| {
        let mut fields = line.split(' ');
        // Spaces in a mount point are written as `\040`.
        let at = fields.nth(1).map(|m| m.replace("\\040", " "));
        let options = fields.nth(1).unwrap_or_default();
        at.as_deref().map(Path::new) == Some(mount) && options.split(',').any(|o| o == "ro")
    })
}

fn drive(volume: Volume, mounts: &str) -> Drive {
    let name = if volume.label.is_empty() {
        volume
            .mount
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default()
    } else {
        volume.label
    };
    let id = if volume.uuid.is_empty() {
        format!("name:{name}")
    } else {
        volume.uuid
    };
    Drive {
        id,
        name,
        filesystem: volume.filesystem,
        total_bytes: volume.total_bytes,
        free_bytes: volume.free_bytes,
        writable: !volume.read_only && !mounted_read_only(&volume.mount, mounts),
        has_library: volume.mount.join(super::PDB_PATH).is_file(),
        has_one_library: volume.mount.join(ONE_LIBRARY_PATH).is_file(),
        mount: volume.mount,
    }
}

fn removable(volumes: Vec<Volume>) -> impl Iterator<Item = Volume> {
    volumes
        .into_iter()
        .filter(|v| v.removable && is_mount_point(&v.mount))
}

/// Every mounted removable drive, by name.
pub fn list() -> Vec<Drive> {
    let mounts = std::fs::read_to_string("/proc/self/mounts").unwrap_or_default();
    let mut drives: Vec<Drive> = removable(volumes()).map(|v| drive(v, &mounts)).collect();
    drives.sort_by_key(|d| d.name.to_lowercase());
    drives
}

/// Unmounts the drive and powers it down so it can be unplugged. Fails while another app has a
/// file on it open.
pub fn eject(mount: &Path) -> Result<(), String> {
    let volume = removable(volumes())
        .find(|v| v.mount == mount)
        .ok_or_else(|| format!("{} is not a connected USB drive", mount.display()))?;
    let out = command("udisksctl")
        .args(["unmount", "--no-user-interaction", "--block-device"])
        .arg(&volume.device)
        .output()
        .map_err(|e| format!("udisksctl: {e}"))?;
    if !out.status.success() {
        let why = String::from_utf8_lossy(&out.stderr).trim().to_owned();
        return Err(if why.is_empty() {
            "The drive could not be ejected. Close any app using it and try again.".to_owned()
        } else {
            why
        });
    }
    // Unmounted is already safe to unplug; a disk that will not power down (a card reader with
    // other cards in it) is not an error.
    let _ = command("udisksctl")
        .args(["power-off", "--no-user-interaction", "--block-device"])
        .arg(&volume.disk)
        .output();
    Ok(())
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use super::*;

    /// A laptop's own disk and a USB stick with one FAT partition, as util-linux 2.39 prints.
    const LSBLK: &str = r#"{"blockdevices": [
      {"path":"/dev/nvme0n1","mountpoint":null,"label":null,"uuid":null,"fstype":null,
       "size":512110190592,"fssize":null,"fsavail":null,"rm":false,"hotplug":false,
       "tran":"nvme","ro":false,
       "children":[
         {"path":"/dev/nvme0n1p2","mountpoint":"/","label":null,"uuid":"aaaa","fstype":"ext4",
          "size":511000000000,"fssize":"502000000000","fsavail":"400000000000","rm":false,
          "hotplug":false,"tran":null,"ro":false}]},
      {"path":"/dev/sdb","mountpoint":null,"label":null,"uuid":null,"fstype":null,
       "size":30769053696,"fssize":null,"fsavail":null,"rm":true,"hotplug":true,"tran":"usb",
       "ro":false,
       "children":[
         {"path":"/dev/sdb1","mountpoint":"/run/media/mario/DJ STICK","label":"DJ STICK",
          "uuid":"1234-ABCD","fstype":"vfat","size":30768005120,"fssize":"30752636928",
          "fsavail":"23035772928","rm":true,"hotplug":true,"tran":null,"ro":false}]}
    ]}"#;

    #[test]
    fn reads_lsblk_output() {
        let all = parse(LSBLK);
        assert_eq!(all.len(), 2);
        let sticks: Vec<Volume> = removable(all).collect();
        assert_eq!(sticks.len(), 1, "the system disk is not a drive");
        let stick = &sticks[0];
        assert_eq!(stick.device, "/dev/sdb1");
        assert_eq!(stick.disk, "/dev/sdb");
        let d = drive(stick.clone(), "");
        assert_eq!(d.name, "DJ STICK");
        assert_eq!(d.id, "1234-ABCD");
        assert_eq!(d.filesystem, "vfat");
        assert_eq!(d.total_bytes, 30_752_636_928);
        assert_eq!(d.free_bytes, 23_035_772_928);
        assert!(d.writable);
    }

    #[test]
    fn reads_older_lsblk_flags_and_usb_disks_that_say_fixed() {
        // util-linux before 2.33 writes flags as "0" and "1"; an external SSD says it is fixed.
        let json = r#"{"blockdevices":[{"path":"/dev/sdc","mountpoint":null,"rm":"0",
          "hotplug":"0","tran":"usb","ro":"0","size":"1000",
          "children":[{"path":"/dev/sdc1","mountpoint":"/media/mario/SSD","label":null,
            "uuid":null,"fstype":"exfat","size":"1000","rm":"0","hotplug":"0","ro":"1"}]}]}"#;
        let ssd = removable(parse(json)).next().expect("the SSD is a drive");
        let d = drive(ssd, "");
        assert_eq!(d.name, "SSD");
        assert_eq!(d.id, "name:SSD");
        assert_eq!(d.total_bytes, 1000);
        assert!(!d.writable);
    }

    #[test]
    fn a_stick_mounted_read_only_is_not_writable() {
        let mounts = "/dev/nvme0n1p2 / ext4 rw,relatime 0 0\n\
                      /dev/sdb1 /run/media/mario/DJ\\040STICK vfat ro,nosuid,nodev 0 0\n";
        assert!(mounted_read_only(
            Path::new("/run/media/mario/DJ STICK"),
            mounts
        ));
        assert!(!mounted_read_only(Path::new("/"), mounts));
    }

    #[test]
    fn knows_where_drives_are_mounted() {
        for mount in [
            "/run/media/mario/STICK",
            "/media/mario/STICK",
            "/media/STICK",
            "/mnt/usb",
        ] {
            assert!(is_mount_point(Path::new(mount)), "{mount}");
            assert!(
                on_drive(&Path::new(mount).join("Contents/a.mp3")),
                "{mount}"
            );
        }
        for other in [
            "/",
            "/home/mario",
            "/run/media/mario",
            "/run/media",
            "/mnt",
            "/media/a/b/c",
        ] {
            assert!(!is_mount_point(Path::new(other)), "{other}");
        }
        assert!(!on_drive(Path::new("/home/mario/Music/a.mp3")));
    }
}
