import type {
	ComputedKey,
	SmartFolderId,
	SmartItem,
	SmartNode,
	SmartPlace,
	SmartRules,
} from "#/lib/api.ts";
import type { DropSide, DropVerdict } from "#/lib/drag-drop.ts";
import type { GroupRows } from "#/lib/sidebar-hold.ts";
import type { SmartMove } from "#/lib/use-smart.ts";

/**
 * The smart playlists' tree as rows: the sidebar draws them, Perform's highlight walks them and a
 * phone lists them a level at a time. Where each playlist is was decided by the backend (`SmartNode`);
 * this says which rows show and where a dragged one may go.
 */

/** Names a folder's row, one someone made or a group worked out from tags, as Perform's address does. */
export type SmartFoldKey = `folder:${string}` | `group:${string}`;
/** Names a playlist's row: one of the user's own, or one a "Group by" folder works out. */
export type SmartListKey = `smart:${number}` | `computed:${string}`;
export type SmartRowKey = SmartListKey | SmartFoldKey;

export type SmartFoldNode = Extract<SmartNode, { children: SmartNode[] }>;

/** Whether `node` is a folder or a group, not a playlist. */
export const isSmartFold = (node: SmartNode): node is SmartFoldNode => "children" in node;

/** Whether `node` is a folder that holds a playlist per tag, not a group in one. */
export const isGroupByFolder = (node: SmartNode): boolean =>
	node.type === "folder" && node.kind.kind === "grouped";

export const computedRowKey = (key: ComputedKey): SmartListKey => `computed:${key}`;

export function smartFoldKey(node: SmartFoldNode): SmartFoldKey {
	return node.type === "folder" ? `folder:${node.id}` : `group:${node.key}`;
}

export function smartRowKey(node: SmartNode): SmartRowKey {
	switch (node.type) {
		case "list":
			return `smart:${node.id}`;
		case "computed":
			return computedRowKey(node.key);
		case "folder":
		case "group":
			return smartFoldKey(node);
	}
}

/** What directly holds a row. */
export type SmartHome =
	| { kind: "top" }
	/** A hand-made folder. */
	| { kind: "folder"; id: SmartFolderId; name: string }
	/** A "Group by" folder, at any depth: it holds what it works out, and nothing can be put there. */
	| { kind: "grouped" };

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
		: { kind: "grouped" };
}

/** Every row of the tree in the order it is drawn, each folder before what it holds. */
export function smartRows(
	nodes: readonly SmartNode[],
	home: SmartHome = { kind: "top" },
	within: readonly SmartFoldKey[] = [],
): SmartRow[] {
	return nodes.flatMap((node): SmartRow[] => {
		const row: SmartRow = { key: smartRowKey(node), node, within, home };
		return isSmartFold(node)
			? [row, ...smartRows(node.children, homeIn(node), [...within, smartFoldKey(node)])]
			: [row];
	});
}

/** The rows of the rules of every playlist a "Group by" folder works out at or below `nodes`. */
const computedRows = (nodes: readonly SmartNode[]): SmartRules["rows"] =>
	nodes.flatMap((node) => {
		if (node.type === "computed") {
			return node.rules.rows;
		}
		return isSmartFold(node) ? computedRows(node.children) : [];
	});

/**
 * What picks the songs of the playlists at or below `node`, in the order they are listed;
 * `ownRules` has the rules of the user's own, by id. What a "Group by" folder works out is one set
 * of rules, as each of its playlists is a single row: one can hold hundreds of them, too many to
 * ask for one by one.
 */
export function rulesWithin(
	node: SmartNode,
	ownRules: (id: number) => SmartRules | undefined,
): SmartRules[] {
	switch (node.type) {
		case "list": {
			const rules = ownRules(node.id);
			return rules === undefined ? [] : [rules];
		}
		case "computed":
			return [node.rules];
		case "folder":
		case "group": {
			if (homeIn(node).kind === "folder") {
				return node.children.flatMap((child) => rulesWithin(child, ownRules));
			}
			const rows = computedRows(node.children);
			return rows.length === 0 ? [] : [{ match: "any", rows }];
		}
	}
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

/** What `node` is moved as; `null` for what a "Group by" folder works out. */
function itemOf(node: SmartNode): SmartItem | null {
	switch (node.type) {
		case "list":
			return { kind: "list", id: node.id };
		case "folder":
			return { kind: "folder", id: node.id };
		case "group":
		case "computed":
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
	return isSmartFold(target.node) ? homeIn(target.node) : null;
}

/** What a drop does, and whether it only changes the order where the item is already. */
export interface SmartDrop {
	move: SmartMove;
	reorders: boolean;
	verdict: DropVerdict;
}

/** Whether `moved` can go into `home`, a drop on `side` of `target`. */
function canGo(moved: SmartRow, target: SmartRow | null, side: DropSide, home: SmartHome): boolean {
	if (home.kind === "grouped") {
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
 * it cannot go: into or among what a "Group by" folder holds, a folder into itself, and back where
 * it already is. What a "Group by" folder works out goes nowhere.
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

/** A folder something can be moved into; the top level is `null`. */
export interface SmartMoveInto {
	/** The folder by its whole path, outermost first. */
	path: readonly string[] | null;
	move: SmartMove;
}

/** Where a row can go without dragging it, as a phone's menu offers. */
export interface SmartMoves {
	/** One place up or down among its neighbors. */
	up: SmartMove | null;
	down: SmartMove | null;
	into: readonly SmartMoveInto[];
}

const sameLevel = (a: SmartRow, b: SmartRow) => a.within.at(-1) === b.within.at(-1);

/** The moves a drag of the row keyed `key` could make (`smartDropFor`), a neighbor or a folder each. */
export function smartMovesFor(rows: readonly SmartRow[], key: SmartRowKey): SmartMoves {
	const moved = rows.find((row) => row.key === key);
	if (moved === undefined) {
		return { up: null, down: null, into: [] };
	}
	const level = rows.filter((row) => sameLevel(row, moved));
	const beside = (step: -1 | 1): SmartMove | null => {
		const neighbor = level[level.indexOf(moved) + step];
		return neighbor === undefined
			? null
			: (smartDropFor(moved, neighbor, step < 0 ? "before" : "after")?.move ?? null);
	};
	const names = new Map<SmartRowKey, string>(
		rows.flatMap(({ key: at, node }) => (isSmartFold(node) ? [[at, node.name] as const] : [])),
	);
	const pathOf = (row: SmartRow) => [...row.within, row.key].flatMap((at) => names.get(at) ?? []);
	const folders = [null, ...rows.filter((row) => isSmartFold(row.node))];
	return {
		up: beside(-1),
		down: beside(1),
		into: folders.flatMap((target) => {
			const move = smartDropFor(moved, target, "into")?.move;
			return move === undefined ? [] : [{ path: target && pathOf(target), move }];
		}),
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

/** The tree without `item`. */
function without(nodes: readonly SmartNode[], item: SmartItem): SmartNode[] {
	return nodes
		.filter((node) => !isItem(node, item))
		.map((node) =>
			node.type === "folder" ? { ...node, children: without(node.children, item) } : node,
		);
}

function placed(nodes: readonly SmartNode[], moved: SmartNode, place: SmartPlace): SmartNode[] {
	if (place.at === "first") {
		return [moved, ...nodes];
	}
	const beside = "item" in place ? nodes.findIndex((node) => isItem(node, place.item)) : -1;
	const at = beside === -1 ? nodes.length : beside + (place.at === "after" ? 1 : 0);
	return nodes.toSpliced(at, 0, moved);
}

/** The tree with `move` done, drawn at once while the backend carries it out. */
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
