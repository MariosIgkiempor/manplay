//! Smart playlists in folders: ones made by hand, and "Group by" folders, which hold playlists
//! worked out from the library's tags.
//!
//! [`resolve`] is the only place that decides what is where. The sidebar, Perform and every
//! export read its result, so a playlist is in the same place everywhere. What is stored (the
//! folders, and each of the user's playlists' folder and place) and the edits are in `store.rs`;
//! what a "Group by" folder holds is never stored. See `docs/plans/smart-playlist-folders.md`.
//!
//! Every case in `src/lib/smart-tree-cases.json` runs here and against the page's schemas and the
//! harness's fake backend.

pub mod store;

use std::collections::{HashMap, HashSet};
use std::fmt;

use serde::{Deserialize, Serialize, Serializer};

use crate::libsync::settings::ItemScope;
use crate::smart::{Join, Of, Reach, Row, Rules};
use crate::smart_name::{NamePart, text_of};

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

/// Names a tag on every device: its uid in the shared library's log.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct TagUid(pub String);

/// Where each tag comes in the sidebar of the device that asks, by its path lowercased. The person
/// drags the tags there and only that device keeps the order, so the page sends it with what is to
/// be listed in it. Without one (the default) everything stays by name.
#[derive(Deserialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(from = "Vec<TagPath>")]
pub struct TagOrder(HashMap<String, usize>);

impl From<Vec<TagPath>> for TagOrder {
    /// A tag named twice is where it comes first.
    fn from(paths: Vec<TagPath>) -> Self {
        let mut places = HashMap::new();
        for (place, TagPath(path)) in paths.into_iter().enumerate() {
            places.entry(path.to_lowercase()).or_insert(place);
        }
        Self(places)
    }
}

impl TagOrder {
    /// Puts `items` in the order of the tags they name. The ones whose tag it does not have come
    /// last, as they came.
    pub fn arrange<T>(&self, items: &mut [T], tag_of: impl Fn(&T) -> &str) {
        items.sort_by_cached_key(|item| {
            let place = self.0.get(&tag_of(item).to_lowercase());
            place.copied().unwrap_or(usize::MAX)
        });
    }
}

/// A tag chosen on the way down a "Group by" folder, one for each tag it groups by.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Pick {
    pub tag: TagUid,
    pub reach: Reach,
}

/// Between the parts of a key. Neither this nor the marks below are in a uid, and all of them go
/// into an address as they are.
const KEY_SEPARATOR: char = '.';
/// After a tag picked without the tags below it.
const NO_SUBTAGS_MARK: char = '~';
/// After the tag a group lists the tags below of.
const BELOW_MARK: char = '_';

impl fmt::Display for Pick {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{KEY_SEPARATOR}{}", self.tag.0)?;
        match self.reach {
            Reach::WithSubtags => Ok(()),
            Reach::TagOnly => write!(f, "{NO_SUBTAGS_MARK}"),
        }
    }
}

/// Whether `text` can be a uid in a key: letters, digits and dashes.
fn is_key_part(text: &str) -> bool {
    !text.is_empty() && text.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// Names a playlist a "Group by" folder works out, by the uids of the folder and of the tags picked
/// for it: `<folder>.<tag>.<tag>~`. A renamed tag keeps its uid, so the key holds; a tag merged
/// into another has that one's, which the kept keys follow (`store::repoint_tag`).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Hash)]
#[serde(try_from = "String", into = "String")]
pub struct ComputedKey {
    folder: FolderId,
    /// At least one.
    picks: Vec<Pick>,
}

impl ComputedKey {
    /// The same playlist once its folder `from` is named `to`.
    fn in_folder(mut self, from: &FolderId, to: &FolderId) -> Self {
        if self.folder == *from {
            self.folder = to.clone();
        }
        self
    }

    /// The same playlist once the tag `from` became `to`.
    fn repointed(mut self, from: &str, to: &str) -> Self {
        for pick in &mut self.picks {
            if pick.tag.0 == from {
                to.clone_into(&mut pick.tag.0);
            }
        }
        self
    }
}

impl fmt::Display for ComputedKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.folder.0)?;
        self.picks.iter().try_for_each(|pick| pick.fmt(f))
    }
}

