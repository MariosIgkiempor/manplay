import { describe, expect, it } from "vitest";
import type { Playlist, Tag } from "#/lib/api.ts";
import {
	inTagOrder,
	movesToward,
	type OrderKey,
	type OrderList,
	orderItems,
	orderListId,
	orderPlaylists,
	type Placement,
	parseStoredOrders,
	placeKey,
	placeLast,
	previewOrder,
	type Side,
	type StoredOrders,
	tagOrderOf,
	tagPlaces,
} from "#/lib/sidebar-order.ts";

describe("orderItems", () => {
	const items = ["a", "b", "c", "d"];
	it.each<[string, readonly OrderKey[] | undefined, readonly string[]]>([
		["nothing stored keeps the order they came in", undefined, items],
		["an empty order keeps it too", [], items],
		["a full order is followed", ["d", "c", "b", "a"], ["d", "c", "b", "a"]],
		["unplaced items follow the placed ones", ["c", "a"], ["c", "a", "b", "d"]],
		["keys of items that are gone are skipped", ["x", "b", "y"], ["b", "a", "c", "d"]],
	])("%s", (_, order, expected) => {
		expect(orderItems(items, (i) => i, order)).toEqual(expected);
	});
});

describe("placeKey", () => {
	const shown = ["a", "b", "c", "d"];
	it.each<[string, OrderKey, OrderKey, Side, readonly OrderKey[]]>([
		["down, after", "a", "c", "after", ["b", "c", "a", "d"]],
		["down, before", "a", "c", "before", ["b", "a", "c", "d"]],
		["up, before", "d", "b", "before", ["a", "d", "b", "c"]],
		["up, after", "d", "a", "after", ["a", "d", "b", "c"]],
		["to the very end", "a", "d", "after", ["b", "c", "d", "a"]],
		["onto itself changes nothing", "b", "b", "after", shown],
		["a missing target changes nothing", "b", "x", "after", shown],
		["a key new to the list is put in", "n", "b", "before", ["a", "n", "b", "c", "d"]],
	])("%s", (_, moved, target, side, expected) => {
		expect(placeKey(shown, moved, target, side)).toEqual(expected);
	});
});

describe("placeLast", () => {
	it.each<[string, OrderKey, readonly OrderKey[]]>([
		["one already there goes last", "a", ["b", "c", "a"]],
		["a new one is added last", "n", ["a", "b", "c", "n"]],
	])("%s", (_, moved, expected) => {
		expect(placeLast(["a", "b", "c"], moved)).toEqual(expected);
	});
});

describe("orderListId", () => {
	it.each<[OrderList, string]>([
		[{ kind: "groups" }, "groups"],
		[{ kind: "playlists" }, "playlists"],
		[{ kind: "tags", parent: "" }, "tags:"],
		[{ kind: "tags", parent: "genre/house" }, "tags:genre/house"],
	])("%j", (list, id) => {
		expect(orderListId(list)).toBe(id);
	});
});

describe("parseStoredOrders (the localStorage boundary)", () => {
	it.each<[string, string | null, StoredOrders]>([
		["nothing stored", null, {}],
		["not JSON", "{oops", {}],
		["not an object", "[1,2]", {}],
		["a list that is not of strings", '{"playlists":[1,2]}', {}],
		["a list that is not a list", '{"playlists":"a"}', {}],
		[
			"good orders",
			'{"playlists":["2","1"],"tags:":["house"]}',
			{ playlists: ["2", "1"], "tags:": ["house"] },
		],
	])("%s", (_, raw, expected) => {
		expect(parseStoredOrders(raw)).toEqual(expected);
	});
});

describe("previewOrder", () => {
	const items = ["a", "b", "c"];
	it.each<[string, OrderKey | null, Placement | undefined, readonly string[]]>([
		["nothing dragged", null, { list: "playlists", target: "c", side: "after" }, items],
		["dragged but aimed nowhere", "a", undefined, items],
		["aimed in another list", "a", { list: "tags:", target: "c", side: "after" }, items],
		["dragged item from elsewhere", "x", { list: "playlists", target: "c", side: "after" }, items],
		["moved down", "a", { list: "playlists", target: "c", side: "after" }, ["b", "c", "a"]],
		["moved up", "c", { list: "playlists", target: "a", side: "before" }, ["c", "a", "b"]],
	])("%s", (_, moved, placement, expected) => {
		expect(previewOrder(items, (i) => i, "playlists", moved, placement)).toEqual(expected);
	});
});

