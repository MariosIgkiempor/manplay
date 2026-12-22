//! Smart playlists in folders: ones made by hand, and "Group by" folders whose insides are worked
//! out from the tags the playlists ask for.
//!
//! [`resolve`] is the only place that decides where a playlist is. The sidebar, Perform and every
//! export read its result, so a playlist is in the same place everywhere. What is stored (the
//! folders, and each playlist's folder and place) and the edits are in `store.rs`; the groups
//! inside a "Group by" folder are never stored. See `docs/plans/smart-playlist-folders.md`.
//!
//! Every case in `src/lib/smart-tree-cases.json` runs here and against the page's schemas and the
//! harness's fake backend.

pub mod store;

use std::collections::{BTreeMap, HashMap};

use serde::{Deserialize, Serialize};

use crate::smart::{SmartPlaylist, UNKNOWN_PREFIX};
use crate::smart_name::{
    NamePart, NameTemplate, Naming, SaidTags, name_parts_beside, slot_parts, text_of,
};

const FOLDER_NAME_MAX_CHARS: usize = 80;

/// Names a stored folder on every device: its uid in the shared library's log.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[serde(transparent)]
pub struct FolderId(pub String);

/// Names a smart playlist on this device: its row.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[serde(transparent)]
pub struct ListId(pub i64);

/// A tag by its full name, `Genre/House`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Hash)]
#[serde(transparent)]
pub struct TagPath(pub String);

/// Names a group inside a "Group by" folder for as long as its tags keep their names.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(transparent)]
pub struct GroupKey(pub String);

/// A place among neighbours: a fractional index (`libsync/frac.rs`).
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Pos(pub String);

/// A folder's name as someone types it: one line, never empty.
#[derive(Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(try_from = "String")]
pub struct FolderName(String);

impl FolderName {
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl TryFrom<String> for FolderName {
    type Error = String;

    fn try_from(text: String) -> Result<Self, Self::Error> {
        let name = text.trim();
        if name.is_empty() {
            return Err("Give the folder a name.".to_owned());
        }
        if name.chars().count() > FOLDER_NAME_MAX_CHARS {
            return Err(format!(
                "A folder's name can be at most {FOLDER_NAME_MAX_CHARS} characters."
            ));
        }
        if name.chars().any(char::is_control) {
            return Err("A folder's name cannot hold line breaks or tabs.".to_owned());
        }
        Ok(Self(name.to_owned()))
    }
}

/// How a folder is filled.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum FolderKind {
    /// By hand: it holds what is put in it.
    Hand,
    /// "Group by": it holds the playlists that ask for a tag at or below the first of these
    /// branches, in one level of groups per branch.
    Grouped { by: Vec<TagPath> },
}

/// A stored folder.
#[derive(Clone, Debug)]
pub struct Folder {
    pub id: FolderId,
    pub name: String,
    pub parent: Option<FolderId>,
    pub pos: Option<Pos>,
    pub kind: FolderKind,
}

/// A smart playlist with where it was put.
#[derive(Clone, Debug)]
pub struct List {
    pub id: ListId,
    pub uid: String,
    pub folder: Option<FolderId>,
    pub pos: Option<Pos>,
    pub playlist: SmartPlaylist,
}

/// What the tree holds, as the app and the exports read it.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum SmartNode {
    Folder {
        id: FolderId,
        name: String,
        kind: FolderKind,
        children: Vec<SmartNode>,
    },
    /// Playlists inside a "Group by" folder that ask for the same tags of one branch. Named as a
    /// name template's slot is filled: `House`, or `House or Techno`.
    Group {
        key: GroupKey,
        name: String,
        name_parts: Vec<NamePart>,
        children: Vec<SmartNode>,
    },
    List {
        id: ListId,
        /// Its name without what the groups above it say, or its whole name when that leaves
        /// nothing and when the name was given by hand.
        label: String,
        label_parts: Vec<NamePart>,
    },
}

/// Sorts neighbours: by place, the ones never placed after them by name, and ties by uid so every
/// device has the same order.
#[derive(PartialEq, Eq, PartialOrd, Ord)]
struct Order(bool, Option<Pos>, String, String);