impl From<ComputedKey> for String {
    fn from(key: ComputedKey) -> Self {
        key.to_string()
    }
}

impl TryFrom<String> for ComputedKey {
    type Error = String;

    fn try_from(text: String) -> Result<Self, Self::Error> {
        let refused = || format!("“{text}” names no playlist of a “Group by” folder.");
        let mut parts = text.split(KEY_SEPARATOR);
        let folder = parts
            .next()
            .filter(|uid| is_key_part(uid))
            .ok_or_else(refused)?;
        let picks: Vec<Pick> = parts
            .map(|part| {
                let (uid, reach) = part
                    .strip_suffix(NO_SUBTAGS_MARK)
                    .map_or((part, Reach::WithSubtags), |uid| (uid, Reach::TagOnly));
                is_key_part(uid).then(|| Pick {
                    tag: TagUid(uid.to_owned()),
                    reach,
                })
            })
            .collect::<Option<_>>()
            .filter(|picks: &Vec<Pick>| !picks.is_empty())
            .ok_or_else(refused)?;
        Ok(Self {
            folder: FolderId(folder.to_owned()),
            picks,
        })
    }
}

/// Names a group inside a "Group by" folder, by uids as [`ComputedKey`] does: the folder, the tags
/// picked so far and, for the group of a tag that has tags below it, that tag.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GroupKey {
    folder: FolderId,
    picks: Vec<Pick>,
    below: Option<TagUid>,
}

impl Serialize for GroupKey {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut key = self.folder.0.clone();
        for pick in &self.picks {
            key.push_str(&pick.to_string());
        }
        if let Some(tag) = &self.below {
            key.extend([KEY_SEPARATOR]);
            key.push_str(&tag.0);
            key.extend([BELOW_MARK]);
        }
        serializer.serialize_str(&key)
    }
}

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

/// A tag a "Group by" folder groups by. The page gets it by its path, as it has every tag.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Branch {
    pub uid: TagUid,
    pub path: TagPath,
}

impl Serialize for Branch {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        self.path.serialize(serializer)
    }
}

/// How a folder is filled. `B` is a [`Branch`] of a stored folder, or a tag's path in one the page
/// asks for.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum FolderKind<B = Branch> {
    /// By hand: it holds what is put in it.
    Hand,
    /// "Group by": it holds a playlist for each tag below these branches, one level of groups per
    /// branch but the last.
    Grouped { by: Vec<B> },
}

/// A stored folder.
#[derive(Clone, Debug)]
pub struct Folder {
    pub id: FolderId,
    pub name: String,
    pub parent: Option<FolderId>,
    pub pos: Option<Pos>,
    pub kind: FolderKind,
    pub scope: ItemScope,
}

/// One of the user's own smart playlists with where it was put.
#[derive(Clone, Debug)]
pub struct List {
    pub id: ListId,
    pub uid: String,
    pub name: String,
    pub name_parts: Vec<NamePart>,
    pub folder: Option<FolderId>,
    pub pos: Option<Pos>,
}

/// A tag of the library, as a "Group by" folder reads it.
#[derive(Clone, Debug)]
pub struct LibraryTag {
    pub uid: TagUid,
    pub path: TagPath,
    /// Left out of the sidebar on this device.
    pub hidden: bool,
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
        /// Shared with the library, or only on this device.
        scope: ItemScope,
        children: Vec<SmartNode>,
    },
    /// A tag inside a "Group by" folder that holds more than one playlist: the ones of the tags
    /// below it, or of the next branch.
    Group {
        key: GroupKey,
        name: String,
        name_parts: Vec<NamePart>,
        children: Vec<SmartNode>,
    },
    /// One of the user's own.
    List {
        id: ListId,
        label: String,
        label_parts: Vec<NamePart>,
    },
    /// A playlist a "Group by" folder works out, named by the last tag picked for it.
    Computed {
        key: ComputedKey,
        name: String,
        name_parts: Vec<NamePart>,
        /// Its tags by path.
        rules: Rules,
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
/// folder, which holds only what it works out.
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

/// Where a tag is among its neighbours by name: compared level by level, ignoring case.
fn by_name(tag: &LibraryTag) -> (Vec<String>, &TagUid) {
    let levels = tag.path.0.split('/').map(str::to_lowercase).collect();
    (levels, &tag.uid)
}

/// What is directly below each tag, in order, as the sidebar nests and lists tags: a hidden tag
/// is there only for the tags below it that are not.
struct TagTree<'a> {
    below: HashMap<&'a TagUid, Vec<&'a LibraryTag>>,
}

