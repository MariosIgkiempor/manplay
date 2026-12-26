import { describe, expect, it } from "vitest";
import {
	type Browse,
	computedKeySchema,
	type SmartNode,
	type SmartRules,
	smartFolderIdSchema,
	type Tag,
} from "#/lib/api.ts";
import {
	type AddressFollow,
	type BrowseCursor,
	type BrowseHold,
	type BrowseKey,
	type BrowseList,
	type BrowseSizes,
	type BrowseSources,
	browse,
	browseKey,
	browseLists,
	cursorFor,
	foldedBy,
	followAddress,
	highlightedSong,
	holdOf,
	keyedCursor,
	type ListKey,
	moveCursor,
	performSearch,
	performSearchSchema,
	pressSong,
	START_HOLD,
	shownLists,
	songsOnce,
	stepHold,
	switchPane,
	tagOfKey,
} from "#/lib/perform-browse.ts";
import { inTagOrder, type StoredOrders, tagPlaces } from "#/lib/sidebar-order.ts";
import { type SmartFoldKey, smartRowTree } from "#/lib/smart-rows.ts";
import type { TagReach } from "#/lib/tag-tree.ts";

const SIZES: BrowseSizes = { lists: 6, songs: 40, page: 10 };
const inSongs = (song: number, list = 2): BrowseCursor => ({ pane: "songs", list, song });
const inLists = (list: number, song = 0): BrowseCursor => ({ pane: "lists", list, song });

describe("moveCursor", () => {
	it.each<[name: string, from: BrowseCursor, steps: number, fast: boolean, to: BrowseCursor]>([
		["down a song", inSongs(3), 1, false, inSongs(4)],
		["up two songs", inSongs(3), -2, false, inSongs(1)],
		["a screenful down", inSongs(3), 1, true, inSongs(13)],
		["two screenfuls up, stopping at the top", inSongs(13), -2, true, inSongs(0)],
		["past the last song, stopping there", inSongs(38), 5, false, inSongs(39)],
		["down a list, opening it at its top", inLists(1, 17), 1, false, inLists(2, 0)],
		["a screenful of lists, stopping at the last", inLists(1), 1, true, inLists(5)],
		["up past the first list", inLists(0), -1, false, inLists(0)],
	])("%s", (_name, from, steps, fast, to) => {
		expect(moveCursor(from, steps, fast, SIZES)).toEqual(to);
	});

	it.each<[name: string, cursor: BrowseCursor, steps: number]>([
		["at the top", inSongs(0), -1],
		["at the bottom", inSongs(39), 1],
		["the first list", inLists(0, 9), -3],
	])("keeps the very same cursor when it cannot move: %s", (_name, cursor, steps) => {
		expect(moveCursor(cursor, steps, false, SIZES)).toBe(cursor);
	});

	it("stays at the top of an empty list", () => {
		expect(moveCursor(inSongs(0), 3, false, { ...SIZES, songs: 0 })).toEqual(inSongs(0));
	});

	it("moves a row for a screenful when no row fits", () => {
		expect(moveCursor(inSongs(3), 1, true, { ...SIZES, page: 0 })).toEqual(inSongs(4));
	});
});

describe("switchPane and pressSong", () => {
	it("moves between panes, keeping both places", () => {
		expect(switchPane(inLists(2, 7))).toEqual(inSongs(7));
		expect(switchPane(inSongs(7))).toEqual(inLists(2, 7));
	});

	it.each<[name: string, from: BrowseCursor, to: BrowseCursor]>([
		["from the lists", inLists(2, 4), inSongs(9)],
		["from another song", inSongs(3), inSongs(9)],
	])("pressing a song %s highlights it", (_name, from, to) => {
		expect(pressSong(from, 9)).toEqual(to);
	});
});

describe("browse", () => {
	it.each<[name: string, action: Browse, from: BrowseCursor, to: BrowseCursor]>([
		["a turn", { kind: "turn", steps: 2, fast: false }, inSongs(3), inSongs(5)],
		["a fast turn", { kind: "turn", steps: -1, fast: true }, inSongs(30), inSongs(20)],
		["a press into the songs", { kind: "press" }, inLists(2, 4), inSongs(4)],
		["a press back to the lists", { kind: "press" }, inSongs(4), inLists(2, 4)],
		["LOAD", { kind: "load", deck: "two" }, inSongs(4), inSongs(4)],
	])("%s", (_name, action, from, to) => {
		expect(browse(from, action, SIZES)).toEqual(to);
	});
});

