import { describe, expect, it } from "vitest";
import {
	computedKeySchema,
	type ExportList,
	type ExportSelection,
	type LibraryOrigin,
	type PlaylistChange,
	type PlaylistSong,
	type SongRef,
	type Tag,
	type UsbDiff,
} from "./api.ts";
import {
	DELETED_KEY,
	type ExportSources,
	exportGroups,
	type LibraryRow,
	type RowEffect,
	rowKeyOf,
	rowPath,
	songGroups,
	withRow,
	withRows,
} from "./export-rows.ts";
import { EMPTY_SELECTION } from "./export-selection.ts";
import { usbDiff } from "./usb-diff-fixture.ts";

const song = (trackId: number): SongRef => ({
	title: `Song ${trackId}`,
	artist: "",
	album: "",
	bpm: null,
	key: null,
	durationSecs: null,
	trackId,
	file: null,
});

const fated = (trackId: number, fate: PlaylistSong["fate"]): PlaylistSong => ({
	...song(trackId),
	fate,
});

const change = (
	origin: PlaylistChange["origin"],
	what: PlaylistChange["change"],
	extra: Partial<PlaylistChange> = {},
): PlaylistChange => ({
	origin,
	name: "Any",
	change: what,
	songs: [],
	takenOut: [],
	bytes: 0,
	copyBytes: 0,
	...extra,
});

const tag = (id: number, name: string, trackCount = 1) => ({ id, name, trackCount }) as Tag;

const list = (origin: LibraryOrigin, name: string, folders: string[] = []): ExportList => ({
	origin,
	folders,
	name,
	songs: 3,
	bytes: 300,
});

const SOURCES: ExportSources = {
	playlists: [
		{ id: 1, name: "Warm-up" },
		{ id: 2, name: "Peak" },
		{ id: 3, name: "Without songs" },
	],
	smart: [{ id: 1, name: "Peak" }],
	tags: [tag(1, "Genre", 4), tag(2, "Genre/House", 3), tag(3, "Vocal"), tag(4, "Unused", 0)],
	lists: [
		list({ kind: "playlist", id: 1 }, "Warm-up"),
		list({ kind: "playlist", id: 2 }, "Peak"),
		list({ kind: "smart", id: 1 }, "Peak"),
		list({ kind: "tag", name: "Genre" }, "Genre"),
		list({ kind: "tag", name: "Genre/House" }, "Genre › House"),
		list({ kind: "tag", name: "Vocal" }, "Vocal"),
	],
};

function groupsFor({
	selection = {},
	diff = null,
	open = [],
	query = "",
	sources = SOURCES,
}: {
	selection?: Partial<ExportSelection>;
	diff?: UsbDiff | null;
	open?: string[];
	query?: string;
	sources?: ExportSources;
} = {}) {
	return exportGroups({
		sources,
		selection: { ...EMPTY_SELECTION, ...selection },
		diff,
		openTags: new Set(open),
		query,
	});
}

const keysOf = (groups: ReturnType<typeof groupsFor>) =>
	[...groups.library.flatMap((group) => group.rows), ...groups.drive].map((row) => row.key);

function libraryRow(groups: ReturnType<typeof groupsFor>, key: string): LibraryRow {
	const row = groups.library.flatMap((group) => group.rows).find((r) => r.key === key);
	if (row === undefined) {
		throw new Error(`no row ${key}`);
	}
	return row;
}

