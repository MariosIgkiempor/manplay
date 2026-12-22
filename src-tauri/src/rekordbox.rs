//! Writes a rekordbox XML library (`DJ_PLAYLISTS`): the whole collection plus dubpl8's
//! playlists inside a "dubpl8" folder. rekordbox imports from this file.

use std::fmt::Write as _;
use std::path::Path;

use percent_encoding::{AsciiSet, NON_ALPHANUMERIC, utf8_percent_encode};

use crate::db::{ExportPlaylist, ExportTrack};

/// Playlists live in this folder so they never mix with the user's own rekordbox playlists.
pub const FOLDER_NAME: &str = "dubpl8";

/// Keeps `/` and the unreserved characters literal, escapes the rest like rekordbox does.
const PATH_SET: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'/')
    .remove(b'-')
    .remove(b'.')
    .remove(b'_')
    .remove(b'~');

fn esc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            // Control characters are not allowed in XML 1.0 (tab/newline are flattened).
            c if c.is_control() => out.push(' '),
            c => out.push(c),
        }
    }
    out
}

/// `file://localhost/Users/me/My%20Music/a.mp3`; on Windows `file://localhost/C:/Music/a.mp3`
/// (the drive colon left as is, as rekordbox writes it).
pub fn location(path: &str) -> String {
    #[cfg(windows)]
    let path = &windows_url_path(path);
    let encoded = utf8_percent_encode(path, PATH_SET).to_string();
    format!(
        "file://localhost{}",
        encoded.replacen("%3A", ":", usize::from(has_drive(path)))
    )
}

/// `C:\Music\a.mp3` → `/C:/Music/a.mp3`.
#[cfg(any(windows, test))]
fn windows_url_path(path: &str) -> String {
    let path = path.replace('\\', "/");
    if path.starts_with('/') {
        path
    } else {
        format!("/{path}")
    }
}

/// Whether a URL path starts with a drive, as in `/C:/…`.
fn has_drive(path: &str) -> bool {
    let b = path.as_bytes();
    b.len() >= 3 && b[0] == b'/' && b[1].is_ascii_alphabetic() && b[2] == b':'
}

fn kind(path: &str) -> &'static str {
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase);
    match ext.as_deref() {
        Some("mp3") => "MP3 File",
        Some("wav") => "WAV File",
        Some("flac") => "FLAC File",
        Some("aif" | "aiff") => "AIFF File",
        Some("m4a") => "M4A File",
        _ => "Audio File",
    }
}

/// A constant-tempo beat grid.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Grid {
    pub bpm: f64,
    /// Seconds to the first beat.
    pub first_beat: f64,
    /// Place in the bar of the first beat, 0 for a downbeat.
    pub bar_offset: u8,
}

fn write_track(out: &mut String, t: &ExportTrack) {
    let _ = write!(
        out,
        "    <TRACK TrackID=\"{}\" Name=\"{}\" Artist=\"{}\" Album=\"{}\" Kind=\"{}\" Size=\"{}\"",
        t.id,
        esc(&t.title),
        esc(&t.artist),
        esc(&t.album),
        kind(&t.path),
        t.size,
    );
    if let Some(ms) = t.duration_ms {
        let _ = write!(out, " TotalTime=\"{}\"", (ms + 500) / 1000);
    }
    if let Some(kbps) = t.bitrate {
        let _ = write!(out, " BitRate=\"{kbps}\"");
    }
    if let Some(hz) = t.sample_rate {
        let _ = write!(out, " SampleRate=\"{hz}\"");
    }
    if let Some(bpm) = t.bpm {
        let _ = write!(out, " AverageBpm=\"{bpm:.2}\"");
    }
    if let Some(key) = &t.key {
        let _ = write!(out, " Tonality=\"{}\"", esc(key));
    }
    let _ = write!(out, " Location=\"{}\"", esc(&location(&t.path)));
    let grid = t.grid.filter(|g| g.bpm > 0.0);
    if grid.is_none() && t.cues.is_empty() {
        let _ = writeln!(out, "/>");
        return;
    }
    let _ = writeln!(out, ">");
    // One marker: rekordbox extends a constant grid both ways from it.
    if let Some(g) = grid {
        let _ = writeln!(
            out,
            "      <TEMPO Inizio=\"{:.3}\" Bpm=\"{:.2}\" Metro=\"4/4\" Battito=\"{}\"/>",
            g.first_beat.max(0.0),
            g.bpm,
            g.bar_offset % 4 + 1,
        );
    }
    for c in &t.cues {
        write_cue(out, c);
    }
    let _ = writeln!(out, "    </TRACK>");
}