impl Order {
    fn new(pos: Option<&Pos>, name: &str, uid: &str) -> Self {
        let unplaced = pos.is_none();
        let name = if unplaced {
            name.to_lowercase()
        } else {
            String::new()
        };
        Self(unplaced, pos.cloned(), name, uid.to_owned())
    }
}

/// The hand-made folder `id` names; `None` for no folder, one that is gone, and a "Group by"
/// folder, which holds only what it claims.
fn hand_made<'a>(folders: &'a [Folder], id: Option<&FolderId>) -> Option<&'a FolderId> {
    let id = id?;
    folders
        .iter()
        .find(|f| f.id == *id && f.kind == FolderKind::Hand)
        .map(|f| &f.id)
}

type Parents<'a> = HashMap<&'a FolderId, Option<&'a FolderId>>;

/// The folder each folder is in. Two devices can move two folders into each other at the same
/// time: the one with the lowest uid of such a loop is then at the top, on every device.
fn parents(folders: &[Folder]) -> Parents<'_> {
    let mut parents: Parents<'_> = folders
        .iter()
        .map(|f| (&f.id, hand_made(folders, f.parent.as_ref())))
        .collect();
    let lowest_of_a_loop: Vec<&FolderId> = folders
        .iter()
        .map(|f| &f.id)
        .filter(|id| {
            let above = above(&parents, id);
            above.contains(id) && above.iter().all(|other| *id <= other)
        })
        .collect();
    for id in lowest_of_a_loop {
        parents.insert(id, None);
    }
    parents
}

/// The folders `id` is in, innermost first; in a loop each once, `id` itself last.
fn above<'a>(parents: &Parents<'a>, id: &FolderId) -> Vec<&'a FolderId> {
    let mut out: Vec<&FolderId> = Vec::new();
    let mut at = parents.get(id).copied().flatten();
    while let Some(next) = at.filter(|next| !out.contains(next)) {
        out.push(next);
        at = parents.get(next).copied().flatten();
    }
    out
}

/// One group a playlist is in: the tags of one branch it asks for.
struct Step {
    branch: usize,
    parts: Vec<NamePart>,
}

/// Where a playlist goes inside a folder grouped by `by`, outermost first, and the tags that says.
/// A tag two branches reach (one below the other) is the outer one's.
fn steps_of(list: &List, by: &[TagPath]) -> (Vec<Step>, SaidTags) {
    let mut said = SaidTags::new();
    let mut steps = Vec::new();
    for (branch, tag) in by.iter().enumerate() {
        let parts = slot_parts(&list.playlist.rules, &tag.0, &said);
        if !parts.is_empty() {
            said.extend(tags_of(&parts).map(str::to_owned));
            steps.push(Step { branch, parts });
        }
    }
    (steps, said)
}

fn tags_of(parts: &[NamePart]) -> impl Iterator<Item = &str> {
    parts.iter().filter_map(|part| match part {
        NamePart::Tag { tag, .. } => Some(tag.as_str()),
        NamePart::Text { .. } => None,
    })
}

/// Where tags are in the tag tree: compared level by level, unknown tags last.
type TreePlaces = Vec<(bool, Vec<String>)>;

fn places_of(parts: &[NamePart]) -> TreePlaces {
    tags_of(parts)
        .map(|tag| {
            let levels = tag.split('/').map(str::to_lowercase).collect();
            (tag.starts_with(UNKNOWN_PREFIX), levels)
        })
        .collect()
}

/// The parts with each tag by its full name, which tells two groups apart.
fn spelled_out(parts: &[NamePart]) -> String {
    parts
        .iter()
        .map(|part| match part {
            NamePart::Tag { tag, .. } => tag.as_str(),
            NamePart::Text { text } => text.as_str(),
        })
        .collect()
}

/// A playlist on its way into the groups of a "Group by" folder.
struct Claimed {
    steps: std::vec::IntoIter<Step>,
    order: (TreePlaces, String, String),
    node: SmartNode,
}