describe("browseKey", () => {
	const key = (
		name: string,
		held: Partial<Record<"shift" | "meta" | "ctrl" | "alt", boolean>> = {},
	) => ({
		key: name,
		shiftKey: held.shift ?? false,
		metaKey: held.meta ?? false,
		ctrlKey: held.ctrl ?? false,
		altKey: held.alt ?? false,
	});

	it.each<[name: string, event: ReturnType<typeof key>, meaning: BrowseKey | null]>([
		["ArrowDown", key("ArrowDown"), { kind: "move", steps: 1, fast: false }],
		["ArrowUp", key("ArrowUp"), { kind: "move", steps: -1, fast: false }],
		["PageDown", key("PageDown"), { kind: "move", steps: 1, fast: true }],
		["PageUp", key("PageUp"), { kind: "move", steps: -1, fast: true }],
		["ArrowRight", key("ArrowRight"), { kind: "pane", pane: "songs" }],
		["ArrowLeft", key("ArrowLeft"), { kind: "pane", pane: "lists" }],
		["Tab", key("Tab"), { kind: "pane", pane: "songs" }],
		["Shift+Tab", key("Tab", { shift: true }), { kind: "pane", pane: "lists" }],
		["Enter", key("Enter"), { kind: "enter" }],
		["1", key("1"), { kind: "load", deck: "one" }],
		["2", key("2"), { kind: "load", deck: "two" }],
		["3", key("3"), null],
		["Space", key(" "), null],
		["Cmd+ArrowDown", key("ArrowDown", { meta: true }), null],
		["Ctrl+1", key("1", { ctrl: true }), null],
		["Alt+ArrowUp", key("ArrowUp", { alt: true }), null],
	])("%s", (_name, event, meaning) => {
		expect(browseKey(event)).toEqual(meaning);
	});
});

describe("keyedCursor", () => {
	it.each<[name: string, from: BrowseCursor, key: BrowseKey, to: BrowseCursor]>([
		["a move", inSongs(3), { kind: "move", steps: 1, fast: false }, inSongs(4)],
		["to the songs from the lists", inLists(2, 4), { kind: "pane", pane: "songs" }, inSongs(4)],
		["Enter in the lists goes into the songs", inLists(2, 4), { kind: "enter" }, inSongs(4)],
	])("%s", (_name, from, key, to) => {
		expect(keyedCursor(from, key, SIZES)).toEqual(to);
	});

	it.each<[name: string, from: BrowseCursor, key: BrowseKey]>([
		["to the pane it is in", inSongs(4), { kind: "pane", pane: "songs" }],
		["Enter in the songs", inSongs(4), { kind: "enter" }],
		["a load", inSongs(4), { kind: "load", deck: "one" }],
	])("keeps the very same cursor for %s", (_name, from, key) => {
		expect(keyedCursor(from, key, SIZES)).toBe(from);
	});
});

describe("highlightedSong", () => {
	const songs = ["a", "b", "c"];
	it.each<[name: string, cursor: BrowseCursor, kind: BrowseList["kind"], song: string | undefined]>(
		[
			["the highlighted song", inSongs(1), "smart", "b"],
			["none while the highlight is on a list", inLists(1, 1), "smart", undefined],
			["the first of a folder's while the highlight is on the folder", inLists(1), "folder", "a"],
			["the one marked in a folder, back on the folder", inLists(1, 2), "folder", "c"],
			["none past the end", inSongs(5), "folder", undefined],
		],
	)("%s", (_name, cursor, kind, song) => {
		expect(highlightedSong(cursor, { kind }, songs)).toBe(song);
	});

	it("starts on the lists, so LOAD takes nothing until a song is highlighted", () => {
		const cursor = cursorFor(START_HOLD, LISTS);
		expect(highlightedSong(cursor, LISTS[cursor.list], songs)).toBeUndefined();
	});
});

