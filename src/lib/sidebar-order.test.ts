import { describe, expect, it } from "vitest";
import type { Playlist, Tag } from "#/lib/api.ts";
import {
	movesToward,
	type OrderKey,
	type OrderList,
	orderItems,
	orderListId,
	orderPlaylists,
	orderTagLevel,
	type Placement,
	parseStoredOrders,
	placeKey,
	placeLast,
	previewOrder,
	type Side,
	type StoredOrders,
} from "#/lib/sidebar-order.ts";
import { flattenTagTree } from "#/lib/tag-tree.ts";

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
		[{ kind: "smart" }, "smart"],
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
		["aimed in another list", "a", { list: "smart", target: "c", side: "after" }, items],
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
		["another list's order is not used", { smart: ["3", "2", "1"] }, ["A", "B", "C"]],
	])("%s", (_, orders, expected) => {
		expect(orderPlaylists(orders, playlists).map((p) => p.name)).toEqual(expected);
	});
});

describe("orderTagLevel (the right-click menu follows the sidebar)", () => {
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
	const tags = [tag(1, "Genre"), tag(2, "Genre/House"), tag(3, "Genre/Techno"), tag(4, "Mood")];
	it.each<[string, StoredOrders, readonly string[]]>([
		["nothing stored keeps names in order", {}, ["Genre", "Genre/House", "Genre/Techno", "Mood"]],
		[
			"the top level and each tag's subtags follow their own order",
			{ "tags:": ["mood"], "tags:genre": ["genre/techno"] },
			["Mood", "Genre", "Genre/Techno", "Genre/House"],
		],
	])("%s", (_, orders, expected) => {
		const rows = flattenTagTree(tags, (nodes, parent) => orderTagLevel(orders, nodes, parent));
		expect(rows.map((r) => r.node.name)).toEqual(expected);
	});
});