describe("movesToward", () => {
	const shown = ["a", "b", "c"];
	it.each<[string, OrderKey, OrderKey, Side, boolean]>([
		["past a later item's middle moves", "a", "b", "after", true],
		["the near half of a later item holds", "a", "b", "before", false],
		["before an earlier item moves", "c", "b", "before", true],
		["the near half of an earlier item holds", "c", "b", "after", false],
		["further along moves too", "a", "c", "before", true],
		["an item not in the list moves wherever it is put", "x", "b", "before", true],
	])("%s", (_, moved, target, side, expected) => {
		expect(movesToward(shown, moved, target, side)).toBe(expected);
	});
});

describe("orderPlaylists (the right-click menu follows the sidebar)", () => {
	const playlist = (id: number, name: string): Playlist => ({
		id,
		name,
		trackCount: 0,
		scope: "shared",
		hidden: false,
		held: false,
		kept: false,
		exportName: null,
	});
	const playlists = [playlist(1, "A"), playlist(2, "B"), playlist(3, "C")];
	it.each<[string, StoredOrders, readonly string[]]>([
		["nothing stored keeps the library's order", {}, ["A", "B", "C"]],
		["the sidebar's order comes first", { playlists: ["3", "1"] }, ["C", "A", "B"]],
		["another list's order is not used", { "tags:": ["3", "2", "1"] }, ["A", "B", "C"]],
	])("%s", (_, orders, expected) => {
		expect(orderPlaylists(orders, playlists).map((p) => p.name)).toEqual(expected);
	});
});

describe("inTagOrder (every list of tags follows the sidebar)", () => {
	const tag = (id: number, name: string): Tag => ({
		id,
		name,
		trackCount: 0,
		scope: "shared",
		hidden: false,
		held: false,
		exportName: null,
		icon: null,
		oneOf: false,
	});
	const tags = [tag(4, "Mood"), tag(3, "Genre/Techno"), tag(1, "Genre"), tag(2, "Genre/House")];
	it.each<[string, StoredOrders, readonly string[]]>([
		["nothing stored goes by name", {}, ["Genre", "Genre/House", "Genre/Techno", "Mood"]],
		[
			"the top level and each tag's subtags follow their own order",
			{ "tags:": ["mood"], "tags:genre": ["genre/techno"] },
			["Mood", "Genre", "Genre/Techno", "Genre/House"],
		],
	])("%s", (_, orders, expected) => {
		const places = tagPlaces(tags, orders);
		expect(inTagOrder(tags, (t) => t.name, places).map((t) => t.name)).toEqual(expected);
	});

	it.each<[string, readonly string[], readonly string[]]>([
		["any case", ["mood", "GENRE/HOUSE"], ["GENRE/HOUSE", "mood"]],
		["unknown tags last, as they came", ["Zed", "Alpha", "Mood"], ["Mood", "Zed", "Alpha"]],
	])("orders a song's tags: %s", (_, names, expected) => {
		expect(inTagOrder(names, (name) => name, tagPlaces(tags, {}))).toEqual(expected);
	});

	it("keeps subtags of a level that is no tag together", () => {
		const loose = [tag(1, "Set/B"), tag(2, "Mood"), tag(3, "Set/A")];
		const places = tagPlaces(loose, { "tags:": ["set"] });
		expect(inTagOrder(loose, (t) => t.name, places).map((t) => t.name)).toEqual([
			"Set/A",
			"Set/B",
			"Mood",
		]);
	});
});

describe("tagOrderOf (what the backend lists by tag follows the sidebar)", () => {
	const TAGS = ["Genre/Techno", "Genre/House", "Genre", "Genre/House/Deep", "Vocal", "Energy/Peak"];

	it.each<[string, readonly string[], StoredOrders, readonly string[]]>([
		[
			"nothing dragged: by name, a level that is no tag too",
			TAGS,
			{},
			[
				"energy",
				"energy/peak",
				"genre",
				"genre/house",
				"genre/house/deep",
				"genre/techno",
				"vocal",
			],
		],
		[
			"dragged at the top and below a tag",
			TAGS,
			{ "tags:": ["vocal", "genre"], "tags:genre": ["genre/techno"] },
			[
				"vocal",
				"genre",
				"genre/techno",
				"genre/house",
				"genre/house/deep",
				"energy",
				"energy/peak",
			],
		],
		[
			"a dragged tag that is gone is left out",
			["Vocal"],
			{ "tags:": ["gone", "vocal"] },
			["vocal"],
		],
		["no tags", [], { "tags:": ["gone"] }, []],
	])("%s", (_, names, orders, expected) => {
		const tags = names.map((name) => ({ name }) as Tag);
		expect(tagOrderOf(tagPlaces(tags, orders))).toEqual(expected);
	});
});