describe("exportGroups", () => {
	it("lists what has songs, with tags folded", () => {
		expect(keysOf(groupsFor())).toEqual([
			"playlist:1",
			"playlist:2",
			"smart:1",
			"tag:genre",
			"tag:vocal",
		]);
	});

	it("shows an open tag's subtags under it, a step in", () => {
		const groups = groupsFor({ open: ["genre"] });
		expect(libraryRow(groups, "tag:genre")).toMatchObject({ depth: 0, open: true });
		expect(libraryRow(groups, "tag:genre/house")).toMatchObject({
			depth: 1,
			open: null,
			label: "House",
		});
	});

	it.each([
		{ query: "peak", keys: ["playlist:2", "smart:1"] },
		{ query: " HOUSE ", keys: ["tag:genre/house"] },
		{ query: "residency", keys: ["drive:9"] },
		{ query: "nothing of the kind", keys: [] },
	])("a search for $query finds $keys in every group, folded or not", ({ query, keys }) => {
		const diff = usbDiff({
			playlists: [
				change({ kind: "drive", id: 9, folders: ["Residency"] }, "kept", { name: "Opening" }),
			],
		});
		expect(keysOf(groupsFor({ query, diff }))).toEqual(keys);
	});

	it.each<{ change: PlaylistChange; effect: RowEffect }>([
		{ change: change({ kind: "playlist", id: 1 }, "added"), effect: { kind: "new" } },
		{ change: change({ kind: "playlist", id: 1 }, "unchanged"), effect: { kind: "upToDate" } },
		{ change: change({ kind: "playlist", id: 1 }, "moved"), effect: { kind: "moved" } },
		{ change: change({ kind: "playlist", id: 1 }, "overwritten"), effect: { kind: "notWritten" } },
		{
			change: change({ kind: "playlist", id: 1 }, "updated", {
				songs: [fated(1, "copied"), fated(2, "added"), fated(3, "kept")],
				takenOut: [song(4)],
			}),
			effect: { kind: "changed", added: 2, takenOut: 1 },
		},
	])("a chosen playlist that is $change.change says so", ({ change: what, effect }) => {
		const groups = groupsFor({
			selection: { playlists: [1] },
			diff: usbDiff({ playlists: [what] }),
		});
		expect(libraryRow(groups, "playlist:1").effect).toEqual(effect);
	});

	it("gives a chosen row the size it copies, and any other the size of its songs", () => {
		const groups = groupsFor({
			selection: { playlists: [1] },
			diff: usbDiff({
				playlists: [change({ kind: "playlist", id: 1 }, "updated", { bytes: 300, copyBytes: 100 })],
			}),
		});
		expect(libraryRow(groups, "playlist:1").bytes).toBe(100);
		expect(libraryRow(groups, "playlist:2").bytes).toBe(300);
	});

	it("drops a row's effect as soon as it is unticked, before the next preview", () => {
		const diff = usbDiff({ playlists: [change({ kind: "playlist", id: 1 }, "added")] });
		expect(libraryRow(groupsFor({ diff }), "playlist:1").effect).toBeNull();
	});

	it("says which chosen row has the name of another, on both and on one not chosen yet", () => {
		const both = groupsFor({ selection: { playlists: [2], smart: [1] } });
		expect(libraryRow(both, "playlist:2").clashes).toBe("smart");
		expect(libraryRow(both, "smart:1").clashes).toBe("playlist");
		const one = groupsFor({ selection: { playlists: [2] } });
		expect(libraryRow(one, "playlist:2").clashes).toBeNull();
		expect(libraryRow(one, "smart:1").clashes).toBe("playlist");
	});

	describe("smart playlists in folders", () => {
		const HOUSE_ALONE = computedKeySchema.parse("genres.house~");
		const PEAK_AT_TOP = computedKeySchema.parse("energies.peak");
		const sources: ExportSources = {
			...SOURCES,
			smart: [
				{ id: 1, name: "Peak" },
				{ id: 2, name: "House + Mellow" },
				{ id: 3, name: "Techno + Peak" },
				{ id: 4, name: "Without songs" },
			],
			lists: [
				list({ kind: "playlist", id: 2 }, "Peak"),
				list({ kind: "computed", key: HOUSE_ALONE }, "No subtags", ["By genre", "House"]),
				list({ kind: "computed", key: PEAK_AT_TOP }, "Peak", ["By energy"]),
				list({ kind: "smart", id: 3 }, "Peak", ["Friday", "Techno"]),
				list({ kind: "smart", id: 2 }, "Banger", ["Friday", "House"]),
				list({ kind: "smart", id: 1 }, "Peak"),
			],
		};
		const smartRows = (query = "") =>
			groupsFor({ sources, query })
				.library.filter((group) => group.key === "smart")
				.flatMap((group) => group.rows.map(rowPath));

		it("are in the order of the export, each named with its folders", () => {
			expect(smartRows()).toEqual([
				"By genre › House › No subtags",
				"By energy › Peak",
				"Friday › Techno › Peak",
				"Friday › House › Banger",
				"Peak",
			]);
		});

		it.each([
			{ query: "genre", found: ["By genre › House › No subtags"] },
			{ query: "techno", found: ["Friday › Techno › Peak"] },
			{ query: "banger", found: ["Friday › House › Banger"] },
			{ query: "mellow", found: ["Friday › House › Banger"] },
		])("are found by folder, exported name and own name: $query", ({ query, found }) => {
			expect(smartRows(query)).toEqual(found);
		});

		it("are ticked one by one, a computed one by its key", () => {
			const alone = libraryRow(groupsFor({ sources }), `computed:${HOUSE_ALONE}`);
			const ticked = withRow(EMPTY_SELECTION, alone, true);
			expect(ticked).toEqual({ ...EMPTY_SELECTION, computed: [HOUSE_ALONE] });
			expect(libraryRow(groupsFor({ sources, selection: ticked }), alone.key).check).toBe("on");
			expect(withRow(ticked, alone, false)).toEqual(EMPTY_SELECTION);
		});

		it("clash only with one in the same folder", () => {
			const groups = groupsFor({ sources, selection: { playlists: [2], smart: [1, 3] } });
			expect(libraryRow(groups, "smart:1").clashes).toBe("playlist");
			expect(libraryRow(groups, "smart:3").clashes).toBeNull();
		});
	});

	it("lists what only the drive has, and the songs that go from it", () => {
		const { drive } = groupsFor({
			diff: usbDiff({
				playlists: [change({ kind: "drive", id: 9, folders: ["Residency"] }, "removed")],
				delete: [song(5), song(6)],
				deleteBytes: 20,
			}),
		});
		expect(drive).toMatchObject([
			{ key: "drive:9", folders: ["Residency"], effect: { kind: "removed" } },
			{ key: DELETED_KEY, effect: { kind: "deleted" }, songs: 2, bytes: 20 },
		]);
	});
});