describe("foldedBy", () => {
	const right: BrowseKey = { kind: "pane", pane: "songs" };
	const left: BrowseKey = { kind: "pane", pane: "lists" };
	it.each<[name: string, action: Browse | BrowseKey, isOpen: boolean, open: boolean | null]>([
		["the knob's press opens a closed one", { kind: "press" }, false, true],
		["the knob's press closes an open one", { kind: "press" }, true, false],
		["Enter opens a closed one", { kind: "enter" }, false, true],
		["Enter closes an open one", { kind: "enter" }, true, false],
		["Right opens a closed one", right, false, true],
		["Right on an open one goes to its songs", right, true, null],
		["Left closes an open one", left, true, false],
		["Left leaves a closed one", left, false, null],
		["a turn walks on", { kind: "turn", steps: 1, fast: false }, false, null],
		["an arrow walks on", { kind: "move", steps: 1, fast: false }, true, null],
		["LOAD leaves it", { kind: "load", deck: "one" }, false, null],
	])("on a folder's row, %s", (_name, action, isOpen, open) => {
		expect(foldedBy(action, "lists", { kind: "folder" }, isOpen)).toBe(open);
	});

	it.each<[name: string, action: Browse | BrowseKey, isOpen: boolean, open: boolean | null]>([
		["the knob's press opens a closed one", { kind: "press" }, false, true],
		["the knob's press on an open one goes to its songs", { kind: "press" }, true, null],
		["Enter opens a closed one", { kind: "enter" }, false, true],
		["Enter on an open one goes to its songs", { kind: "enter" }, true, null],
		["Right opens a closed one", right, false, true],
		["Right on an open one goes to its songs", right, true, null],
		["Left closes an open one", left, true, false],
		["Left leaves a closed one", left, false, null],
		["a turn walks on", { kind: "turn", steps: 1, fast: false }, false, null],
	])("on the row of a tag with subtags, %s", (_name, action, isOpen, open) => {
		expect(foldedBy(action, "lists", { kind: "smartTag" }, isOpen)).toBe(open);
	});

	it.each<[name: string, pane: "lists" | "songs", kind: BrowseList["kind"]]>([
		["on a smart playlist", "lists", "smart"],
		["on a tag", "lists", "tag"],
		["among a folder's songs", "songs", "folder"],
	])("a press opens nothing %s", (_name, pane, kind) => {
		expect(foldedBy({ kind: "press" }, pane, { kind }, false)).toBeNull();
	});
});

describe("songsOnce", () => {
	it.each<[name: string, lists: readonly (readonly string[])[], songs: readonly string[]]>([
		["each list's songs in turn", [["a", "b"], ["c"]], ["a", "b", "c"]],
		[
			"a song of several lists once, where it comes first",
			[
				["a", "b"],
				["b", "c", "a"],
			],
			["a", "b", "c"],
		],
		["none of no list", [], []],
	])("%s", (_name, lists, songs) => {
		expect(songsOnce(lists)).toEqual(songs);
	});
});

const tag = (name: string, hidden = false): Tag => ({
	id: name.length,
	name,
	trackCount: 0,
	scope: "shared",
	hidden,
	held: false,
	exportName: null,
	icon: null,
	oneOf: false,
});
const rules = { allTags: ["House"] } as unknown as SmartRules;
const PLAYLISTS = [
	{ id: 1, name: "Warm-up", hidden: false },
	{ id: 2, name: "Old", hidden: true },
	{ id: 5, name: "Peak time", hidden: false },
];
const deepRules = { allTags: ["Deep"] } as unknown as SmartRules;
const SMART = [
	{ id: 3, name: "Peak", rules },
	{ id: 4, name: "Hidden smart", rules },
	{ id: 6, name: "House + Deep", rules: deepRules },
];
type TagsRow = Extract<SmartRules["rows"][number], { kind: "tags" }>;
const pickedRow = (name: string, tagOnly: string[] = []): TagsRow => ({
	kind: "tags",
	match: "all",
	tags: [name],
	tagOnly,
});
const computed = (key: string, name: string, row: TagsRow): SmartNode => ({
	type: "computed",
	key: computedKeySchema.parse(key),
	name,
	nameParts: name === "No subtags" ? [{ text: name }] : [{ tag: row.tags[0] ?? "", label: name }],
	rules: { match: "all", rows: [row] },
});
const HOUSE = pickedRow("Genre/House");
const HOUSE_ALONE = pickedRow("Genre/House", ["Genre/House"]);
const DEEP = pickedRow("Genre/House/Deep");
const leaf = (id: number, label: string): SmartNode => ({
	type: "list",
	id,
	label,
	labelParts: [{ text: label }],
});
const allOf = (row: TagsRow): SmartRules => ({ match: "all", rows: [row] });
const SMART_TREE: SmartNode[] = [
	{
		type: "folder",
		scope: "shared",
		id: smartFolderIdSchema.parse("genres"),
		name: "By genre",
		kind: { kind: "grouped", by: ["Genre"] },
		children: [
			{
				type: "group",
				key: "genres.house_",
				name: "House",
				nameParts: [{ tag: "Genre/House", label: "House" }],
				children: [
					computed("genres.house", "House", HOUSE),
					computed("genres.house~", "No subtags", HOUSE_ALONE),
					computed("genres.deep", "Deep", DEEP),
				],
			},
		],
	},
	{
		type: "folder",
		scope: "shared",
		id: smartFolderIdSchema.parse("weekend"),
		name: "Weekend",
		kind: { kind: "hand" },
		children: [leaf(6, "House + Deep")],
	},
	leaf(3, "Peak"),
];
const TAGS = [tag("Genre/House/Deep"), tag("Energy"), tag("Genre/Disco"), tag("Secret", true)];
const SOURCES: BrowseSources = {
	playlists: PLAYLISTS,
	smart: SMART,
	smartTree: smartRowTree(SMART_TREE),
	tags: TAGS,
};
const LISTS = browseLists(SOURCES, {});
const at = (key: ListKey) => LISTS.findIndex((list: BrowseList) => list.key === key);
const hold = (pane: "lists" | "songs", song: number, list: ListKey): BrowseHold => ({
	pane,
	song,
	list,
});

