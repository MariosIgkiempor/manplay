import type { SmartFolderId, SmartItem, SmartNode, SmartPlace } from "#/lib/api.ts";
import type { DropSide, DropVerdict } from "#/lib/drag-drop.ts";
import type { GroupRows } from "#/lib/sidebar-hold.ts";
import type { SmartMove } from "#/lib/use-smart.ts";

/**
 * The smart playlists' tree as rows: the sidebar draws them, Perform's highlight walks them and a
 * phone lists them a level at a time. Where each list is was decided by the backend (`SmartNode`);
 * this says which rows show and where a dragged one may go.
 */

/** Names a folder's row, one someone made or a group worked out from tags, as Perform's address does. */
export type SmartFoldKey = `folder:${string}` | `group:${string}`;
export type SmartRowKey = `smart:${number}` | SmartFoldKey;

export type SmartFoldNode = Exclude<SmartNode, { type: "list" }>;

export function smartFoldKey(node: SmartFoldNode): SmartFoldKey {
	return node.type === "folder" ? `folder:${node.id}` : `group:${node.key}`;
}

export function smartRowKey(node: SmartNode): SmartRowKey {
	return node.type === "list" ? `smart:${node.id}` : smartFoldKey(node);
}

/** What directly holds a row. */
export type SmartHome =
	| { kind: "top" }
	/** A hand-made folder. */
	| { kind: "folder"; id: SmartFolderId; name: string }
	/** A "Group by" folder, at any depth: its tags put the row there, and nothing can be put beside it. */
	| { kind: "claimed" };

export interface SmartRow {
	key: SmartRowKey;
	node: SmartNode;
	/** The folders and groups it is in, outermost first. */
	within: readonly SmartFoldKey[];
	home: SmartHome;
}

function homeIn(node: SmartFoldNode): SmartHome {
	return node.type === "folder" && node.kind.kind === "hand"
		? { kind: "folder", id: node.id, name: node.name }
		: { kind: "claimed" };
}

/** Every row of the tree in the order it is drawn, each folder before what it holds. */
export function smartRows(
	nodes: readonly SmartNode[],
	home: SmartHome = { kind: "top" },
	within: readonly SmartFoldKey[] = [],
): SmartRow[] {
	return nodes.flatMap((node): SmartRow[] => {
		const row: SmartRow = { key: smartRowKey(node), node, within, home };
		return node.type === "list"
			? [row]
			: [row, ...smartRows(node.children, homeIn(node), [...within, smartFoldKey(node)])];
	});
}

/** The smart playlists at or below `node`, by id, in the order they are listed. */
export function listsWithin(node: SmartNode): number[] {
	return node.type === "list" ? [node.id] : node.children.flatMap(listsWithin);
}

/**
 * The `rows` that show: those whose folders are all open. The open page's row (`current`) never
 * folds out of sight: inside a folded folder it shows with the folders it is in, and it is all that
 * shows of a folded section (`which`).
 */
export function shownRows<Row extends { key: string; within: readonly string[] }>(
	rows: readonly Row[],
	which: GroupRows,
	open: ReadonlySet<string>,
	current: string | null,
): Row[] {
	const holding = new Set(rows.find((row) => row.key === current)?.within);
	return rows.filter(
		(row) =>
			(which === "all" && row.within.every((folder) => open.has(folder))) ||
			(which !== "none" && (row.key === current || holding.has(row.key))),
	);
}

/** What `node` is moved as; `null` for a group, which its lists' tags make. */
function itemOf(node: SmartNode): SmartItem | null {
	switch (node.type) {
		case "list":
			return { kind: "list", id: node.id };
		case "folder":
			return { kind: "folder", id: node.id };
		case "group":
			return null;
	}
}

const TOP: SmartHome = { kind: "top" };

function sameHome(a: SmartHome, b: SmartHome): boolean {
	return a.kind === b.kind && (a.kind !== "folder" || (b.kind === "folder" && a.id === b.id));
}

/** Where something dropped on `side` of `target` goes, as `smartDropFor` reads them. */
function homeOfDrop(target: SmartRow | null, side: DropSide): SmartHome | null {
	if (target === null) {
		return TOP;
	}
	if (side !== "into") {
		return target.home;
	}
	return target.node.type === "list" ? null : homeIn(target.node);
}