/// A memory cue (`Num` -1) or hot cue (`Num` 0-7 for A-H), with its colour for hot cues.
fn write_cue(out: &mut String, c: &crate::db::Cue) {
    let num = c.slot.map_or(-1, i32::from);
    let _ = write!(
        out,
        "      <POSITION_MARK Name=\"{}\" Type=\"0\" Start=\"{:.3}\" Num=\"{num}\"",
        esc(&c.name),
        c.start.max(0.0),
    );
    if c.slot.is_some()
        && let Some(hex) = c.color.strip_prefix('#')
        && let Ok(n) = u32::from_str_radix(hex, 16)
    {
        let _ = write!(
            out,
            " Red=\"{}\" Green=\"{}\" Blue=\"{}\"",
            n >> 16 & 0xff,
            n >> 8 & 0xff,
            n & 0xff
        );
    }
    let _ = writeln!(out, "/>");
}

/// Tag playlists live in this sub-folder of the dubpl8 folder.
pub const TAGS_FOLDER_NAME: &str = "Tags";

fn write_playlist(
    out: &mut String,
    known: &std::collections::HashSet<i64>,
    name: &str,
    track_ids: &[i64],
    indent: &str,
) {
    let ids: Vec<i64> = track_ids
        .iter()
        .copied()
        .filter(|id| known.contains(id))
        .collect();
    let _ = writeln!(
        out,
        "{indent}<NODE Name=\"{}\" Type=\"1\" KeyType=\"0\" Entries=\"{}\">",
        esc(name),
        ids.len()
    );
    for id in ids {
        let _ = writeln!(out, "{indent}  <TRACK Key=\"{id}\"/>");
    }
    let _ = writeln!(out, "{indent}</NODE>");
}

/// The folder smart playlists go in, next to `Tags`.
pub const SMART_FOLDER_NAME: &str = "Smart";

/// A folder of the file, with the folders in it.
struct Folder<'a> {
    name: &'a str,
    items: Vec<Item<'a>>,
}