describe("browseLists", () => {
	it.each<[name: string, orders: StoredOrders, keys: readonly ListKey[]]>([
		[
			"the library, then playlists, smart playlists and tags, leaving the hidden out",
			{},
			[
				"library",
				"playlist:1",
				"playlist:5",
				"folder:genres",
				"computed:genres.house",
				"computed:genres.deep",
				"folder:weekend",
				"smart:6",
				"smart:3",
				"tag:Energy",
				"tag:Genre",
				"tag:Genre/Disco",
				"tag:Genre/House",
				"tag:Genre/House/Deep",
			],
		],
		[
			"the groups and their rows in the order the sidebar was dragged into",
			{
				groups: ["tags", "playlists"],
				playlists: ["5"],
				"tags:": ["genre"],
				"tags:genre": ["genre/house"],
			},
			[
				"library",
				"tag:Genre",
				"tag:Genre/House",
				"tag:Genre/House/Deep",
				"tag:Genre/Disco",
				"tag:Energy",
				"playlist:5",
				"playlist:1",
				"folder:genres",
				"computed:genres.house",
				"computed:genres.deep",
				"folder:weekend",
				"smart:6",
				"smart:3",
			],
		],
	])("%s", (_name, orders, keys) => {
		const tags = inTagOrder(TAGS, (each) => each.name, tagPlaces(TAGS, orders));
		expect(browseLists({ ...SOURCES, tags }, orders).map((list) => list.key)).toEqual(keys);
	});

	it("names each tag by its last part and keeps its full name to read its songs with", () => {
		expect(LISTS.find((list) => list.key === "tag:Genre/House")).toMatchObject({
			name: "House",
			path: "Genre/House",
		});
	});

	it("keeps a smart playlist's rules to read its songs with", () => {
		expect(LISTS.find((list) => list.key === "smart:3")).toMatchObject({ rules });
	});

	it("names a computed playlist by all its tags, where no folder says the rest", () => {
		expect(LISTS.find((list) => list.key === "computed:genres.deep")).toMatchObject({
			kind: "smart",
			name: "Deep",
			rules: { match: "all", rows: [DEEP] },
			within: ["folder:genres", "group:genres.house_"],
		});
	});

	it.each<[open: ListKey, shown: { name: string; rules: SmartRules; reach: TagReach }]>([
		["computed:genres.house", { name: "House", rules: allOf(HOUSE), reach: "withSubtags" }],
		["library", { name: "House", rules: allOf(HOUSE), reach: "withSubtags" }],
		[
			"computed:genres.house~",
			{ name: "House (no subtags)", rules: allOf(HOUSE_ALONE), reach: "tagOnly" },
		],
	])("lists a tag with subtags once, as the playlist %s opens", (open, shown) => {
		const lists = shownLists(LISTS, new Set(["folder:genres"]), open);
		expect(lists.filter((list) => list.kind === "smartTag")).toEqual([
			expect.objectContaining({ ...shown, fold: "group:genres.house_" }),
		]);
	});

	it("keeps the playlist without the subtags open while its songs are walked", () => {
		const lists = shownLists(LISTS, new Set(["folder:genres"]), "computed:genres.house~");
		const from = hold("songs", 0, "computed:genres.house~");
		const down = (cursor: BrowseCursor) => ({ ...cursor, song: cursor.song + 1 });
		expect(stepHold(from, lists, down)).toEqual(hold("songs", 1, "computed:genres.house~"));
	});

	it.each<[key: ListKey, rules: SmartRules[]]>([
		["folder:weekend", [deepRules]],
		["folder:genres", [{ match: "any", rows: [HOUSE] }]],
	])("keeps the rules of every playlist in %s, however deep", (key, inside) => {
		expect(LISTS.find((list) => list.key === key)).toMatchObject({ rules: inside });
	});
});

