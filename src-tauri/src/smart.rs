//! Smart playlists: rules over a song's tags, names, tempo, year and when it was added, worked
//! out into songs at export time. They never become library playlists. Stored (and shared) rules
//! name tags by uid; everything else in the app, the editor included, sees tag names (see
//! `db.rs`). Search builds the same rules in the frontend (`src/lib/filter-rules.ts`); both
//! matchers run `src/lib/filter-cases.json`.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::db::Track;

const DAY: i64 = 86_400;

/// How far back "in the last …" reaches.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Unit {
    Days,
    Weeks,
    Months,
}

/// When a song came into the library.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Added {
    /// On or after this day (unix seconds of its start).
    After { date: i64 },
    /// Before this day (unix seconds of its start).
    Before { date: i64 },
    /// In the last `amount` units, counted back from the export, so the playlist stays fresh.
    Within { amount: i64, unit: Unit },
}

impl Added {
    /// The earliest and latest-plus-one `added_at` that match, at `now`.
    fn window(&self, now: i64) -> (i64, i64) {
        match *self {
            Self::After { date } => (date, i64::MAX),
            Self::Before { date } => (i64::MIN, date),
            Self::Within { amount, unit } => {
                let days = match unit {
                    Unit::Days => 1,
                    Unit::Weeks => 7,
                    Unit::Months => 30,
                };
                (now.saturating_sub(amount.max(0) * days * DAY), i64::MAX)
            }
        }
    }
}

/// How the rows of a rule set combine: a song needs every row, or one.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Join {
    #[default]
    All,
    Any,
}

/// How many of a tag row's tags a song needs.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Of {
    All,
    Any,
    None,
}

/// A field a song holds names in.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum NameField {
    Artist,
    Album,
    Genre,
    /// In rekordbox spelling (`Am`, `F#m`), as stored.
    Key,
}

/// A field with a number, for ranges.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum NumField {
    Bpm,
    /// The first four digits of the `year` tag field.
    Year,
}

/// A field a song can lack.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum EmptyField {
    Tags,
    Genre,
    Key,
    Bpm,
    Year,
    /// Empty when the song has not been analyzed.
    Analysis,
}

/// One test on a song.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Row {
    /// The song has all, any or none of `tags`. A tag reaches the tags below it, as tag
    /// playlists do, unless it is also in `tag_only`.
    Tags {
        #[serde(rename = "match")]
        of: Of,
        tags: Vec<String>,
        #[serde(rename = "tagOnly", default)]
        tag_only: Vec<String>,
    },
    /// The song holds one of `names` in `field`, ignoring case; with `not`, holds none of them
    /// (a song with no value passes).
    Names {
        field: NameField,
        names: Vec<String>,
        #[serde(default)]
        not: bool,
    },
    /// The song's value is within `min..=max`; a song without one never passes.
    Range {
        field: NumField,
        min: Option<f64>,
        max: Option<f64>,
    },
    Added {
        when: Added,
    },
    /// The song lacks the field (`empty`), or has it.
    Empty {
        field: EmptyField,
        empty: bool,
    },
}

/// What a song needs to be in the playlist: its rows, in the user's order, joined by `join`.
/// A row with nothing filled in asks nothing and is left out; rules with no row that asks
/// anything pick every song.
///
/// Read from JSON in either form: with `rows`, or the fixed groups stored before rows
/// (`allTags`, `anyTags`, `noneTags`, `tagOnly`, `added`, `bpmMin`, `bpmMax`), which read as rows
/// in that order joined by all. Always written with `rows`.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(try_from = "Value")]
pub struct Rules {
    #[serde(rename = "match")]
    pub join: Join,
    pub rows: Vec<Row>,
}

/// Rules with rows, as written.
#[derive(Deserialize)]
struct WithRows {
    #[serde(rename = "match", default)]
    join: Join,
    rows: Vec<Row>,
}

/// Rules as stored before rows.
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct FixedGroups {
    all_tags: Vec<String>,
    any_tags: Vec<String>,
    none_tags: Vec<String>,
    /// Entries of the groups above that stand for the tag alone.
    tag_only: Vec<String>,
    added: Option<Added>,
    bpm_min: Option<f64>,
    bpm_max: Option<f64>,
}

