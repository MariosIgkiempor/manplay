//! What a smart playlist is called: a name made from the tags its rules ask for, a name made from
//! a name template, or one given by hand.
//!
//! Making a name is one pure function ([`name_parts`]), mirrored in `src/lib/smart-name.ts`; both
//! run every case in `src/lib/smart-name-cases.json`. It gives name parts, so a tag can be drawn
//! with its icon; joined, they are the plain text name.
//!
//! The stored `name` stays plain text, because that is what older builds read and export: the
//! generated or templated name without icons, or the hand name. How the name is made (`naming`,
//! [`Naming`]) is shared like a tag's icon (`labels.rs`) and older builds ignore it. A playlist
//! from before naming, or renamed since by a build that does not know it, is named by hand unless
//! its name is the one its rules generate ([`effective`]).

use std::collections::{HashMap, HashSet};

use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};

use crate::error::Error;
use crate::smart::{Of, Reach, Row, Rules, UNKNOWN_PREFIX, within};

const TEMPLATE_ID_MAX_LEN: usize = 64;
const TEMPLATE_NAME_MAX_CHARS: usize = 80;

/// Between the groups of a name: `instrumental + House`.
const AND: &str = " + ";
/// Between the tags of an "any of" row: `House or Techno`.
const OR: &str = " or ";
/// After a tag that leaves out the tags below it.
const NO_SUBTAGS: &str = " (no subtags)";
/// The name of rules that ask for no tag.
const UNTITLED: &str = "New smart playlist";
/// A tag this device does not have, in a name.
const UNKNOWN_TAG: &str = "Unknown tag";

/// Names a name template, and stays the same when the template is renamed or edited.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Hash)]
#[serde(try_from = "String", into = "String")]
pub struct TemplateId(String);

impl TryFrom<String> for TemplateId {
    type Error = String;

    fn try_from(id: String) -> Result<Self, Self::Error> {
        let well_formed = !id.is_empty()
            && id.len() <= TEMPLATE_ID_MAX_LEN
            && id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
        if well_formed {
            Ok(Self(id))
        } else {
            Err(format!("“{id}” is not a template id."))
        }
    }
}

impl From<TemplateId> for String {
    fn from(id: TemplateId) -> Self {
        id.0
    }
}

/// A name template's own name, as the naming menu lists it: one line, never empty.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(try_from = "String", into = "String")]
pub struct TemplateName(String);

impl TryFrom<String> for TemplateName {
    type Error = String;

    fn try_from(text: String) -> Result<Self, Self::Error> {
        let name = text.trim();
        if name.is_empty() {
            return Err("Give the template a name.".to_owned());
        }
        if name.chars().count() > TEMPLATE_NAME_MAX_CHARS {
            return Err(format!(
                "A template's name can be at most {TEMPLATE_NAME_MAX_CHARS} characters."
            ));
        }
        if name.chars().any(char::is_control) {
            return Err("A template's name cannot hold line breaks or tabs.".to_owned());
        }
        Ok(Self(name.to_owned()))
    }
}

impl From<TemplateName> for String {
    fn from(name: TemplateName) -> Self {
        name.0
    }
}

/// How a smart playlist is named.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Naming {
    /// After the tags its rules ask for, in rule order (`instrumental + House`). With `icons`, a
    /// tag that has an icon shows it in the name.
    Generated { icons: bool },
    /// After a name template, filled with the tags its rules ask for.
    Template { template: TemplateId, icons: bool },
    /// The name is the user's own.
    ByHand,
}

impl Naming {
    /// The naming kept in a row or an op; `None` for none, or one this build cannot read.
    pub fn from_column(text: Option<&str>) -> Option<Self> {
        serde_json::from_str(text?).ok()
    }

    pub fn to_value(&self) -> Result<serde_json::Value, Error> {
        serde_json::to_value(self).map_err(|e| Error::Msg(e.to_string()))
    }

