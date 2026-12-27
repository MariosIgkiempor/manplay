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
	rowOfList,
	rulesWithin,
	type SmartFoldKey,
	type SmartRowKey,
	shownRows,
	smartDropFor,
	smartDropSide,
	smartMovesFor,
	smartRows,
	smartRowTree,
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
	scope: "shared",
	id: folderId(id),
	name: id,
	kind: { kind: "hand" },
	children,
});
const grouped = (id: string, children: SmartNode[]): SmartNode => ({
	type: "folder",
	scope: "shared",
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

/** What the backend works out for “Group by” folders; a value is a playlist or the next tag's group. */
const byTag = (path: string) => {
	const label = path.slice(path.lastIndexOf("/") + 1);
	return { name: label, nameParts: [{ tag: path, label }] };
};
const NO_SUBTAGS = { name: "No subtags", nameParts: [{ text: "No subtags" }] };
const worked = (key: string, named: ReturnType<typeof byTag> | typeof NO_SUBTAGS): SmartNode => ({
	type: "computed",
	key: computedKeySchema.parse(key),
	...named,
	rules: rulesFor(key),
});
const tagGroup = (
	key: string,
	named: ReturnType<typeof byTag> | typeof NO_SUBTAGS,
	children: SmartNode[],
): SmartNode => ({ type: "group", key, ...named, children });

const HOUSE = tagGroup("f.house_", byTag("Genre/House"), [
	worked("f.house", byTag("Genre/House")),
	worked("f.house~", NO_SUBTAGS),
	worked("f.deep", byTag("Genre/House/Deep")),
	tagGroup("f.tech_", byTag("Genre/House/Tech"), [
		worked("f.tech", byTag("Genre/House/Tech")),
		worked("f.tech~", NO_SUBTAGS),
		worked("f.hard", byTag("Genre/House/Tech/Hard")),
	]),
]);
const energies = (picked: string) => [
	worked(`${picked}.low`, byTag("Energy/Low")),
	worked(`${picked}.peak`, byTag("Energy/Peak")),
];

describe("smartRowTree (what each row of a “Group by” folder opens and unfolds)", () => {
	/** A row as what its name opens and what its arrow unfolds, indented by the folders it is in. */
	const listed = (tree: SmartNode[]) =>
		smartRows(smartRowTree(tree)).map(({ key, fold, node, within }) => {
			const name = node.type === "list" ? node.label : node.name;
			const opens = key === fold ? "" : ` opens ${key}`;
			return `${"  ".repeat(within.length)}${name}${opens}${fold === null ? "" : ` unfolds ${fold}`}`;
		});

	it.each<[name: string, tree: SmartNode[], rows: readonly string[]]>([
		[
			"a tag with subtags opens its playlist and unfolds the subtags alone, at any depth",
			[grouped("f", [HOUSE])],
			[
				"f unfolds folder:f",
				"  House opens computed:f.house unfolds group:f.house_",
				"    Deep opens computed:f.deep",
				"    Tech opens computed:f.tech unfolds group:f.tech_",
				"      Hard opens computed:f.hard",
			],
		],
		[
			"a tag without subtags opens its playlist",
			[grouped("f", [worked("f.disco", byTag("Genre/Disco"))])],
			["f unfolds folder:f", "  Disco opens computed:f.disco"],
		],
		[
			"a hidden tag has no playlist: it unfolds its subtags",
			[
				grouped("f", [
					tagGroup("f.house_", byTag("Genre/House"), [
						worked("f.deep", byTag("Genre/House/Deep")),
						worked("f.tech", byTag("Genre/House/Tech")),
					]),
				]),
			],
			[
				"f unfolds folder:f",
				"  House unfolds group:f.house_",
				"    Deep opens computed:f.deep",
				"    Tech opens computed:f.tech",
			],
		],
		[
			"a tag the next one splits unfolds that one's playlists, then “No subtags” and its subtags",
			[
				grouped("f", [
					tagGroup("f.house_", byTag("Genre/House"), [
						tagGroup("f.house", byTag("Genre/House"), energies("f.house")),
						tagGroup("f.house~", NO_SUBTAGS, energies("f.house~")),
						tagGroup("f.deep", byTag("Genre/House/Deep"), energies("f.deep")),
					]),
					tagGroup("f.disco", byTag("Genre/Disco"), energies("f.disco")),
				]),
			],
			[
				"f unfolds folder:f",
				"  House unfolds group:f.house_",
				"    Low opens computed:f.house.low",
				"    Peak opens computed:f.house.peak",
				"    No subtags unfolds group:f.house~",
				"      Low opens computed:f.house~.low",
				"      Peak opens computed:f.house~.peak",
				"    Deep unfolds group:f.deep",
				"      Low opens computed:f.deep.low",
				"      Peak opens computed:f.deep.peak",
				"  Disco unfolds group:f.disco",
				"    Low opens computed:f.disco.low",
				"    Peak opens computed:f.disco.peak",
			],
		],
		[
			"a tag with subtags in the last tag grouped by is one row there too",
			[
				grouped("f", [
					tagGroup("f.disco", byTag("Genre/Disco"), [
						tagGroup("f.disco.peak_", byTag("Energy/Peak"), [
							worked("f.disco.peak", byTag("Energy/Peak")),
							worked("f.disco.peak~", NO_SUBTAGS),
							worked("f.disco.late", byTag("Energy/Peak/Late")),
						]),
					]),
				]),
			],
			[
				"f unfolds folder:f",
				"  Disco unfolds group:f.disco",
				"    Peak opens computed:f.disco.peak unfolds group:f.disco.peak_",
				"      Late opens computed:f.disco.late",
			],
		],
		[
			"the user's own stay as they are, and a folder of theirs with a “Group by” one in it",
			[list(1), hand("weekend", [list(2), grouped("f", [HOUSE])])],
			[
				"List 1 opens smart:1",
				"weekend unfolds folder:weekend",
				"  List 2 opens smart:2",
				"  f unfolds folder:f",
				"    House opens computed:f.house unfolds group:f.house_",
				"      Deep opens computed:f.deep",
				"      Tech opens computed:f.tech unfolds group:f.tech_",
				"        Hard opens computed:f.hard",
			],
		],
	])("%s", (_name, tree, expected) => {
		expect(listed(tree)).toEqual(expected);
	});

	const rows = smartRows(smartRowTree([list(1), grouped("f", [HOUSE])]));

	it.each<[page: string, open: string | null, row: SmartRowKey | undefined]>([
		["a tag's playlist", "computed:f.house", "computed:f.house"],
		["the same without the subtags", "computed:f.house~", "computed:f.house"],
		["a subtag's without its own", "computed:f.tech~", "computed:f.tech"],
		["a tag without subtags", "computed:f.deep", "computed:f.deep"],
		["one of the user's own", "smart:1", "smart:1"],
		["a playlist gone since", "computed:f.gone~", undefined],
		["another page", null, undefined],
	])("the current row for %s", (_page, open, row) => {
		expect(rowOfList(rows, open)?.key).toBe(row);
	});

	it.each<
		[name: string, open: readonly SmartFoldKey[], current: SmartRowKey, shown: SmartRowKey[]]
	>([
		[
			"its subtags while its arrow is closed",
			["folder:f"],
			"computed:f.house",
			["smart:1", "folder:f", "computed:f.house"],
		],
		[
			"none but the open page's, however deep",
			[],
			"computed:f.hard",
			["smart:1", "folder:f", "computed:f.house", "computed:f.tech", "computed:f.hard"],
		],
		[
			"none of a closed subtag's under an open tag",
			["folder:f", "group:f.house_"],
			"smart:1",
			["smart:1", "folder:f", "computed:f.house", "computed:f.deep", "computed:f.tech"],
		],
	])("a tag's row hides %s", (_name, open, current, shown) => {
		expect(shownRows(rows, "all", new Set(open), current).map((row) => row.key)).toEqual(shown);
	});

	it("picks a folder's songs by its tags alone, whose playlists have those of the subtags", () => {
		const tree = smartRowTree([grouped("f", [HOUSE, worked("f.disco", byTag("Genre/Disco"))])]);
		expect(tree.flatMap((node) => rulesWithin(node, () => undefined))).toEqual([
			{ match: "any", rows: [rowFor("f.house"), rowFor("f.disco")] },
		]);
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
		const byGenre = TREE.filter((node) => node.type === "folder" && node.id === "genres");
		const tree = hand("all", [list(1), ...byGenre, grouped("none", [])]);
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
