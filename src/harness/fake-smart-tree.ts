/**
 * The fake backend's smart playlist folders: the made-up tree, the edits to it and what they
 * refuse, as `smart_tree.rs` and `smart_tree/store.rs` answer. `resolveSmartTree` runs every case
 * in `smart-tree-cases.json`, which Rust runs too.
 */
import {
	computedKeySchema,
	type NamePart,
	type Scope,
	type SmartFolderId,
	type SmartFolderKind,
	type SmartItem,
	type SmartListing,
	type SmartNode,
	type SmartPlace,
	type SmartRules,
	smartFolderIdSchema,
	TAGS_BY_NAME,
	type TagOrder,
} from "#/lib/api.ts";
import { orderItems } from "#/lib/sidebar-order.ts";
import { nameText } from "#/lib/smart-name.ts";
import { isSmartFold } from "#/lib/smart-rows.ts";
import { TAG_SEP, type TagReach, tagLeaf } from "#/lib/tag-tree.ts";

export interface FakeSmartFolder {
	id: SmartFolderId;
	name: string;
	parent: SmartFolderId | null;
	/** Sorts it among its neighbors; `null` when it was never given a place. */
	pos: string | null;
	kind: SmartFolderKind;
	/** Shared unless it says so. */
	scope?: Scope;
}

/** A tag as a "Group by" folder reads it. */
export interface FakeLibraryTag {
	uid: string;
	path: string;
	hidden: boolean;
}

type PlacedPlaylist = Pick<SmartListing, "id" | "name" | "nameParts"> & {
	folder: SmartFolderId | null;
	pos: string | null;
};

/** What is kept of the tree: the folders, and where each smart playlist was put, by its id. */
export interface FakeSmartFolders {
	folders: FakeSmartFolder[];
	places: Map<number, Pick<PlacedPlaylist, "folder" | "pos">>;
}

type OrderPart = string | number | boolean | Order;
type Order = readonly OrderPart[];

const isNested = (part: OrderPart): part is Order => Array.isArray(part);

function comparePart(a: OrderPart, b: OrderPart): number {
	if (isNested(a) && isNested(b)) {
		return compareOrder(a, b);
	}
	return a === b ? 0 : a < b ? -1 : 1;
}

/** Part by part, and one that starts like the other but goes on comes after it, as in Rust. */
function compareOrder(a: Order, b: Order): number {
	for (const [index, part] of a.entries()) {
		const other = b[index];
		const compared = other === undefined ? 1 : comparePart(part, other);
		if (compared !== 0) {
			return compared;
		}
	}
	return a.length - b.length;
}

/** By place, the ones never placed after them by name, and ties by id. */
function neighborOrder(pos: string | null, name: string, id: string): Order {
	return [pos === null, pos ?? "", pos === null ? name.toLowerCase() : "", id];
}

/** The hand-made folder `id` names, if it is one. */
function handMade(
	folders: readonly FakeSmartFolder[],
	id: SmartFolderId | null,
): SmartFolderId | null {
	return folders.find((f) => f.id === id && f.kind.kind === "hand")?.id ?? null;
}

type Parents = Map<SmartFolderId, SmartFolderId | null>;

/** The folders `id` is in, innermost first; in a loop each once. */
function above(parents: Parents, id: SmartFolderId): SmartFolderId[] {
	const out: SmartFolderId[] = [];
	let at = parents.get(id) ?? null;
	while (at !== null && !out.includes(at)) {
		out.push(at);
		at = parents.get(at) ?? null;
	}
	return out;
}

/** The folder each folder is in; of a loop, the one with the lowest id is at the top. */
function parentsOf(folders: readonly FakeSmartFolder[]): Parents {
	const parents: Parents = new Map(folders.map((f) => [f.id, handMade(folders, f.parent)]));
	const lowest = folders
		.map((f) => f.id)
		.filter((id) => {
			const loop = above(parents, id);
			return loop.includes(id) && loop.every((other) => id <= other);
		});
	for (const id of lowest) {
		parents.set(id, null);
	}
	return parents;
}

/** `items` in the order of the tags they name, the rest after them as they came (`TagOrder::arrange`). */
export const inSentOrder = <Item>(
	items: readonly Item[],
	tagOf: (item: Item) => string,
	tagOrder: TagOrder,
): Item[] =>
	orderItems(
		items,
		(item) => tagOf(item).toLowerCase(),
		tagOrder.map((tag) => tag.toLowerCase()),
	);

/**
 * What is directly below each tag (by uid), in order, as `smart_tree::TagTree` nests them: a hidden
 * tag is there only for the tags below it that are not.
 */
