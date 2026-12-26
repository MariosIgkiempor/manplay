//! What is kept of the smart playlist tree, and every edit to it: the folders (`smart_folders`)
//! and each smart playlist's folder and place (`smart_playlists.folder`, `pos`).
//!
//! All of it is shared like a smart playlist's name: folders are the `smart_folder` entity of the
//! log, a playlist's folder and place two fields of its own. The rows hold what the registers say
//! word for word, a folder deleted or a tag deleted since included; both are looked past when the
//! tree is read, so bringing one back needs nothing here.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};

use super::{
    Branch, ComputedKey, Folder, FolderId, FolderKind, FolderName, LibraryTag, List, ListId, Order,
    PlacedPlaylist, Pos, SmartNode, TagOrder, TagPath, TagUid, above, hand_made, parents,
    placed_lists, resolve,
};
use crate::error::Error;
use crate::labels::{ExportNames, flat_name};
use crate::libsync::apply::{self, TAGS};
use crate::libsync::ops::{E_SMART_FOLDER, F_FOLDER, F_GROUP_BY, F_NAME, F_PARENT, F_POS};
use crate::libsync::settings::ItemScope;
use crate::libsync::share::{self, LocalTagUse, PrivatePreview, SharePreview, TagChoice};
use crate::libsync::write::{self, Batch, Field};
use crate::libsync::{default_scope, frac, new_uid, state};
use crate::smart::Rules;

const E_SMART_PLAYLIST: &str = "smart_playlist";

/// A stored folder or a smart playlist, as an edit names it.
#[derive(Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SmartItem {
    Folder { id: FolderId },
    List { id: ListId },
}

/// Where among a folder's items something is put.
#[derive(Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(tag = "at", rename_all = "camelCase")]
pub enum Place {
    First,
    Last,
    Before { item: SmartItem },
    After { item: SmartItem },
}

// ---- reading ------------------------------------------------------------------------------------

/// The uids of the tags a stored `group_by` names, or `None` for a folder made by hand.
fn branches_of(stored: Option<&Value>) -> Option<Vec<String>> {
    let list = stored?.as_array()?;
    Some(
        list.iter()
            .filter_map(|uid| uid.as_str().map(str::to_owned))
            .collect(),
    )
}

/// The uids in a folder's `group_by` column, or `None` for a folder made by hand.
fn stored_branches(column: Option<&str>) -> Option<Vec<String>> {
    let stored: Option<Value> = column.and_then(|g| serde_json::from_str(g).ok());
    branches_of(stored.as_ref())
}

/// The folder a stored uid leads to: a deleted folder's own parent, for something another device
/// put into it before it heard. `None` is the top.
pub fn follow_deleted(conn: &Connection, uid: &str) -> Result<Option<String>, Error> {
    let mut seen = HashSet::new();
    let mut at = uid.to_owned();
    while state::is_dead(conn, E_SMART_FOLDER, &at)? {
        let parent = state::get_str(conn, E_SMART_FOLDER, &at, F_PARENT)?;
        if !seen.insert(at) {
            return Ok(None);
        }
        let Some(parent) = parent else {
            return Ok(None);
        };
        at = parent;
    }
    Ok(Some(at))
}

fn folder_at(conn: &Connection, stored: Option<String>) -> Result<Option<FolderId>, Error> {
    let Some(uid) = stored else { return Ok(None) };
    Ok(follow_deleted(conn, &uid)?.map(FolderId))
}

fn library_tags(conn: &Connection) -> Result<Vec<LibraryTag>, Error> {
    Ok(conn
        .prepare("SELECT uid, name, hidden FROM tags WHERE uid IS NOT NULL")?
        .query_map([], |r| {
            Ok(LibraryTag {
                uid: TagUid(r.get(0)?),
                path: TagPath(r.get(1)?),
                hidden: r.get(2)?,
            })
        })?
        .collect::<Result<_, _>>()?)
}

fn folders(conn: &Connection, tags: &[LibraryTag]) -> Result<Vec<Folder>, Error> {
    type Row = (
        String,
        String,
        Option<String>,
        Option<String>,
        Option<String>,
        String,
    );
    let paths: HashMap<&str, &TagPath> = tags.iter().map(|t| (t.uid.0.as_str(), &t.path)).collect();
    let rows: Vec<Row> = conn
        .prepare("SELECT uid, name, parent, pos, group_by, scope FROM smart_folders")?
        .query_map([], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
            ))
        })?
        .collect::<Result<_, _>>()?;
    rows.into_iter()
        .map(|(uid, name, parent, pos, group_by, scope)| {
            // A tag this device does not have (deleted, or not here yet) groups nothing.
            let kind = stored_branches(group_by.as_deref()).map_or(FolderKind::Hand, |uids| {
                FolderKind::Grouped {
                    by: uids
                        .into_iter()
                        .filter_map(|uid| {
                            let path = (*paths.get(uid.as_str())?).clone();
                            Some(Branch {
                                uid: TagUid(uid),
                                path,
                            })
                        })
                        .collect(),
                }
            });
            Ok(Folder {
                id: FolderId(uid),
                name,
                parent: folder_at(conn, parent)?,
                pos: pos.map(Pos),
                kind,
                scope: ItemScope::parse(&scope).unwrap_or(ItemScope::Local),
            })
        })
        .collect()
}

