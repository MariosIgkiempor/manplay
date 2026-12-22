import { describe, expect, it } from "vitest";
import { type SmartFolderId, type SmartNode, smartFolderIdSchema } from "#/lib/api.ts";
import type { DropSide } from "#/lib/drag-drop.ts";
import type { GroupRows } from "#/lib/sidebar-hold.ts";
import {
	listsWithin,
	movedInTree,
	type SmartFoldKey,
	type SmartRowKey,
	shownRows,
	smartDropFor,
	smartDropSide,
	smartRowKey,
	smartRows,
} from "#/lib/smart-rows.ts";
import type { SmartMove } from "#/lib/use-smart.ts";

const folderId = (id: string): SmartFolderId => smartFolderIdSchema.parse(id);
const list = (id: number): SmartNode => ({
	type: "list",
	id,
	label: `List ${id}`,
	labelParts: [{ text: `List ${id}` }],
});
const hand = (id: string, children: SmartNode[]): SmartNode => ({
	type: "folder",
	id: folderId(id),
	name: id,
	kind: { kind: "hand" },
	children,
});
const grouped = (id: string, children: SmartNode[]): SmartNode => ({
	type: "folder",
	id: folderId(id),
	name: id,
	kind: { kind: "grouped", by: ["Genre"] },
	children,
});
const group = (key: string, children: SmartNode[]): SmartNode => ({
	type: "group",
	key,
	name: key,
	nameParts: [{ text: key }],
	children,
});

/**
 * 1
 * genres (by Genre) > House > 2, 3
 * weekend > rooftop > 4
 *         > 5
 * empty
 */
const TREE: SmartNode[] = [
	list(1),
	grouped("genres", [group("genres/House", [list(2), list(3)])]),
	hand("weekend", [hand("rooftop", [list(4)]), list(5)]),
	hand("empty", []),
];
const ROWS = smartRows(TREE);
const rowOf = (key: SmartRowKey) => {
	const row = ROWS.find((r) => r.key === key);
	if (row === undefined) {
		throw new Error(`no row ${key}`);
	}
	return row;
};
const TOP_KEYS: readonly SmartRowKey[] = [
	"smart:1",
	"folder:genres",
	"folder:weekend",
	"folder:empty",
];

describe("shownRows", () => {
	it.each<
		[
			name: string,
			which: GroupRows,
			open: readonly SmartFoldKey[],
			current: SmartRowKey | null,
			shown: readonly SmartRowKey[],
		]
	>([
		["the top alone while every folder is closed", "all", [], null, TOP_KEYS],
		[
			"what an open folder holds, right under it",
			"all",
			["folder:genres"],
			null,
			["smart:1", "folder:genres", "group:genres/House", "folder:weekend", "folder:empty"],
		],
		[
			"nothing of an open folder in a closed one",
			"all",
			["folder:rooftop", "group:genres/House"],
			null,
			TOP_KEYS,
		],
		[
			"the open page's row in its closed folders, without its neighbours",
			"all",
			[],
			"smart:4",
			["smart:1", "folder:genres", "folder:weekend", "folder:rooftop", "smart:4", "folder:empty"],
		],
		[
			"only the open page's row, and the folders it is in, of a folded section",
			"openPageOnly",
			["folder:genres", "folder:weekend"],
			"smart:3",
			["folder:genres", "group:genres/House", "smart:3"],
		],
		["nothing of a folded section left since", "none", ["folder:genres"], "smart:3", []],
	])("%s", (_name, which, open, current, shown) => {
		expect(shownRows(ROWS, which, new Set(open), current).map((row) => row.key)).toEqual(shown);
	});
});

describe("listsWithin", () => {
	it.each<[key: SmartRowKey, ids: readonly number[]]>([
		["folder:genres", [2, 3]],
		["group:genres/House", [2, 3]],
		["folder:weekend", [4, 5]],
		["folder:empty", []],
		["smart:1", [1]],
	])("%s", (key, ids) => {
		expect(listsWithin(rowOf(key).node)).toEqual(ids);
	});
});

