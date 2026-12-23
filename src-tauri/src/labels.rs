//! What a tag, playlist or smart playlist carries besides its name: a tag's icon, one emoji shown
//! in place of its name around the app; whether a tag's subtags are one-of (a song takes one of them at a
//! time); the name an item is exported as onto drives and servers; and how a smart playlist is
//! named (`smart_name.rs`).
//!
//! All are shared like the name (`icon`, `one_of`, `export_name` and `naming` fields of the item's
//! ops) and kept in the item's row (columns of the same names). Older builds store the fields and
//! ignore them: they show no icon, let a song take several one-of subtags and go by a smart
//! playlist's stored name.
//!
//! The name a list goes by where it is exported is worked out here too ([`ExportNames`]).

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::Error;
use crate::libsync::Batch;
use crate::libsync::apply::{Kind, SMARTS, TAGS};
use crate::libsync::ops::{F_EXPORT_NAME, F_ICON, F_NAMING, F_ONE_OF};
use crate::libsync::state;
use crate::smart_name::{NamePart, Naming};
use crate::smart_tree::{ComputedKey, PlacedList, PlacedPlaylist, TagOrder, placed_lists};
use crate::usb_export::Origin;

const EMOJI_MAX_CHARS: usize = 16;
const EXPORT_NAME_MAX_CHARS: usize = 200;

/// One emoji as picked or typed: a single picture, which may be made of several code points
/// (skin tones, flags, families).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct Emoji(String);

impl TryFrom<String> for Emoji {
    type Error = String;

    fn try_from(text: String) -> Result<Self, Self::Error> {
        let emoji = text.trim();
        let chars = emoji.chars().count();
        let well_formed = chars > 0
            && chars <= EMOJI_MAX_CHARS
            && emoji
                .chars()
                .all(|c| !c.is_whitespace() && !c.is_control() && !c.is_ascii_alphabetic())
            && !emoji.is_ascii();
        if well_formed {
            Ok(Self(emoji.to_owned()))
        } else {
            Err(format!("“{text}” is not an emoji."))
        }
    }
}

impl From<Emoji> for String {
    fn from(emoji: Emoji) -> Self {
        emoji.0
    }
}

/// What a tag shows in place of its name: one emoji. Written as `{"kind":"emoji","emoji":…}`.
///
/// Builds from before icons were emoji only also wrote `{"kind":"symbol","symbol":…}`, a picture
/// the app drew, and may still. One of those reads as the emoji of the same picture
/// ([`SYMBOL_EMOJI`]); a symbol the table does not name reads as no icon. Nothing kept is
/// rewritten: the next time the tag's icon is set, it is written as an emoji.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "KeptIcon", into = "KeptIcon")]
pub struct TagIcon(Emoji);

/// Every symbol the app ever drew, and the emoji it reads as now.
pub const SYMBOL_EMOJI: [(&str, &str); 12] = [
    ("music", "🎵"),
    ("headphones", "🎧"),
    ("mic", "🎤"),
    ("disc-3", "💿"),
    ("audio-lines", "🎶"),
    ("speaker", "🔊"),
    ("radio", "📻"),
    ("piano", "🎹"),
    ("guitar", "🎸"),
    ("drum", "🥁"),
    ("flame", "🔥"),
    ("moon", "🌙"),
];

/// A tag icon as kept in a row or an op, by any build.
#[derive(Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum KeptIcon {
    Emoji { emoji: Emoji },
    Symbol { symbol: String },
}

impl TryFrom<KeptIcon> for TagIcon {
    type Error = String;

    fn try_from(kept: KeptIcon) -> Result<Self, Self::Error> {
        match kept {
            KeptIcon::Emoji { emoji } => Ok(Self(emoji)),
            KeptIcon::Symbol { symbol } => SYMBOL_EMOJI
                .iter()
                .find(|(name, _)| *name == symbol)
                .and_then(|(_, emoji)| Emoji::try_from((*emoji).to_owned()).ok())
                .map(Self)
                .ok_or_else(|| format!("“{symbol}” is not an icon this app has.")),
        }
    }
}