function tagsBelow(
	tags: readonly FakeLibraryTag[],
	tagOrder: TagOrder,
): Map<string, FakeLibraryTag[]> {
	const byPath = new Map(tags.map((tag) => [tag.path.toLowerCase(), tag]));
	/** The nearest tag above: a level in between can be no tag. */
	const parentOf = (path: string): FakeLibraryTag | undefined => {
		const cut = path.lastIndexOf(TAG_SEP);
		const level = path.slice(0, cut).toLowerCase();
		return cut < 0 ? undefined : (byPath.get(level) ?? parentOf(level));
	};
	const listed = new Set<FakeLibraryTag>();
	for (const tag of tags.filter(({ hidden }) => !hidden)) {
		for (let at: FakeLibraryTag | undefined = tag; at && !listed.has(at); at = parentOf(at.path)) {
			listed.add(at);
		}
	}
	const orderOf = ({ path, uid }: FakeLibraryTag): Order => [
		path.split(TAG_SEP).map((level) => level.toLowerCase()),
		uid,
	];
	const below = new Map<string, FakeLibraryTag[]>();
	const byName = [...listed].sort((a, b) => compareOrder(orderOf(a), orderOf(b)));
	for (const tag of inSentOrder(byName, ({ path }) => path, tagOrder)) {
		const parent = parentOf(tag.path);
		if (parent !== undefined) {
			below.set(parent.uid, [...(below.get(parent.uid) ?? []), tag]);
		}
	}
	return below;
}

interface PickedTag {
	tag: FakeLibraryTag;
	reach: TagReach;
}

const pickedKey = (folder: SmartFolderId, picked: readonly PickedTag[]) =>
	[folder, ...picked.map(({ tag, reach }) => tag.uid + (reach === "tagOnly" ? "~" : ""))].join(".");

/** One row that asks for every picked tag, each once. */
function rulesOf(picked: readonly PickedTag[]): SmartRules {
	const paths = (picks: readonly PickedTag[]) => [...new Set(picks.map(({ tag }) => tag.path))];
	const tagOnly = paths(picked.filter(({ reach }) => reach === "tagOnly"));
	return { match: "all", rows: [{ kind: "tags", match: "all", tags: paths(picked), tagOnly }] };
}

/** What a "Group by" folder holds (`smart_tree::Grouping`); `by` are its branches' uids. */
function grouped(
	folder: SmartFolderId,
	by: readonly string[],
	tags: ReadonlyMap<string, readonly FakeLibraryTag[]>,
): SmartNode[] {
	const branch = (picked: readonly PickedTag[]): SmartNode[] => {
		const uid = by[picked.length];
		return uid === undefined ? [] : below(picked, uid);
	};
	const below = (picked: readonly PickedTag[], parent: string): SmartNode[] =>
		(tags.get(parent) ?? []).map((tag): SmartNode => {
			const inside = below(picked, tag.uid);
			if (inside.length === 0) {
				return value(picked, tag, "withSubtags");
			}
			const own: TagReach[] = tag.hidden ? [] : ["withSubtags", "tagOnly"];
			return {
				type: "group",
				key: `${pickedKey(folder, picked)}.${tag.uid}_`,
				...named([{ tag: tag.path, label: tagLeaf(tag.path) }]),
				children: [...own.map((reach) => value(picked, tag, reach)), ...inside],
			};
		});
	const value = (before: readonly PickedTag[], tag: FakeLibraryTag, reach: TagReach): SmartNode => {
		const picked = [...before, { tag, reach }];
		const key = pickedKey(folder, picked);
		const name = named(
			reach === "tagOnly"
				? [{ text: "No subtags" }]
				: [{ tag: tag.path, label: tagLeaf(tag.path) }],
		);
		return picked.length < by.length
			? { type: "group", key, ...name, children: branch(picked) }
			: { type: "computed", key: computedKeySchema.parse(key), ...name, rules: rulesOf(picked) };
	};
	return branch([]);
}

const named = (nameParts: NamePart[]) => ({ name: nameText(nameParts), nameParts });

type Child = { order: Order } & ({ folder: FakeSmartFolder } | { list: PlacedPlaylist });