impl From<FixedGroups> for Rules {
    fn from(old: FixedGroups) -> Self {
        let mut rows = Vec::new();
        for (of, tags) in [
            (Of::All, old.all_tags),
            (Of::Any, old.any_tags),
            (Of::None, old.none_tags),
        ] {
            if tags.is_empty() {
                continue;
            }
            let tag_only = old
                .tag_only
                .iter()
                .filter(|t| tags.contains(t))
                .cloned()
                .collect();
            rows.push(Row::Tags { of, tags, tag_only });
        }
        if let Some(when) = old.added {
            rows.push(Row::Added { when });
        }
        if old.bpm_min.is_some() || old.bpm_max.is_some() {
            rows.push(Row::Range {
                field: NumField::Bpm,
                min: old.bpm_min,
                max: old.bpm_max,
            });
        }
        Self {
            join: Join::All,
            rows,
        }
    }
}

impl TryFrom<Value> for Rules {
    type Error = serde_json::Error;

    fn try_from(value: Value) -> Result<Self, Self::Error> {
        if value.get("rows").is_some() {
            let WithRows { join, rows } = serde_json::from_value(value)?;
            Ok(Self { join, rows })
        } else {
            serde_json::from_value::<FixedGroups>(value).map(Self::from)
        }
    }
}

impl Row {
    /// Whether the row asks anything of a song.
    fn asks(&self) -> bool {
        match self {
            Self::Tags { tags, .. } => !tags.is_empty(),
            Self::Names { names, .. } => !names.is_empty(),
            Self::Range { min, max, .. } => min.is_some() || max.is_some(),
            Self::Added { .. } | Self::Empty { .. } => true,
        }
    }

    fn passes(&self, track: &Track, now: i64) -> bool {
        match self {
            Self::Tags { of, tags, tag_only } => {
                let has = |wanted: &String| {
                    let reach = if tag_only.contains(wanted) {
                        Reach::TagOnly
                    } else {
                        Reach::WithSubtags
                    };
                    track.tags.iter().any(|t| within(t, wanted, reach))
                };
                match of {
                    Of::All => tags.iter().all(has),
                    Of::Any => tags.iter().any(has),
                    Of::None => !tags.iter().any(has),
                }
            }
            Self::Names { field, names, not } => {
                let held = names_of(track, *field);
                let hit = names.iter().any(|n| {
                    let n = n.trim().to_lowercase();
                    held.iter().any(|h| h.to_lowercase() == n)
                });
                hit != *not
            }
            Self::Range { field, min, max } => number_of(track, *field)
                .is_some_and(|v| min.is_none_or(|m| v >= m) && max.is_none_or(|m| v <= m)),
            Self::Added { when } => {
                let (from, until) = when.window(now);
                (from..until).contains(&track.added_at)
            }
            Self::Empty { field, empty } => lacks(track, *field) == *empty,
        }
    }
}

/// A tag field's value, trimmed; `None` when unset or empty.
fn tag_field<'a>(track: &'a Track, id: &str) -> Option<&'a str> {
    track
        .fields
        .get(id)
        .map(|v| v.trim())
        .filter(|v| !v.is_empty())
}

/// The names a song holds in a field: split for list fields (`A; B`), none when unset.
fn names_of(track: &Track, field: NameField) -> Vec<String> {
    let one = |v: &str| -> Vec<String> {
        let v = v.trim();
        if v.is_empty() {
            Vec::new()
        } else {
            vec![v.to_owned()]
        }
    };
    match field {
        NameField::Artist => crate::tags::split_names(&track.artist),
        NameField::Genre => {
            tag_field(track, "genre").map_or_else(Vec::new, crate::tags::split_names)
        }
        NameField::Album => one(&track.album),
        NameField::Key => track.key.as_deref().map_or_else(Vec::new, one),
    }
}

/// A song's number in a field, if it has one.
fn number_of(track: &Track, field: NumField) -> Option<f64> {
    match field {
        NumField::Bpm => track.bpm,
        NumField::Year => year_of(track).map(f64::from),
    }
}