describe("smartDropFor", () => {
	it.each<
		[
			name: string,
			moved: SmartRowKey,
			target: SmartRowKey | null,
			side: DropSide,
			move: SmartMove,
			reorders: boolean,
		]
	>([
		[
			"a list into a hand-made folder",
			"smart:1",
			"folder:weekend",
			"into",
			{ item: { kind: "list", id: 1 }, parent: folderId("weekend"), place: { at: "last" } },
			false,
		],
		[
			"a list out of a group into a hand-made folder",
			"smart:2",
			"folder:empty",
			"into",
			{ item: { kind: "list", id: 2 }, parent: folderId("empty"), place: { at: "last" } },
			false,
		],
		[
			"a list out of a group beside a list in a hand-made folder",
			"smart:2",
			"smart:5",
			"before",
			{
				item: { kind: "list", id: 2 },
				parent: folderId("weekend"),
				place: { at: "before", item: { kind: "list", id: 5 } },
			},
			false,
		],
		[
			"a list out of a hand-made folder onto the heading",
			"smart:4",
			null,
			"into",
			{ item: { kind: "list", id: 4 }, parent: null, place: { at: "last" } },
			false,
		],
		[
			"a list into order beside a folder",
			"smart:1",
			"folder:genres",
			"after",
			{
				item: { kind: "list", id: 1 },
				parent: null,
				place: { at: "after", item: { kind: "folder", id: folderId("genres") } },
			},
			true,
		],
		[
			"a Group by folder into a hand-made one",
			"folder:genres",
			"folder:rooftop",
			"into",
			{
				item: { kind: "folder", id: folderId("genres") },
				parent: folderId("rooftop"),
				place: { at: "last" },
			},
			false,
		],
	])("%s", (_name, moved, target, side, move, reorders) => {
		const drop = smartDropFor(rowOf(moved), target && rowOf(target), side);
		expect(drop).toMatchObject({ move, reorders, verdict: { accepts: true } });
	});

	it.each<[name: string, moved: SmartRowKey, target: SmartRowKey | null, side: DropSide]>([
		["a list into a Group by folder", "smart:1", "folder:genres", "into"],
		["a list into a group", "smart:1", "group:genres/House", "into"],
		["a list among those of a group", "smart:1", "smart:2", "after"],
		["a list into another order in its group", "smart:3", "smart:2", "before"],
		["a list out of a group onto the heading", "smart:2", null, "into"],
		["a list out of a group beside one at the top", "smart:2", "smart:1", "after"],
		["a list into a list", "smart:1", "smart:5", "into"],
		["a folder into itself", "folder:weekend", "folder:weekend", "into"],
		["a folder into one it holds", "folder:weekend", "folder:rooftop", "into"],
		["a folder beside a list in one it holds", "folder:weekend", "smart:4", "after"],
		["a group anywhere", "group:genres/House", "folder:weekend", "into"],
		["what is at the top already onto the heading", "smart:1", null, "into"],
		["what a folder holds already into it", "smart:5", "folder:weekend", "into"],
	])("refuses %s", (_name, moved, target, side) => {
		expect(smartDropFor(rowOf(moved), target && rowOf(target), side)).toBeNull();
	});
});

describe("smartDropSide", () => {
	it.each<[target: SmartRowKey, share: number, opensBelow: boolean, side: DropSide]>([
		["smart:1", 0.4, false, "before"],
		["smart:1", 0.6, false, "after"],
		["folder:genres", 0.5, false, "after"],
		["folder:weekend", 0.1, false, "before"],
		["folder:weekend", 0.5, false, "into"],
		["folder:weekend", 0.9, false, "after"],
		["folder:weekend", 0.9, true, "into"],
	])("on %s at %s of its height, open below: %s, a drop goes %s", (key, share, below, side) => {
		expect(smartDropSide(rowOf(key).node, share, below)).toBe(side);
	});
});

describe("movedInTree", () => {
	const keysOf = (nodes: readonly SmartNode[]) => smartRows(nodes).map((row) => row.key);

	it.each<[name: string, move: SmartMove, keys: readonly SmartRowKey[]]>([
		[
			"into a folder, at its end",
			{ item: { kind: "list", id: 1 }, parent: folderId("rooftop"), place: { at: "last" } },
			[
				"folder:genres",
				"group:genres/House",
				"smart:2",
				"smart:3",
				"folder:weekend",
				"folder:rooftop",
				"smart:4",
				"smart:1",
				"smart:5",
				"folder:empty",
			],
		],
		[
			"a folder with what it holds, before another",
			{
				item: { kind: "folder", id: folderId("weekend") },
				parent: null,
				place: { at: "before", item: { kind: "folder", id: folderId("genres") } },
			},
			[
				"smart:1",
				"folder:weekend",
				"folder:rooftop",
				"smart:4",
				"smart:5",
				"folder:genres",
				"group:genres/House",
				"smart:2",
				"smart:3",
				"folder:empty",
			],
		],
	])("%s", (_name, move, keys) => {
		expect(keysOf(movedInTree(TREE, move))).toEqual(keys);
	});

	it("takes away a group left without lists", () => {
		const tree = [grouped("genres", [group("genres/House", [list(2)])]), hand("weekend", [])];
		const move: SmartMove = {
			item: { kind: "list", id: 2 },
			parent: folderId("weekend"),
			place: { at: "last" },
		};
		expect(movedInTree(tree, move).map(smartRowKey)).toEqual(["folder:genres", "folder:weekend"]);
		expect(keysOf(movedInTree(tree, move))).not.toContain("group:genres/House");
	});

	it("leaves the tree as it is for one it does not hold", () => {
		const move: SmartMove = {
			item: { kind: "list", id: 99 },
			parent: null,
			place: { at: "last" },
		};
		expect(movedInTree(TREE, move)).toEqual(TREE);
	});
});