/** What a drop does, and whether it only changes the order where the item is already. */
export interface SmartDrop {
	move: SmartMove;
	reorders: boolean;
	verdict: DropVerdict;
}

/** Whether `moved` can go into `home`, a drop on `side` of `target`. */
function canGo(moved: SmartRow, target: SmartRow | null, side: DropSide, home: SmartHome): boolean {
	if (home.kind === "claimed" || (moved.home.kind === "claimed" && home.kind === "top")) {
		return false;
	}
	if (target === null) {
		return true;
	}
	const inside = side === "into" ? [...target.within, target.key] : target.within;
	return moved.key !== target.key && !inside.some((key) => key === moved.key);
}

/**
 * What dropping `moved` on `side` of `target` (`null`: the section's heading) does, or `null` where
 * it cannot go: into or among what a "Group by" folder holds, a folder into itself, out to the top
 * for a list its tags put in a "Group by" folder, and back where it already is.
 */
export function smartDropFor(
	moved: SmartRow,
	target: SmartRow | null,
	side: DropSide,
): SmartDrop | null {
	const item = itemOf(moved.node);
	const home = homeOfDrop(target, side);
	if (item === null || home === null || !canGo(moved, target, side, home)) {
		return null;
	}
	const beside = target === null || side === "into" ? null : itemOf(target.node);
	const reorders = sameHome(moved.home, home);
	if (beside === null && reorders) {
		return null;
	}
	const [parent, verb] =
		home.kind === "folder"
			? [home.id, `Move into “${home.name}”`]
			: [null, "Move to the top level"];
	return {
		move: {
			item,
			parent,
			place: beside === null || side === "into" ? { at: "last" } : { at: side, item: beside },
		},
		reorders,
		// Among its own neighbours the list already shows it in its new place.
		verdict: { accepts: true, verb: reorders ? "" : verb },
	};
}

/** Over the top or bottom edge of a hand-made folder a drag goes beside it, over its middle into it. */
export function smartDropSide(target: SmartNode, share: number, opensBelow: boolean): DropSide {
	if (target.type !== "folder" || target.kind.kind !== "hand") {
		return share < 0.5 ? "before" : "after";
	}
	if (share < 0.25) {
		return "before";
	}
	// What an open folder holds is right under it: dropping low on it goes in among that.
	return share > 0.75 && !opensBelow ? "after" : "into";
}

const isItem = (node: SmartNode, item: SmartItem) => {
	const own = itemOf(node);
	return own?.kind === item.kind && own.id === item.id;
};

/** The tree without `item`, and without the groups it leaves empty. */
function without(nodes: readonly SmartNode[], item: SmartItem): SmartNode[] {
	return nodes.flatMap((node): SmartNode[] => {
		if (isItem(node, item)) {
			return [];
		}
		if (node.type === "list") {
			return [node];
		}
		const children = without(node.children, item);
		return node.type === "group" && children.length === 0 ? [] : [{ ...node, children }];
	});
}

function placed(nodes: readonly SmartNode[], moved: SmartNode, place: SmartPlace): SmartNode[] {
	if (place.at === "first") {
		return [moved, ...nodes];
	}
	const beside = "item" in place ? nodes.findIndex((node) => isItem(node, place.item)) : -1;
	const at = beside === -1 ? nodes.length : beside + (place.at === "after" ? 1 : 0);
	return nodes.toSpliced(at, 0, moved);
}

/**
 * The tree with `move` done, drawn at once while the backend carries it out. The backend's answer
 * takes its place: it may name a list anew or give one put at the top to a "Group by" folder.
 */
export function movedInTree(nodes: readonly SmartNode[], move: SmartMove): SmartNode[] {
	const moved = smartRows(nodes).find((row) => isItem(row.node, move.item))?.node;
	if (moved === undefined) {
		return [...nodes];
	}
	const put = (level: readonly SmartNode[], parent: SmartFolderId | null): SmartNode[] => {
		const inside = level.map(
			(node): SmartNode =>
				node.type === "folder" ? { ...node, children: put(node.children, node.id) } : node,
		);
		return parent === move.parent ? placed(inside, moved, move.place) : inside;
	};
	return put(without(nodes, move.item), null);
}
