//! Smart playlists: rules over tags, when a song was added and its tempo, worked out into songs
//! at export time. They never become library playlists. Stored (and shared) rules name tags by
//! uid; everything else in the app, the editor included, sees tag names (see `db.rs`).

use serde::{Deserialize, Serialize};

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

/// What a song needs to be in the playlist. Every part that is set must hold; empty parts are
/// ignored. A tag includes the tags below it, as tag playlists do, unless it is in `tag_only`.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Rules {
    /// Has every one of these.
    pub all_tags: Vec<String>,
    /// Has at least one of these.
    pub any_tags: Vec<String>,
    /// Has none of these.
    pub none_tags: Vec<String>,
    /// Entries of the groups above that stand for the tag alone, leaving out the tags below it.
    /// Builds that predate it ignore it and reach the tags below.
    pub tag_only: Vec<String>,
    pub added: Option<Added>,
    pub bpm_min: Option<f64>,
    pub bpm_max: Option<f64>,
}

impl Rules {
    /// The same rules with every tag entry replaced by `f(entry)`; entries that end up equal
    /// within a group are kept once.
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
        let all_tags = map(&self.all_tags);
        let any_tags = map(&self.any_tags);
        let none_tags = map(&self.none_tags);
        let tag_only = map(&self.tag_only);
        Self {
            all_tags,
            any_tags,
            none_tags,
            tag_only,
            ..self.clone()
        }
    }
}

impl Rules {
    /// The same rules without any entry equal to `tag`.
    pub fn without_tag(&self, tag: &str) -> Self {
        let keep = |names: &[String]| names.iter().filter(|n| *n != tag).cloned().collect();
        Self {
            all_tags: keep(&self.all_tags),
            any_tags: keep(&self.any_tags),
            none_tags: keep(&self.none_tags),
            tag_only: keep(&self.tag_only),
            ..self.clone()
        }
    }

    /// How far a group's entry reaches.
    fn reach_of(&self, entry: &str) -> Reach {
        if self.tag_only.iter().any(|t| t == entry) {
            Reach::TagOnly
        } else {
            Reach::WithSubtags
        }
    }