    pub fn to_column(&self) -> Result<String, Error> {
        serde_json::to_string(self).map_err(|e| Error::Msg(e.to_string()))
    }

    /// Whether tags that have an icon show it in the name.
    pub fn icons(&self) -> bool {
        match self {
            Self::Generated { icons } | Self::Template { icons, .. } => *icons,
            Self::ByHand => false,
        }
    }

    /// The naming as it stands: one whose template is gone is generated.
    fn resolved(self, templates: &[NameTemplate]) -> Self {
        match self {
            Self::Template { template, icons } if !templates.iter().any(|t| t.id == template) => {
                Self::Generated { icons }
            }
            other => other,
        }
    }
}

/// A piece of a name: words, or a tag of the rules with the words it stands for (its last level).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(untagged)]
pub enum NamePart {
    Tag { tag: String, label: String },
    Text { text: String },
}

/// A piece of a name template: words, or a slot filled with the rule tags that are `tag` or below
/// it. Stored and shared with `tag` as the tag's uid; filled with `tag` as its path.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(untagged)]
pub enum Piece {
    Slot { tag: String },
    Text { text: String },
}

/// A reusable way to name smart playlists, such as `[Vocals] [Energy] [Genre]`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(try_from = "TemplateFields")]
pub struct NameTemplate {
    pub id: TemplateId,
    pub name: TemplateName,
    pub pieces: Vec<Piece>,
}

/// A template as read, before it is checked to have a slot.
#[derive(Deserialize)]
struct TemplateFields {
    id: TemplateId,
    name: TemplateName,
    pieces: Vec<Piece>,
}

impl TryFrom<TemplateFields> for NameTemplate {
    type Error = String;

    fn try_from(fields: TemplateFields) -> Result<Self, Self::Error> {
        if !fields
            .pieces
            .iter()
            .any(|p| matches!(p, Piece::Slot { .. }))
        {
            return Err("A template needs at least one [tag] to fill in.".to_owned());
        }
        Ok(Self {
            id: fields.id,
            name: fields.name,
            pieces: fields.pieces,
        })
    }
}

impl NameTemplate {
    /// The same template with each slot's tag replaced by `f(tag)`.
    pub fn map_slots(&self, mut f: impl FnMut(&str) -> String) -> Self {
        Self {
            id: self.id.clone(),
            name: self.name.clone(),
            pieces: self
                .pieces
                .iter()
                .map(|p| match p {
                    Piece::Slot { tag } => Piece::Slot { tag: f(tag) },
                    text @ Piece::Text { .. } => text.clone(),
                })
                .collect(),
        }
    }
}

fn text(words: &str) -> NamePart {
    NamePart::Text {
        text: words.to_owned(),
    }
}

/// A rule tag in a name: its last level, saying so when it leaves out the tags below it.
fn rule_tag(tag: &str, tag_only: bool) -> Vec<NamePart> {
    let label = if tag.starts_with(UNKNOWN_PREFIX) {
        UNKNOWN_TAG
    } else {
        tag.rsplit('/').next().unwrap_or(tag)
    };
    let mut out = vec![NamePart::Tag {
        tag: tag.to_owned(),
        label: label.to_owned(),
    }];
    if tag_only {
        out.push(text(NO_SUBTAGS));
    }
    out
}

/// `groups` one after the other, `between` each two.
fn joined(groups: Vec<Vec<NamePart>>, between: &str) -> Vec<NamePart> {
    let mut out = Vec::new();
    for (i, group) in groups.into_iter().enumerate() {
        if i > 0 {
            out.push(text(between));
        }
        out.extend(group);
    }
    out
}