/** The folders and playlists where they belong (`smart_tree::resolve`). */
export function resolveSmartTree(
	folders: readonly FakeSmartFolder[],
	lists: readonly PlacedPlaylist[],
	tags: readonly FakeLibraryTag[],
	tagOrder: TagOrder = TAGS_BY_NAME,
): SmartNode[] {
	const parents = parentsOf(folders);
	const children = new Map<SmartFolderId | null, Child[]>();
	const put = (parent: SmartFolderId | null, child: Child) => {
		const siblings = [...(children.get(parent) ?? []), child];
		children.set(
			parent,
			siblings.sort((a, b) => compareOrder(a.order, b.order)),
		);
	};
	for (const folder of folders) {
		const order = neighborOrder(folder.pos, folder.name, folder.id);
		put(parents.get(folder.id) ?? null, { order, folder });
	}
	for (const list of lists) {
		const order = neighborOrder(list.pos, list.name, String(list.id));
		put(handMade(folders, list.folder), { order, list });
	}
	const below = tagsBelow(tags, tagOrder);
	const uidOf = (path: string) => tags.find((tag) => tag.path === path)?.uid ?? [];
	const nodes = (at: SmartFolderId | null): SmartNode[] =>
		(children.get(at) ?? []).map((child): SmartNode => {
			if ("list" in child) {
				const { list } = child;
				return { type: "list", id: list.id, label: list.name, labelParts: list.nameParts };
			}
			const { id, name, kind, scope = "shared" } = child.folder;
			const inside = kind.kind === "hand" ? nodes(id) : grouped(id, kind.by.flatMap(uidOf), below);
			return { type: "folder", id, name, kind, scope, children: inside };
		});
	return nodes(null);
}

// ---- the edits ----------------------------------------------------------------------------------

/** What the made-up library holds that the folders are about. */
export interface FakeSmartLibrary {
	smartFolders: FakeSmartFolders;
	smart: readonly SmartListing[];
	tags: readonly { id: number; name: string; hidden: boolean }[];
}

/**
 * The library's tags with the levels above them, which the real library always has as tags; a
 * level that is none here is named by its path.
 */