struct ListRow {
    id: ListId,
    uid: String,
    name: String,
    folder: Option<FolderId>,
    pos: Option<Pos>,
}

fn list_rows(conn: &Connection) -> Result<Vec<ListRow>, Error> {
    type Row = (i64, Option<String>, String, Option<String>, Option<String>);
    let rows: Vec<Row> = conn
        .prepare("SELECT id, uid, name, folder, pos FROM smart_playlists")?
        .query_map([], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
        })?
        .collect::<Result<_, _>>()?;
    rows.into_iter()
        .map(|(id, uid, name, folder, pos)| {
            Ok(ListRow {
                id: ListId(id),
                uid: uid.unwrap_or_default(),
                name,
                folder: folder_at(conn, folder)?,
                pos: pos.map(Pos),
            })
        })
        .collect()
}

/// The library's smart playlists in their folders, the hidden ones left out, and what the
/// "Group by" folders work out from the tags as they are now, in `order`.
pub fn tree(conn: &Connection, order: &TagOrder) -> Result<Vec<SmartNode>, Error> {
    let mut placed: HashMap<ListId, ListRow> =
        list_rows(conn)?.into_iter().map(|r| (r.id, r)).collect();
    let lists: Vec<List> = crate::db::smart_listing(conn)?
        .into_iter()
        .filter(|listing| !listing.hidden)
        .filter_map(|listing| {
            let row = placed.remove(&ListId(listing.playlist.id))?;
            Some(List {
                id: row.id,
                uid: row.uid,
                name: listing.playlist.name,
                name_parts: listing.playlist.name_parts,
                folder: row.folder,
                pos: row.pos,
            })
        })
        .collect();
    let tags = library_tags(conn)?;
    Ok(resolve(&folders(conn, &tags)?, &lists, &tags, order))
}

/// Names a smart playlist an export can take: one of the user's own, or one a "Group by" folder
/// works out.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PlaylistId {
    Own(ListId),
    Computed(ComputedKey),
}

/// A smart playlist as an export takes it.
#[derive(Clone, Debug, PartialEq)]
pub struct ExportPlace {
    pub id: PlaylistId,
    /// The folders and groups it is in, outermost first; none for one at the top or hidden.
    pub folders: Vec<String>,
    /// Its export name when it has one, else its name.
    pub name: String,
    pub rules: Rules,
}

impl ExportPlace {
    /// One name for where there are no folders: `By genre › House › Deep House`.
    pub fn flat_name(&self) -> String {
        flat_name(&self.folders, &self.name)
    }

    /// One of the user's own, named as it is outside any folder.
    fn own(listing: crate::db::SmartListing, folders: Vec<String>, names: &ExportNames) -> Self {
        Self {
            id: PlaylistId::Own(ListId(listing.playlist.id)),
            folders,
            name: names.smart(listing.export_name.as_ref(), &listing.playlist),
            rules: listing.playlist.rules,
        }
    }
}

/// Every smart playlist with where it is, in the order of the tree, and after them the user's
/// hidden ones, which are in no folder but can be exported all the same. A computed playlist is
/// among them only while its folder and tags are there.
pub fn export_places(
    conn: &Connection,
    names: &ExportNames,
    tag_order: &TagOrder,
) -> Result<Vec<ExportPlace>, Error> {
    let mut listings: HashMap<ListId, crate::db::SmartListing> = HashMap::new();
    let mut order = Vec::new();
    for listing in crate::db::smart_listing(conn)? {
        let id = ListId(listing.playlist.id);
        order.push(id);
        listings.insert(id, listing);
    }
    let mut out = Vec::new();
    for placed in placed_lists(&tree(conn, tag_order)?) {
        let folders = placed
            .folders
            .iter()
            .map(|parts| names.parts(parts))
            .collect();
        match placed.playlist {
            PlacedPlaylist::Own(id) => {
                if let Some(listing) = listings.remove(&id) {
                    out.push(ExportPlace::own(listing, folders, names));
                }
            }
            PlacedPlaylist::Computed { key, rules } => out.push(ExportPlace {
                id: PlaylistId::Computed(key),
                folders,
                name: names.parts(&placed.label),
                rules,
            }),
        }
    }
    for id in order {
        if let Some(listing) = listings.remove(&id) {
            out.push(ExportPlace::own(listing, Vec::new(), names));
        }
    }
    Ok(out)
}

// ---- places among neighbours --------------------------------------------------------------------

/// A folder or playlist with its place in the folder it is in.
struct Placed {
    item: SmartItem,
    order: Order,
    pos: Option<Pos>,
}

/// What is directly in `parent` (the top for `None`), in order, hidden playlists too.
fn level(
    conn: &Connection,
    folders: &[Folder],
    parent: Option<&FolderId>,
) -> Result<Vec<Placed>, Error> {
    let parents = parents(folders);
    let mut out: Vec<Placed> = folders
        .iter()
        .filter(|f| parents.get(&f.id).copied().flatten() == parent)
        .map(|f| Placed {
            item: SmartItem::Folder { id: f.id.clone() },
            order: Order::new(f.pos.as_ref(), &f.name, &f.id.0),
            pos: f.pos.clone(),
        })
        .collect();
    for list in list_rows(conn)? {
        if hand_made(folders, list.folder.as_ref()) == parent {
            out.push(Placed {
                item: SmartItem::List { id: list.id },
                order: Order::new(list.pos.as_ref(), &list.name, &list.uid),
                pos: list.pos,
            });
        }
    }
    out.sort_by(|a, b| a.order.cmp(&b.order));
    Ok(out)
}