impl From<TagIcon> for KeptIcon {
    fn from(icon: TagIcon) -> Self {
        Self::Emoji { emoji: icon.0 }
    }
}

impl TagIcon {
    /// The icon as kept in a row or an op; `None` for one that is not valid (made by hand, or by a
    /// newer build with kinds this one does not know).
    pub fn from_value(value: &Value) -> Option<Self> {
        serde_json::from_value(value.clone()).ok()
    }

    fn to_value(&self) -> Result<Value, Error> {
        serde_json::to_value(self).map_err(|e| Error::Msg(e.to_string()))
    }

    pub fn from_column(text: Option<&str>) -> Option<Self> {
        serde_json::from_str::<Value>(text?)
            .ok()
            .as_ref()
            .and_then(Self::from_value)
    }
}

/// The name an item is exported as, in place of its own: a playlist's name on a USB drive or a
/// Jellyfin server. Trimmed, never empty.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct ExportName(String);

impl ExportName {
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// A stored export name; `None` for an empty or otherwise unusable one.
    pub fn from_column(text: Option<String>) -> Option<Self> {
        Self::try_from(text?).ok()
    }
}

impl TryFrom<String> for ExportName {
    type Error = String;

    fn try_from(text: String) -> Result<Self, Self::Error> {
        let name = text.trim();
        if name.is_empty() {
            return Err("An export name cannot be empty.".to_owned());
        }
        if name.chars().count() > EXPORT_NAME_MAX_CHARS {
            return Err(format!(
                "An export name can be at most {EXPORT_NAME_MAX_CHARS} characters."
            ));
        }
        if name.chars().any(char::is_control) {
            return Err("An export name cannot hold line breaks or tabs.".to_owned());
        }
        Ok(Self(name.to_owned()))
    }
}

impl From<ExportName> for String {
    fn from(name: ExportName) -> Self {
        name.0
    }
}

fn kind_of(label: &str) -> Result<Kind, Error> {
    Kind::from_label(label).ok_or_else(|| Error::Msg(format!("Unknown kind of item: {label}.")))
}