/// What the tag rows say, in their order, of the tags `keep` lets through: each tag of an "all
/// of" row, and one "a or b" for an "any of" row. Rows of tags a song must not have say nothing.
fn tag_groups(rules: &Rules, keep: impl Fn(&str) -> bool) -> Vec<Vec<NamePart>> {
    let mut groups = Vec::new();
    for row in &rules.rows {
        let Row::Tags { of, tags, tag_only } = row else {
            continue;
        };
        let picked = tags
            .iter()
            .filter(|t| keep(t))
            .map(|t| rule_tag(t, tag_only.contains(t)));
        match of {
            Of::All => groups.extend(picked),
            Of::Any => {
                let either: Vec<_> = picked.collect();
                if !either.is_empty() {
                    groups.push(joined(either, OR));
                }
            }
            Of::None => {}
        }
    }
    groups
}

/// Rule tags a name leaves out, because what stands around it says them already (the folders a
/// smart playlist is listed in, `smart_tree.rs`).
pub type SaidTags = HashSet<String>;

/// The name the rules' tag rows give: `instrumental + House or Techno`. `None` when they ask for
/// no tag that is not `said`.
fn generated(rules: &Rules, said: &SaidTags) -> Option<Vec<NamePart>> {
    let groups = tag_groups(rules, |t| !said.contains(t));
    (!groups.is_empty()).then(|| joined(groups, AND))
}

/// What fills a slot of `branch`: the rule tags that are the branch or below it and not `said`.
/// Empty when there are none.
pub fn slot_parts(rules: &Rules, branch: &str, said: &SaidTags) -> Vec<NamePart> {
    let fills = |t: &str| {
        !t.starts_with(UNKNOWN_PREFIX) && within(t, branch, Reach::WithSubtags) && !said.contains(t)
    };
    tidy(joined(tag_groups(rules, fills), AND))
}

/// Characters that only stand between the words of a template, and go with a slot that is left
/// empty: spaces, dashes, `+`, `|`, `/`, `·`, commas and the like. Brackets are words.
fn is_separator(c: char) -> bool {
    c.is_whitespace()
        || matches!(
            c,
            '-' | '–'
                | '—'
                | '+'
                | '|'
                | '/'
                | '\\'
                | '·'
                | '•'
                | ','
                | ';'
                | ':'
                | '&'
                | '_'
                | '~'
                | '›'
                | '»'
                | '.'
        )
}

/// Brackets an empty slot takes with it when they are right around it: `([Energy])`.
const WRAPS: [(char, char); 2] = [('(', ')'), ('{', '}')];

/// A template's text cut into runs of separators and runs of words, and its slots.
enum Token {
    Separator(String),
    Words(String),
    Filled(Vec<NamePart>),
    Empty,
}

/// Takes the brackets right around the empty slot at `at` away with it.
fn unwrap_empty(tokens: &mut [Token], at: usize) {
    let (before, rest) = tokens.split_at_mut(at);
    let (Some(Token::Words(open)), Some(Token::Words(close))) =
        (before.last_mut(), rest.get_mut(1))
    else {
        return;
    };
    for (left, right) in WRAPS {
        if open.ends_with(left) && close.starts_with(right) {
            open.pop();
            close.remove(0);
            return;
        }
    }
}

fn tokens_of(words: &str) -> Vec<Token> {
    let mut out: Vec<Token> = Vec::new();
    for c in words.chars() {
        let sep = is_separator(c);
        match out.last_mut() {
            Some(Token::Separator(run)) if sep => run.push(c),
            Some(Token::Words(run)) if !sep => run.push(c),
            _ => out.push(if sep {
                Token::Separator(c.to_string())
            } else {
                Token::Words(c.to_string())
            }),
        }
    }
    out
}