impl<'a> TagTree<'a> {
    fn new(tags: &'a [LibraryTag], order: &TagOrder) -> Self {
        let by_path: HashMap<String, &LibraryTag> = tags
            .iter()
            .map(|tag| (tag.path.0.to_lowercase(), tag))
            .collect();
        // The nearest tag above: a level in between can be no tag on this device.
        let above = |tag: &LibraryTag| {
            let path = tag.path.0.to_lowercase();
            std::iter::successors(path.rsplit_once('/'), |(above, _)| above.rsplit_once('/'))
                .find_map(|(above, _)| by_path.get(above).copied())
        };
        let mut listed: HashSet<&TagUid> = HashSet::new();
        for tag in tags.iter().filter(|tag| !tag.hidden) {
            let mut at = Some(tag);
            while let Some(tag) = at.filter(|tag| listed.insert(&tag.uid)) {
                at = above(tag);
            }
        }
        let mut below: HashMap<&TagUid, Vec<&LibraryTag>> = HashMap::new();
        for tag in tags.iter().filter(|tag| listed.contains(&tag.uid)) {
            if let Some(parent) = above(tag) {
                below.entry(&parent.uid).or_default().push(tag);
            }
        }
        for siblings in below.values_mut() {
            siblings.sort_by_cached_key(|tag| by_name(tag));
            order.arrange(siblings, |tag| &tag.path.0);
        }
        Self { below }
    }

    fn below(&self, tag: &TagUid) -> &[&'a LibraryTag] {
        self.below.get(tag).map_or(&[], Vec::as_slice)
    }
}

/// What the playlist of a tag without the tags below it is called, inside that tag's group.
const NO_SUBTAGS: &str = "No subtags";

fn tag_name(tag: &LibraryTag) -> Vec<NamePart> {
    let path = &tag.path.0;
    vec![NamePart::Tag {
        tag: path.clone(),
        label: path.rsplit('/').next().unwrap_or(path).to_owned(),
    }]
}

/// Works out what one "Group by" folder holds.
struct Grouping<'a> {
    folder: &'a FolderId,
    by: &'a [Branch],
    tags: &'a TagTree<'a>,
}

/// The tags picked so far, one for each branch passed.
type Picked<'a> = [(&'a LibraryTag, Reach)];

impl<'a> Grouping<'a> {
    /// What the branch after the picked ones gives.
    fn branch(&self, picked: &Picked<'a>) -> Vec<SmartNode> {
        self.by
            .get(picked.len())
            .map_or_else(Vec::new, |branch| self.below(picked, &branch.uid))
    }

    /// A value for each tag directly below `parent`; one with tags below it is a group, which holds
    /// its own two values and then theirs.
    fn below(&self, picked: &Picked<'a>, parent: &TagUid) -> Vec<SmartNode> {
        self.tags
            .below(parent)
            .iter()
            .map(|tag| {
                let inside = self.below(picked, &tag.uid);
                if inside.is_empty() {
                    return self.value(picked, tag, Reach::WithSubtags);
                }
                let own: &[Reach] = if tag.hidden {
                    &[]
                } else {
                    &[Reach::WithSubtags, Reach::TagOnly]
                };
                let name_parts = tag_name(tag);
                SmartNode::Group {
                    key: self.group_key(picked, Some(tag.uid.clone())),
                    name: text_of(&name_parts),
                    name_parts,
                    children: own
                        .iter()
                        .map(|reach| self.value(picked, tag, *reach))
                        .chain(inside)
                        .collect(),
                }
            })
            .collect()
    }