/// Puts `items` into `parent` in their order, before what is at `at` in `level` (what is there
/// without them). When there is no room between the neighbours (two devices gave them the same
/// place, or one never had any), everything there is placed anew.
fn put_all(
    conn: &Connection,
    parent: Option<&FolderId>,
    level: &[Placed],
    at: usize,
    items: &[&SmartItem],
    ops: &mut Batch,
) -> Result<(), Error> {
    let before = at.checked_sub(1).and_then(|i| level.get(i));
    let prev = before.and_then(|p| p.pos.as_ref());
    let next = level.get(at).and_then(|p| p.pos.as_ref());
    let room = match (before, prev) {
        (None, _) => true,
        (Some(_), None) => false,
        (Some(_), Some(prev)) => next.is_none_or(|next| prev < next),
    };
    if room {
        let keys = frac::spread(
            prev.map(|p| p.0.as_str()),
            next.map(|p| p.0.as_str()),
            items.len(),
        );
        for (item, key) in items.iter().zip(keys) {
            put(conn, item, parent, &key, ops)?;
        }
        return Ok(());
    }
    let (left, right) = level.split_at(at);
    let everything = left
        .iter()
        .map(|p| &p.item)
        .chain(items.iter().copied())
        .chain(right.iter().map(|p| &p.item));
    let keys = frac::spread(None, None, level.len() + items.len());
    for (item, key) in everything.zip(keys) {
        put(conn, item, parent, &key, ops)?;
    }
    Ok(())
}

/// The row of an item: `(uid, scope, folder it is in as stored, place)`.
type ItemRow = (String, String, Option<String>, Option<String>);

fn item_row(conn: &Connection, item: &SmartItem) -> Result<ItemRow, Error> {
    let read = |r: &rusqlite::Row<'_>| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?));
    match item {
        SmartItem::Folder { id } => conn
            .query_row(
                "SELECT uid, scope, parent, pos FROM smart_folders WHERE uid = ?1",
                params![id.0],
                read,
            )
            .optional()?
            .ok_or_else(folder_is_gone),
        SmartItem::List { id } => conn
            .query_row(
                "SELECT uid, scope, folder, pos FROM smart_playlists WHERE id = ?1",
                params![id.0],
                read,
            )
            .optional()?
            .ok_or_else(|| Error::Msg("That smart playlist no longer exists.".into())),
    }
}

fn folder_is_gone() -> Error {
    Error::Msg("That folder no longer exists.".into())
}

/// Writes where one item is, and what changed of it to the log.
fn put(
    conn: &Connection,
    item: &SmartItem,
    parent: Option<&FolderId>,
    pos: &str,
    ops: &mut Batch,
) -> Result<(), Error> {
    let (uid, scope, old_parent, old_pos) = item_row(conn, item)?;
    let parent = parent.map(|p| p.0.as_str());
    let (table, entity, in_field) = match item {
        SmartItem::Folder { .. } => ("smart_folders", E_SMART_FOLDER, F_PARENT),
        SmartItem::List { .. } => ("smart_playlists", E_SMART_PLAYLIST, F_FOLDER),
    };
    // The columns are named as the fields are.
    conn.execute(
        &format!("UPDATE {table} SET {in_field} = ?2, pos = ?3 WHERE uid = ?1"),
        params![uid, parent, pos],
    )?;
    if scope != "shared" {
        return Ok(());
    }
    if let Some(parent) = parent {
        share_folder(conn, parent, ops)?;
    }
    if old_parent.as_deref() != parent {
        ops.placed(entity, &uid, in_field, json!(parent));
    }
    if old_pos.as_deref() != Some(pos) {
        ops.placed(entity, &uid, F_POS, json!(pos));
    }
    Ok(())
}

/// The place after everything at the top, for a new smart playlist.
pub fn last_place(conn: &Connection) -> Result<String, Error> {
    let last = level(conn, &folders(conn, &library_tags(conn)?)?, None)?
        .into_iter()
        .filter_map(|p| p.pos)
        .next_back();
    Ok(frac::between(last.as_ref().map(|p| p.0.as_str()), None))
}

// ---- edits --------------------------------------------------------------------------------------

fn find<'a>(folders: &'a [Folder], id: &FolderId) -> Result<&'a Folder, Error> {
    folders
        .iter()
        .find(|f| f.id == *id)
        .ok_or_else(folder_is_gone)
}

/// Refuses a folder nothing can be put in: one that is gone, or a "Group by" folder.
fn check_holds(folders: &[Folder], parent: Option<&FolderId>) -> Result<(), Error> {
    let Some(parent) = parent else { return Ok(()) };
    let folder = find(folders, parent)?;
    match folder.kind {
        FolderKind::Hand => Ok(()),
        FolderKind::Grouped { .. } => Err(Error::Msg(format!(
            "“{}” is filled by its tags. Nothing can be put in it by hand.",
            folder.name
        ))),
    }
}