/// The year a song's `year` field starts with (`2019` of `2019-05-01`).
fn year_of(track: &Track) -> Option<u16> {
    let digits = tag_field(track, "year")?.get(..4)?;
    if digits.bytes().all(|b| b.is_ascii_digit()) {
        digits.parse().ok()
    } else {
        None
    }
}

fn lacks(track: &Track, field: EmptyField) -> bool {
    match field {
        EmptyField::Tags => track.tags.is_empty(),
        EmptyField::Genre => tag_field(track, "genre").is_none(),
        EmptyField::Key => names_of(track, NameField::Key).is_empty(),
        EmptyField::Bpm => track.bpm.is_none(),
        EmptyField::Year => tag_field(track, "year").is_none(),
        EmptyField::Analysis => !track.analyzed,
    }
}

impl Rules {
    /// Every tag entry of the tag rows, in order.
    pub fn tags(&self) -> impl Iterator<Item = &String> {
        self.rows.iter().flat_map(|row| match row {
            Row::Tags { tags, .. } => tags.as_slice(),
            _ => &[],
        })
    }

    /// The same rules with every tag entry replaced by `f(entry)`; entries that end up equal
    /// within a row are kept once.
    pub fn map_tags(&self, mut f: impl FnMut(&str) -> String) -> Self {
        let mut map = |names: &[String]| {
            let mut out: Vec<String> = Vec::new();
            for name in names {
                let mapped = f(name);
                if !out.contains(&mapped) {
                    out.push(mapped);
                }
            }
            out
        };
        self.with_tag_rows(|tags, tag_only| (map(tags), map(tag_only)))
    }

    /// The same rules without any tag entry equal to `tag`. A row left with no tags stays, and
    /// asks nothing.
    pub fn without_tag(&self, tag: &str) -> Self {
        let keep = |names: &[String]| names.iter().filter(|n| *n != tag).cloned().collect();
        self.with_tag_rows(|tags, tag_only| (keep(tags), keep(tag_only)))
    }

    /// The same rules with each tag row's `tags` and `tag_only` replaced by `f` of them.
    fn with_tag_rows(
        &self,
        mut f: impl FnMut(&[String], &[String]) -> (Vec<String>, Vec<String>),
    ) -> Self {
        let rows = self
            .rows
            .iter()
            .map(|row| match row {
                Row::Tags { of, tags, tag_only } => {
                    let (tags, tag_only) = f(tags, tag_only);
                    Row::Tags {
                        of: *of,
                        tags,
                        tag_only,
                    }
                }
                other => other.clone(),
            })
            .collect();
        Self {
            join: self.join,
            rows,
        }
    }

    /// Whether any tag entry equals `tag`.
    pub fn uses_tag(&self, tag: &str) -> bool {
        self.tags().any(|t| t == tag)
    }

    /// Whether a song is picked at `now`.
    fn picks(&self, track: &Track, now: i64) -> bool {
        let mut asked = self.rows.iter().filter(|row| row.asks()).peekable();
        if asked.peek().is_none() {
            return true;
        }
        match self.join {
            Join::All => asked.all(|row| row.passes(track, now)),
            Join::Any => asked.any(|row| row.passes(track, now)),
        }
    }
}

/// Whether a tag entry is a tag's uid (rules are kept by uid, so renaming a tag leaves them
/// intact) rather than a name as the editor shows it.
pub fn is_uid(entry: &str) -> bool {
    uuid::Uuid::parse_str(entry).is_ok()
}

/// How an unresolved uid is shown to the editor: this device does not have the tag (it is
/// local to another device, or deleted). Sent back unchanged, it keeps the uid.
pub const UNKNOWN_PREFIX: char = '?';

/// A smart playlist as the app shows and exports it, its rules' tags by name.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SmartPlaylist {
    pub id: i64,
    /// Its name as text: the one its naming makes now, or its own.
    pub name: String,
    pub rules: Rules,
    pub naming: crate::smart_name::Naming,
    /// The name in parts, so its tags can be drawn with their icons; one text part for a name
    /// given by hand.
    pub name_parts: Vec<crate::smart_name::NamePart>,
}