fn claimed(list: &List, by: &[TagPath], templates: &[NameTemplate]) -> Claimed {
    let SmartPlaylist {
        rules,
        naming,
        name,
        name_parts,
        ..
    } = &list.playlist;
    let (steps, said) = steps_of(list, by);
    let left = name_parts_beside(rules, &Naming::Generated { icons: false }, &[], &said);
    let label_parts =
        name_parts_beside(rules, naming, templates, &said).unwrap_or_else(|| name_parts.clone());
    Claimed {
        steps: steps.into_iter(),
        order: (
            left.as_deref().map(places_of).unwrap_or_default(),
            name.to_lowercase(),
            list.uid.clone(),
        ),
        node: SmartNode::List {
            id: list.id,
            label: text_of(&label_parts),
            label_parts,
        },
    }
}

/// Where a group is among its neighbours: its branch, its tags in the tag tree, and its key.
type GroupPlace = (usize, TreePlaces, String);

/// `lists` in their groups: the groups by branch and then as the tag tree has their tags, and
/// after them the playlists that ask for no more branches.
fn grouped(within: &str, lists: Vec<Claimed>) -> Vec<SmartNode> {
    let mut groups: BTreeMap<GroupPlace, (Vec<NamePart>, Vec<Claimed>)> = BTreeMap::new();
    let mut leaves = Vec::new();
    for mut list in lists {
        if let Some(Step { branch, parts }) = list.steps.next() {
            let key = format!("{within}/{}", spelled_out(&parts));
            groups
                .entry((branch, places_of(&parts), key))
                .or_insert_with(|| (parts, Vec::new()))
                .1
                .push(list);
        } else {
            leaves.push(list);
        }
    }
    leaves.sort_by(|a, b| a.order.cmp(&b.order));
    groups
        .into_iter()
        .map(|((_, _, key), (name_parts, lists))| SmartNode::Group {
            children: grouped(&key, lists),
            name: text_of(&name_parts),
            name_parts,
            key: GroupKey(key),
        })
        .chain(leaves.into_iter().map(|list| list.node))
        .collect()
}

#[derive(Clone, Copy)]
enum Child<'a> {
    Folder(&'a Folder),
    List(&'a List),
}

impl Child<'_> {
    fn order(self) -> Order {
        match self {
            Self::Folder(f) => Order::new(f.pos.as_ref(), &f.name, &f.id.0),
            Self::List(l) => Order::new(l.pos.as_ref(), &l.playlist.name, &l.uid),
        }
    }
}

/// What each folder holds, in order; the top under `None`.
type Children<'a> = HashMap<Option<&'a FolderId>, Vec<Child<'a>>>;

/// The "Group by" folders below `at` with their branches, from the top of the tree down.
fn grouped_folders<'a>(
    children: &Children<'a>,
    at: Option<&FolderId>,
) -> Vec<(&'a FolderId, &'a [TagPath])> {
    let mut out = Vec::new();
    for child in children.get(&at).into_iter().flatten() {
        let Child::Folder(folder) = child else {
            continue;
        };
        match &folder.kind {
            FolderKind::Hand => out.extend(grouped_folders(children, Some(&folder.id))),
            FolderKind::Grouped { by } => out.push((&folder.id, by.as_slice())),
        }
    }
    out
}