/// The name a template gives: each slot filled with the rule tags that are its tag or below it.
/// An empty slot drops out with the brackets right around it; of the separators it leaves side
/// by side the longest stays (the first of equals), and separators left at either end go. `None`
/// when no slot is filled.
fn templated(template: &NameTemplate, rules: &Rules, said: &SaidTags) -> Option<Vec<NamePart>> {
    let mut tokens = Vec::new();
    for piece in &template.pieces {
        match piece {
            Piece::Text { text } => tokens.extend(tokens_of(text)),
            Piece::Slot { tag } => {
                let fill = slot_parts(rules, tag, said);
                tokens.push(if fill.is_empty() {
                    Token::Empty
                } else {
                    Token::Filled(fill)
                });
            }
        }
    }
    if !tokens.iter().any(|t| matches!(t, Token::Filled(_))) {
        return None;
    }
    for at in 0..tokens.len() {
        if matches!(tokens[at], Token::Empty) {
            unwrap_empty(&mut tokens, at);
        }
    }
    let mut kept: Vec<Token> = Vec::new();
    for token in tokens {
        match (kept.last_mut(), token) {
            (_, Token::Empty) => {}
            (_, Token::Words(words)) if words.is_empty() => {}
            (Some(Token::Separator(held)), Token::Separator(next)) => {
                if next.chars().count() > held.chars().count() {
                    *held = next;
                }
            }
            (_, token) => kept.push(token),
        }
    }
    if matches!(kept.first(), Some(Token::Separator(_))) {
        kept.remove(0);
    }
    if matches!(kept.last(), Some(Token::Separator(_))) {
        kept.pop();
    }
    Some(
        kept.into_iter()
            .flat_map(|token| match token {
                Token::Separator(words) | Token::Words(words) => vec![text(&words)],
                Token::Filled(parts) => parts,
                Token::Empty => Vec::new(),
            })
            .collect(),
    )
}

/// The same parts with words side by side joined into one, and empty words left out.
fn tidy(parts: Vec<NamePart>) -> Vec<NamePart> {
    let mut out: Vec<NamePart> = Vec::new();
    for part in parts {
        match (out.last_mut(), part) {
            (_, NamePart::Text { text }) if text.is_empty() => {}
            (Some(NamePart::Text { text: held }), NamePart::Text { text }) => held.push_str(&text),
            (_, part) => out.push(part),
        }
    }
    out
}

/// The name `naming` gives a playlist of `rules` (tags by path), in parts; `None` for a name given
/// by hand. `templates` have their slots' tags by path. A template that is gone, or that fills
/// nothing, gives the generated name.
pub fn name_parts(
    rules: &Rules,
    naming: &Naming,
    templates: &[NameTemplate],
) -> Option<Vec<NamePart>> {
    if *naming == Naming::ByHand {
        return None;
    }
    Some(
        name_parts_beside(rules, naming, templates, &SaidTags::new())
            .unwrap_or_else(|| vec![text(UNTITLED)]),
    )
}

/// [`name_parts`] without the tags `said` around the name. `None` for a name given by hand, and
/// when nothing is left to say.
pub fn name_parts_beside(
    rules: &Rules,
    naming: &Naming,
    templates: &[NameTemplate],
    said: &SaidTags,
) -> Option<Vec<NamePart>> {
    match naming {
        Naming::ByHand => None,
        Naming::Generated { .. } => generated(rules, said),
        Naming::Template { template, .. } => templates
            .iter()
            .find(|t| t.id == *template)
            .and_then(|t| templated(t, rules, said))
            .or_else(|| generated(rules, said)),
    }
    .map(tidy)
}

/// The parts as plain text: each tag by its words.
pub fn text_of(parts: &[NamePart]) -> String {
    parts
        .iter()
        .map(|p| match p {
            NamePart::Tag { label, .. } => label.as_str(),
            NamePart::Text { text } => text.as_str(),
        })
        .collect()
}

/// How a playlist with no naming of its own is named: generated when its name is the one its
/// rules generate, else by hand.
pub fn infer(name: &str, rules: &Rules) -> Naming {
    let generated = Naming::Generated { icons: false };
    if name_parts(rules, &generated, &[]).is_some_and(|parts| text_of(&parts) == name) {
        generated
    } else {
        Naming::ByHand
    }
}