/// A smart playlist as the editor saves it: new (`id` 0) or changed. `name` counts only when
/// the naming is by hand; otherwise the naming makes it.
#[derive(Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SmartSave {
    pub id: i64,
    pub name: String,
    pub rules: Rules,
    pub naming: crate::smart_name::Naming,
}

/// Whether a tag stands for its own songs only, or for the songs of the tags below it too.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Reach {
    WithSubtags,
    TagOnly,
}

/// The tag itself, or with `WithSubtags` one below it (`Genre/House` is within `Genre`),
/// ignoring case.
pub fn within(tag: &str, wanted: &str, reach: Reach) -> bool {
    let (tag, wanted) = (tag.to_lowercase(), wanted.to_lowercase());
    tag.strip_prefix(&wanted).is_some_and(|rest| {
        rest.is_empty() || (reach == Reach::WithSubtags && rest.starts_with('/'))
    })
}

/// The songs a rule set picks from `tracks`, in their order.
pub fn resolve(rules: &Rules, tracks: &[Track], now: i64) -> Vec<i64> {
    tracks
        .iter()
        .filter(|t| rules.picks(t, now))
        .map(|t| t.id)
        .collect()
}

/// What a rule set picks right now, for the builder's live count.
#[derive(Serialize, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub track_ids: Vec<i64>,
    pub duration_ms: i64,
    pub bytes: i64,
}

pub fn preview(rules: &Rules, tracks: &[Track], now: i64) -> Preview {
    let mut out = Preview::default();
    for t in tracks.iter().filter(|t| rules.picks(t, now)) {
        out.track_ids.push(t.id);
        out.duration_ms += t.duration_ms.unwrap_or(0);
        out.bytes += t.size;
    }
    out
}

#[cfg(test)]
impl Rules {
    /// Rules of one tag row, for tests.
    pub fn tagged(of: Of, tags: &[&str]) -> Self {
        Self {
            join: Join::All,
            rows: vec![Row::Tags {
                of,
                tags: tags.iter().map(|&t| t.to_owned()).collect(),
                tag_only: Vec::new(),
            }],
        }
    }
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use super::*;
    use crate::db::Edited;
    use serde_json::json;

    const CASES: &str = include_str!("../../src/lib/filter-cases.json");

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Song {
        id: i64,
        tags: Vec<String>,
        artist: String,
        album: String,
        genre: String,
        key: Option<String>,
        bpm: Option<f64>,
        year: String,
        analyzed: bool,
        added_at: i64,
    }

    #[derive(Deserialize)]
    struct Case {
        name: String,
        #[serde(default)]
        now: i64,
        rules: Rules,
        expect: Vec<i64>,
    }

    #[derive(Deserialize)]
    struct Fixture {
        songs: Vec<Song>,
        cases: Vec<Case>,
        legacy: Vec<Case>,
    }

    fn track(song: Song) -> Track {
        Track {
            id: song.id,
            path: format!("/{}.mp3", song.id),
            artist: song.artist,
            album: song.album,
            title: String::new(),
            size: 10,
            tags: song.tags,
            synced_count: 0,
            duration_ms: Some(1000),
            bitrate: None,
            sample_rate: None,
            bpm: song.bpm,
            key: song.key,
            analyzed: song.analyzed,
            fields: [
                ("genre".to_owned(), song.genre),
                ("year".to_owned(), song.year),
            ]
            .into(),
            edited: Edited::default(),
            added_at: song.added_at,
            file_state: crate::db::FileState::Here,
            kept: true,
        }
    }

    fn fixture() -> (Vec<Track>, Vec<Case>, Vec<Case>) {
        let f: Fixture = serde_json::from_str(CASES).expect("filter-cases.json");
        (f.songs.into_iter().map(track).collect(), f.cases, f.legacy)
    }

    #[test]
    fn every_shared_case_picks_its_songs() {
        let (songs, cases, legacy) = fixture();
        assert!(!cases.is_empty() && !legacy.is_empty());
        for case in cases.iter().chain(&legacy) {
            assert_eq!(
                resolve(&case.rules, &songs, case.now),
                case.expect,
                "{}",
                case.name
            );
        }
    }

