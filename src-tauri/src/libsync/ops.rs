//! The op format.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Version of the op format this build writes and understands.
pub const FORMAT: u32 = 1;

pub const F_NAME: &str = "name";
pub const F_PRESENT: &str = "present";
pub const F_POS: &str = "pos";
/// Where a `file` is, below the library folder: the folder names and the file name, in order.
pub const F_PATH: &str = "path";
/// `true` written right before a `file`'s `present: false` when the user deleted the song in the app:
/// only then does the song leave every device on its own. See `files::logged_removals`.
pub const F_REMOVED: &str = "removed";
/// Where the Remote Library keeps a removed `file` (`files::Trashed`).
pub const F_TRASHED: &str = "trashed";
/// A smart playlist's rules (tags by uid).
pub const F_RULES: &str = "rules";
/// A tag's icon, an emoji shown in place of its name (`labels::TagIcon`), or `null` for none.
pub const F_ICON: &str = "icon";
/// The `smart_folder` a smart playlist was put in, by uid, or `null` for none.
pub const F_FOLDER: &str = "folder";
/// The `smart_folder` a folder is in, by uid, or `null` for the top.
pub const F_PARENT: &str = "parent";
/// The tags a "Group by" folder groups by, by uid and in order; a folder without it is made by
/// hand.
pub const F_GROUP_BY: &str = "group_by";
/// The name an item is exported as (`labels::ExportName`), or `null` for its own name.
pub const F_EXPORT_NAME: &str = "export_name";
/// How a smart playlist is named (`smart_name::Naming`). Written right after every name this
/// build gives it, so a newer name op says a build without naming renamed it.
pub const F_NAMING: &str = "naming";
/// A tag whose subtags are one-of: a song takes one of them, so adding one takes the others off
/// (`true`), or `null` for an ordinary tag.
pub const F_ONE_OF: &str = "one_of";

// Fields of an `analysis` entity. The plain ones hold the automatic result; a hand edit goes to
// the `*_hand` register and raises the `*_edited` flag, and while a flag is up the hand value
// is the one that shows, whatever the clocks say.
pub const A_BPM: &str = "bpm";
pub const A_KEY: &str = "key";
pub const A_GRID_BPM: &str = "grid_bpm";
pub const A_FIRST_BEAT: &str = "first_beat";
pub const A_BAR_OFFSET: &str = "bar_offset";
pub const A_DURATION: &str = "duration";
/// The analysis version that made the result; names the waveform file.
pub const A_VERSION: &str = "version";
pub const A_BPM_HAND: &str = "bpm_hand";
pub const A_KEY_HAND: &str = "key_hand";
/// `{grid_bpm, first_beat, bar_offset}` set in the grid editor.
pub const A_GRID_HAND: &str = "grid_hand";
pub const A_BPM_EDITED: &str = "bpm_edited";
pub const A_KEY_EDITED: &str = "key_edited";
pub const A_GRID_EDITED: &str = "grid_edited";
/// Tombstone: the entity is gone. Wins over every edit, earlier or later. Its value is `null`;
/// a later `_delete` with the value `false` takes it back (Restore in Recently deleted).
pub const F_DELETE: &str = "_delete";
/// The entity was merged into another of its kind (`val` is that uid). It is gone like a
/// tombstone, and everything that pointed at it (memberships, smart playlist rules) points at the
/// target instead, on every device.
pub const F_MERGE: &str = "_merge";

/// A folder of smart playlists. See `smart_tree/store.rs`.
pub const E_SMART_FOLDER: &str = "smart_folder";

/// What an op is about. Entities this build does not know are kept as `Other` (stored and
/// forwarded, never applied) so a newer device's data is not lost.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub enum Entity {
    Tag,
    Playlist,
    PlaylistTrack,
    TrackTag,
    SmartPlaylist,
    /// A folder smart playlists are in (`smart_tree/store.rs`): `name`, `parent`, `pos`,
    /// `group_by`.
    SmartFolder,
    TagCustom,
    Analysis,
    /// A song's file, by `audio_fp`: where it is (`path`) and whether the library still has it
    /// (`present`). See `files.rs`.
    File,
    /// The tags written in a song's file, by `audio_fp`, one field each. See `song_tags.rs`.
    SongTags,
    /// A song's hot and memory cues, by `audio_fp`, one field a pad. See `cues.rs`.
    Cues,
    /// A setting of the whole library, by its name. See `settings.rs`.
    LibrarySetting,
    Other(String),
}

impl Entity {
    pub fn parse(s: &str) -> Self {
        match s {
            "tag" => Self::Tag,
            "playlist" => Self::Playlist,
            "playlist_track" => Self::PlaylistTrack,
            "track_tag" => Self::TrackTag,
            "smart_playlist" => Self::SmartPlaylist,
            E_SMART_FOLDER => Self::SmartFolder,
            "tag_custom" => Self::TagCustom,
            "analysis" => Self::Analysis,
            "file" => Self::File,
            "song_tags" => Self::SongTags,
            "cues" => Self::Cues,
            "library_setting" => Self::LibrarySetting,
            other => Self::Other(other.to_owned()),
        }
    }
}

/// One line of a log chunk.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Op {
    pub v: u32,
    pub clock: String,
    pub dev: String,
    pub e: String,
    pub id: String,
    pub f: String,
    #[serde(default)]
    pub val: Value,
}

impl Op {
    pub fn entity(&self) -> Entity {
        Entity::parse(&self.e)
    }

    /// The `audio_fp` a membership op is about (`<parent uid>/<audio_fp>`), so ops for tracks the
    /// library does not have yet can be found when the track appears.
    pub fn reference(&self) -> Option<&str> {
        match self.entity() {
            Entity::TrackTag | Entity::PlaylistTrack => self.id.split_once('/').map(|(_, fp)| fp),
            _ => None,
        }
    }
}

/// Id of a membership: the parent's uid and the track's `audio_fp`.
pub fn member_id(parent: &str, audio_fp: &str) -> String {
    format!("{parent}/{audio_fp}")
}