/// Every folder and playlist where it belongs, each once:
///
/// 1. A playlist put in a hand-made folder is there.
/// 2. One that was not is claimed by the first "Group by" folder, from the top of the tree down,
///    whose first branch its rules ask for a tag of.
/// 3. One nobody claims is at the top.
///
/// Folders and playlists at the top and in hand-made folders are by their place; inside a
/// "Group by" folder they are as the tag tree has their tags. `lists` are the ones to show.
pub fn resolve(folders: &[Folder], lists: &[List], templates: &[NameTemplate]) -> Vec<SmartNode> {
    let parents = parents(folders);
    let mut children: Children<'_> = HashMap::new();
    for folder in folders {
        let parent = parents.get(&folder.id).copied().flatten();
        children
            .entry(parent)
            .or_default()
            .push(Child::Folder(folder));
    }
    for siblings in children.values_mut() {
        siblings.sort_by_key(|child| child.order());
    }
    let claiming = grouped_folders(&children, None);
    for list in lists {
        let home = hand_made(folders, list.folder.as_ref()).or_else(|| {
            claiming
                .iter()
                .find(|(_, by)| {
                    by.first().is_some_and(|first| {
                        !slot_parts(&list.playlist.rules, &first.0, &SaidTags::new()).is_empty()
                    })
                })
                .map(|(id, _)| *id)
        });
        children.entry(home).or_default().push(Child::List(list));
    }
    for siblings in children.values_mut() {
        siblings.sort_by_key(|child| child.order());
    }
    nodes(&children, None, templates)
}

fn nodes(
    children: &Children<'_>,
    at: Option<&FolderId>,
    templates: &[NameTemplate],
) -> Vec<SmartNode> {
    children
        .get(&at)
        .into_iter()
        .flatten()
        .map(|child| match child {
            Child::Folder(folder) => SmartNode::Folder {
                id: folder.id.clone(),
                name: folder.name.clone(),
                kind: folder.kind.clone(),
                children: match &folder.kind {
                    FolderKind::Hand => nodes(children, Some(&folder.id), templates),
                    FolderKind::Grouped { by } => grouped(
                        &folder.id.0,
                        children
                            .get(&Some(&folder.id))
                            .into_iter()
                            .flatten()
                            .filter_map(|child| match child {
                                Child::List(list) => Some(claimed(list, by, templates)),
                                Child::Folder(_) => None,
                            })
                            .collect(),
                    ),
                },
            },
            Child::List(list) => SmartNode::List {
                id: list.id,
                label: list.playlist.name.clone(),
                label_parts: list.playlist.name_parts.clone(),
            },
        })
        .collect()
}

/// A playlist with the names of the folders and groups it is in, outermost first, each in parts so
/// a tag can go by its emoji.
#[derive(Clone, Debug, PartialEq)]
pub struct PlacedList {
    pub id: ListId,
    pub folders: Vec<Vec<NamePart>>,
    pub label: Vec<NamePart>,
}

/// Every playlist in the tree with where it is, from the top down.
pub fn placed_lists(nodes: &[SmartNode]) -> Vec<PlacedList> {
    fn walk(nodes: &[SmartNode], path: &mut Vec<Vec<NamePart>>, out: &mut Vec<PlacedList>) {
        for node in nodes {
            let (name, children) = match node {
                SmartNode::List {
                    id, label_parts, ..
                } => {
                    out.push(PlacedList {
                        id: *id,
                        folders: path.clone(),
                        label: label_parts.clone(),
                    });
                    continue;
                }
                SmartNode::Folder { name, children, .. } => {
                    (vec![NamePart::Text { text: name.clone() }], children)
                }
                SmartNode::Group {
                    name_parts,
                    children,
                    ..
                } => (name_parts.clone(), children),
            };
            path.push(name);
            walk(children, path, out);
            path.pop();
        }
    }
    let mut out = Vec::new();
    walk(nodes, &mut Vec::new(), &mut out);
    out
}

