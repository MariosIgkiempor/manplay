/**
 * The fake backend's smart playlist folders: the made-up tree, the edits to it and what they
 * refuse, as `smart_tree.rs` and `smart_tree/store.rs` answer. `resolveSmartTree` runs every case
 * in `smart-tree-cases.json`, which Rust runs too.
 */
import {
	type NamePart,
	type NameTemplate,
	type SmartFolderId,
	type SmartFolderKind,
	type SmartItem,
	type SmartListing,
	type SmartNode,
	type SmartPlace,
	smartFolderIdSchema,
} from "#/lib/api.ts";
import {
	GENERATED,
	namePartsBeside,
	nameText,
	type SaidTags,
	slotParts,
} from "#/lib/smart-name.ts";
import { isUnknownTag } from "#/lib/smart-rules.ts";
import { TAG_SEP } from "#/lib/tag-tree.ts";

export interface FakeSmartFolder {
	id: SmartFolderId;
	name: string;
	parent: SmartFolderId | null;
	/** Sorts it among its neighbors; `null` when it was never given a place. */
	pos: string | null;
	kind: SmartFolderKind;
}

type PlacedPlaylist = Pick<SmartListing, "id" | "name" | "nameParts" | "naming" | "rules"> & {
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

function tagsIn(parts: readonly NamePart[]): string[] {
	return parts.flatMap((part) => ("tag" in part ? [part.tag] : []));
}

/** Where tags are in the tag tree, unknown ones last. */
function tagPlaces(parts: readonly NamePart[]): Order {
	return tagsIn(parts).map((tag) => [
		isUnknownTag(tag),
		tag.split(TAG_SEP).map((level) => level.toLowerCase()),
	]);
}

interface Claimed {
	steps: { branch: number; parts: NamePart[] }[];
	order: Order;
	node: SmartNode;
}

function claimed(
	list: PlacedPlaylist,
	by: readonly string[],
	templates: readonly NameTemplate[],
): Claimed {
	const said = new Set<string>();
	const steps = by.flatMap((tag, branch) => {
		const parts = slotParts(list.rules, tag, said);
		for (const filled of tagsIn(parts)) {
			said.add(filled);
		}
		return parts.length > 0 ? [{ branch, parts }] : [];
	});
	const left = namePartsBeside(list.rules, GENERATED, [], said) ?? [];
	const labelParts = namePartsBeside(list.rules, list.naming, templates, said) ?? list.nameParts;
	return {
		steps,
		order: [tagPlaces(left), list.name.toLowerCase(), String(list.id)],
		node: { type: "list", id: list.id, label: nameText(labelParts), labelParts },
	};
}

function grouped(within: string, lists: readonly Claimed[]): SmartNode[] {
	const groups = new Map<string, { order: Order; parts: NamePart[]; lists: Claimed[] }>();
	const leaves: Claimed[] = [];
	for (const list of lists) {
		const [step, ...steps] = list.steps;
		if (step === undefined) {
			leaves.push(list);
			continue;
		}
		const spelled = step.parts.map((part) => ("tag" in part ? part.tag : part.text)).join("");
		const key = `${within}/${spelled}`;
		const group = groups.get(key) ?? {
			order: [step.branch, tagPlaces(step.parts), key],
			parts: step.parts,
			lists: [],
		};
		group.lists.push({ ...list, steps });
		groups.set(key, group);
	}
	return [
		...[...groups]
			.sort(([, a], [, b]) => compareOrder(a.order, b.order))
			.map(
				([key, { parts, lists: inside }]): SmartNode => ({
					type: "group",
					key,
					name: nameText(parts),
					nameParts: parts,
					children: grouped(key, inside),
				}),
			),
		...leaves.sort((a, b) => compareOrder(a.order, b.order)).map((leaf) => leaf.node),
	];
}

type Child = { order: Order } & ({ folder: FakeSmartFolder } | { list: PlacedPlaylist });

const NOTHING_SAID: SaidTags = new Set();

/** Every folder and playlist where it belongs, each once (`smart_tree::resolve`). */
export function resolveSmartTree(
	folders: readonly FakeSmartFolder[],
	lists: readonly PlacedPlaylist[],
	templates: readonly NameTemplate[],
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
	const groupedFolders = (at: SmartFolderId | null): { id: SmartFolderId; first?: string }[] =>
		(children.get(at) ?? []).flatMap((child) => {
			if (!("folder" in child)) {
				return [];
			}
			const { id, kind } = child.folder;
			return kind.kind === "hand"
				? groupedFolders(id)
				: [{ id, ...(kind.by[0] !== undefined && { first: kind.by[0] }) }];
		});
	const claiming = groupedFolders(null);
	for (const list of lists) {
		const home =
			handMade(folders, list.folder) ??
			claiming.find(
				({ first }) => first !== undefined && slotParts(list.rules, first, NOTHING_SAID).length > 0,
			)?.id ??
			null;
		put(home, { order: neighborOrder(list.pos, list.name, String(list.id)), list });
	}
	const nodes = (at: SmartFolderId | null): SmartNode[] =>
		(children.get(at) ?? []).map((child): SmartNode => {
			if ("list" in child) {
				const { list } = child;
				return { type: "list", id: list.id, label: list.name, labelParts: list.nameParts };
			}
			const { id, name, kind } = child.folder;
			const inside =
				kind.kind === "hand"
					? nodes(id)
					: grouped(
							id,
							(children.get(id) ?? []).flatMap((c) =>
								"list" in c ? [claimed(c.list, kind.by, templates)] : [],
							),
						);
			return { type: "folder", id, name, kind, children: inside };
		});
	return nodes(null);
}

// ---- the edits ----------------------------------------------------------------------------------

/** What the made-up library holds that the folders are about. */
export interface FakeSmartLibrary {
	smartFolders: FakeSmartFolders;
	smart: readonly SmartListing[];
	nameTemplates: readonly NameTemplate[];
	tags: readonly { name: string }[];
}

export function smartTreeOf({ smartFolders, smart, nameTemplates }: FakeSmartLibrary): SmartNode[] {
	const lists = smart
		.filter((list) => !list.hidden)
		.map((list) => ({
			...list,
			...(smartFolders.places.get(list.id) ?? { folder: null, pos: null }),
			...(list.held && { naming: { kind: "byHand" } as const }),
		}));
	return resolveSmartTree(smartFolders.folders, lists, nameTemplates);
}

const isSame = (a: SmartItem, b: SmartItem) => a.kind === b.kind && a.id === b.id;

/** What is directly in `parent`, in order: at the top the playlists a "Group by" folder claims too. */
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

function folderOf(library: FakeSmartLibrary, id: SmartFolderId): FakeSmartFolder {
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

/** The "Group by" folder a playlist is in, by name. */
function claimedBy(nodes: readonly SmartNode[], list: number, by?: string): string | undefined {
	for (const node of nodes) {
		if (node.type === "list") {
			if (node.id === list) {
				return by;
			}
			continue;
		}
		const inside = node.type === "folder" && node.kind.kind === "grouped" ? node.name : by;
		const found = claimedBy(node.children, list, inside);
		if (found !== undefined) {
			return found;
		}
	}
	return undefined;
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
	} else if (parent === null) {
		const folder = claimedBy(smartTreeOf(library), item.id);
		if (folder !== undefined) {
			throw new Error(
				`“${folder}” holds this smart playlist by its tags. Put it in another folder to keep it out.`,
			);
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
