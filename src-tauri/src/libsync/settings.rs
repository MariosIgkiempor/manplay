//! Settings that belong to the library rather than to the device: the key notation written into
//! file tags, whether re-analysis replaces hand edits, the scope new tags and playlists start
//! with, the files ignored on the Remote Library, the templates smart playlists can be named
//! after, and whether exported names put tags' emoji in place of their words. (The library's
//! name is one more; it lives in `library.json`, see `membership::rename`.)
//!
//! Inside a shared library each one is a register of the `library_setting` entity in the op log,
//! so every member reads the same value and the newest edit wins. Outside one, each device keeps
//! its own values in `settings` and `sync_ignored`. Every reader goes through this module, which
//! answers with the library's value inside a library and the device's own outside one.
//!
//! Joining leaves the device's own values where they are: the library's are read instead while
//! the device is in it, and the device's own still answer for any setting the library has no
//! value for. Leaving copies the library's last values over the device's own ([`keep_as_own`]).

use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::membership::{self, Home};
use super::ops::F_PRESENT;
use super::state;
use super::write::{self, Field};
use crate::db;
use crate::error::Error;
use crate::smart_name::NameTemplate;
use crate::sync_ignore::{IgnoreList, IgnoreRule, IgnoreScope, Ignores, RemotePath};

/// The entity of a library setting in the op log. Its id is the setting's name.
pub const E_LIBRARY_SETTING: &str = "library_setting";
/// The field of a setting with one value.
pub const F_VALUE: &str = "value";
/// The id prefix of an ignored path: `ignored/<scope>/<segment>/<segment>…`. Each path is its own
/// register (`present`), so two devices each ignoring a path both keep theirs.
const IGNORED_PREFIX: &str = "ignored/";

/// Where this device keeps its own analysis settings, as JSON ([`AnalysisSettings`]).
const SETTING_ANALYSIS: &str = "analysis";
/// Where this device keeps its own default scope (`shared` or `local`).
const SETTING_DEFAULT_SCOPE: &str = "default_scope";
/// Where this device keeps its own name templates, as JSON (tags by uid).
const SETTING_NAME_TEMPLATES: &str = "name_templates";
/// Where this device keeps its own choice of emoji in exported names (`1` or `0`).
const SETTING_EXPORT_EMOJI: &str = "export_emoji";

/// Key notation in file tags: `musical` (`Am`) or `camelot` (`8A`).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum KeyFormat {
    #[default]
    Musical,
    Camelot,
}

impl KeyFormat {
    fn words(self) -> &'static str {
        match self {
            Self::Musical => "Musical",
            Self::Camelot => "Camelot",
        }
    }
}

/// Whether a new tag, playlist or smart playlist starts shared with the library or only on this
/// device.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ItemScope {
    #[default]
    Shared,
    Local,
}

impl ItemScope {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Shared => "shared",
            Self::Local => "local",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "shared" => Some(Self::Shared),
            "local" => Some(Self::Local),
            _ => None,
        }
    }

    fn words(self) -> &'static str {
        match self {
            Self::Shared => "Shared",
            Self::Local => "Only on this device",
        }
    }
}

/// How analysis results are written: the two analysis settings, as the Analysis page edits them.
/// Detected BPM and key always go into the files' tags too, so other apps and players see them.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct AnalysisSettings {
    /// Key notation in the tags.
    pub key_format: KeyFormat,
    /// Re-analysing replaces BPM, key and beat grids set by hand. Off: they are kept.
    pub replace_edits: bool,
}

/// A library setting with one value.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scalar {
    KeyFormat,
    ReplaceEdits,
    DefaultScope,
    NameTemplates,
    ExportEmoji,
}

impl Scalar {
    pub const ALL: [Self; 5] = [
        Self::KeyFormat,
        Self::ReplaceEdits,
        Self::DefaultScope,
        Self::NameTemplates,
        Self::ExportEmoji,
    ];

    /// Its id in the op log.
    fn id(self) -> &'static str {
        match self {
            Self::KeyFormat => "key_format",
            Self::ReplaceEdits => "replace_edits",
            Self::DefaultScope => "default_scope",
            Self::NameTemplates => "name_templates",
            Self::ExportEmoji => "export_emoji",
        }
    }

    fn of_id(id: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|s| s.id() == id)
    }

    /// What people call it.
    fn label(self) -> &'static str {
        match self {
            Self::KeyFormat => "Key notation",
            Self::ReplaceEdits => "Re-analysis replaces hand edits",
            Self::DefaultScope => "New tags and playlists",
            Self::NameTemplates => "Name templates",
            Self::ExportEmoji => "Emoji icons in exported names",
        }
    }
}