    /// The playlist `tag` completes, or while there are more branches the group of theirs.
    fn value(&self, picked: &Picked<'a>, tag: &'a LibraryTag, reach: Reach) -> SmartNode {
        let picked: Vec<(&LibraryTag, Reach)> =
            picked.iter().copied().chain([(tag, reach)]).collect();
        let name_parts = match reach {
            Reach::WithSubtags => tag_name(tag),
            Reach::TagOnly => vec![NamePart::Text {
                text: NO_SUBTAGS.to_owned(),
            }],
        };
        let name = text_of(&name_parts);
        if picked.len() < self.by.len() {
            return SmartNode::Group {
                key: self.group_key(&picked, None),
                name,
                name_parts,
                children: self.branch(&picked),
            };
        }
        SmartNode::Computed {
            key: ComputedKey {
                folder: self.folder.clone(),
                picks: picks_of(&picked),
            },
            name,
            name_parts,
            rules: rules_of(&picked),
        }
    }

    fn group_key(&self, picked: &Picked<'_>, below: Option<TagUid>) -> GroupKey {
        GroupKey {
            folder: self.folder.clone(),
            picks: picks_of(picked),
            below,
        }
    }
}

fn picks_of(picked: &Picked<'_>) -> Vec<Pick> {
    picked
        .iter()
        .map(|(tag, reach)| Pick {
            tag: tag.uid.clone(),
            reach: *reach,
        })
        .collect()
}

/// A song needs every picked tag. Two branches of which one is below the other can both pick the
/// same tag, which is then asked for once.
fn rules_of(picked: &Picked<'_>) -> Rules {
    let mut tags: Vec<String> = Vec::new();
    let mut tag_only: Vec<String> = Vec::new();
    let add = |to: &mut Vec<String>, tag: &LibraryTag| {
        if !to.contains(&tag.path.0) {
            to.push(tag.path.0.clone());
        }
    };
    for (tag, reach) in picked {
        add(&mut tags, tag);
        if *reach == Reach::TagOnly {
            add(&mut tag_only, tag);
        }
    }
    Rules {
        join: Join::All,
        rows: vec![Row::Tags {
            of: Of::All,
            tags,
            tag_only,
        }],
    }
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
            Self::List(l) => Order::new(l.pos.as_ref(), &l.name, &l.uid),
        }
    }
}

/// What each folder holds, in order; the top under `None`.
type Children<'a> = HashMap<Option<&'a FolderId>, Vec<Child<'a>>>;

/// The folders and playlists where they belong. A playlist put in a hand-made folder is there and
/// any other at the top, both by their place. A "Group by" folder holds none of them: what is in it
/// is worked out from `tags`, in `order`. `lists` are the ones to show.
pub fn resolve(
    folders: &[Folder],
    lists: &[List],
    tags: &[LibraryTag],
    order: &TagOrder,
) -> Vec<SmartNode> {
    let parents = parents(folders);
    let mut children: Children<'_> = HashMap::new();
    for folder in folders {
        let parent = parents.get(&folder.id).copied().flatten();
        children
            .entry(parent)
            .or_default()
            .push(Child::Folder(folder));
    }
    for list in lists {
        let home = hand_made(folders, list.folder.as_ref());
        children.entry(home).or_default().push(Child::List(list));
    }
    for siblings in children.values_mut() {
        siblings.sort_by_key(|child| child.order());
    }
    nodes(&children, None, &TagTree::new(tags, order))
}