/// How a playlist is named, from its stored naming. With none (it is from before naming, or was
/// made by a build without it) it is inferred. `renamed_since` says a build that does not know
/// naming wrote the name after the naming: a name that is not the one the naming gives was then
/// given by hand. A template that is gone reads as generated.
pub fn effective(
    stored: Option<Naming>,
    renamed_since: bool,
    name: &str,
    rules: &Rules,
    templates: &[NameTemplate],
) -> Naming {
    let Some(naming) = stored else {
        return infer(name, rules);
    };
    let naming = naming.resolved(templates);
    let gives = name_parts(rules, &naming, templates).map(|parts| text_of(&parts));
    if renamed_since && gives.is_some_and(|text| text != name) {
        return infer(name, rules);
    }
    naming
}

// ---- the library's templates, and stored names ------------------------------------------------

/// The library's name templates with their slots' tags by path, as names are made and the editor
/// shows them. A slot whose tag this device does not have comes as `?<uid>`, which fills nothing
/// and is saved back as the same uid.
pub fn templates(conn: &Connection) -> Result<Vec<NameTemplate>, Error> {
    let paths = tag_paths(conn)?;
    Ok(crate::libsync::settings::name_templates(conn)?
        .iter()
        .map(|t| {
            t.map_slots(|uid| {
                paths
                    .get(uid)
                    .cloned()
                    .unwrap_or_else(|| format!("{UNKNOWN_PREFIX}{uid}"))
            })
        })
        .collect())
}

/// Every tag's path, by uid.
pub(crate) fn tag_paths(conn: &Connection) -> Result<HashMap<String, String>, Error> {
    Ok(conn
        .prepare("SELECT uid, name FROM tags WHERE uid IS NOT NULL")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?)
}

/// Templates as the editor sends them (slot tags by path) turned into what is stored and shared
/// (tag uids). A path that is no tag here is refused; an unknown-tag marker goes back to its uid.
pub fn templates_to_stored(
    conn: &Connection,
    templates: &[NameTemplate],
) -> Result<Vec<NameTemplate>, Error> {
    let by_path: HashMap<String, String> = tag_paths(conn)?
        .into_iter()
        .map(|(uid, path)| (path.to_lowercase(), uid))
        .collect();
    let mut failure = None;
    let stored = templates
        .iter()
        .map(|t| {
            t.map_slots(|entry| {
                if let Some(uid) = entry.strip_prefix(UNKNOWN_PREFIX) {
                    return uid.to_owned();
                }
                by_path
                    .get(&entry.to_lowercase())
                    .cloned()
                    .unwrap_or_else(|| {
                        failure.get_or_insert_with(|| {
                            Error::Msg(format!("There is no tag “{entry}” to fill in."))
                        });
                        entry.to_owned()
                    })
            })
        })
        .collect();
    failure.map_or(Ok(stored), Err)
}

/// Keeps the name templates (slots' tags by path, as the editor sends them): for everyone inside
/// a shared library. The smart playlists named after them are named again.
pub fn set_templates(conn: &Connection, templates: &[NameTemplate]) -> Result<(), Error> {
    let mut ids = std::collections::HashSet::new();
    if !templates.iter().all(|t| ids.insert(&t.id)) {
        return Err(Error::Msg("Two templates have the same id.".into()));
    }
    let tx = conn.unchecked_transaction()?;
    let stored = templates_to_stored(&tx, templates)?;
    crate::libsync::settings::set(
        &tx,
        &crate::libsync::settings::LibrarySetting::NameTemplates(stored),
    )?;
    let mut ops = crate::libsync::Batch::new(&tx)?;
    refresh_stored_names(&tx, &mut ops)?;
    ops.commit(&tx)?;
    tx.commit()?;
    Ok(())
}

/// A stored smart playlist row, as naming needs it.
struct StoredRow {
    id: i64,
    uid: String,
    scope: String,
    name: String,
    rules: String,
    naming: Option<String>,
    held: bool,
}

