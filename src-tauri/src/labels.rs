//! What a tag, playlist or smart playlist carries besides its name: a tag's icon, shown in place
//! of its name around the app; whether a tag's subtags are one-of (a song takes one of them at a
//! time); and the name an item is exported as onto drives and servers.
//!
//! All are shared like the name (`icon`, `one_of` and `export_name` fields of the item's ops) and
//! kept in the item's row (columns of the same names). Older builds store the fields and ignore
//! them: they show no icon and let a song take several one-of subtags.

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::Error;
use crate::libsync::Batch;
use crate::libsync::apply::{Kind, TAGS};
use crate::libsync::ops::{F_EXPORT_NAME, F_ICON, F_ONE_OF};
use crate::libsync::state;

const SYMBOL_MAX_LEN: usize = 40;
const EMOJI_MAX_CHARS: usize = 16;
const EXPORT_NAME_MAX_CHARS: usize = 200;

/// One of the app's built-in symbols, by name (`flame`, `music`, ...). The app draws it; a name
/// it does not know (from a newer build) shows the tag's name instead.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct SymbolName(String);

impl TryFrom<String> for SymbolName {
    type Error = String;

    fn try_from(name: String) -> Result<Self, Self::Error> {
        let well_formed = !name.is_empty()
            && name.len() <= SYMBOL_MAX_LEN
            && name
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
        if well_formed {
            Ok(Self(name))
        } else {
            Err(format!("“{name}” is not an icon this app has."))
        }
    }
}

impl From<SymbolName> for String {
    fn from(name: SymbolName) -> Self {
        name.0
    }
}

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

/// What a tag shows in place of its name.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum TagIcon {
    Symbol { symbol: SymbolName },
    Emoji { emoji: Emoji },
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
    tx.execute(
        "UPDATE tags SET one_of = ?2 WHERE id = ?1",
        params![id, on],
    )?;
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

/// An item's icon and one-of switch (tags only), and export name.
type Labels = (Option<TagIcon>, bool, Option<ExportName>);

/// An item's labels as its row has them; `None` when this device has no row for it.
fn row_labels(conn: &Connection, kind: Kind, uid: &str) -> Result<Option<Labels>, Error> {
    let tag_columns = if kind.table == TAGS.table {
        "icon, one_of"
    } else {
        "NULL, 0"
    };
    Ok(conn
        .query_row(
            &format!(
                "SELECT {tag_columns}, export_name FROM {} WHERE uid = ?1",
                kind.table
            ),
            params![uid],
            |r| {
                Ok((
                    r.get::<_, Option<String>>(0)?,
                    r.get::<_, bool>(1)?,
                    r.get::<_, Option<String>>(2)?,
                ))
            },
        )
        .optional()?
        .map(|(icon, one_of, export_name)| {
            (
                TagIcon::from_column(icon.as_deref()),
                one_of,
                ExportName::from_column(export_name),
            )
        }))
}

/// Ops for the icon, one-of switch and export name a local item has, as it becomes shared. With `only_new`,
/// fields the registers already hold with the same value are left out (seeding a library).
pub fn publish(
    conn: &Connection,
    kind: Kind,
    uid: &str,
    only_new: bool,
    ops: &mut Batch,
) -> Result<(), Error> {
    let Some((icon, one_of, export_name)) = row_labels(conn, kind, uid)? else {
        return Ok(());
    };
    let mut wanted = vec![(
        F_EXPORT_NAME,
        export_name.map(|n| export_name_value(Some(&n))),
    )];
    if kind.table == TAGS.table {
        wanted.push((F_ICON, icon.as_ref().map(TagIcon::to_value).transpose()?));
        wanted.push((F_ONE_OF, one_of.then(|| one_of_value(true))));
    }
    for (field, value) in wanted {
        let Some(value) = value else { continue };
        if only_new && state::get(conn, kind.entity, uid, field)?.as_ref() == Some(&value) {
            continue;
        }
        ops.label(kind.entity, uid, field, value);
    }
    Ok(())
}

/// Brings a shared item's icon, one-of switch and export name in line with its registers. A local item, and
/// one this device has no row for, is left alone.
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
    Ok(())
}

/// The name an exported list goes by: its export name when it has one, else `own`.
pub fn exported_as(export_name: Option<&ExportName>, own: impl FnOnce() -> String) -> String {
    export_name.map_or_else(own, |n| n.as_str().to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn symbol_names_are_lower_case_words_with_dashes() {
        let cases = [
            ("flame", true),
            ("music-2", true),
            ("", false),
            ("Flame", false),
            ("flame icon", false),
            ("../etc", false),
            (&"a".repeat(SYMBOL_MAX_LEN + 1), false),
        ];
        for (name, ok) in cases {
            assert_eq!(
                SymbolName::try_from(name.to_owned()).is_ok(),
                ok,
                "{name:?}"
            );
        }
    }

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
    fn icons_read_from_json_by_kind() {
        let cases = [
            (r#"{"kind":"symbol","symbol":"flame"}"#, true),
            (r#"{"kind":"emoji","emoji":"🔥"}"#, true),
            (r#"{"kind":"emoji","emoji":"abc"}"#, false),
            (r#"{"kind":"symbol","symbol":"Bad Name"}"#, false),
            (r#"{"kind":"picture","url":"x"}"#, false),
            (r#""🔥""#, false),
            ("not json", false),
        ];
        for (text, ok) in cases {
            assert_eq!(TagIcon::from_column(Some(text)).is_some(), ok, "{text}");
        }
        assert_eq!(TagIcon::from_column(None), None);
    }
}