enum Item<'a> {
    Folder(Folder<'a>),
    Playlist(&'a ExportPlaylist),
}

impl<'a> Folder<'a> {
    fn new(name: &'a str) -> Self {
        Self {
            name,
            items: Vec::new(),
        }
    }

    /// These playlists in the folders each names, in their order; a folder comes where its first
    /// playlist does.
    fn of(name: &'a str, lists: &'a [ExportPlaylist]) -> Self {
        let mut top = Self::new(name);
        for list in lists {
            top.put(&list.folders, list);
        }
        top
    }

    /// Adds `list` in `folders` below this one, making those it has not.
    fn put(&mut self, folders: &'a [String], list: &'a ExportPlaylist) {
        let [name, inner @ ..] = folders else {
            self.items.push(Item::Playlist(list));
            return;
        };
        let there = self.items.iter_mut().find_map(|item| match item {
            Item::Folder(folder) if folder.name == name => Some(folder),
            _ => None,
        });
        if let Some(folder) = there {
            folder.put(inner, list);
        } else {
            let mut folder = Self::new(name);
            folder.put(inner, list);
            self.items.push(Item::Folder(folder));
        }
    }

    fn write(&self, out: &mut String, known: &std::collections::HashSet<i64>, indent: &str) {
        let _ = writeln!(
            out,
            "{indent}<NODE Type=\"0\" Name=\"{}\" Count=\"{}\">",
            esc(self.name),
            self.items.len()
        );
        let inner = format!("{indent}  ");
        for item in &self.items {
            match item {
                Item::Folder(folder) => folder.write(out, known, &inner),
                Item::Playlist(p) => {
                    write_playlist(out, known, &p.exported_as, &p.track_ids, &inner);
                }
            }
        }
        let _ = writeln!(out, "{indent}</NODE>");
    }
}

/// The XML document. `tag_playlists` go in a `Tags` folder and `smart_playlists` in a `Smart` one,
/// in their own folders there; each of the two is left out when empty. Entries of unknown tracks
/// are dropped.
pub fn build_xml(
    tracks: &[ExportTrack],
    playlists: &[ExportPlaylist],
    tag_playlists: &[ExportPlaylist],
    smart_playlists: &[ExportPlaylist],
) -> String {
    let known: std::collections::HashSet<i64> = tracks.iter().map(|t| t.id).collect();
    let mut top = Folder::of(FOLDER_NAME, playlists);
    top.items.extend(
        [
            (TAGS_FOLDER_NAME, tag_playlists),
            (SMART_FOLDER_NAME, smart_playlists),
        ]
        .into_iter()
        .filter(|(_, lists)| !lists.is_empty())
        .map(|(name, lists)| Item::Folder(Folder::of(name, lists))),
    );
    let mut out = String::new();
    out.push_str("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
    out.push_str("<DJ_PLAYLISTS Version=\"1.0.0\">\n");
    out.push_str("  <PRODUCT Name=\"dubpl8\" Version=\"0.1.0\" Company=\"dubpl8\"/>\n");
    let _ = writeln!(out, "  <COLLECTION Entries=\"{}\">", tracks.len());
    for t in tracks {
        write_track(&mut out, t);
    }
    out.push_str("  </COLLECTION>\n");
    out.push_str("  <PLAYLISTS>\n");
    out.push_str("    <NODE Type=\"0\" Name=\"ROOT\" Count=\"1\">\n");
    top.write(&mut out, &known, "      ");
    out.push_str("    </NODE>\n");
    out.push_str("  </PLAYLISTS>\n");
    out.push_str("</DJ_PLAYLISTS>\n");
    out
}

// ---- reading an existing library file --------------------------------------

#[derive(serde::Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LibraryTrack {
    pub title: String,
    pub artist: String,
}

#[derive(serde::Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LibraryPlaylist {
    /// Folders above the playlist, outermost first (without the hidden ROOT).
    pub folders: Vec<String>,
    pub name: String,
    pub tracks: Vec<LibraryTrack>,
}

#[derive(serde::Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Library {
    pub tracks: usize,
    pub playlists: Vec<LibraryPlaylist>,
}

fn collect_playlists(
    node: roxmltree::Node<'_, '_>,
    folders: &mut Vec<String>,
    by_id: &std::collections::HashMap<&str, LibraryTrack>,
    out: &mut Vec<LibraryPlaylist>,
) {
    for child in node.children().filter(|n| n.has_tag_name("NODE")) {
        let name = child.attribute("Name").unwrap_or_default().to_owned();
        if child.attribute("Type") == Some("1") {
            let tracks = child
                .children()
                .filter(|n| n.has_tag_name("TRACK"))
                .filter_map(|n| n.attribute("Key"))
                .map(|key| {
                    by_id.get(key).map_or_else(
                        || LibraryTrack {
                            title: format!("(unknown track {key})"),
                            artist: String::new(),
                        },
                        |t| LibraryTrack {
                            title: t.title.clone(),
                            artist: t.artist.clone(),
                        },
                    )
                })
                .collect();
            out.push(LibraryPlaylist {
                folders: folders.clone(),
                name,
                tracks,
            });
        } else {
            folders.push(name);
            collect_playlists(child, folders, by_id, out);
            folders.pop();
        }
    }
}