/// One library setting with its value: what one `library_setting` op says.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LibrarySetting {
    KeyFormat(KeyFormat),
    ReplaceEdits(bool),
    DefaultScope(ItemScope),
    /// The templates smart playlists can be named after, their slots' tags by uid.
    NameTemplates(Vec<NameTemplate>),
    /// Exported names put a tag's emoji in place of its words.
    ExportEmoji(bool),
    /// A path on the Remote Library left out of its review (`true`), or no longer (`false`).
    Ignored(IgnoreRule, bool),
}

/// Why a register's value was not taken.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Unparsed {
    pub id: String,
    pub field: String,
    pub value: Value,
}

impl std::fmt::Display for Unparsed {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "library setting {}.{} has a value this version cannot use: {}",
            self.id, self.field, self.value
        )
    }
}

fn ignored_id(rule: &IgnoreRule) -> String {
    format!(
        "{IGNORED_PREFIX}{}/{}",
        rule.scope.as_str(),
        rule.rel.segments().join("/")
    )
}

fn rule_of_id(id: &str) -> Option<IgnoreRule> {
    let (scope, path) = id.strip_prefix(IGNORED_PREFIX)?.split_once('/')?;
    let rel = RemotePath::try_from(path.split('/').map(str::to_owned).collect::<Vec<_>>()).ok()?;
    Some(IgnoreRule {
        rel,
        scope: IgnoreScope::parse(scope)?,
    })
}

impl LibrarySetting {
    /// The register it is: `(id, field)`.
    fn register(&self) -> (String, &'static str) {
        match self {
            Self::KeyFormat(_) => (Scalar::KeyFormat.id().to_owned(), F_VALUE),
            Self::ReplaceEdits(_) => (Scalar::ReplaceEdits.id().to_owned(), F_VALUE),
            Self::DefaultScope(_) => (Scalar::DefaultScope.id().to_owned(), F_VALUE),
            Self::NameTemplates(_) => (Scalar::NameTemplates.id().to_owned(), F_VALUE),
            Self::ExportEmoji(_) => (Scalar::ExportEmoji.id().to_owned(), F_VALUE),
            Self::Ignored(rule, _) => (ignored_id(rule), F_PRESENT),
        }
    }

    fn json(&self) -> Value {
        match self {
            Self::KeyFormat(f) => json!(f),
            Self::ReplaceEdits(on) | Self::ExportEmoji(on) | Self::Ignored(_, on) => json!(on),
            Self::DefaultScope(s) => json!(s.as_str()),
            Self::NameTemplates(list) => json!(list),
        }
    }

    /// The op field that says it.
    pub fn field(&self) -> Field {
        let (id, f) = self.register();
        Field {
            e: E_LIBRARY_SETTING.to_owned(),
            id,
            f: f.to_owned(),
            val: self.json(),
        }
    }

    /// Reads one register. `null` is "no value" (what undoing a first value writes): `Ok(None)`.
    pub fn parse(id: &str, field: &str, value: &Value) -> Result<Option<Self>, Unparsed> {
        let unparsed = || Unparsed {
            id: id.to_owned(),
            field: field.to_owned(),
            value: value.clone(),
        };
        if value.is_null() {
            return Ok(None);
        }
        let parsed = match (Scalar::of_id(id), field) {
            (Some(Scalar::KeyFormat), F_VALUE) => serde_json::from_value(value.clone())
                .ok()
                .map(Self::KeyFormat),
            (Some(Scalar::ReplaceEdits), F_VALUE) => value.as_bool().map(Self::ReplaceEdits),
            (Some(Scalar::DefaultScope), F_VALUE) => value
                .as_str()
                .and_then(ItemScope::parse)
                .map(Self::DefaultScope),
            (Some(Scalar::NameTemplates), F_VALUE) => serde_json::from_value(value.clone())
                .ok()
                .map(Self::NameTemplates),
            (Some(Scalar::ExportEmoji), F_VALUE) => value.as_bool().map(Self::ExportEmoji),
            (None, F_PRESENT) => rule_of_id(id)
                .zip(value.as_bool())
                .map(|(rule, on)| Self::Ignored(rule, on)),
            _ => None,
        };
        parsed.map(Some).ok_or_else(unparsed)
    }