describe("Perform's address", () => {
	it.each<[name: string, search: Record<string, unknown>, open: ListKey]>([
		["no list: the library", {}, "library"],
		["a playlist", { list: "playlist:3" }, "playlist:3"],
		["a smart playlist", { list: "smart:12" }, "smart:12"],
		["a folder of smart playlists", { list: "folder:abc-1" }, "folder:abc-1"],
		["a group in one", { list: "group:abc-1.house_" }, "group:abc-1.house_"],
		["a computed playlist", { list: "computed:abc-1.house~" }, "computed:abc-1.house~"],
		["a folder without an id", { list: "folder:" }, "library"],
		["a tag with parents", { list: "tag:Genre/House" }, "tag:Genre/House"],
		["a tag with a colon in its name", { list: "tag:Time: late" }, "tag:Time: late"],
		["a playlist without a number", { list: "playlist:warm" }, "library"],
		["a tag without a name", { list: "tag:" }, "library"],
		["the library by name", { list: "library" }, "library"],
		["a kind of list there is none of", { list: "album:3" }, "library"],
		["not text", { list: 7 }, "library"],
	])("%s", (_name, search, open) => {
		expect(performSearchSchema.parse(search).list ?? "library").toBe(open);
	});

	it.each<ListKey>([
		"library",
		"playlist:3",
		"smart:1",
		"folder:abc-1",
		"group:abc-1.house_",
		"computed:abc-1.house~.peak",
		"tag:Genre/House",
	])("reads back the address of %s", (key) => {
		expect(performSearchSchema.parse(performSearch(key)).list ?? "library").toBe(key);
	});

	it.each<[key: ListKey, tag: string | null]>([
		["tag:Genre/House", "Genre/House"],
		["playlist:3", null],
		["library", null],
	])("%s names the tag %s", (key, name) => {
		expect(tagOfKey(key)).toBe(name);
	});
});

describe("cursorFor and holdOf", () => {
	it.each<[name: string, kept: BrowseHold, cursor: BrowseCursor]>([
		[
			"the open list keeps its song",
			hold("songs", 7, "playlist:5"),
			{ pane: "songs", list: at("playlist:5"), song: 7 },
		],
		[
			"a list since deleted shows the library from its top",
			hold("lists", 4, "playlist:99"),
			{ pane: "lists", list: 0, song: 0 },
		],
	])("%s", (_name, kept, cursor) => {
		expect(cursorFor(kept, LISTS)).toEqual(cursor);
	});

	it("keeps the cursor's pane, song and list, which cursorFor gives back", () => {
		const cursor: BrowseCursor = { pane: "songs", list: at("tag:Energy"), song: 3 };
		expect(holdOf(cursor, LISTS)).toEqual(hold("songs", 3, "tag:Energy"));
		expect(cursorFor(holdOf(cursor, LISTS), LISTS)).toEqual(cursor);
	});
});