/// `(uid, scope)` of an item's row.
fn ident(conn: &Connection, kind: Kind, id: i64) -> Result<(String, String), Error> {
    conn.query_row(
        &format!("SELECT uid, scope FROM {} WHERE id = ?1", kind.table),
        params![id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()?
    .ok_or_else(|| Error::Msg("That item no longer exists.".into()))
}

fn icon_value(icon: Option<&TagIcon>) -> Result<Value, Error> {
    icon.map_or(Ok(Value::Null), TagIcon::to_value)
}

fn export_name_value(name: Option<&ExportName>) -> Value {
    name.map_or(Value::Null, |n| Value::String(n.0.clone()))
}

/// Gives a tag an icon, or takes it away (`None`); everyone gets it when the tag is shared.
pub fn set_tag_icon(conn: &Connection, id: i64, icon: Option<&TagIcon>) -> Result<(), Error> {
    let tx = conn.unchecked_transaction()?;
    let (uid, scope) = ident(&tx, TAGS, id)?;
    let value = icon_value(icon)?;
    let column = icon.map(|_| value.to_string());
    tx.execute(
        "UPDATE tags SET icon = ?2 WHERE id = ?1",
        params![id, column],
    )?;
    let mut ops = Batch::new(&tx)?;
    if scope == "shared" {
        ops.label(TAGS.entity, &uid, F_ICON, value);
    }
    ops.commit(&tx)?;
    tx.commit()?;
    Ok(())
}

/// The op value of a tag's one-of switch: `true`, or `null` for an ordinary tag.
fn one_of_value(on: bool) -> Value {
    if on { Value::Bool(true) } else { Value::Null }
}

/// Makes a tag's subtags one-of, or ordinary again. Songs that already have several keep them
/// until one is added again.
pub fn set_tag_one_of(conn: &Connection, id: i64, on: bool) -> Result<(), Error> {
    let tx = conn.unchecked_transaction()?;
    let (uid, scope) = ident(&tx, TAGS, id)?;
    tx.execute("UPDATE tags SET one_of = ?2 WHERE id = ?1", params![id, on])?;
    let mut ops = Batch::new(&tx)?;
    if scope == "shared" {
        ops.label(TAGS.entity, &uid, F_ONE_OF, one_of_value(on));
    }
    ops.commit(&tx)?;
    tx.commit()?;
    Ok(())
}

/// Sets the name an item is exported as, or goes back to its own name (`None`).
pub fn set_export_name(
    conn: &Connection,
    kind: &str,
    id: i64,
    name: Option<&ExportName>,
) -> Result<(), Error> {
    let kind = kind_of(kind)?;
    let tx = conn.unchecked_transaction()?;
    let (uid, scope) = ident(&tx, kind, id)?;
    tx.execute(
        &format!("UPDATE {} SET export_name = ?2 WHERE id = ?1", kind.table),
        params![id, name.map(ExportName::as_str)],
    )?;
    let mut ops = Batch::new(&tx)?;
    if scope == "shared" {
        ops.label(kind.entity, &uid, F_EXPORT_NAME, export_name_value(name));
    }
    ops.commit(&tx)?;
    tx.commit()?;
    Ok(())
}

/// What an item carries besides its name, as its row has it.
struct Labels {
    /// Tags only.
    icon: Option<TagIcon>,
    /// Tags only.
    one_of: bool,
    export_name: Option<ExportName>,
    /// Smart playlists only.
    naming: Option<Naming>,
}

/// An item's labels as its row has them; `None` when this device has no row for it.
fn row_labels(conn: &Connection, kind: Kind, uid: &str) -> Result<Option<Labels>, Error> {
    let tag_columns = if kind.table == TAGS.table {
        "icon, one_of"
    } else {
        "NULL, 0"
    };
    let naming_column = if kind.table == SMARTS.table {
        "naming"
    } else {
        "NULL"
    };
    Ok(conn
        .query_row(
            &format!(
                "SELECT {tag_columns}, export_name, {naming_column} FROM {} WHERE uid = ?1",
                kind.table
            ),
            params![uid],
            |r| {
                Ok((
                    r.get::<_, Option<String>>(0)?,
                    r.get::<_, bool>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                ))
            },
        )
        .optional()?
        .map(|(icon, one_of, export_name, naming)| Labels {
            icon: TagIcon::from_column(icon.as_deref()),
            one_of,
            export_name: ExportName::from_column(export_name),
            naming: Naming::from_column(naming.as_deref()),
        }))
}

/// Ops for the icon, one-of switch, export name, naming and folder a local item has, as it becomes
/// shared. With `only_new`, fields the registers already hold with the same value are left out
/// (seeding a library). Run it after the item's name op: a smart playlist's naming goes after it.
pub fn publish(
    conn: &Connection,
    kind: Kind,
    uid: &str,
    only_new: bool,
    ops: &mut Batch,
) -> Result<(), Error> {
    let Some(labels) = row_labels(conn, kind, uid)? else {
        return Ok(());
    };
    let mut wanted = vec![(
        F_EXPORT_NAME,
        labels.export_name.map(|n| export_name_value(Some(&n))),
    )];
    if kind.table == TAGS.table {
        wanted.push((
            F_ICON,
            labels.icon.as_ref().map(TagIcon::to_value).transpose()?,
        ));
        wanted.push((F_ONE_OF, labels.one_of.then(|| one_of_value(true))));
    }
    if kind.table == SMARTS.table {
        wanted.push((
            F_NAMING,
            labels.naming.as_ref().map(Naming::to_value).transpose()?,
        ));
    }
    for (field, value) in wanted {
        let Some(value) = value else { continue };
        if only_new && state::get(conn, kind.entity, uid, field)?.as_ref() == Some(&value) {
            continue;
        }
        ops.label(kind.entity, uid, field, value);
    }
    if kind.table == SMARTS.table {
        crate::smart_tree::store::publish_place(conn, uid, ops)?;
    }
    Ok(())
}

/// Brings a shared item's icon, one-of switch, export name, naming and folder in line with its
/// registers. A local item, and one this device has no row for, is left alone.
pub fn materialize(conn: &Connection, kind: Kind, uid: &str) -> Result<(), Error> {
    let export_name = state::get_str(conn, kind.entity, uid, F_EXPORT_NAME)?
        .and_then(|n| ExportName::try_from(n).ok());
    conn.execute(
        &format!(
            "UPDATE {} SET export_name = ?2 WHERE uid = ?1 AND scope = 'shared'",
            kind.table
        ),
        params![uid, export_name.as_ref().map(ExportName::as_str)],
    )?;
    if kind.table == TAGS.table {
        let icon = state::get(conn, kind.entity, uid, F_ICON)?
            .as_ref()
            .and_then(TagIcon::from_value);
        let column = icon
            .as_ref()
            .map(TagIcon::to_value)
            .transpose()?
            .map(|v| v.to_string());
        conn.execute(
            "UPDATE tags SET icon = ?2 WHERE uid = ?1 AND scope = 'shared'",
            params![uid, column],
        )?;
        let one_of = state::get(conn, kind.entity, uid, F_ONE_OF)? == Some(Value::Bool(true));
        conn.execute(
            "UPDATE tags SET one_of = ?2 WHERE uid = ?1 AND scope = 'shared'",
            params![uid, one_of],
        )?;
    }
    if kind.table == SMARTS.table {
        // No naming register (the playlist came from a build without naming): the column is
        // empty, and the naming is inferred from the name when read.
        let naming = state::get(conn, kind.entity, uid, F_NAMING)?
            .and_then(|v| serde_json::from_value::<Naming>(v).ok())
            .map(|n| n.to_column())
            .transpose()?;
        conn.execute(
            "UPDATE smart_playlists SET naming = ?2 WHERE uid = ?1 AND scope = 'shared'",
            params![uid, naming],
        )?;
        crate::smart_tree::store::materialize_place(conn, uid)?;
    }
    Ok(())
}

/// Between the levels of a name made of several: a tag's path, a playlist's folders.
const BETWEEN_LEVELS: &str = " › ";

/// One name for a playlist and the folders it is in, outermost first, for where there are no
/// folders: `By genre › House › Peak`.
pub fn flat_name(folders: &[String], name: &str) -> String {
    folders
        .iter()
        .map(String::as_str)
        .chain([name])
        .collect::<Vec<_>>()
        .join(BETWEEN_LEVELS)
}

/// How exported lists are named, for every writer (USB formats, rekordbox, Jellyfin): an item's
/// export name when it has one, else its own name in words. With the library's "Emoji icons in
/// exported names" on, a tag that has an icon goes by its emoji in place of its words.
pub struct ExportNames {
    /// Each tag's emoji by its path lowercased; empty while emoji are off.
    emoji: std::collections::HashMap<String, String>,
}

impl ExportNames {
    pub fn load(conn: &Connection) -> Result<Self, Error> {
        let mut emoji = std::collections::HashMap::new();
        if crate::libsync::settings::export_emoji(conn)? {
            let rows: Vec<(String, Option<String>)> = conn
                .prepare("SELECT name, icon FROM tags WHERE icon IS NOT NULL")?
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<Result<_, _>>()?;
            for (path, icon) in rows {
                if let Some(icon) = TagIcon::from_column(icon.as_deref()) {
                    emoji.insert(path.to_lowercase(), String::from(icon.0));
                }
            }
        }
        Ok(Self { emoji })
    }

    /// The words, or with emoji on the emoji, of the tag at `path`.
    fn tag_words<'a>(&'a self, path: &str, words: &'a str) -> &'a str {
        self.emoji
            .get(&path.to_lowercase())
            .map_or(words, String::as_str)
    }

    /// A library playlist: it has no tags in its name, so emoji never apply.
    pub fn playlist(export_name: Option<&ExportName>, own: &str) -> String {
        export_name.map_or_else(|| own.to_owned(), |n| n.as_str().to_owned())
    }

    /// A tag's playlist: its path with every level in words, `Genre › House`.
    pub fn tag(&self, export_name: Option<&ExportName>, path: &str) -> String {
        export_name.map_or_else(
            || self.written(&tag_pieces(path)),
            |n| n.as_str().to_owned(),
        )
    }

    /// A smart playlist: its name as text, with the emoji of its tags in place of their words when
    /// its name shows icons.
    pub fn smart(
        &self,
        export_name: Option<&ExportName>,
        playlist: &crate::smart::SmartPlaylist,
    ) -> String {
        match export_name {
            Some(name) => name.as_str().to_owned(),
            None if playlist.naming.icons() => self.parts(&playlist.name_parts),
            None => playlist.name.clone(),
        }
    }

    /// A name made from tags, each in words or as its emoji.
    pub fn parts(&self, parts: &[NamePart]) -> String {
        self.written(&pieces_of(parts))
    }

    fn written(&self, pieces: &[NamePiece<'_>]) -> String {
        pieces
            .iter()
            .map(|piece| match piece {
                NamePiece::Tag { path, words } => self.tag_words(path, words),
                NamePiece::Text(text) => *text,
            })
            .collect()
    }
}

/// A piece of an exported name made from tags: a tag, by path, in `words` or as its emoji; or
/// text between them.
enum NamePiece<'a> {
    Tag { path: String, words: &'a str },
    Text(&'a str),
}

/// A tag playlist's name: every level of its path, each a tag of its own, `Genre › House`.
fn tag_pieces(path: &str) -> Vec<NamePiece<'_>> {
    let mut pieces = Vec::new();
    let mut at = String::new();
    for level in path.split('/') {
        if !at.is_empty() {
            at.push('/');
            pieces.push(NamePiece::Text(BETWEEN_LEVELS));
        }
        at.push_str(level);
        pieces.push(NamePiece::Tag {
            path: at.clone(),
            words: level,
        });
    }
    pieces
}

fn pieces_of(parts: &[NamePart]) -> Vec<NamePiece<'_>> {
    parts
        .iter()
        .map(|part| match part {
            NamePart::Tag { tag, label } => NamePiece::Tag {
                path: tag.clone(),
                words: label,
            },
            NamePart::Text { text } => NamePiece::Text(text),
        })
        .collect()
}

/// A tag that goes into exported names in words, though emoji are on in exported names, because
/// it has no icon; and the lists whose names show it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WordTag {
    pub id: i64,
    /// Its full path.
    pub path: String,
    /// In the order they are exported.
    pub used_by: Vec<Origin>,
}

/// The tags without an icon in the exported names of these lists, as [`ExportNames`] names them
/// with emoji on: a list with an export name of its own names no tags, and neither does a smart
/// playlist whose name does not show icons. One a "Group by" folder works out names the tags of the
/// groups it is in and its own.
pub fn word_tags(conn: &Connection, lists: &[Origin]) -> Result<Vec<WordTag>, Error> {
    struct TagRow {
        id: i64,
        path: String,
        icon: Option<TagIcon>,
        export_name: Option<ExportName>,
    }
    let tags: std::collections::HashMap<String, TagRow> = conn
        .prepare("SELECT id, name, icon, export_name FROM tags")?
        .query_map([], |r| {
            let path: String = r.get(1)?;
            Ok((
                path.to_lowercase(),
                TagRow {
                    id: r.get(0)?,
                    icon: TagIcon::from_column(r.get::<_, Option<String>>(2)?.as_deref()),
                    export_name: ExportName::from_column(r.get(3)?),
                    path,
                },
            ))
        })?
        .collect::<Result<_, _>>()?;
    let smart = crate::db::smart_playlists(conn)?;
    let computed: std::collections::HashMap<ComputedKey, Vec<NamePart>> =
        placed_lists(&crate::smart_tree::store::tree(conn, &TagOrder::default())?)
            .into_iter()
            .filter_map(|placed| match placed {
                PlacedList {
                    playlist: PlacedPlaylist::Computed { key, .. },
                    folders,
                    label,
                } => Some((key, folders.into_iter().flatten().chain(label).collect())),
                PlacedList {
                    playlist: PlacedPlaylist::Own(_),
                    ..
                } => None,
            })
            .collect();
    let mut out: Vec<WordTag> = Vec::new();
    for list in lists {
        let pieces = match list {
            Origin::Tag { name } => match tags.get(&name.to_lowercase()) {
                Some(tag) if tag.export_name.is_none() => tag_pieces(name),
                _ => continue,
            },
            Origin::Smart { id } => match smart.iter().find(|p| p.id == *id) {
                Some(p)
                    if p.naming.icons() && crate::db::smart_export_name(conn, *id)?.is_none() =>
                {
                    pieces_of(&p.name_parts)
                }
                _ => continue,
            },
            Origin::Computed { key } => match computed.get(key) {
                Some(parts) => pieces_of(parts),
                None => continue,
            },
            Origin::Playlist { .. } | Origin::Drive { .. } => continue,
        };
        for piece in pieces {
            let NamePiece::Tag { path, .. } = piece else {
                continue;
            };
            let Some(tag) = tags.get(&path.to_lowercase()).filter(|t| t.icon.is_none()) else {
                continue;
            };
            match out.iter_mut().find(|w| w.id == tag.id) {
                Some(word) if word.used_by.contains(list) => {}
                Some(word) => word.used_by.push(list.clone()),
                None => out.push(WordTag {
                    id: tag.id,
                    path: tag.path.clone(),
                    used_by: vec![list.clone()],
                }),
            }
        }
    }
    Ok(out)
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use super::*;

    #[test]
    fn an_emoji_is_one_short_picture_without_letters() {
        let cases = [
            ("🔥", Some("🔥")),
            (" 🎧 ", Some("🎧")),
            ("👩🏽‍💻", Some("👩🏽‍💻")),
            ("🇬🇧", Some("🇬🇧")),
            ("1️⃣", Some("1️⃣")),
            ("", None),
            ("  ", None),
            ("a", None),
            ("1", None),
            ("🔥 🔥", None),
            ("🔥a", None),
            ("\u{7}", None),
            (&"🔥".repeat(EMOJI_MAX_CHARS + 1), None),
        ];
        for (text, want) in cases {
            assert_eq!(
                Emoji::try_from(text.to_owned()).ok().map(String::from),
                want.map(str::to_owned),
                "{text:?}"
            );
        }
    }

    #[test]
    fn export_names_are_trimmed_and_one_line() {
        let cases = [
            ("Peak time", Some("Peak time")),
            ("  Warm up ", Some("Warm up")),
            ("", None),
            ("   ", None),
            ("Two\nlines", None),
            ("Tab\there", None),
            (
                &"x".repeat(EXPORT_NAME_MAX_CHARS),
                Some(&*"x".repeat(EXPORT_NAME_MAX_CHARS)),
            ),
            (&"x".repeat(EXPORT_NAME_MAX_CHARS + 1), None),
        ];
        for (text, want) in cases {
            assert_eq!(
                ExportName::try_from(text.to_owned()).ok().map(String::from),
                want.map(str::to_owned),
                "{text:?}"
            );
        }
    }

    #[test]
    fn icons_read_as_emoji_and_symbols_as_the_emoji_of_the_same_picture() {
        let cases = [
            (r#"{"kind":"emoji","emoji":"🔥"}"#, Some("🔥")),
            (r#"{"kind":"emoji","emoji":"abc"}"#, None),
            (r#"{"kind":"picture","url":"x"}"#, None),
            (r#""🔥""#, None),
            ("not json", None),
        ];
        for (text, want) in cases {
            assert_eq!(
                TagIcon::from_column(Some(text)).map(|icon| String::from(icon.0)),
                want.map(str::to_owned),
                "{text}"
            );
        }
        assert_eq!(TagIcon::from_column(None), None);
    }

    /// The same cases as the frontend's table (`item-labels.ts`), so both read a symbol alike.
    #[test]
    fn every_symbol_the_app_drew_reads_as_its_emoji_and_an_unknown_one_as_none() {
        #[derive(serde::Deserialize)]
        struct Case {
            symbol: String,
            emoji: Option<String>,
        }
        let cases: Vec<Case> =
            serde_json::from_str(include_str!("../../src/lib/symbol-emoji-cases.json"))
                .expect("symbol-emoji-cases.json");
        for (name, _) in SYMBOL_EMOJI {
            assert!(cases.iter().any(|c| c.symbol == name), "{name} has no case");
        }
        for case in cases {
            let kept = serde_json::json!({ "kind": "symbol", "symbol": case.symbol });
            let icon = TagIcon::from_value(&kept);
            assert_eq!(
                icon.clone().map(|icon| String::from(icon.0)),
                case.emoji,
                "{}",
                case.symbol
            );
            // Written back, it is an emoji.
            if let Some(icon) = icon {
                assert_eq!(
                    icon.to_value().expect("value"),
                    serde_json::json!({ "kind": "emoji", "emoji": case.emoji })
                );
            }
        }
    }

    #[test]
    fn exported_names_are_words_unless_emoji_are_switched_on() {
        let mut conn = crate::db::open(std::path::Path::new(":memory:")).expect("open");
        let mut icon = |path: &str, icon: TagIcon| {
            crate::db::create_tag(&mut conn, path, None).expect("tag");
            let id: i64 = conn
                .query_row("SELECT id FROM tags WHERE name = ?1", params![path], |r| {
                    r.get(0)
                })
                .expect("id");
            set_tag_icon(&conn, id, Some(&icon)).expect("icon");
        };
        icon(
            "Genre/House",
            TagIcon(Emoji::try_from("🏠".to_owned()).expect("emoji")),
        );
        crate::db::create_tag(&mut conn, "Energy/Peak", None).expect("tag");
        let smart = |icons: bool| crate::smart::SmartPlaylist {
            id: 1,
            name: "House + Peak".to_owned(),
            rules: crate::smart::Rules::default(),
            naming: Naming::Generated { icons },
            name_parts: vec![
                NamePart::Tag {
                    tag: "Genre/House".to_owned(),
                    label: "House".to_owned(),
                },
                NamePart::Text {
                    text: " + ".to_owned(),
                },
                NamePart::Tag {
                    tag: "Energy/Peak".to_owned(),
                    label: "Peak".to_owned(),
                },
            ],
        };
        let own = ExportName::try_from("Peak time".to_owned()).ok();
        // Emoji on, the name's icons on, an export name: the smart and tag playlists' names.
        let cases = [
            (false, true, None, "House + Peak", "Genre › House"),
            (true, false, None, "House + Peak", "Genre › 🏠"),
            (true, true, None, "🏠 + Peak", "Genre › 🏠"),
            (true, true, own.as_ref(), "Peak time", "Peak time"),
        ];
        for (emoji, icons, export_name, smart_name, tag_name) in cases {
            crate::libsync::settings::set(
                &conn,
                &crate::libsync::settings::LibrarySetting::ExportEmoji(emoji),
            )
            .expect("setting");
            let names = ExportNames::load(&conn).expect("names");
            assert_eq!(names.smart(export_name, &smart(icons)), smart_name);
            assert_eq!(names.tag(export_name, "Genre/House"), tag_name);
        }
    }

    #[test]
    #[expect(
        clippy::too_many_lines,
        reason = "one set of tags, then a table of what each list shows"
    )]
    fn the_tags_listed_for_an_emoji_are_those_names_show_in_words() {
        let mut conn = crate::db::open(std::path::Path::new(":memory:")).expect("open");
        for tag in [
            "Genre/House",
            "Energy/Peak",
            "Vocal",
            "Mood/Dark",
            "Sets/Friday",
        ] {
            crate::db::create_tag(&mut conn, tag, None).expect("tag");
        }
        let id = |path: &str| -> i64 {
            conn.query_row("SELECT id FROM tags WHERE name = ?1", params![path], |r| {
                r.get(0)
            })
            .expect("id")
        };
        let house = TagIcon(Emoji::try_from("🏠".to_owned()).expect("emoji"));
        set_tag_icon(&conn, id("Genre/House"), Some(&house)).expect("icon");
        // Kept by an older build: a symbol it drew, and one this build never had.
        conn.execute(
            r#"UPDATE tags SET icon = '{"kind":"symbol","symbol":"mic"}' WHERE name = 'Vocal'"#,
            [],
        )
        .expect("mic");
        conn.execute(
            r#"UPDATE tags SET icon = '{"kind":"symbol","symbol":"sparkles"}' WHERE name = 'Mood/Dark'"#,
            [],
        )
        .expect("sparkles");
        let friday = ExportName::try_from("FRI".to_owned()).expect("name");
        set_export_name(&conn, "tag", id("Sets/Friday"), Some(&friday)).expect("export name");
        let smart = |tags: &[&str], icons: bool| -> i64 {
            crate::db::save_smart_playlist(
                &conn,
                &crate::smart::SmartSave {
                    id: 0,
                    name: String::new(),
                    rules: crate::smart::Rules::tagged(crate::smart::Of::All, tags),
                    naming: Naming::Generated { icons },
                },
            )
            .expect("save")
            .id
        };
        let with_icons = smart(&["Genre/House", "Energy/Peak", "Vocal"], true);
        let without_icons = smart(&["Energy/Peak"], false);
        let named = smart(&["Mood/Dark"], true);
        let dark = ExportName::try_from("Dark set".to_owned()).expect("name");
        set_export_name(&conn, "smart_playlist", named, Some(&dark)).expect("export name");

        let tag = |name: &str| Origin::Tag {
            name: name.to_owned(),
        };
        let smart = |id: i64| Origin::Smart { id };
        let cases = [
            (
                "a tag with an icon under one without",
                vec![tag("Genre/House")],
                vec![("Genre", vec![tag("Genre/House")])],
            ),
            (
                "every level of a tag in words",
                vec![tag("Energy/Peak")],
                vec![
                    ("Energy", vec![tag("Energy/Peak")]),
                    ("Energy/Peak", vec![tag("Energy/Peak")]),
                ],
            ),
            (
                "a symbol this build never had",
                vec![tag("Mood/Dark")],
                vec![
                    ("Mood", vec![tag("Mood/Dark")]),
                    ("Mood/Dark", vec![tag("Mood/Dark")]),
                ],
            ),
            (
                "a tag exported by a name of its own",
                vec![tag("Sets/Friday")],
                vec![],
            ),
            (
                "the tags of a name that shows icons",
                vec![smart(with_icons)],
                vec![("Energy/Peak", vec![smart(with_icons)])],
            ),
            (
                "a name that shows no icons",
                vec![smart(without_icons)],
                vec![],
            ),
            (
                "a smart playlist with an export name",
                vec![smart(named)],
                vec![],
            ),
            (
                "a library playlist",
                vec![Origin::Playlist { id: 1 }],
                vec![],
            ),
            (
                "each tag once, with every list that shows it",
                vec![tag("Energy/Peak"), smart(with_icons), smart(without_icons)],
                vec![
                    ("Energy", vec![tag("Energy/Peak")]),
                    ("Energy/Peak", vec![tag("Energy/Peak"), smart(with_icons)]),
                ],
            ),
        ];
        for (what, lists, want) in cases {
            let got: Vec<(String, Vec<Origin>)> = word_tags(&conn, &lists)
                .expect("word tags")
                .into_iter()
                .map(|w| {
                    assert_eq!(w.id, id(&w.path), "{what}");
                    (w.path, w.used_by)
                })
                .collect();
            let want: Vec<(String, Vec<Origin>)> = want
                .into_iter()
                .map(|(path, used_by)| (path.to_owned(), used_by))
                .collect();
            assert_eq!(got, want, "{what}");
        }
    }
}