    /// Its value in words, for the history.
    fn value_words(&self) -> String {
        match self {
            Self::KeyFormat(f) => f.words().to_owned(),
            Self::ReplaceEdits(on) | Self::ExportEmoji(on) => {
                if *on { "On" } else { "Off" }.to_owned()
            }
            Self::DefaultScope(s) => s.words().to_owned(),
            Self::NameTemplates(list) => match list.as_slice() {
                [] => "None".to_owned(),
                [one] => String::from(one.name.clone()),
                many => format!("{} templates", many.len()),
            },
            Self::Ignored(..) => String::new(),
        }
    }
}

/// A change to a library setting in words, as the history shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingWords {
    /// What changed: "Key notation", or what was done to an ignored path.
    pub label: String,
    pub from: Option<String>,
    pub to: Option<String>,
    /// `add`, `remove` or `change`, as the history's other lines.
    pub tone: &'static str,
}

/// A change from `prev` to `value` of the register `(id, field)` in words; `None` when the value
/// cannot be read.
pub fn words(id: &str, field: &str, value: &Value, prev: Option<&Value>) -> Option<SettingWords> {
    let now = LibrarySetting::parse(id, field, value).ok()?;
    let before = prev.and_then(|p| LibrarySetting::parse(id, field, p).ok().flatten());
    if let Some(LibrarySetting::Ignored(rule, on)) = &now {
        let mut path = rule.rel.segments().join("/");
        if rule.scope == IgnoreScope::Folder {
            path.push('/');
        }
        return Some(SettingWords {
            label: if *on {
                format!("Ignored “{path}” on the Remote Library")
            } else {
                format!("Stopped ignoring “{path}” on the Remote Library")
            },
            from: None,
            to: None,
            tone: if *on { "add" } else { "remove" },
        });
    }
    let scalar = Scalar::of_id(id)?;
    Some(SettingWords {
        label: scalar.label().to_owned(),
        from: before.map(|b| b.value_words()),
        to: Some(now.map_or_else(|| "This device's own".to_owned(), |n| n.value_words())),
        tone: "change",
    })
}

/// A setting's name in words, for the History page.
pub fn label_of(id: &str) -> Option<&'static str> {
    Scalar::of_id(id).map(Scalar::label)
}

/// Whether the register `id` is an ignored path.
pub fn is_ignored_path(id: &str) -> bool {
    id.starts_with(IGNORED_PREFIX)
}

// ---- reading ------------------------------------------------------------------------------------

/// The library's value of `scalar`, if this device is in a library and the library has one this
/// build can read. One it cannot read is logged and left out.
fn library_value(conn: &Connection, scalar: Scalar) -> Result<Option<LibrarySetting>, Error> {
    if !write::active(conn)? {
        return Ok(None);
    }
    let Some(raw) = state::get(conn, E_LIBRARY_SETTING, scalar.id(), F_VALUE)? else {
        return Ok(None);
    };
    match LibrarySetting::parse(scalar.id(), F_VALUE, &raw) {
        Ok(value) => Ok(value),
        Err(e) => {
            log::warn!("{e}; this device's own value is used");
            Ok(None)
        }
    }
}

fn own_analysis(conn: &Connection) -> Result<AnalysisSettings, Error> {
    Ok(db::get_setting(conn, SETTING_ANALYSIS)?
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default())
}

fn own_value(conn: &Connection, scalar: Scalar) -> Result<LibrarySetting, Error> {
    Ok(match scalar {
        Scalar::KeyFormat => LibrarySetting::KeyFormat(own_analysis(conn)?.key_format),
        Scalar::ReplaceEdits => LibrarySetting::ReplaceEdits(own_analysis(conn)?.replace_edits),
        Scalar::DefaultScope => LibrarySetting::DefaultScope(
            db::get_setting(conn, SETTING_DEFAULT_SCOPE)?
                .as_deref()
                .and_then(ItemScope::parse)
                .unwrap_or_default(),
        ),
        Scalar::NameTemplates => LibrarySetting::NameTemplates(
            db::get_setting(conn, SETTING_NAME_TEMPLATES)?
                .and_then(|raw| serde_json::from_str(&raw).ok())
                .unwrap_or_default(),
        ),
        Scalar::ExportEmoji => LibrarySetting::ExportEmoji(
            db::get_setting(conn, SETTING_EXPORT_EMOJI)?.as_deref() == Some("1"),
        ),
    })
}