/// Whether a build that does not know naming wrote the shared playlist's name after its naming.
pub fn renamed_since(conn: &Connection, uid: &str) -> Result<bool, Error> {
    use crate::libsync::ops::{F_NAME, F_NAMING};
    use crate::libsync::state::get_clocked;
    let naming = get_clocked(conn, "smart_playlist", uid, F_NAMING)?;
    let name = get_clocked(conn, "smart_playlist", uid, F_NAME)?;
    Ok(matches!((naming, name), (Some((named, _)), Some((renamed, _))) if renamed > named))
}

/// Writes again the stored name of every smart playlist whose name is made, when its rules, its
/// template or the names of its tags now give another: older builds read and export the stored
/// name. A held playlist keeps its held name until the clash is settled.
pub fn refresh_stored_names(
    conn: &Connection,
    ops: &mut crate::libsync::Batch,
) -> Result<(), Error> {
    let templates = templates(conn)?;
    let rows: Vec<StoredRow> = conn
        .prepare(
            "SELECT id, uid, scope, name, rules, naming,
                 EXISTS (SELECT 1 FROM clashes c WHERE c.kind = 'smart_playlist' AND c.held = uid)
             FROM smart_playlists",
        )?
        .query_map([], |r| {
            Ok(StoredRow {
                id: r.get(0)?,
                uid: r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                scope: r.get(2)?,
                name: r.get(3)?,
                rules: r.get(4)?,
                naming: r.get(5)?,
                held: r.get(6)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    for row in rows {
        if row.held {
            continue;
        }
        let stored: Rules = serde_json::from_str(&row.rules).unwrap_or_default();
        let rules = crate::db::rules_from_stored(conn, &stored)?;
        let shared = row.scope == "shared";
        let since = shared && renamed_since(conn, &row.uid)?;
        let naming = effective(
            Naming::from_column(row.naming.as_deref()),
            since,
            &row.name,
            &rules,
            &templates,
        );
        let Some(parts) = name_parts(&rules, &naming, &templates) else {
            continue;
        };
        let name = text_of(&parts);
        if name == row.name {
            continue;
        }
        conn.execute(
            "UPDATE smart_playlists SET name = ?2 WHERE id = ?1",
            params![row.id, name],
        )?;
        if shared {
            stamp_name(ops, &row.uid, &name, &naming)?;
        }
    }
    Ok(())
}

/// The ops of a shared playlist's new name, and its naming right after: a name this build wrote
/// is never newer than the naming that made it ([`renamed_since`]).
pub fn stamp_name(
    ops: &mut crate::libsync::Batch,
    uid: &str,
    name: &str,
    naming: &Naming,
) -> Result<(), Error> {
    use crate::libsync::apply::SMARTS;
    use crate::libsync::ops::F_NAMING;
    ops.smart_playlist_name(uid, name);
    ops.label(SMARTS.entity, uid, F_NAMING, naming.to_value()?);
    Ok(())
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use super::*;
    use serde_json::json;

    const CASES: &str = include_str!("../../src/lib/smart-name-cases.json");

    #[derive(Deserialize)]
    struct Case {
        name: String,
        rules: Rules,
        naming: Naming,
        expect: Option<Vec<NamePart>>,
        text: Option<String>,
    }

    #[derive(Deserialize)]
    struct Fixture {
        templates: Vec<NameTemplate>,
        cases: Vec<Case>,
    }

    fn fixture() -> Fixture {
        serde_json::from_str(CASES).expect("smart-name-cases.json")
    }

    #[test]
    fn every_shared_case_names_its_playlist() {
        let f = fixture();
        assert!(!f.cases.is_empty());
        for case in &f.cases {
            let got = name_parts(&case.rules, &case.naming, &f.templates);
            assert_eq!(got, case.expect, "{}", case.name);
            assert_eq!(
                got.as_deref().map(text_of),
                case.text.clone(),
                "{}",
                case.name
            );
        }
    }

    #[test]
    fn naming_is_inferred_from_the_name_when_there_is_none() {
        let f = fixture();
        let rules = Rules::tagged(Of::All, &["Vocals/Instrumental", "Genre/House"]);
        let generated = Naming::Generated { icons: false };
        let club = Naming::Template {
            template: TemplateId("club".to_owned()),
            icons: true,
        };
        let cases: [(&str, Option<Naming>, bool, &str, Naming); 7] = [
            (
                "none, the generated name",
                None,
                false,
                "Instrumental + House",
                generated.clone(),
            ),
            ("none, another name", None, false, "Warm up", Naming::ByHand),
            (
                "kept as it is",
                Some(club.clone()),
                false,
                "Warm up",
                club.clone(),
            ),
            (
                "renamed since to what it gives",
                Some(club.clone()),
                true,
                "Instrumental House",
                club.clone(),
            ),
            (
                "renamed since by hand",
                Some(club.clone()),
                true,
                "Warm up",
                Naming::ByHand,
            ),
            (
                "by hand stays",
                Some(Naming::ByHand),
                true,
                "Instrumental + House",
                Naming::ByHand,
            ),
            (
                "a template that is gone",
                Some(Naming::Template {
                    template: TemplateId("gone".to_owned()),
                    icons: true,
                }),
                false,
                "x",
                Naming::Generated { icons: true },
            ),
        ];
        for (what, stored, since, name, want) in cases {
            assert_eq!(
                effective(stored, since, name, &rules, &f.templates),
                want,
                "{what}"
            );
        }
    }

    fn library(tags: &[&str]) -> Connection {
        let mut conn = crate::db::open(std::path::Path::new(":memory:")).expect("open");
        for tag in tags {
            crate::db::create_tag(&mut conn, tag, None).expect("tag");
        }
        conn
    }

    fn save(conn: &Connection, id: i64, tags: &[&str], naming: Naming, name: &str) -> i64 {
        crate::db::save_smart_playlist(
            conn,
            &crate::smart::SmartSave {
                id,
                name: name.to_owned(),
                rules: Rules::tagged(Of::All, tags),
                naming,
            },
        )
        .expect("save")
        .id
    }

    /// The name the app lists and the name stored for older builds and exports.
    fn names(conn: &Connection, id: i64) -> (String, String) {
        let listed = crate::db::smart_playlists(conn)
            .expect("list")
            .into_iter()
            .find(|p| p.id == id)
            .expect("listed")
            .name;
        let stored = conn
            .query_row(
                "SELECT name FROM smart_playlists WHERE id = ?1",
                params![id],
                |r| r.get(0),
            )
            .expect("stored");
        (listed, stored)
    }

    fn both(name: &str) -> (String, String) {
        (name.to_owned(), name.to_owned())
    }

    fn club() -> NameTemplate {
        NameTemplate {
            id: TemplateId("club".to_owned()),
            name: TemplateName("Club".to_owned()),
            pieces: vec![
                Piece::Slot {
                    tag: "Vocals".to_owned(),
                },
                Piece::Text {
                    text: " ".to_owned(),
                },
                Piece::Slot {
                    tag: "Genre".to_owned(),
                },
            ],
        }
    }

    #[test]
    fn a_made_name_follows_the_rules_the_template_and_the_tags_names() {
        let mut conn = library(&["Genre/House", "Vocals/Vocal"]);
        let generated = Naming::Generated { icons: false };
        let id = save(
            &conn,
            0,
            &["Genre/House", "Vocals/Vocal"],
            generated.clone(),
            "",
        );
        assert_eq!(names(&conn, id), both("House + Vocal"));

        save(
            &conn,
            id,
            &["Vocals/Vocal", "Genre/House"],
            generated,
            "ignored",
        );
        assert_eq!(names(&conn, id), both("Vocal + House"));

        set_templates(&conn, &[club()]).expect("templates");
        let templated = Naming::Template {
            template: TemplateId("club".to_owned()),
            icons: false,
        };
        save(&conn, id, &["Genre/House", "Vocals/Vocal"], templated, "");
        assert_eq!(names(&conn, id), both("Vocal House"));

        crate::db::migrate_tags(&mut conn, &["Genre/House".into()], Some("Genre/Deep House"))
            .expect("rename");
        assert_eq!(names(&conn, id), both("Vocal Deep House"));

        // The template is deleted: the generated name, rewritten for older builds too.
        set_templates(&conn, &[]).expect("templates");
        assert_eq!(names(&conn, id), both("Deep House + Vocal"));
    }

    #[test]
    fn a_name_by_hand_stays_through_rule_and_tag_changes() {
        let mut conn = library(&["Genre/House", "Vocals/Vocal"]);
        let id = save(&conn, 0, &["Genre/House"], Naming::ByHand, "Warm up");
        assert_eq!(names(&conn, id), both("Warm up"));
        save(
            &conn,
            id,
            &["Vocals/Vocal", "Genre/House"],
            Naming::ByHand,
            "Warm up",
        );
        crate::db::migrate_tags(&mut conn, &["Genre/House".into()], Some("Genre/Deep"))
            .expect("rename");
        assert_eq!(names(&conn, id), both("Warm up"));
        // Back to generated.
        save(
            &conn,
            id,
            &["Vocals/Vocal", "Genre/Deep"],
            Naming::Generated { icons: true },
            "",
        );
        assert_eq!(names(&conn, id), both("Vocal + Deep"));
    }

    #[test]
    fn templates_name_slots_by_tags_this_library_has() {
        let conn = library(&["Genre/House", "Vocals/Vocal"]);
        set_templates(&conn, &[club()]).expect("templates");
        let stored = crate::libsync::settings::name_templates(&conn).expect("stored");
        let slots: Vec<&Piece> = stored[0]
            .pieces
            .iter()
            .filter(|p| matches!(p, Piece::Slot { .. }))
            .collect();
        // Kept by uid, read back by path.
        assert!(
            slots
                .iter()
                .all(|p| !matches!(p, Piece::Slot { tag } if tag.contains("Genre"))),
            "{slots:?}"
        );
        assert_eq!(templates(&conn).expect("read"), vec![club()]);

        let mut missing = club();
        missing.pieces.push(Piece::Slot {
            tag: "Mood".to_owned(),
        });
        assert!(set_templates(&conn, &[missing]).is_err());
        assert!(set_templates(&conn, &[club(), club()]).is_err());
        assert_eq!(templates(&conn).expect("unchanged"), vec![club()]);
    }

    #[test]
    fn templates_and_namings_read_only_well_formed_json() {
        let cases = [
            (
                json!({"id": "a", "name": "A", "pieces": [{"tag": "x"}]}),
                true,
            ),
            (
                json!({"id": "a", "name": " ", "pieces": [{"tag": "x"}]}),
                false,
            ),
            (
                json!({"id": "a", "name": "A", "pieces": [{"text": "x"}]}),
                false,
            ),
            (
                json!({"id": "a b", "name": "A", "pieces": [{"tag": "x"}]}),
                false,
            ),
            (
                json!({"id": "", "name": "A", "pieces": [{"tag": "x"}]}),
                false,
            ),
            (
                json!({"id": "a", "name": "Two\nlines", "pieces": [{"tag": "x"}]}),
                false,
            ),
        ];
        for (value, ok) in cases {
            assert_eq!(
                serde_json::from_value::<NameTemplate>(value.clone()).is_ok(),
                ok,
                "{value}"
            );
        }
        for (text, want) in [
            (
                r#"{"kind":"generated","icons":true}"#,
                Some(Naming::Generated { icons: true }),
            ),
            (r#"{"kind":"byHand"}"#, Some(Naming::ByHand)),
            (r#"{"kind":"template","icons":false}"#, None),
            (r#"{"kind":"someday"}"#, None),
            ("not json", None),
        ] {
            assert_eq!(Naming::from_column(Some(text)), want, "{text}");
        }
    }
}
