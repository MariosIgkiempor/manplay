import { describe, expect, it } from "vitest";
import type { Browse, SmartRules } from "#/lib/api.ts";
import {
	type BrowseCursor,
	type BrowseKey,
	type BrowseSizes,
	browse,
	browseKey,
	browseLists,
	highlightedSong,
	keyedCursor,
	moveCursor,
	pressRow,
	START_CURSOR,
	switchPane,
} from "#/lib/perform-browse.ts";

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

describe("switchPane and pressRow", () => {
	it("moves between panes, keeping both places", () => {
		expect(switchPane(inLists(2, 7))).toEqual(inSongs(7));
		expect(switchPane(inSongs(7))).toEqual(inLists(2, 7));
	});

	it.each<
		[name: string, from: BrowseCursor, pane: "lists" | "songs", index: number, to: BrowseCursor]
	>([
		["a song", inLists(2, 4), "songs", 9, inSongs(9)],
		["another list, opened at its top", inSongs(9), "lists", 3, inLists(3, 0)],
		["the open list, keeping its song", inSongs(9), "lists", 2, inLists(2, 9)],
	])("pressing %s", (_name, from, pane, index, to) => {
		expect(pressRow(from, pane, index)).toEqual(to);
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
	it.each<[name: string, cursor: BrowseCursor, song: string | undefined]>([
		["the highlighted song", inSongs(1), "b"],
		["none while the highlight is on the lists", inLists(1, 1), undefined],
		["none past the end", inSongs(5), undefined],
	])("%s", (_name, cursor, song) => {
		expect(highlightedSong(cursor, songs)).toBe(song);
	});

	it("starts on the lists, so LOAD takes nothing until a song is highlighted", () => {
		expect(highlightedSong(START_CURSOR, songs)).toBeUndefined();
	});
});

describe("browseLists", () => {
	const rules = { allTags: ["House"] } as unknown as SmartRules;
	const lists = browseLists(
		[
			{ id: 1, name: "Warm-up", hidden: false },
			{ id: 2, name: "Old", hidden: true },
		],
		[
			{ id: 3, name: "Peak", rules, hidden: false },
			{ id: 4, name: "Hidden smart", rules, hidden: true },
		],
		[
			{ name: "Genre/House/Deep", hidden: false },
			{ name: "Energy", hidden: false },
			{ name: "Genre/Disco", hidden: false },
			{ name: "Secret", hidden: true },
		],
	);

	it("lists the library, playlists, smart playlists and tags, leaving the hidden out", () => {
		expect(lists.map((list) => list.key)).toEqual([
			"library",
			"playlist:1",
			"smart:3",
			"tag:Energy",
			"tag:Genre",
			"tag:Genre/Disco",
			"tag:Genre/House",
			"tag:Genre/House/Deep",
		]);
	});

	it("names each tag by its last part, as deep as it sits in the tree", () => {
		const tags = lists.flatMap((list) => (list.kind === "tag" ? [[list.name, list.depth]] : []));
		expect(tags).toEqual([
			["Energy", 0],
			["Genre", 0],
			["Disco", 1],
			["House", 1],
			["Deep", 2],
		]);
	});

	it("keeps a smart playlist's rules to read its songs with", () => {
		expect(lists.find((list) => list.kind === "smart")).toMatchObject({ rules });
	});
});