/// The uids of the branches a folder is to group by. Refused: none, one twice, one that is no tag
/// here, and for a shared folder one that only this device has.
fn branch_uids(conn: &Connection, by: &[TagPath], shared: bool) -> Result<Vec<String>, Error> {
    if by.is_empty() {
        return Err(Error::Msg("Choose at least one tag to group by.".into()));
    }
    let mut uids: Vec<String> = Vec::new();
    for TagPath(path) in by {
        let (uid, scope): (String, String) = conn
            .query_row(
                "SELECT uid, scope FROM tags WHERE name = ?1",
                params![path],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?
            .ok_or_else(|| Error::Msg(format!("There is no tag “{path}” to group by.")))?;
        if shared && scope != "shared" && write::active(conn)? {
            return Err(Error::Msg(format!(
                "A shared folder cannot group by “{path}”, a tag only this device has. Share the tag first."
            )));
        }
        if uids.contains(&uid) {
            return Err(Error::Msg(format!("“{path}” is chosen twice.")));
        }
        uids.push(uid);
    }
    Ok(uids)
}

/// Makes a folder, last in `parent`. It is shared or only here as new playlists are, and shared
/// once something shared is put in it.
pub fn create_folder(
    conn: &Connection,
    name: &FolderName,
    parent: Option<&FolderId>,
    kind: &FolderKind<TagPath>,
) -> Result<FolderId, Error> {
    let tx = conn.unchecked_transaction()?;
    let folders = folders(&tx, &library_tags(&tx)?)?;
    check_holds(&folders, parent)?;
    let scope = default_scope(&tx)?;
    let shared = scope == "shared";
    let group_by = match kind {
        FolderKind::Hand => None,
        FolderKind::Grouped { by } => Some(json!(branch_uids(&tx, by, shared)?)),
    };
    let level = level(&tx, &folders, parent)?;
    let id = FolderId(new_uid());
    tx.execute(
        "INSERT INTO smart_folders (uid, name, group_by, scope) VALUES (?1, ?2, ?3, ?4)",
        params![
            id.0,
            name.as_str(),
            group_by.as_ref().map(Value::to_string),
            scope
        ],
    )?;
    let mut ops = Batch::new(&tx)?;
    if shared {
        ops.smart_folder(&id.0, F_NAME, json!(name.as_str()));
        if let Some(group_by) = group_by {
            ops.smart_folder(&id.0, F_GROUP_BY, group_by);
        }
    }
    let item = SmartItem::Folder { id: id.clone() };
    put_all(&tx, parent, &level, level.len(), &[&item], &mut ops)?;
    ops.commit(&tx)?;
    tx.commit()?;
    Ok(id)
}

/// Changes one column of a folder, and says so in the log when the folder is shared.
fn set_field(
    conn: &Connection,
    id: &FolderId,
    field: &'static str,
    column: &str,
    value: Value,
) -> Result<(), Error> {
    let (uid, scope, ..) = item_row(conn, &SmartItem::Folder { id: id.clone() })?;
    // The columns are named as the fields are.
    conn.execute(
        &format!("UPDATE smart_folders SET {field} = ?2 WHERE uid = ?1"),
        params![uid, column],
    )?;
    if scope == "shared" {
        let mut ops = Batch::new(conn)?;
        ops.smart_folder(&uid, field, value);
        ops.commit(conn)?;
    }
    Ok(())
}

pub fn rename_folder(conn: &Connection, id: &FolderId, name: &FolderName) -> Result<(), Error> {
    let tx = conn.unchecked_transaction()?;
    set_field(&tx, id, F_NAME, name.as_str(), json!(name.as_str()))?;
    tx.commit()?;
    Ok(())
}

/// Sets the branches a "Group by" folder groups by, in order. A folder made by hand is refused.
pub fn set_group_by(conn: &Connection, id: &FolderId, by: &[TagPath]) -> Result<(), Error> {
    let tx = conn.unchecked_transaction()?;
    let folders = folders(&tx, &library_tags(&tx)?)?;
    let folder = find(&folders, id)?;
    if folder.kind == FolderKind::Hand {
        return Err(Error::Msg(format!(
            "“{}” holds what is put in it. Only a “Group by” folder groups by tags.",
            folder.name
        )));
    }
    let by = json!(branch_uids(&tx, by, folder.scope == ItemScope::Shared)?);
    set_field(&tx, id, F_GROUP_BY, &by.to_string(), by.clone())?;
    tx.commit()?;
    Ok(())
}

/// Deletes a folder. What it holds takes its place in the folder it was in; no smart playlist is
/// deleted.
pub fn delete_folder(conn: &Connection, id: &FolderId) -> Result<(), Error> {
    let tx = conn.unchecked_transaction()?;
    let folders = folders(&tx, &library_tags(&tx)?)?;
    find(&folders, id)?;
    let parent = parents(&folders).get(id).copied().flatten().cloned();
    let me = SmartItem::Folder { id: id.clone() };
    let held = level(&tx, &folders, Some(id))?;
    let mut around = level(&tx, &folders, parent.as_ref())?;
    let at = around
        .iter()
        .position(|p| p.item == me)
        .unwrap_or(around.len());
    around.retain(|p| p.item != me);
    let mut ops = Batch::new(&tx)?;
    let held: Vec<&SmartItem> = held.iter().map(|p| &p.item).collect();
    put_all(&tx, parent.as_ref(), &around, at, &held, &mut ops)?;
    let (uid, scope, ..) = item_row(&tx, &me)?;
    tx.execute("DELETE FROM smart_folders WHERE uid = ?1", params![uid])?;
    if scope == "shared" {
        ops.smart_folder_deleted(&uid);
    }
    ops.commit(&tx)?;
    tx.commit()?;
    Ok(())
}

/// Moves a playlist or a folder into `parent` (the top for `None`), at `place` there. Refused: a
/// "Group by" folder as the parent, and a folder into itself.
pub fn move_item(
    conn: &Connection,
    item: &SmartItem,
    parent: Option<&FolderId>,
    place: &Place,
) -> Result<(), Error> {
    let tx = conn.unchecked_transaction()?;
    let folders = folders(&tx, &library_tags(&tx)?)?;
    item_row(&tx, item)?;
    check_holds(&folders, parent)?;
    if let (SmartItem::Folder { id }, Some(parent)) = (item, parent)
        && (id == parent || above(&parents(&folders), parent).contains(&id))
    {
        return Err(Error::Msg("A folder cannot be put inside itself.".into()));
    }
    let mut level = level(&tx, &folders, parent)?;
    level.retain(|p| p.item != *item);
    let index_of = |wanted: &SmartItem| {
        level
            .iter()
            .position(|p| p.item == *wanted)
            .ok_or_else(|| Error::Msg("What it was put next to is no longer there.".into()))
    };
    let at = match place {
        Place::First => 0,
        Place::Last => level.len(),
        Place::Before { item } => index_of(item)?,
        Place::After { item } => index_of(item)? + 1,
    };
    let mut ops = Batch::new(&tx)?;
    put_all(&tx, parent, &level, at, &[item], &mut ops)?;
    ops.commit(&tx)?;
    tx.commit()?;
    Ok(())
}

// ---- shared or only here ------------------------------------------------------------------------

/// A tag only this device has that a folder groups by.
struct LocalBranch {
    uid: String,
    /// Its row, to share it.
    row: i64,
    name: String,
}

/// The tags only this device has among the ones a folder groups by; none for one made by hand.
fn local_branches(conn: &Connection, folder: &str) -> Result<Vec<LocalBranch>, Error> {
    let group_by: Option<String> = conn.query_row(
        "SELECT group_by FROM smart_folders WHERE uid = ?1",
        params![folder],
        |r| r.get(0),
    )?;
    let mut out = Vec::new();
    for uid in stored_branches(group_by.as_deref()).unwrap_or_default() {
        let local: Option<(i64, String)> = conn
            .query_row(
                "SELECT id, name FROM tags WHERE uid = ?1 AND scope = 'local'",
                params![uid],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        if let Some((row, name)) = local {
            out.push(LocalBranch { uid, row, name });
        }
    }
    Ok(out)
}

fn folder_name(conn: &Connection, uid: &str) -> Result<String, Error> {
    Ok(conn.query_row(
        "SELECT name FROM smart_folders WHERE uid = ?1",
        params![uid],
        |r| r.get(0),
    )?)
}

/// What sharing a folder would send: the tags it groups by that only this device has each need a
/// choice first.
pub fn share_preview(conn: &Connection, id: &FolderId) -> Result<SharePreview, Error> {
    let (uid, ..) = item_row(conn, &SmartItem::Folder { id: id.clone() })?;
    let local_tags = local_branches(conn, &uid)?
        .into_iter()
        .map(|branch| {
            Ok(LocalTagUse {
                id: branch.row,
                songs: share::song_count(conn, TAGS, branch.row)?,
                tag: branch.name,
            })
        })
        .collect::<Result<_, Error>>()?;
    Ok(SharePreview {
        name: folder_name(conn, &uid)?,
        songs: 0,
        local_tags,
    })
}

/// Makes a folder only this device has shared, with the folders it is in. What is in it stays as
/// it is. Every tag it groups by that only this device has needs a choice in `tags` (by tag
/// name): shared along, or no longer grouped by.
pub fn share(
    conn: &Connection,
    id: &FolderId,
    tags: &BTreeMap<String, TagChoice>,
) -> Result<(), Error> {
    let tx = conn.unchecked_transaction()?;
    let (uid, scope, ..) = item_row(&tx, &SmartItem::Folder { id: id.clone() })?;
    if scope == "shared" {
        return Ok(());
    }
    let mut ops = Batch::new(&tx)?;
    let mut dropped: Vec<String> = Vec::new();
    for branch in local_branches(&tx, &uid)? {
        match tags.get(&branch.name) {
            Some(TagChoice::Share) => share::share_row(&tx, TAGS, branch.row, &mut ops)?,
            Some(TagChoice::Remove) => dropped.push(branch.uid),
            None => {
                return Err(Error::Msg(format!(
                    "Choose what to do with the local tag “{}” first.",
                    branch.name
                )));
            }
        }
    }
    if !dropped.is_empty() {
        let group_by: Option<String> = tx.query_row(
            "SELECT group_by FROM smart_folders WHERE uid = ?1",
            params![uid],
            |r| r.get(0),
        )?;
        let kept: Vec<String> = stored_branches(group_by.as_deref())
            .unwrap_or_default()
            .into_iter()
            .filter(|branch| !dropped.contains(branch))
            .collect();
        if kept.is_empty() {
            return Err(Error::Msg(
                "A “Group by” folder needs a tag to group by. Share one of its tags too.".into(),
            ));
        }
        tx.execute(
            "UPDATE smart_folders SET group_by = ?2 WHERE uid = ?1",
            params![uid, json!(kept).to_string()],
        )?;
    }
    share_folder(&tx, &uid, &mut ops)?;
    ops.commit(&tx)?;
    apply::settle(&tx, &mut BTreeSet::new())?;
    tx.commit()?;
    Ok(())
}

/// The shared folders and smart playlists directly in a folder, in order.
fn shared_in(
    conn: &Connection,
    folders: &[Folder],
    id: &FolderId,
) -> Result<Vec<(SmartItem, String)>, Error> {
    let mut out = Vec::new();
    for placed in level(conn, folders, Some(id))? {
        let (_, scope, ..) = item_row(conn, &placed.item)?;
        if scope == "shared" {
            let name = match &placed.item {
                SmartItem::Folder { id } => folder_name(conn, &id.0)?,
                SmartItem::List { id } => conn.query_row(
                    "SELECT name FROM smart_playlists WHERE id = ?1",
                    params![id.0],
                    |r| r.get(0),
                )?,
            };
            out.push((placed.item, name));
        }
    }
    Ok(out)
}

/// What making a folder private takes away from others, and what leaves it.
pub fn private_preview(conn: &Connection, id: &FolderId) -> Result<PrivatePreview, Error> {
    let folders = folders(conn, &library_tags(conn)?)?;
    let folder = find(&folders, id)?;
    Ok(PrivatePreview {
        name: folder.name.clone(),
        used_by: Vec::new(),
        moves_out: shared_in(conn, &folders, id)?
            .into_iter()
            .map(|(_, name)| name)
            .collect(),
    })
}

/// Makes a shared folder private: everyone else loses it (a `_delete`), and this device keeps it
/// under a new uid with what only this device has in it. What is shared in it comes after it in
/// the folder it is in, here as everywhere else.
pub fn make_private(conn: &Connection, id: &FolderId) -> Result<(), Error> {
    let tx = conn.unchecked_transaction()?;
    let folders = folders(&tx, &library_tags(&tx)?)?;
    let folder = find(&folders, id)?;
    if folder.scope != ItemScope::Shared {
        return Ok(());
    }
    let parent = parents(&folders).get(id).copied().flatten().cloned();
    let me = SmartItem::Folder { id: id.clone() };
    let leaving = shared_in(&tx, &folders, id)?;
    let around = level(&tx, &folders, parent.as_ref())?;
    let after = around
        .iter()
        .position(|p| p.item == me)
        .map_or(around.len(), |at| at + 1);
    let mut ops = Batch::new(&tx)?;
    let leaving: Vec<&SmartItem> = leaving.iter().map(|(item, _)| item).collect();
    put_all(&tx, parent.as_ref(), &around, after, &leaving, &mut ops)?;
    ops.smart_folder_deleted(&id.0);
    let fresh = FolderId(new_uid());
    tx.execute(
        "UPDATE smart_folders SET uid = ?2, scope = 'local' WHERE uid = ?1",
        params![id.0, fresh.0],
    )?;
    tx.execute(
        "UPDATE smart_folders SET parent = ?2 WHERE parent = ?1",
        params![id.0, fresh.0],
    )?;
    tx.execute(
        "UPDATE smart_playlists SET folder = ?2 WHERE folder = ?1",
        params![id.0, fresh.0],
    )?;
    rewrite_chosen(&tx, &id.0, |key| key.in_folder(id, &fresh))?;
    ops.commit(&tx)?;
    tx.commit()?;
    Ok(())
}

// ---- tags the folders group by ------------------------------------------------------------------

/// Changes the stored branches of every folder that groups by tag `uid`, as `change` says. With
/// `ops`, shared ones say so in the log.
fn rewrite_branches(
    conn: &Connection,
    uid: &str,
    ops: Option<&mut Batch>,
    change: impl Fn(Vec<String>) -> Vec<String>,
) -> Result<(), Error> {
    if uid.is_empty() {
        return Ok(());
    }
    let rows: Vec<(String, String, String)> = conn
        .prepare("SELECT uid, scope, group_by FROM smart_folders WHERE instr(group_by, ?1) > 0")?
        .query_map(params![uid], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<Result<_, _>>()?;
    let mut ops = ops;
    for (folder, scope, group_by) in rows {
        let Some(old) = stored_branches(Some(&group_by)) else {
            continue;
        };
        let new = json!(change(old));
        conn.execute(
            "UPDATE smart_folders SET group_by = ?2 WHERE uid = ?1",
            params![folder, new.to_string()],
        )?;
        if scope == "shared"
            && let Some(ops) = ops.as_deref_mut()
        {
            ops.smart_folder(&folder, F_GROUP_BY, new);
        }
    }
    Ok(())
}

/// The tag `from` became `to` (merged, made private, taken over): folders grouped by it follow, and so
/// do the computed playlists chosen for an export.
pub fn repoint_tag(
    conn: &Connection,
    from: &str,
    to: &str,
    ops: Option<&mut Batch>,
) -> Result<(), Error> {
    rewrite_branches(conn, from, ops, |old| {
        moved(old, |uid| if uid == from { to.to_owned() } else { uid })
    })?;
    rewrite_chosen(conn, from, |key| key.repointed(from, to))
}

/// Changes the computed playlists chosen for an export whose key has `uid` in it, as `change`
/// says.
fn rewrite_chosen(
    conn: &Connection,
    uid: &str,
    change: impl Fn(ComputedKey) -> ComputedKey,
) -> Result<(), Error> {
    let chosen: Vec<(String, String)> = conn
        .prepare(
            "SELECT destination, computed FROM export_selections WHERE instr(computed, ?1) > 0",
        )?
        .query_map(params![uid], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    for (destination, computed) in chosen {
        let keys: Vec<ComputedKey> = serde_json::from_str(&computed).unwrap_or_default();
        let keys: Vec<ComputedKey> = keys.into_iter().map(&change).collect();
        conn.execute(
            "UPDATE export_selections SET computed = ?2 WHERE destination = ?1",
            params![destination, json!(keys).to_string()],
        )?;
    }
    Ok(())
}

/// The tag is made private: shared folders stop grouping by it, here as everywhere else.
pub fn drop_branch(conn: &Connection, uid: &str, ops: &mut Batch) -> Result<(), Error> {
    rewrite_branches(conn, uid, Some(ops), |old| {
        old.into_iter().filter(|branch| branch != uid).collect()
    })
}

/// The branches each replaced by `f` of it; ones that end up the same are kept once.
fn moved(old: Vec<String>, mut f: impl FnMut(String) -> String) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for uid in old {
        let uid = f(uid);
        if !out.contains(&uid) {
            out.push(uid);
        }
    }
    out
}

/// A register's `group_by` with every tag that was merged into another replaced by what it became.
pub fn follow_merges(conn: &Connection, group_by: Value) -> Result<Value, Error> {
    let Some(old) = branches_of(Some(&group_by)) else {
        return Ok(group_by);
    };
    let targets: HashMap<String, String> = old
        .iter()
        .map(|uid| Ok((uid.clone(), state::merge_target(conn, "tag", uid)?)))
        .collect::<Result<_, Error>>()?;
    Ok(json!(moved(old, |uid| targets
        .get(&uid)
        .cloned()
        .unwrap_or(uid))))
}

// ---- the log ------------------------------------------------------------------------------------

/// Brings the rows of these folders in line with their registers.
pub fn materialize_folders(conn: &Connection, uids: &BTreeSet<String>) -> Result<(), Error> {
    for uid in uids {
        materialize_folder(conn, uid)?;
    }
    Ok(())
}

/// Brings a folder's row in line with its registers. A folder only on this device is left alone.
fn materialize_folder(conn: &Connection, uid: &str) -> Result<(), Error> {
    let scope: Option<String> = conn
        .query_row(
            "SELECT scope FROM smart_folders WHERE uid = ?1",
            params![uid],
            |r| r.get(0),
        )
        .optional()?;
    if scope.is_some_and(|scope| scope != "shared") {
        return Ok(());
    }
    if state::is_dead(conn, E_SMART_FOLDER, uid)? {
        conn.execute("DELETE FROM smart_folders WHERE uid = ?1", params![uid])?;
        return Ok(());
    }
    let Some(name) = state::get_str(conn, E_SMART_FOLDER, uid, F_NAME)? else {
        return Ok(());
    };
    let group_by = state::get(conn, E_SMART_FOLDER, uid, F_GROUP_BY)?
        .filter(Value::is_array)
        .map(|by| follow_merges(conn, by))
        .transpose()?;
    conn.execute(
        "INSERT INTO smart_folders (uid, name, parent, pos, group_by, scope)
         VALUES (?1, ?2, ?3, ?4, ?5, 'shared')
         ON CONFLICT(uid) DO UPDATE SET name = excluded.name, parent = excluded.parent,
             pos = excluded.pos, group_by = excluded.group_by",
        params![
            uid,
            name,
            state::get_str(conn, E_SMART_FOLDER, uid, F_PARENT)?,
            state::get_str(conn, E_SMART_FOLDER, uid, F_POS)?,
            group_by.map(|by| by.to_string()),
        ],
    )?;
    Ok(())
}

/// Every folder the registers name has its row.
pub fn materialize_all_folders(conn: &Connection) -> Result<(), Error> {
    let uids: BTreeSet<String> = conn
        .prepare("SELECT DISTINCT id FROM op_state WHERE e = ?1")?
        .query_map(params![E_SMART_FOLDER], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    materialize_folders(conn, &uids)
}

/// Sets a shared smart playlist's folder and place from its registers. One with no register yet
/// keeps what it has.
pub fn materialize_place(conn: &Connection, uid: &str) -> Result<(), Error> {
    if let Some(folder) = state::get(conn, E_SMART_PLAYLIST, uid, F_FOLDER)? {
        conn.execute(
            "UPDATE smart_playlists SET folder = ?2 WHERE uid = ?1 AND scope = 'shared'",
            params![uid, folder.as_str()],
        )?;
    }
    if let Some(pos) = state::get_str(conn, E_SMART_PLAYLIST, uid, F_POS)? {
        conn.execute(
            "UPDATE smart_playlists SET pos = ?2 WHERE uid = ?1 AND scope = 'shared'",
            params![uid, pos],
        )?;
    }
    Ok(())
}

/// The fields of a row that the registers do not hold with the same value; one that is empty and
/// was never set is left out.
fn unsaid(
    conn: &Connection,
    entity: &str,
    uid: &str,
    fields: Vec<(&'static str, Value)>,
) -> Result<Vec<(&'static str, Value)>, Error> {
    let mut out = Vec::new();
    for (field, value) in fields {
        let held = state::get(conn, entity, uid, field)?;
        if held.unwrap_or(Value::Null) != value {
            out.push((field, value));
        }
    }
    Ok(out)
}

/// Ops for where a smart playlist is, as it becomes shared.
pub fn publish_place(conn: &Connection, uid: &str, ops: &mut Batch) -> Result<(), Error> {
    let row: Option<(Option<String>, Option<String>)> = conn
        .query_row(
            "SELECT folder, pos FROM smart_playlists WHERE uid = ?1",
            params![uid],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((folder, pos)) = row else {
        return Ok(());
    };
    if let Some(folder) = &folder {
        share_folder(conn, folder, ops)?;
    }
    let fields = vec![(F_FOLDER, json!(folder)), (F_POS, json!(pos))];
    for (field, value) in unsaid(conn, E_SMART_PLAYLIST, uid, fields)? {
        ops.placed(E_SMART_PLAYLIST, uid, field, value);
    }
    Ok(())
}

/// Ops for a shared folder's fields the registers do not hold yet.
pub fn publish_folder(conn: &Connection, uid: &str, ops: &mut Batch) -> Result<(), Error> {
    type Row = (String, Option<String>, Option<String>, Option<String>);
    let (name, parent, pos, group_by): Row = conn.query_row(
        "SELECT name, parent, pos, group_by FROM smart_folders WHERE uid = ?1",
        params![uid],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;
    let group_by: Option<Value> = group_by.and_then(|g| serde_json::from_str(&g).ok());
    let fields = vec![
        (F_NAME, json!(name)),
        (F_PARENT, json!(parent)),
        (F_POS, json!(pos)),
        (F_GROUP_BY, group_by.unwrap_or_default()),
    ];
    for (field, value) in unsaid(conn, E_SMART_FOLDER, uid, fields)? {
        ops.smart_folder(uid, field, value);
    }
    Ok(())
}

/// Ops for every shared folder, as the library is shared for the first time.
pub fn publish_folders(conn: &Connection, ops: &mut Batch) -> Result<(), Error> {
    let shared: Vec<String> = conn
        .prepare("SELECT uid FROM smart_folders WHERE scope = 'shared'")?
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    for uid in shared {
        publish_folder(conn, &uid, ops)?;
    }
    Ok(())
}

/// Makes a folder only this device has shared, and the ones it is in, because something shared is
/// in it: the others could not place that otherwise.
fn share_folder(conn: &Connection, uid: &str, ops: &mut Batch) -> Result<(), Error> {
    let mut at = Some(uid.to_owned());
    while let Some(uid) = at.take() {
        let shared = conn.execute(
            "UPDATE smart_folders SET scope = 'shared' WHERE uid = ?1 AND scope <> 'shared'",
            params![uid],
        )?;
        if shared > 0 {
            publish_folder(conn, &uid, ops)?;
            at = conn.query_row(
                "SELECT parent FROM smart_folders WHERE uid = ?1",
                params![uid],
                |r| r.get(0),
            )?;
        }
    }
    Ok(())
}

/// Leaving a library, keeping a copy: the folders become this device's own, under new uids like
/// everything else that is kept.
pub fn keep_as_own(conn: &Connection) -> Result<(), Error> {
    let shared: Vec<String> = conn
        .prepare("SELECT uid FROM smart_folders WHERE scope = 'shared'")?
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    for old in shared {
        let fresh = new_uid();
        conn.execute(
            "UPDATE smart_folders SET uid = ?2, scope = 'local' WHERE uid = ?1",
            params![old, fresh],
        )?;
        conn.execute(
            "UPDATE smart_folders SET parent = ?2 WHERE parent = ?1",
            params![old, fresh],
        )?;
        conn.execute(
            "UPDATE smart_playlists SET folder = ?2 WHERE folder = ?1",
            params![old, fresh],
        )?;
    }
    Ok(())
}

// ---- databases from before folders --------------------------------------------------------------

/// Gives every smart playlist a place, in the order they were listed in: by name. A device in a
/// shared library says so with the earliest clocks, so a device that joins later has them in the
/// same order, and a move made on any device wins over it.
pub fn place_by_name(conn: &Connection) -> Result<(), Error> {
    let rows: Vec<(i64, Option<String>, String)> = conn
        .prepare("SELECT id, uid, scope FROM smart_playlists ORDER BY name COLLATE NOCASE, uid")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<Result<_, _>>()?;
    let mut fields = Vec::new();
    for ((id, uid, scope), pos) in rows.iter().zip(frac::spread(None, None, rows.len())) {
        conn.execute(
            "UPDATE smart_playlists SET pos = ?2 WHERE id = ?1",
            params![id, pos],
        )?;
        if scope == "shared"
            && let Some(uid) = uid
        {
            fields.push(Field {
                e: E_SMART_PLAYLIST.to_owned(),
                id: uid.clone(),
                f: F_POS.to_owned(),
                val: json!(pos),
            });
        }
    }
    if !fields.is_empty() && write::active(conn)? {
        write::stamp_early(conn, &fields)?;
    }
    Ok(())
}