fn nodes(children: &Children<'_>, at: Option<&FolderId>, tags: &TagTree<'_>) -> Vec<SmartNode> {
    children
        .get(&at)
        .into_iter()
        .flatten()
        .map(|child| match child {
            Child::Folder(folder) => SmartNode::Folder {
                id: folder.id.clone(),
                name: folder.name.clone(),
                kind: folder.kind.clone(),
                scope: folder.scope,
                children: match &folder.kind {
                    FolderKind::Hand => nodes(children, Some(&folder.id), tags),
                    FolderKind::Grouped { by } => Grouping {
                        folder: &folder.id,
                        by,
                        tags,
                    }
                    .branch(&[]),
                },
            },
            Child::List(list) => SmartNode::List {
                id: list.id,
                label: list.name.clone(),
                label_parts: list.name_parts.clone(),
            },
        })
        .collect()
}

/// A playlist as the tree has it: one of the user's own, or one a "Group by" folder works out,
/// with the rules it has now.
#[derive(Clone, Debug, PartialEq)]
pub enum PlacedPlaylist {
    Own(ListId),
    Computed { key: ComputedKey, rules: Rules },
}

/// A playlist with the names of the folders and groups it is in, outermost first, each in parts so
/// a tag can go by its emoji.
#[derive(Clone, Debug, PartialEq)]
pub struct PlacedList {
    pub playlist: PlacedPlaylist,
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
                        playlist: PlacedPlaylist::Own(*id),
                        folders: path.clone(),
                        label: label_parts.clone(),
                    });
                    continue;
                }
                SmartNode::Computed {
                    key,
                    name_parts,
                    rules,
                    ..
                } => {
                    out.push(PlacedList {
                        playlist: PlacedPlaylist::Computed {
                            key: key.clone(),
                            rules: rules.clone(),
                        },
                        folders: path.clone(),
                        label: name_parts.clone(),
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
/// `<group>`, `list`, `(computed)`.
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
                    let by: Vec<&str> = by.iter().map(|b| b.path.0.as_str()).collect();
                    (format!("[{name}: {}]", by.join(", ")), children)
                }
                SmartNode::Group { name, children, .. } => (format!("<{name}>"), children),
                SmartNode::List { label, .. } => (label.clone(), &[]),
                SmartNode::Computed { name, .. } => (format!("({name})"), &[]),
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

    const CASES: &str = include_str!("../../src/lib/smart-tree-cases.json");

    #[derive(Deserialize)]
    struct CaseFolder {
        id: FolderId,
        name: String,
        parent: Option<FolderId>,
        pos: Option<String>,
        /// What it groups by, by path; each is a tag of the case.
        kind: FolderKind<TagPath>,
        #[serde(default)]
        scope: ItemScope,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct CaseList {
        id: ListId,
        name: String,
        name_parts: Vec<NamePart>,
        folder: Option<FolderId>,
        pos: Option<String>,
    }

    #[derive(Deserialize)]
    struct CaseTag {
        uid: String,
        path: TagPath,
        hidden: bool,
    }

    #[derive(Deserialize)]
    struct Stored {
        folders: Vec<CaseFolder>,
        lists: Vec<CaseList>,
        tags: Vec<CaseTag>,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Case {
        name: String,
        #[serde(flatten)]
        stored: Stored,
        /// The tags by path as the sidebar lists them; without it they are by name.
        #[serde(default)]
        tag_order: TagOrder,
        tree: Vec<String>,
    }

    #[derive(Deserialize)]
    struct Wire {
        #[serde(flatten)]
        stored: Stored,
        nodes: serde_json::Value,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct CasePick {
        tag: String,
        no_subtags: bool,
    }

    /// A computed playlist's key, and the tags it picks: `None` when it is refused.
    #[derive(Deserialize)]
    struct CaseKey {
        key: String,
        picks: Option<Vec<CasePick>>,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Fixture {
        cases: Vec<Case>,
        wire: Wire,
        computed_keys: Vec<CaseKey>,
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

    fn resolved(stored: Stored, order: &TagOrder) -> Vec<SmartNode> {
        let tags: Vec<LibraryTag> = stored
            .tags
            .into_iter()
            .map(|t| LibraryTag {
                uid: TagUid(t.uid),
                path: t.path,
                hidden: t.hidden,
            })
            .collect();
        let branch = |path: TagPath| {
            let tag = tags.iter().find(|t| t.path == path);
            Branch {
                uid: tag.expect("a tag of the case").uid.clone(),
                path,
            }
        };
        let folders: Vec<Folder> = stored
            .folders
            .into_iter()
            .map(|f| Folder {
                id: f.id,
                name: f.name,
                parent: f.parent,
                pos: f.pos.map(Pos),
                kind: match f.kind {
                    FolderKind::Hand => FolderKind::Hand,
                    FolderKind::Grouped { by } => FolderKind::Grouped {
                        by: by.into_iter().map(branch).collect(),
                    },
                },
                scope: f.scope,
            })
            .collect();
        let lists: Vec<List> = stored
            .lists
            .into_iter()
            .map(|l| List {
                id: l.id,
                uid: l.id.0.to_string(),
                name: l.name,
                name_parts: l.name_parts,
                folder: l.folder,
                pos: l.pos.map(Pos),
            })
            .collect();
        resolve(&folders, &lists, &tags, order)
    }

    #[test]
    fn every_shared_case_has_its_folders_and_playlists_where_they_belong() {
        let cases = fixture().cases;
        assert!(!cases.is_empty());
        for case in cases {
            let nodes = resolved(case.stored, &case.tag_order);
            assert_eq!(outline(&nodes), case.tree, "{}", case.name);
        }
    }

    #[test]
    fn a_tag_order_is_a_list_of_paths() {
        let arranged = |sent: serde_json::Value| {
            let order: TagOrder = serde_json::from_value(sent).ok()?;
            let mut tags = ["Vocal", "Genre/House", "Energy", "Genre"];
            order.arrange(&mut tags, |tag| tag);
            Some(tags)
        };
        let as_they_came = ["Vocal", "Genre/House", "Energy", "Genre"];
        for (sent, want) in [
            (serde_json::json!([]), Some(as_they_came)),
            (
                serde_json::json!(["Genre", "Genre/House", "Vocal", "Energy"]),
                Some(["Genre", "Genre/House", "Vocal", "Energy"]),
            ),
            (
                serde_json::json!(["ENERGY", "genre/house"]),
                Some(["Energy", "Genre/House", "Vocal", "Genre"]),
            ),
            (
                serde_json::json!(["Energy", "Genre", "energy", "Gone"]),
                Some(["Energy", "Genre", "Vocal", "Genre/House"]),
            ),
            (serde_json::json!(["Genre", 7]), None),
            (serde_json::json!("Genre"), None),
            (serde_json::Value::Null, None),
        ] {
            assert_eq!(arranged(sent.clone()), want, "{sent}");
        }
    }

    #[test]
    fn the_tree_is_sent_as_the_page_reads_it() {
        let wire = fixture().wire;
        let nodes = resolved(wire.stored, &TagOrder::default());
        assert_eq!(serde_json::to_value(nodes).expect("json"), wire.nodes);
    }

    #[test]
    fn a_computed_key_is_a_folder_and_the_tags_picked_in_it() {
        let keys = fixture().computed_keys;
        assert!(!keys.is_empty());
        for CaseKey { key, picks } in keys {
            let read = serde_json::from_value::<ComputedKey>(serde_json::json!(key)).ok();
            let picked = read.as_ref().map(|read| {
                assert_eq!(read.to_string(), key, "written as it was read");
                read.picks.clone()
            });
            let want = picks.map(|picks| {
                picks
                    .into_iter()
                    .map(|pick| Pick {
                        tag: TagUid(pick.tag),
                        reach: if pick.no_subtags {
                            Reach::TagOnly
                        } else {
                            Reach::WithSubtags
                        },
                    })
                    .collect::<Vec<_>>()
            });
            assert_eq!(picked, want, "{key:?}");
        }
    }

    #[test]
    fn a_folder_name_is_one_line_and_not_empty() {
        for TypedName { typed, kept } in fixture().folder_names {
            let read = serde_json::from_value::<FolderName>(serde_json::json!(typed)).ok();
            assert_eq!(read.map(|name| name.0), kept, "{typed:?}");
        }
    }
}