    /// Whether any tag entry equals `tag`.
    pub fn uses_tag(&self, tag: &str) -> bool {
        [&self.all_tags, &self.any_tags, &self.none_tags]
            .iter()
            .any(|names| names.iter().any(|n| n == tag))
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

/// A smart playlist as stored for a destination.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SmartPlaylist {
    pub id: i64,
    pub name: String,
    pub rules: Rules,
}

/// Whether a tag stands for its own songs only, or for the songs of the tags below it too.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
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

fn has(track: &Track, wanted: &str, reach: Reach) -> bool {
    track.tags.iter().any(|t| within(t, wanted, reach))
}

/// Why a song is left out.
#[derive(Debug, PartialEq, Eq)]
enum Miss {
    /// Fails a rule.
    Rule,
}

fn check(rules: &Rules, track: &Track, now: i64) -> Result<(), Miss> {
    let has = |wanted: &String| has(track, wanted, rules.reach_of(wanted));
    let tags_ok = rules.all_tags.iter().all(has)
        && (rules.any_tags.is_empty() || rules.any_tags.iter().any(has))
        && !rules.none_tags.iter().any(has);
    if !tags_ok {
        return Err(Miss::Rule);
    }
    if rules.bpm_min.is_some() || rules.bpm_max.is_some() {
        let Some(bpm) = track.bpm else {
            return Err(Miss::Rule);
        };
        if rules.bpm_min.is_some_and(|m| bpm < m) || rules.bpm_max.is_some_and(|m| bpm > m) {
            return Err(Miss::Rule);
        }
    }
    if let Some(added) = &rules.added {
        let (from, until) = added.window(now);
        if track.added_at < from || track.added_at >= until {
            return Err(Miss::Rule);
        }
    }
    Ok(())
}

/// The songs a rule set picks from `tracks`, in their order.
pub fn resolve(rules: &Rules, tracks: &[Track], now: i64) -> Vec<i64> {
    tracks
        .iter()
        .filter(|t| check(rules, t, now).is_ok())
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
    for t in tracks {
        match check(rules, t, now) {
            Ok(()) => {
                out.track_ids.push(t.id);
                out.duration_ms += t.duration_ms.unwrap_or(0);
                out.bytes += t.size;
            }
            Err(Miss::Rule) => {}
        }
    }
    out
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use super::*;
    use crate::db::Edited;

    fn song(id: i64, tags: &[&str], added_at: i64, bpm: Option<f64>) -> Track {
        Track {
            id,
            path: format!("/{id}.mp3"),
            artist: String::new(),
            album: String::new(),
            title: String::new(),
            size: 10,
            tags: tags.iter().map(|&t| t.to_owned()).collect(),
            synced_count: 0,
            duration_ms: Some(1000),
            bitrate: None,
            sample_rate: None,
            bpm,
            key: None,
            analyzed: false,
            fields: std::collections::BTreeMap::new(),
            edited: Edited::default(),
            added_at,
            file_state: crate::db::FileState::Here,
            kept: true,
        }
    }

    fn library() -> Vec<Track> {
        vec![
            song(1, &["instrumental", "Genre/House"], 100 * DAY, Some(124.0)),
            song(
                2,
                &["instrumental", "Genre/House/Deep"],
                10 * DAY,
                Some(120.0),
            ),
            song(3, &["Genre/House", "vocal"], 100 * DAY, Some(126.0)),
            song(4, &["instrumental", "Genre/Techno"], 10 * DAY, Some(130.0)),
            song(5, &["Instrumental", "genre/house"], 10 * DAY, None),
        ]
    }

    #[test]
    fn all_of_needs_every_tag_and_reaches_tags_below() {
        let rules = Rules {
            all_tags: vec!["instrumental".into(), "Genre/House".into()],
            ..Rules::default()
        };
        assert_eq!(resolve(&rules, &library(), 0), [1, 2, 5]);
    }

    #[test]
    fn any_of_and_none_of() {
        let rules = Rules {
            any_tags: vec!["Genre/Techno".into(), "vocal".into()],
            none_tags: vec!["Genre/House".into()],
            ..Rules::default()
        };
        assert_eq!(resolve(&rules, &library(), 0), [4]);
    }

    #[test]
    fn a_tag_only_entry_leaves_out_the_tags_below_it_in_every_group() {
        let all = Rules {
            all_tags: vec!["Genre/House".into()],
            tag_only: vec!["Genre/House".into()],
            ..Rules::default()
        };
        assert_eq!(resolve(&all, &library(), 0), [1, 3, 5]);
        let any = Rules {
            any_tags: vec!["Genre/House".into()],
            tag_only: vec!["Genre/House".into()],
            ..Rules::default()
        };
        assert_eq!(resolve(&any, &library(), 0), [1, 3, 5]);
        let none = Rules {
            all_tags: vec!["instrumental".into()],
            none_tags: vec!["Genre/House".into()],
            tag_only: vec!["Genre/House".into()],
            ..Rules::default()
        };
        assert_eq!(resolve(&none, &library(), 0), [2, 4]);
    }

    #[test]
    fn tag_only_follows_renames_and_removals() {
        let rules = Rules {
            all_tags: vec!["a".into()],
            tag_only: vec!["a".into()],
            ..Rules::default()
        };
        let renamed = rules.map_tags(|_| "b".to_owned());
        assert_eq!(renamed.tag_only, ["b"]);
        assert_eq!(renamed.without_tag("b").tag_only, Vec::<String>::new());
    }

    #[test]
    fn rules_from_older_builds_reach_the_tags_below() {
        let rules: Rules = serde_json::from_str(r#"{"allTags":["Genre/House"]}"#).expect("json");
        assert_eq!(rules.tag_only, Vec::<String>::new());
        assert_eq!(resolve(&rules, &library(), 0), [1, 2, 3, 5]);
    }

    #[test]
    fn date_rules_follow_the_added_date() {
        let now = 101 * DAY;
        let recent = Rules {
            all_tags: vec!["instrumental".into()],
            added: Some(Added::Within {
                amount: 2,
                unit: Unit::Weeks,
            }),
            ..Rules::default()
        };
        assert_eq!(resolve(&recent, &library(), now), [1]);
        let p = preview(&recent, &library(), now);
        assert_eq!((p.track_ids.len(), p.bytes), (1, 10));

        let after = Rules {
            added: Some(Added::After { date: 50 * DAY }),
            ..Rules::default()
        };
        assert_eq!(resolve(&after, &library(), now), [1, 3]);
        let before = Rules {
            added: Some(Added::Before { date: 50 * DAY }),
            ..Rules::default()
        };
        assert_eq!(resolve(&before, &library(), now), [2, 4, 5]);
    }

    #[test]
    fn bpm_range_is_inclusive_and_skips_unknown_tempo() {
        let rules = Rules {
            bpm_min: Some(120.0),
            bpm_max: Some(126.0),
            ..Rules::default()
        };
        assert_eq!(resolve(&rules, &library(), 0), [1, 2, 3]);
    }

    #[test]
    fn map_tags_keeps_each_entry_once() {
        let rules = Rules {
            all_tags: vec!["a".into(), "A".into(), "b".into()],
            ..Rules::default()
        };
        let lower = rules.map_tags(str::to_lowercase);
        assert_eq!(lower.all_tags, ["a", "b"]);
        assert!(is_uid("0190a0e5-7c1e-7d3a-8b1b-2f6a1c3d4e5f"));
        assert!(!is_uid("Genre/House"));
    }

    #[test]
    fn rules_read_from_json_with_parts_left_out() {
        let rules: Rules = serde_json::from_str(
            r#"{"allTags":["house"],"added":{"kind":"within","amount":30,"unit":"days"}}"#,
        )
        .expect("json");
        assert_eq!(
            rules.added,
            Some(Added::Within {
                amount: 30,
                unit: Unit::Days
            })
        );
        assert_eq!(rules.none_tags, Vec::<String>::new());
    }
}