/// The value of `scalar` in force: the library's inside a library, this device's own outside one
/// (or when the library has none).
pub fn current(conn: &Connection, scalar: Scalar) -> Result<LibrarySetting, Error> {
    match library_value(conn, scalar)? {
        Some(value) => Ok(value),
        None => own_value(conn, scalar),
    }
}

pub fn key_format(conn: &Connection) -> Result<KeyFormat, Error> {
    match current(conn, Scalar::KeyFormat)? {
        LibrarySetting::KeyFormat(f) => Ok(f),
        _ => Ok(KeyFormat::default()),
    }
}

pub fn replace_edits(conn: &Connection) -> Result<bool, Error> {
    match current(conn, Scalar::ReplaceEdits)? {
        LibrarySetting::ReplaceEdits(on) => Ok(on),
        _ => Ok(false),
    }
}

pub fn default_scope(conn: &Connection) -> Result<ItemScope, Error> {
    match current(conn, Scalar::DefaultScope)? {
        LibrarySetting::DefaultScope(s) => Ok(s),
        _ => Ok(ItemScope::default()),
    }
}

/// The templates smart playlists can be named after, their slots' tags by uid.
pub fn name_templates(conn: &Connection) -> Result<Vec<NameTemplate>, Error> {
    match current(conn, Scalar::NameTemplates)? {
        LibrarySetting::NameTemplates(list) => Ok(list),
        _ => Ok(Vec::new()),
    }
}

/// Whether exported names put a tag's emoji in place of its words.
pub fn export_emoji(conn: &Connection) -> Result<bool, Error> {
    match current(conn, Scalar::ExportEmoji)? {
        LibrarySetting::ExportEmoji(on) => Ok(on),
        _ => Ok(false),
    }
}

pub fn analysis(conn: &Connection) -> Result<AnalysisSettings, Error> {
    Ok(AnalysisSettings {
        key_format: key_format(conn)?,
        replace_edits: replace_edits(conn)?,
    })
}

/// The Remote Library's destination, while this device is in the library kept there.
fn remote_library(conn: &Connection) -> Result<Option<i64>, Error> {
    Ok(match membership::home(conn)? {
        Some(Home::Target(id)) => Some(id),
        _ => None,
    })
}

