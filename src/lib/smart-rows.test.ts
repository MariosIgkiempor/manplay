import { describe, expect, it } from "vitest";
import {
	computedKeySchema,
	type SmartFolderId,
	type SmartNode,
	type SmartRules,
	smartFolderIdSchema,
} from "#/lib/api.ts";
import type { DropSide } from "#/lib/drag-drop.ts";
import type { GroupRows } from "#/lib/sidebar-hold.ts";
import {
	movedInTree,
	rulesWithin,
	type SmartFoldKey,
	type SmartRowKey,
	shownRows,
	smartDropFor,
	smartDropSide,
	smartMovesFor,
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

const rowFor = (tag: string): SmartRules["rows"][number] => ({
	kind: "tags",
	match: "all",
	tags: [tag],
	tagOnly: [],
});
const rulesFor = (tag: string): SmartRules => ({ match: "all", rows: [rowFor(tag)] });
const computed = (tag: string): SmartNode => ({
	type: "computed",
	key: computedKeySchema.parse(`genres.${tag}`),
	name: tag,
	nameParts: [{ text: tag }],
	rules: rulesFor(tag),
});

/**
 * 1
 * genres (by Genre) > house > house, deep
 * weekend > rooftop > 4
 *         > 5
 * empty
 */
const TREE: SmartNode[] = [
	list(1),
	grouped("genres", [group("genres.house_", [computed("house"), computed("deep")])]),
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
			["smart:1", "folder:genres", "group:genres.house_", "folder:weekend", "folder:empty"],
		],
		[
			"nothing of an open folder in a closed one",
			"all",
			["folder:rooftop", "group:genres.house_"],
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
			"computed:genres.deep",
			["folder:genres", "group:genres.house_", "computed:genres.deep"],
		],
		[
			"nothing of a folded section left since",
			"none",
			["folder:genres"],
			"computed:genres.deep",
			[],
		],
	])("%s", (_name, which, open, current, shown) => {
		expect(shownRows(ROWS, which, new Set(open), current).map((row) => row.key)).toEqual(shown);
	});
});

describe("rulesWithin", () => {
	const inGenres: SmartRules = { match: "any", rows: [rowFor("house"), rowFor("deep")] };

	it.each<[key: SmartRowKey, rules: readonly SmartRules[]]>([
		["smart:1", [rulesFor("1")]],
		["folder:weekend", [rulesFor("4"), rulesFor("5")]],
		["folder:empty", []],
		["computed:genres.deep", [rulesFor("deep")]],
		["group:genres.house_", [inGenres]],
		["folder:genres", [inGenres]],
	])("%s", (key, rules) => {
		expect(rulesWithin(rowOf(key).node, (id) => rulesFor(String(id)))).toEqual(rules);
	});

	it("asks for what a Group by folder in a hand-made one holds at once", () => {
		const tree = hand("all", [list(1), rowOf("folder:genres").node, grouped("none", [])]);
		expect(rulesWithin(tree, (id) => rulesFor(String(id)))).toEqual([rulesFor("1"), inGenres]);
	});

	it("leaves out a playlist gone since", () => {
		expect(rulesWithin(rowOf("folder:weekend").node, () => undefined)).toEqual([]);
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
			"a list beside one in a hand-made folder",
			"smart:1",
			"smart:5",
			"before",
			{
				item: { kind: "list", id: 1 },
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
		["a list into a group", "smart:1", "group:genres.house_", "into"],
		["a list among those of a group", "smart:1", "computed:genres.house", "after"],
		[
			"a computed one into another order",
			"computed:genres.deep",
			"computed:genres.house",
			"before",
		],
		["a computed one onto the heading", "computed:genres.house", null, "into"],
		["a computed one into a hand-made folder", "computed:genres.house", "folder:empty", "into"],
		["a list into a list", "smart:1", "smart:5", "into"],
		["a folder into itself", "folder:weekend", "folder:weekend", "into"],
		["a folder into one it holds", "folder:weekend", "folder:rooftop", "into"],
		["a folder beside a list in one it holds", "folder:weekend", "smart:4", "after"],
		["a group anywhere", "group:genres.house_", "folder:weekend", "into"],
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
				"group:genres.house_",
				"computed:genres.house",
				"computed:genres.deep",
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
				"group:genres.house_",
				"computed:genres.house",
				"computed:genres.deep",
				"folder:empty",
			],
		],
	])("%s", (_name, move, keys) => {
		expect(keysOf(movedInTree(TREE, move))).toEqual(keys);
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

describe("smartMovesFor", () => {
	/** A move as "before folder:x", "last in weekend" or "last at the top". */
	const read = (move: SmartMove | null) => {
		if (move === null) {
			return null;
		}
		const { place, parent } = move;
		return "item" in place
			? `${place.at} ${place.item.kind}:${place.item.id}`
			: `${place.at} ${parent === null ? "at the top" : `in ${parent}`}`;
	};

	it.each<
		[
			name: string,
			key: SmartRowKey,
			up: string | null,
			down: string | null,
			into: readonly (readonly [path: string | null, move: string])[],
		]
	>([
		[
			"the first row of the top level",
			"smart:1",
			null,
			"after folder:genres",
			[
				["weekend", "last in weekend"],
				["weekend / rooftop", "last in rooftop"],
				["empty", "last in empty"],
			],
		],
		[
			"a folder, never into itself or what it holds",
			"folder:weekend",
			"before folder:genres",
			"after folder:empty",
			[["empty", "last in empty"]],
		],
		[
			"a row in a folder, out of it too",
			"smart:5",
			"before folder:rooftop",
			null,
			[
				[null, "last at the top"],
				["weekend / rooftop", "last in rooftop"],
				["empty", "last in empty"],
			],
		],
		["a group, which tags make", "group:genres.house_", null, null, []],
		["a computed one, which goes nowhere", "computed:genres.deep", null, null, []],
		["a row that is gone", "smart:99", null, null, []],
	])("offers %s", (_, key, up, down, into) => {
		const moves = smartMovesFor(ROWS, key);
		expect(read(moves.up)).toBe(up);
		expect(read(moves.down)).toBe(down);
		expect(moves.into.map(({ path, move }) => [path?.join(" / ") ?? null, read(move)])).toEqual(
			into,
		);
	});
});