    #[test]
    fn preview_counts_what_the_rules_pick() {
        let (songs, cases, _) = fixture();
        for case in &cases {
            let p = preview(&case.rules, &songs, case.now);
            assert_eq!(p.track_ids, case.expect, "{}", case.name);
            assert_eq!(p.bytes, 10 * i64::try_from(case.expect.len()).expect("len"));
        }
    }

    #[test]
    fn old_rules_are_written_back_as_rows() {
        let old = json!({
            "allTags": ["a"], "anyTags": ["b", "c"], "noneTags": ["d"], "tagOnly": ["c", "d"],
            "added": { "kind": "within", "amount": 30, "unit": "days" },
            "bpmMin": 120.0, "bpmMax": null,
        });
        let rules: Rules = serde_json::from_value(old).expect("old rules");
        assert_eq!(
            serde_json::to_value(&rules).expect("json"),
            json!({
                "match": "all",
                "rows": [
                    { "kind": "tags", "match": "all", "tags": ["a"], "tagOnly": [] },
                    { "kind": "tags", "match": "any", "tags": ["b", "c"], "tagOnly": ["c"] },
                    { "kind": "tags", "match": "none", "tags": ["d"], "tagOnly": ["d"] },
                    { "kind": "added", "when": { "kind": "within", "amount": 30, "unit": "days" } },
                    { "kind": "range", "field": "bpm", "min": 120.0, "max": null },
                ],
            })
        );
        let again: Rules =
            serde_json::from_value(serde_json::to_value(&rules).expect("json")).expect("rows");
        assert_eq!(again, rules);
    }

    #[test]
    fn rules_that_cannot_be_read_are_refused() {
        for broken in [
            json!(null),
            json!({ "rows": [{ "kind": "someday" }] }),
            json!({ "rows": [{ "kind": "names", "field": "mood", "names": [] }] }),
            json!({ "allTags": "House" }),
        ] {
            assert!(
                serde_json::from_value::<Rules>(broken.clone()).is_err(),
                "{broken}"
            );
        }
    }

    #[test]
    fn map_tags_follows_renames_and_keeps_each_entry_once() {
        let rules: Rules = serde_json::from_value(json!({
            "match": "any",
            "rows": [
                { "kind": "tags", "match": "all", "tags": ["a", "A", "b"], "tagOnly": ["A"] },
                { "kind": "range", "field": "year", "min": 1990, "max": null },
                { "kind": "tags", "match": "none", "tags": ["c"], "tagOnly": [] },
            ],
        }))
        .expect("rules");
        let lower = rules.map_tags(str::to_lowercase);
        assert_eq!(
            serde_json::to_value(&lower).expect("json"),
            json!({
                "match": "any",
                "rows": [
                    { "kind": "tags", "match": "all", "tags": ["a", "b"], "tagOnly": ["a"] },
                    { "kind": "range", "field": "year", "min": 1990.0, "max": null },
                    { "kind": "tags", "match": "none", "tags": ["c"], "tagOnly": [] },
                ],
            })
        );
        assert_eq!(lower.tags().collect::<Vec<_>>(), ["a", "b", "c"]);
        assert!(lower.uses_tag("c") && !lower.uses_tag("A"));
        assert!(is_uid("0190a0e5-7c1e-7d3a-8b1b-2f6a1c3d4e5f"));
        assert!(!is_uid("Genre/House"));
    }

    #[test]
    fn without_tag_leaves_a_row_that_asks_nothing() {
        let (songs, _, _) = fixture();
        let rules: Rules = serde_json::from_value(json!({
            "match": "all",
            "rows": [
                { "kind": "tags", "match": "all", "tags": ["vocal"], "tagOnly": ["vocal"] },
                { "kind": "range", "field": "bpm", "min": 125, "max": null },
            ],
        }))
        .expect("rules");
        assert_eq!(resolve(&rules, &songs, 0), [3]);
        let kept = rules.without_tag("vocal");
        assert!(!kept.uses_tag("vocal"));
        assert_eq!(
            kept.rows[0],
            Row::Tags {
                of: Of::All,
                tags: Vec::new(),
                tag_only: Vec::new()
            }
        );
        assert_eq!(resolve(&kept, &songs, 0), [3, 4]);
    }
}