/// What a rekordbox XML library holds: how many tracks and every playlist with its songs.
pub fn read_library(xml: &str) -> Result<Library, String> {
    let doc = roxmltree::Document::parse(xml).map_err(|e| format!("not a rekordbox file: {e}"))?;
    let root = doc.root_element();
    if !root.has_tag_name("DJ_PLAYLISTS") {
        return Err("not a rekordbox file".to_owned());
    }
    let mut by_id = std::collections::HashMap::new();
    if let Some(collection) = root.children().find(|n| n.has_tag_name("COLLECTION")) {
        for t in collection.children().filter(|n| n.has_tag_name("TRACK")) {
            if let Some(id) = t.attribute("TrackID") {
                by_id.insert(
                    id,
                    LibraryTrack {
                        title: t.attribute("Name").unwrap_or_default().to_owned(),
                        artist: t.attribute("Artist").unwrap_or_default().to_owned(),
                    },
                );
            }
        }
    }
    let mut playlists = Vec::new();
    if let Some(node) = root.children().find(|n| n.has_tag_name("PLAYLISTS")) {
        // The top NODE is rekordbox's hidden ROOT folder.
        for top in node.children().filter(|n| n.has_tag_name("NODE")) {
            collect_playlists(top, &mut Vec::new(), &by_id, &mut playlists);
        }
    }
    Ok(Library {
        tracks: by_id.len(),
        playlists,
    })
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use super::*;

    fn track(id: i64, path: &str, title: &str) -> ExportTrack {
        ExportTrack {
            id,
            path: path.into(),
            artist: "Artist & Co".into(),
            album: "Album \"One\"".into(),
            title: title.into(),
            size: 1234,
            duration_ms: Some(215_600),
            bitrate: Some(320),
            sample_rate: Some(44100),
            bpm: (id == 1).then_some(128.0),
            key: (id == 1).then(|| "Am".to_owned()),
            audio_fp: None,
            grid: None,
            grid_edited: false,
            cues: Vec::new(),
            file_state: crate::db::FileState::Here,
        }
    }

    #[test]
    fn a_kept_grid_becomes_a_tempo_marker() {
        let mut t = track(1, "/m/a.mp3", "A");
        t.grid = Some(Grid {
            bpm: 124.0,
            first_beat: 0.0425,
            bar_offset: 2,
        });
        let xml = build_xml(&[t], &[], &[], &[]);
        assert!(
            xml.contains(r#"<TEMPO Inizio="0.043" Bpm="124.00" Metro="4/4" Battito="3"/>"#),
            "{xml}"
        );
        let doc = roxmltree::Document::parse(&xml).expect("well-formed");
        assert!(doc.descendants().any(|n| n.has_tag_name("TEMPO")));
    }

    #[test]
    fn cues_become_position_marks() {
        let mut t = track(1, "/m/a.mp3", "A");
        t.cues = vec![
            crate::db::Cue {
                slot: Some(1),
                start: 12.3456,
                name: "Drop & go".into(),
                color: "#305aff".into(),
                main: false,
            },
            crate::db::Cue {
                slot: None,
                start: 1.0,
                name: String::new(),
                color: String::new(),
                main: false,
            },
        ];
        let xml = build_xml(&[t], &[], &[], &[]);
        assert!(
            xml.contains(r#"<POSITION_MARK Name="Drop &amp; go" Type="0" Start="12.346" Num="1" Red="48" Green="90" Blue="255"/>"#),
            "{xml}"
        );
        assert!(xml.contains(r#"<POSITION_MARK Name="" Type="0" Start="1.000" Num="-1"/>"#));
        roxmltree::Document::parse(&xml).expect("well-formed");
    }

    #[test]
    fn location_is_a_percent_encoded_file_url() {
        assert_eq!(
            location("/Users/me/My Music/Ärtist/a #1 (mix).mp3"),
            "file://localhost/Users/me/My%20Music/%C3%84rtist/a%20%231%20%28mix%29.mp3"
        );
        assert_eq!(
            location(&windows_url_path(r"D:\My Music\a: b.mp3")),
            "file://localhost/D:/My%20Music/a%3A%20b.mp3"
        );
    }

    #[test]
    fn output_is_well_formed_and_structured_like_rekordbox_expects() {
        let tracks = vec![
            track(1, "/m/a/one.mp3", "One <Intro> & more"),
            track(2, "/m/a/two.wav", "Two"),
            track(3, "/m/a/three.flac", "Three"),
        ];
        let playlists = vec![
            ExportPlaylist {
                id: Some(1),
                name: "Warm up \"set\" & chill".into(),
                folders: Vec::new(),
                exported_as: "Warm up \"set\" & chill".into(),
                track_ids: vec![3, 1, 99],
            },
            ExportPlaylist {
                id: Some(2),
                name: "Empty".into(),
                folders: Vec::new(),
                exported_as: "Empty".into(),
                track_ids: vec![],
            },
        ];
        let xml = build_xml(&tracks, &playlists, &[], &[]);
        let doc = roxmltree::Document::parse(&xml).expect("well-formed xml");

        let root = doc.root_element();
        assert_eq!(root.tag_name().name(), "DJ_PLAYLISTS");
        assert_eq!(root.attribute("Version"), Some("1.0.0"));

        let collection = root
            .children()
            .find(|n| n.has_tag_name("COLLECTION"))
            .expect("collection");
        assert_eq!(collection.attribute("Entries"), Some("3"));
        let first = collection
            .children()
            .find(|n| n.has_tag_name("TRACK"))
            .expect("track");
        assert_eq!(
            first.attribute("Name"),
            Some("One <Intro> & more"),
            "escapes round-trip"
        );
        assert_eq!(first.attribute("Artist"), Some("Artist & Co"));
        assert_eq!(first.attribute("Album"), Some("Album \"One\""));
        assert_eq!(first.attribute("Kind"), Some("MP3 File"));
        assert_eq!(
            first.attribute("TotalTime"),
            Some("216"),
            "rounded to seconds"
        );
        assert_eq!(
            first.attribute("Location"),
            Some("file://localhost/m/a/one.mp3")
        );
        assert_eq!(first.attribute("AverageBpm"), Some("128.00"));
        assert_eq!(first.attribute("Tonality"), Some("Am"));
        let second = collection
            .children()
            .filter(|n| n.has_tag_name("TRACK"))
            .nth(1)
            .expect("second track");
        assert_eq!(
            second.attribute("AverageBpm"),
            None,
            "unknown BPM is left out"
        );
        assert_eq!(second.attribute("Tonality"), None);

        let kinds: Vec<_> = collection
            .children()
            .filter(|n| n.has_tag_name("TRACK"))
            .filter_map(|n| n.attribute("Kind"))
            .collect();
        assert_eq!(kinds, ["MP3 File", "WAV File", "FLAC File"]);

        let folder = doc
            .descendants()
            .find(|n| n.has_tag_name("NODE") && n.attribute("Name") == Some(FOLDER_NAME))
            .expect("dubpl8 folder");
        assert_eq!(folder.attribute("Type"), Some("0"));
        assert_eq!(folder.attribute("Count"), Some("2"));

        let lists: Vec<_> = folder
            .children()
            .filter(|n| n.has_tag_name("NODE"))
            .collect();
        assert_eq!(lists[0].attribute("Name"), Some("Warm up \"set\" & chill"));
        assert_eq!(lists[0].attribute("Type"), Some("1"));
        assert_eq!(lists[0].attribute("KeyType"), Some("0"));
        assert_eq!(
            lists[0].attribute("Entries"),
            Some("2"),
            "unknown track 99 is dropped"
        );
        let keys: Vec<_> = lists[0]
            .children()
            .filter(|n| n.has_tag_name("TRACK"))
            .filter_map(|n| n.attribute("Key"))
            .collect();
        assert_eq!(keys, ["3", "1"], "playlist order is preserved");
        assert_eq!(lists[1].attribute("Entries"), Some("0"));
    }

    #[test]
    fn control_characters_cannot_break_the_document() {
        let tracks = vec![track(1, "/m/a.mp3", "bad\u{0}\u{1}title\nline")];
        let xml = build_xml(&tracks, &[], &[], &[]);
        assert!(roxmltree::Document::parse(&xml).is_ok());
    }

    #[test]
    fn tag_playlists_go_in_a_tags_folder_and_the_library_reads_back() {
        let tracks = vec![track(1, "/m/a.mp3", "One"), track(2, "/m/b.mp3", "Two")];
        let playlists = vec![ExportPlaylist {
            id: Some(1),
            name: "Friday".into(),
            folders: Vec::new(),
            exported_as: "Friday".into(),
            track_ids: vec![2],
        }];
        let tags = vec![ExportPlaylist {
            id: None,
            name: "Genre/House".into(),
            folders: Vec::new(),
            exported_as: "Genre › House".into(),
            track_ids: vec![1, 2],
        }];
        let xml = build_xml(&tracks, &playlists, &tags, &[]);
        let doc = roxmltree::Document::parse(&xml).expect("well-formed xml");
        let folder = doc
            .descendants()
            .find(|n| n.has_tag_name("NODE") && n.attribute("Name") == Some(FOLDER_NAME))
            .expect("dubpl8 folder");
        assert_eq!(
            folder.attribute("Count"),
            Some("2"),
            "playlist + Tags folder"
        );

        let lib = read_library(&xml).expect("reads back");
        assert_eq!(lib.tracks, 2);
        assert_eq!(lib.playlists.len(), 2);
        assert_eq!(lib.playlists[0].folders, ["dubpl8"]);
        assert_eq!(lib.playlists[0].name, "Friday");
        assert_eq!(lib.playlists[0].tracks[0].title, "Two");
        assert_eq!(lib.playlists[1].folders, ["dubpl8", "Tags"]);
        assert_eq!(lib.playlists[1].name, "Genre › House");
        assert_eq!(lib.playlists[1].tracks.len(), 2);
    }

    #[test]
    fn smart_playlists_are_in_their_own_folders_under_smart() {
        let tracks = vec![track(1, "/m/a.mp3", "One")];
        let smart = |folders: &[&str], name: &str| ExportPlaylist {
            id: Some(1),
            name: name.into(),
            folders: folders.iter().map(|f| (*f).to_owned()).collect(),
            exported_as: name.into(),
            track_ids: vec![1],
        };
        let lists = [
            smart(&["By genre", "House"], "Peak"),
            smart(&["By genre", "House"], "Mellow"),
            smart(&["By genre", "Techno & Dub"], "Peak"),
            smart(&["By genre"], "House"),
            smart(&[], "Loose"),
        ];
        let xml = build_xml(&tracks, &[], &[], &lists);
        let lib = read_library(&xml).expect("reads back");
        let read: Vec<String> = lib
            .playlists
            .iter()
            .map(|p| format!("{}/{}", p.folders.join("/"), p.name))
            .collect();
        assert_eq!(
            read,
            [
                "dubpl8/Smart/By genre/House/Peak",
                "dubpl8/Smart/By genre/House/Mellow",
                "dubpl8/Smart/By genre/Techno & Dub/Peak",
                "dubpl8/Smart/By genre/House",
                "dubpl8/Smart/Loose",
            ]
        );
        // rekordbox reads as many nodes of a folder as it says it has.
        let doc = roxmltree::Document::parse(&xml).expect("well-formed xml");
        for folder in doc
            .descendants()
            .filter(|n| n.has_tag_name("NODE") && n.attribute("Type") == Some("0"))
        {
            let holds = folder.children().filter(|n| n.has_tag_name("NODE")).count();
            assert_eq!(folder.attribute("Count"), Some(&*holds.to_string()));
        }
    }

    #[test]
    fn playlists_and_tags_go_by_the_names_they_are_exported_as() {
        let tracks = vec![track(1, "/m/a.mp3", "One")];
        let playlists = vec![ExportPlaylist {
            id: Some(1),
            name: "Friday".into(),
            folders: Vec::new(),
            exported_as: "FRI WARMUP".into(),
            track_ids: vec![1],
        }];
        let tags = vec![ExportPlaylist {
            id: None,
            name: "Genre/House".into(),
            folders: Vec::new(),
            exported_as: "HOUSE".into(),
            track_ids: vec![1],
        }];
        let lib = read_library(&build_xml(&tracks, &playlists, &tags, &[])).expect("reads back");
        let names: Vec<&str> = lib.playlists.iter().map(|p| p.name.as_str()).collect();
        assert_eq!(names, ["FRI WARMUP", "HOUSE"]);
    }

    #[test]
    fn reading_rejects_other_xml() {
        assert!(read_library("<nope/>").is_err());
        assert!(read_library("garbage").is_err());
    }
}