/// The paths ignored on the Remote Library, as the library has them.
fn library_ignored(conn: &Connection) -> Result<Vec<IgnoreRule>, Error> {
    let rows: Vec<(String, String)> = conn
        .prepare(
            "SELECT id, val FROM op_state WHERE e = ?1 AND f = ?2 AND id >= ?3 AND id < ?4
             ORDER BY clock",
        )?
        .query_map(
            params![
                E_LIBRARY_SETTING,
                F_PRESENT,
                IGNORED_PREFIX,
                format!("{}0", IGNORED_PREFIX.trim_end_matches('/'))
            ],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?
        .collect::<Result<_, _>>()?;
    let mut rules = Vec::new();
    for (id, raw) in rows {
        let value: Value = serde_json::from_str(&raw).unwrap_or(Value::Null);
        match LibrarySetting::parse(&id, F_PRESENT, &value) {
            Ok(Some(LibrarySetting::Ignored(rule, true))) => rules.push(rule),
            Ok(_) => {}
            Err(e) => log::warn!("{e}; left out"),
        }
    }
    Ok(rules)
}

/// Every destination's ignored paths: the Remote Library's as the library has them, a Backup's
/// as this device keeps them.
pub fn ignores(conn: &Connection) -> Result<Ignores, Error> {
    let mut all = db::sync_ignores(conn)?;
    if let Some(id) = remote_library(conn)? {
        all.insert(id, IgnoreList::new(library_ignored(conn)?));
    }
    Ok(all)
}

// ---- writing ------------------------------------------------------------------------------------

fn set_own(conn: &Connection, setting: &LibrarySetting) -> Result<(), Error> {
    match setting {
        LibrarySetting::KeyFormat(_) | LibrarySetting::ReplaceEdits(_) => {
            let mut own = own_analysis(conn)?;
            match setting {
                LibrarySetting::KeyFormat(f) => own.key_format = *f,
                LibrarySetting::ReplaceEdits(on) => own.replace_edits = *on,
                _ => {}
            }
            let raw = serde_json::to_string(&own).map_err(|e| Error::Msg(e.to_string()))?;
            db::set_setting(conn, SETTING_ANALYSIS, Some(&raw))
        }
        LibrarySetting::DefaultScope(s) => {
            db::set_setting(conn, SETTING_DEFAULT_SCOPE, Some(s.as_str()))
        }
        LibrarySetting::NameTemplates(list) => {
            let raw = serde_json::to_string(list).map_err(|e| Error::Msg(e.to_string()))?;
            db::set_setting(conn, SETTING_NAME_TEMPLATES, Some(&raw))
        }
        LibrarySetting::ExportEmoji(on) => db::set_setting(
            conn,
            SETTING_EXPORT_EMOJI,
            Some(if *on { "1" } else { "0" }),
        ),
        // Ignored paths are per destination: see `ignore`.
        LibrarySetting::Ignored(..) => Ok(()),
    }
}

/// Changes a setting: for everyone inside a library (an op, so other members follow at their next
/// sync), for this device outside one. Setting a value already in force writes nothing.
pub fn set(conn: &Connection, setting: &LibrarySetting) -> Result<(), Error> {
    let scalar = match setting {
        LibrarySetting::KeyFormat(_) => Scalar::KeyFormat,
        LibrarySetting::ReplaceEdits(_) => Scalar::ReplaceEdits,
        LibrarySetting::DefaultScope(_) => Scalar::DefaultScope,
        LibrarySetting::NameTemplates(_) => Scalar::NameTemplates,
        LibrarySetting::ExportEmoji(_) => Scalar::ExportEmoji,
        LibrarySetting::Ignored(..) => {
            return Err(Error::Msg("Ignored paths are set per folder.".into()));
        }
    };
    if current(conn, scalar)? == *setting {
        return Ok(());
    }
    if write::active(conn)? {
        write::stamp(conn, &[setting.field()])?;
        Ok(())
    } else {
        set_own(conn, setting)
    }
}

/// Changes both analysis settings; only what differs is written.
pub fn set_analysis(conn: &mut Connection, settings: AnalysisSettings) -> Result<(), Error> {
    let tx = conn.transaction()?;
    set(&tx, &LibrarySetting::KeyFormat(settings.key_format))?;
    set(&tx, &LibrarySetting::ReplaceEdits(settings.replace_edits))?;
    tx.commit()?;
    Ok(())
}

/// Ignores `rules` on a destination (`on`), or stops ignoring them. On the Remote Library this is
/// for everyone; on a Backup it stays on this device.
pub fn ignore(
    conn: &mut Connection,
    target_id: i64,
    rules: &[IgnoreRule],
    on: bool,
    now: i64,
) -> Result<(), Error> {
    if remote_library(conn)? != Some(target_id) {
        return if on {
            db::add_sync_ignores(conn, target_id, rules, now)
        } else {
            db::remove_sync_ignores(conn, target_id, rules)
        };
    }
    let tx = conn.transaction()?;
    let fields: Vec<Field> = rules
        .iter()
        .map(|rule| LibrarySetting::Ignored(rule.clone(), on).field())
        .filter(|field| {
            // An ignored path already in that state is not written again.
            let held = state::get(&tx, &field.e, &field.id, &field.f)
                .ok()
                .flatten();
            held.as_ref() != Some(&field.val)
        })
        .collect();
    write::stamp(&tx, &fields)?;
    tx.commit()?;
    Ok(())
}

// ---- joining and leaving ------------------------------------------------------------------------

fn has_register(conn: &Connection, id: &str, field: &str) -> Result<bool, Error> {
    Ok(state::get(conn, E_LIBRARY_SETTING, id, field)?.is_some())
}

/// The device's own values, written as the library's with early clocks (`write::stamp_early`), for
/// a library that has none yet: one this device just raised to the format that shares settings,
/// or started. An edit made anywhere wins over a seed, and two devices seeding at once agree on
/// one of the seeds. A library whose single-value settings are all there was seeded already, so
/// this writes nothing; that makes it safe to repeat after a crash. Returns how many were written.
pub fn seed(conn: &Connection) -> Result<usize, Error> {
    let mut fields = Vec::new();
    for scalar in Scalar::ALL {
        if !has_register(conn, scalar.id(), F_VALUE)? {
            fields.push(own_value(conn, scalar)?.field());
        }
    }
    if fields.is_empty() {
        return Ok(0);
    }
    if let Some(target_id) = remote_library(conn)?
        && let Some(own) = db::sync_ignores(conn)?.get(&target_id)
    {
        for rule in own.rules() {
            let field = LibrarySetting::Ignored(rule.clone(), true).field();
            if !has_register(conn, &field.id, &field.f)? {
                fields.push(field);
            }
        }
    }
    write::stamp_early(conn, &fields)?;
    Ok(fields.len())
}

/// Before leaving a library: its last values become this device's own, so nothing changes for
/// this device when it is out. `remote_library` is the destination the library was kept on (it
/// stays as a Backup, with the library's ignored paths as its own). Run it before the registers
/// are dropped, in the leaving's transaction.
pub fn keep_as_own(conn: &Connection, remote_library: Option<i64>) -> Result<(), Error> {
    for scalar in Scalar::ALL {
        if let Some(value) = library_value(conn, scalar)? {
            set_own(conn, &value)?;
        }
    }
    let Some(target_id) = remote_library else {
        return Ok(());
    };
    let rules = library_ignored(conn)?;
    conn.execute(
        "DELETE FROM sync_ignored WHERE target_id = ?1",
        params![target_id],
    )?;
    let now = crate::unix_now();
    for rule in rules {
        let rel =
            serde_json::to_string(rule.rel.segments()).map_err(|e| Error::Msg(e.to_string()))?;
        conn.execute(
            "INSERT OR IGNORE INTO sync_ignored (target_id, rel, scope, added_at)
             VALUES (?1, ?2, ?3, ?4)",
            params![target_id, rel, rule.scope.as_str(), now],
        )?;
    }
    Ok(())
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    fn rule(path: &str, scope: IgnoreScope) -> IgnoreRule {
        IgnoreRule {
            rel: RemotePath::try_from(path.split('/').map(str::to_owned).collect::<Vec<_>>())
                .expect("path"),
            scope,
        }
    }

    #[test]
    fn every_setting_reads_back_what_it_writes() {
        for setting in [
            LibrarySetting::KeyFormat(KeyFormat::Camelot),
            LibrarySetting::KeyFormat(KeyFormat::Musical),
            LibrarySetting::ReplaceEdits(true),
            LibrarySetting::ReplaceEdits(false),
            LibrarySetting::DefaultScope(ItemScope::Local),
            LibrarySetting::DefaultScope(ItemScope::Shared),
            LibrarySetting::Ignored(rule("Them/Live", IgnoreScope::Folder), true),
            LibrarySetting::Ignored(rule("Ärtist/a b#1.mp3", IgnoreScope::File), false),
        ] {
            let field = setting.field();
            assert_eq!(field.e, E_LIBRARY_SETTING);
            assert_eq!(
                LibrarySetting::parse(&field.id, &field.f, &field.val),
                Ok(Some(setting.clone())),
                "{setting:?}"
            );
        }
    }

    #[test]
    fn a_value_this_build_cannot_use_is_refused() {
        for (id, field, value) in [
            ("key_format", F_VALUE, json!("openKey")),
            ("key_format", F_VALUE, json!(3)),
            ("replace_edits", F_VALUE, json!("yes")),
            ("default_scope", F_VALUE, json!("everyone")),
            ("key_format", F_PRESENT, json!(true)),
            ("theme", F_VALUE, json!("dark")),
            ("ignored/file/../secret", F_PRESENT, json!(true)),
            ("ignored/album/Them", F_PRESENT, json!(true)),
            ("ignored/file/Them", F_PRESENT, json!("yes")),
            ("ignored/file/Them", F_VALUE, json!(true)),
        ] {
            assert!(
                LibrarySetting::parse(id, field, &value).is_err(),
                "{id}.{field} = {value}"
            );
        }
    }

    #[test]
    fn null_is_no_value() {
        assert_eq!(
            LibrarySetting::parse("key_format", F_VALUE, &Value::Null),
            Ok(None)
        );
    }

    #[test]
    fn changes_read_as_words() {
        assert_eq!(
            words(
                "key_format",
                F_VALUE,
                &json!("camelot"),
                Some(&json!("musical"))
            ),
            Some(SettingWords {
                label: "Key notation".into(),
                from: Some("Musical".into()),
                to: Some("Camelot".into()),
                tone: "change",
            })
        );
        assert_eq!(
            words("ignored/folder/Them/Live", F_PRESENT, &json!(true), None).map(|w| w.label),
            Some("Ignored “Them/Live/” on the Remote Library".into())
        );
        assert_eq!(words("key_format", F_VALUE, &json!("openKey"), None), None);
    }
}