/// The tree as tests write it, two spaces a level: `[folder]`, `[folder: Branch, Branch]`,
/// `<group>`, `list`.
#[cfg(test)]
pub(crate) fn outline(nodes: &[SmartNode]) -> Vec<String> {
    fn walk(nodes: &[SmartNode], depth: usize, out: &mut Vec<String>) {
        for node in nodes {
            let (line, children): (String, &[SmartNode]) = match node {
                SmartNode::Folder {
                    name,
                    kind: FolderKind::Hand,
                    children,
                    ..
                } => (format!("[{name}]"), children),
                SmartNode::Folder {
                    name,
                    kind: FolderKind::Grouped { by },
                    children,
                    ..
                } => {
                    let by: Vec<&str> = by.iter().map(|tag| tag.0.as_str()).collect();
                    (format!("[{name}: {}]", by.join(", ")), children)
                }
                SmartNode::Group { name, children, .. } => (format!("<{name}>"), children),
                SmartNode::List { label, .. } => (label.clone(), &[]),
            };
            out.push(format!("{}{line}", "  ".repeat(depth)));
            walk(children, depth + 1, out);
        }
    }
    let mut out = Vec::new();
    walk(nodes, 0, &mut out);
    out
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use super::*;
    use crate::smart::Rules;

    const CASES: &str = include_str!("../../src/lib/smart-tree-cases.json");

    #[derive(Deserialize)]
    struct CaseFolder {
        id: FolderId,
        name: String,
        parent: Option<FolderId>,
        pos: Option<String>,
        kind: FolderKind,
    }

    #[derive(Deserialize)]
    struct CaseList {
        id: ListId,
        name: String,
        naming: Naming,
        rules: Rules,
        folder: Option<FolderId>,
        pos: Option<String>,
    }

    #[derive(Deserialize)]
    struct Stored {
        folders: Vec<CaseFolder>,
        lists: Vec<CaseList>,
    }

    #[derive(Deserialize)]
    struct Case {
        name: String,
        #[serde(flatten)]
        stored: Stored,
        tree: Vec<String>,
    }

    #[derive(Deserialize)]
    struct Wire {
        #[serde(flatten)]
        stored: Stored,
        nodes: serde_json::Value,
    }

    #[derive(Deserialize)]
    struct Fixture {
        templates: Vec<NameTemplate>,
        cases: Vec<Case>,
        wire: Wire,
        #[serde(rename = "folderNames")]
        folder_names: Vec<TypedName>,
    }

    /// A folder's name as typed, and as kept: `None` when it is refused.
    #[derive(Deserialize)]
    struct TypedName {
        typed: String,
        kept: Option<String>,
    }

    fn fixture() -> Fixture {
        serde_json::from_str(CASES).expect("smart-tree-cases.json")
    }

    fn resolved(stored: Stored, templates: &[NameTemplate]) -> Vec<SmartNode> {
        let folders: Vec<Folder> = stored
            .folders
            .into_iter()
            .map(|f| Folder {
                id: f.id,
                name: f.name,
                parent: f.parent,
                pos: f.pos.map(Pos),
                kind: f.kind,
            })
            .collect();
        let lists: Vec<List> = stored
            .lists
            .into_iter()
            .map(|l| {
                let name_parts = crate::smart_name::name_parts(&l.rules, &l.naming, templates)
                    .unwrap_or_else(|| {
                        vec![NamePart::Text {
                            text: l.name.clone(),
                        }]
                    });
                assert_eq!(text_of(&name_parts), l.name, "the case names its list");
                List {
                    id: l.id,
                    uid: l.id.0.to_string(),
                    folder: l.folder,
                    pos: l.pos.map(Pos),
                    playlist: SmartPlaylist {
                        id: l.id.0,
                        name: l.name,
                        rules: l.rules,
                        naming: l.naming,
                        name_parts,
                    },
                }
            })
            .collect();
        resolve(&folders, &lists, templates)
    }

    #[test]
    fn every_shared_case_puts_its_lists_where_they_belong() {
        let Fixture {
            templates, cases, ..
        } = fixture();
        assert!(!cases.is_empty());
        for case in cases {
            let nodes = resolved(case.stored, &templates);
            assert_eq!(outline(&nodes), case.tree, "{}", case.name);
        }
    }

    #[test]
    fn the_tree_is_sent_as_the_page_reads_it() {
        let Fixture {
            templates, wire, ..
        } = fixture();
        let nodes = resolved(wire.stored, &templates);
        assert_eq!(serde_json::to_value(nodes).expect("json"), wire.nodes);
    }

    #[test]
    fn a_folder_name_is_one_line_and_not_empty() {
        for TypedName { typed, kept } in fixture().folder_names {
            let read = serde_json::from_value::<FolderName>(serde_json::json!(typed)).ok();
            assert_eq!(read.map(|name| name.0), kept, "{typed:?}");
        }
    }
}