function libraryTags(tags: FakeSmartLibrary["tags"]): FakeLibraryTag[] {
	const out = new Map<string, FakeLibraryTag>();
	for (const { id, name, hidden } of tags) {
		out.set(name.toLowerCase(), { uid: `tag-${id}`, path: name, hidden });
	}
	for (const { name } of tags) {
		const levels = name.split(TAG_SEP);
		for (let depth = levels.length - 1; depth > 0; depth -= 1) {
			const path = levels.slice(0, depth).join(TAG_SEP);
			if (!out.has(path.toLowerCase())) {
				const uid = `level-${path.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
				out.set(path.toLowerCase(), { uid, path, hidden: false });
			}
		}
	}
	return [...out.values()];
}

export function smartTreeOf(
	{ smartFolders, smart, tags }: FakeSmartLibrary,
	tagOrder: TagOrder = TAGS_BY_NAME,
): SmartNode[] {
	const lists = smart
		.filter((list) => !list.hidden)
		.map((list) => ({
			...list,
			...(smartFolders.places.get(list.id) ?? { folder: null, pos: null }),
		}));
	return resolveSmartTree(smartFolders.folders, lists, libraryTags(tags), tagOrder);
}

/** Every playlist of the tree with the folders and groups it is in, outermost first. */
export interface FakePlacedPlaylist {
	node: Extract<SmartNode, { type: "list" | "computed" }>;
	folders: NamePart[][];
}

export function placedPlaylists(
	nodes: readonly SmartNode[],
	folders: NamePart[][] = [],
): FakePlacedPlaylist[] {
	return nodes.flatMap((node) => {
		if (!isSmartFold(node)) {
			return [{ node, folders }];
		}
		const name = node.type === "group" ? node.nameParts : [{ text: node.name }];
		return placedPlaylists(node.children, [...folders, name]);
	});
}

const isSame = (a: SmartItem, b: SmartItem) => a.kind === b.kind && a.id === b.id;

/** What is directly in `parent`, in order, hidden playlists too. */
function levelOf(library: FakeSmartLibrary, parent: SmartFolderId | null): SmartItem[] {
	const { folders, places } = library.smartFolders;
	const parents = parentsOf(folders);
	const held: { order: Order; item: SmartItem }[] = [
		...folders
			.filter((f) => (parents.get(f.id) ?? null) === parent)
			.map((f) => ({
				order: neighborOrder(f.pos, f.name, f.id),
				item: { kind: "folder", id: f.id } as const,
			})),
		...library.smart
			.filter((s) => handMade(folders, places.get(s.id)?.folder ?? null) === parent)
			.map((s) => ({
				order: neighborOrder(places.get(s.id)?.pos ?? null, s.name, String(s.id)),
				item: { kind: "list", id: s.id } as const,
			})),
	];
	return held.sort((a, b) => compareOrder(a.order, b.order)).map(({ item }) => item);
}

/** Puts `items` in `parent` in this order. */
function lay(
	{ smartFolders: { folders, places } }: FakeSmartLibrary,
	parent: SmartFolderId | null,
	items: readonly SmartItem[],
): void {
	items.forEach((item, index) => {
		const pos = String(index).padStart(6, "0");
		if (item.kind === "list") {
			places.set(item.id, { folder: parent, pos });
			return;
		}
		const folder = folders.find((f) => f.id === item.id);
		if (folder) {
			folder.parent = parent;
			folder.pos = pos;
		}
	});
}

export function folderOf(library: FakeSmartLibrary, id: SmartFolderId): FakeSmartFolder {
	const folder = library.smartFolders.folders.find((f) => f.id === id);
	if (folder === undefined) {
		throw new Error("That folder no longer exists.");
	}
	return folder;
}

function checkHolds(library: FakeSmartLibrary, parent: SmartFolderId | null): void {
	const folder = parent === null ? null : folderOf(library, parent);
	if (folder?.kind.kind === "grouped") {
		throw new Error(`“${folder.name}” is filled by its tags. Nothing can be put in it by hand.`);
	}
}

function checkBranches(library: FakeSmartLibrary, by: readonly string[]): void {
	if (by.length === 0) {
		throw new Error("Choose at least one tag to group by.");
	}
	by.forEach((path, index) => {
		const known = library.tags.some(({ name }) => name === path || name.startsWith(`${path}/`));
		if (!known) {
			throw new Error(`There is no tag “${path}” to group by.`);
		}
		if (by.indexOf(path) !== index) {
			throw new Error(`“${path}” is chosen twice.`);
		}
	});
}

export function createSmartFolder(
	library: FakeSmartLibrary,
	name: string,
	parent: SmartFolderId | null,
	kind: SmartFolderKind,
): SmartFolderId {
	checkHolds(library, parent);
	if (kind.kind === "grouped") {
		checkBranches(library, kind.by);
	}
	const { folders } = library.smartFolders;
	const level = levelOf(library, parent);
	const numbers = folders.map((f) => Number(f.id.replace("folder-", "")));
	const id = smartFolderIdSchema.parse(`folder-${Math.max(0, ...numbers) + 1}`);
	folders.push({ id, name, parent, pos: null, kind });
	lay(library, parent, [...level, { kind: "folder", id }]);
	return id;
}

export function renameSmartFolder(
	library: FakeSmartLibrary,
	id: SmartFolderId,
	name: string,
): void {
	folderOf(library, id).name = name;
}

export function setSmartFolderGroupBy(
	library: FakeSmartLibrary,
	id: SmartFolderId,
	by: string[],
): void {
	const folder = folderOf(library, id);
	if (folder.kind.kind === "hand") {
		throw new Error(
			`“${folder.name}” holds what is put in it. Only a “Group by” folder groups by tags.`,
		);
	}
	checkBranches(library, by);
	folder.kind = { kind: "grouped", by };
}

/** Shares a folder or keeps it to this device; nothing else of it changes in a made-up library. */
export function setSmartFolderScope(
	library: FakeSmartLibrary,
	id: SmartFolderId,
	scope: Scope,
): void {
	folderOf(library, id).scope = scope;
}

export function deleteSmartFolder(library: FakeSmartLibrary, id: SmartFolderId): void {
	folderOf(library, id);
	const { smartFolders } = library;
	const parent = parentsOf(smartFolders.folders).get(id) ?? null;
	const held = levelOf(library, id);
	const around = levelOf(library, parent).flatMap((item) =>
		isSame(item, { kind: "folder", id }) ? held : [item],
	);
	smartFolders.folders = smartFolders.folders.filter((f) => f.id !== id);
	lay(library, parent, around);
}

/** Gives a playlist just made the place after everything at the top. */
export function placeLast(library: FakeSmartLibrary, id: number): void {
	const item: SmartItem = { kind: "list", id };
	const others = levelOf(library, null).filter((other) => !isSame(other, item));
	lay(library, null, [...others, item]);
}

export function moveSmartItem(
	library: FakeSmartLibrary,
	item: SmartItem,
	parent: SmartFolderId | null,
	place: SmartPlace,
): void {
	const { folders } = library.smartFolders;
	checkHolds(library, parent);
	if (item.kind === "folder") {
		folderOf(library, item.id);
		if (parent !== null && [parent, ...above(parentsOf(folders), parent)].includes(item.id)) {
			throw new Error("A folder cannot be put inside itself.");
		}
	}
	const level = levelOf(library, parent).filter((other) => !isSame(other, item));
	const beside = "item" in place ? level.findIndex((other) => isSame(other, place.item)) : 0;
	if (beside < 0) {
		throw new Error("What it was put next to is no longer there.");
	}
	const at = { first: 0, last: level.length, before: beside, after: beside + 1 }[place.at];
	lay(library, parent, level.toSpliced(at, 0, item));
}