describe("ticking rows", () => {
	it("ticks a tag with everything below it, and half ticks it once one is taken off", () => {
		const genre = libraryRow(groupsFor(), "tag:genre");
		const all = withRow(EMPTY_SELECTION, genre, true);
		expect([...all.tags].sort()).toEqual(["Genre", "Genre/House"]);
		const open = groupsFor({ selection: all, open: ["genre"] });
		const without = withRow(all, libraryRow(open, "tag:genre"), false);
		expect(without.tags).toEqual([]);
		const onlyHouse = withRow(EMPTY_SELECTION, libraryRow(open, "tag:genre/house"), true);
		expect(libraryRow(groupsFor({ selection: onlyHouse }), "tag:genre").check).toBe("some");
	});

	it("ticks and clears a whole group and leaves the others as they are", () => {
		const { library } = groupsFor();
		const playlists = library.find((group) => group.key === "playlists")?.rows ?? [];
		const before = { ...EMPTY_SELECTION, playlists: [2], smart: [1] };
		const all = withRows(before, playlists, true);
		expect([...all.playlists].sort()).toEqual([1, 2]);
		expect(withRows(all, playlists, false)).toEqual({ ...before, playlists: [] });
	});

	it("names a tag's row the same whatever the case it was written in", () => {
		expect(rowKeyOf({ kind: "tag", name: "Genre/House" })).toBe(
			rowKeyOf({ kind: "tag", name: "genre/house" }),
		);
	});
});

describe("songGroups", () => {
	const kindsOf = (diff: UsbDiff, key: string) =>
		songGroups(diff, key)?.map((group) => [group.kind, group.songs.map((s) => s.trackId)]);

	it("parts an updated playlist's songs by what happens to them", () => {
		const diff = usbDiff({
			playlists: [
				change({ kind: "playlist", id: 1 }, "updated", {
					songs: [fated(1, "kept"), fated(2, "copied"), fated(3, "added")],
					takenOut: [song(4)],
				}),
			],
		});
		expect(kindsOf(diff, "playlist:1")).toEqual([
			["copy", [2]],
			["add", [3]],
			["takeOut", [4]],
			["there", [1]],
		]);
	});

	it("says of a new playlist only what is copied and what is there", () => {
		const diff = usbDiff({
			playlists: [
				change({ kind: "playlist", id: 1 }, "added", {
					songs: [fated(1, "added"), fated(2, "copied")],
				}),
			],
		});
		expect(kindsOf(diff, "playlist:1")).toEqual([
			["copy", [2]],
			["there", [1]],
		]);
	});

	it("tells a removed playlist's deleted songs from those that stay", () => {
		const diff = usbDiff({
			playlists: [
				change({ kind: "drive", id: 9, folders: [] }, "removed", {
					songs: [fated(1, "kept"), fated(2, "kept")],
				}),
			],
			delete: [song(2)],
		});
		expect(kindsOf(diff, "drive:9")).toEqual([
			["delete", [2]],
			["all", [1]],
		]);
		expect(kindsOf(diff, DELETED_KEY)).toEqual([["delete", [2]]]);
	});

	it("knows nothing of a row the export does not write", () => {
		expect(songGroups(usbDiff(), "playlist:1")).toBeNull();
		expect(songGroups(usbDiff(), DELETED_KEY)).toBeNull();
	});
});