describe("stepHold", () => {
	const sizes: BrowseSizes = { lists: LISTS.length, songs: 40, page: 10 };
	const turn = (steps: number, fast = false): Browse => ({ kind: "turn", steps, fast });
	const turns = (count: number, steps: number) => Array.from({ length: count }, () => turn(steps));
	const run = (from: BrowseHold, actions: readonly Browse[]) =>
		actions.reduce(
			(was, action) => stepHold(was, LISTS, (cursor) => browse(cursor, action, sizes)),
			from,
		);

	it.each<[name: string, from: BrowseHold, burst: readonly Browse[], summed: Browse]>([
		["five turns down the songs", hold("songs", 3, "library"), turns(5, 1), turn(5)],
		["three turns up the songs", hold("songs", 9, "library"), turns(3, -1), turn(-3)],
		["turns of several rows", hold("songs", 0, "library"), [turn(3), turn(2), turn(4)], turn(9)],
		["fast turns", hold("songs", 0, "library"), [turn(1, true), turn(1, true)], turn(2, true)],
		["past the last song", hold("songs", 36, "library"), turns(9, 1), turn(9)],
		["past the first song", hold("songs", 2, "library"), turns(6, -1), turn(-6)],
		["back and forth", hold("songs", 10, "library"), [turn(2), turn(-1), turn(2)], turn(3)],
		["four lists down", hold("lists", 0, "library"), turns(4, 1), turn(4)],
		["past the last list", hold("lists", 0, "playlist:5"), turns(20, 1), turn(20)],
		["up the lists", hold("lists", 0, "tag:Genre"), turns(3, -1), turn(-3)],
	])("a burst of %s lands where one turn of them all does", (_name, from, burst, summed) => {
		expect(run(from, burst)).toEqual(run(from, [summed]));
	});

	it.each<[name: string, from: BrowseHold, burst: readonly Browse[], to: BrowseHold]>([
		["five rows down", hold("songs", 3, "library"), turns(5, 1), hold("songs", 8, "library")],
		["to the last song", hold("songs", 36, "library"), turns(9, 1), hold("songs", 39, "library")],
		[
			"two lists down, opening the second at its top",
			hold("lists", 6, "library"),
			[turn(1), turn(1)],
			hold("lists", 0, "playlist:5"),
		],
		[
			"into the songs and down",
			hold("lists", 0, "smart:3"),
			[{ kind: "press" }, turn(1), turn(1)],
			hold("songs", 2, "smart:3"),
		],
	])("a burst of turns moves exactly as far: %s", (_name, from, burst, to) => {
		expect(run(from, burst)).toEqual(to);
	});

	it("keeps the very same hold when the step does not move it", () => {
		const from = hold("songs", 0, "library");
		expect(stepHold(from, LISTS, (cursor) => browse(cursor, turn(-1), sizes))).toBe(from);
	});
});

describe("walking the rows the sidebar shows", () => {
	const shownWith = (open: readonly SmartFoldKey[], current: ListKey = "library") =>
		shownLists(LISTS, new Set(open), current);
	const walk = (open: readonly SmartFoldKey[], from: ListKey, steps: number) =>
		stepHold(hold("lists", 0, from), shownWith(open, from), (cursor, lists) =>
			browse(cursor, { kind: "turn", steps, fast: false }, { ...SIZES, lists }),
		).list;

	it.each<[name: string, open: readonly SmartFoldKey[], from: ListKey, steps: number, to: ListKey]>(
		[
			["onto a closed folder", [], "playlist:5", 1, "folder:genres"],
			["past what a closed folder holds", [], "folder:genres", 1, "folder:weekend"],
			["into an open folder", ["folder:genres"], "folder:genres", 1, "computed:genres.house"],
			["past a closed tag", ["folder:genres"], "computed:genres.house", 1, "folder:weekend"],
			[
				"into an open tag",
				["folder:genres", "group:genres.house_"],
				"computed:genres.house",
				1,
				"computed:genres.deep",
			],
			[
				"past a tag shown without its subtags",
				["folder:genres"],
				"computed:genres.house~",
				1,
				"folder:weekend",
			],
			["one in a folder closed since", [], "computed:genres.deep", -1, "computed:genres.house"],
		],
	)("%s", (_name, open, from, steps, to) => {
		expect(walk(open, from, steps)).toBe(to);
	});
});

describe("followAddress", () => {
	const here = hold("songs", 7, "playlist:5");
	it.each<[name: string, asked: readonly ListKey[], open: ListKey, after: AddressFollow]>([
		[
			"the list the page asked for last: nothing changes",
			["playlist:5"],
			"playlist:5",
			{ hold: here, asked: [] },
		],
		[
			"one the page asked for on the way: the highlight stays where it moved since",
			["playlist:1", "smart:3", "playlist:5"],
			"smart:3",
			{ hold: here, asked: ["playlist:5"] },
		],
		[
			"a list picked in the sidebar: it opens at its top",
			[],
			"tag:Energy",
			{ hold: hold("songs", 0, "tag:Energy"), asked: [] },
		],
		[
			"a list picked in the sidebar while the page's own are on the way: it wins",
			["playlist:1", "smart:3"],
			"tag:Energy",
			{ hold: hold("songs", 0, "tag:Energy"), asked: [] },
		],
		["the list already open: nothing changes", [], "playlist:5", { hold: here, asked: [] }],
	])("%s", (_name, asked, open, after) => {
		expect(followAddress({ hold: here, asked }, open)).toEqual(after);
	});
});
