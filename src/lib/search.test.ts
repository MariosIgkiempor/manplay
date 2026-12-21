import { describe, expect, it } from "vitest";
import type { Playlist, Tag, Track } from "#/lib/api.ts";
import {
	addPick,
	filterTracks,
	NO_SEARCH,
	ON_DEVICE_SEARCH,
	type Pick,
	type SearchRules,
	storableRules,
	suggest,
} from "#/lib/search.ts";

const track = (id: number, artist: string, title: string, tags: string[] = []): Track => ({
	id,
	path: `/m/${id}`,
	artist,
	album: "Album",
	title,
	size: 1,
	tags,
	syncedCount: 0,
	fields: {},
	durationMs: null,
	bitrate: null,
	sampleRate: null,
	bpm: null,
	key: null,
	analyzed: false,
	edited: { bpm: false, key: false, grid: false },
	addedAt: 0,
	fileState: "here",
	kept: false,
});

const tracks = [
	track(1, "Bonobo", "Kiara", ["chill"]),
	track(2, "Bonobo", "Cirrus", ["chill", "fav"]),
	track(3, "Floating Points", "Birth", ["fav"]),
	track(4, "Floating Points", "Silhouettes"),
];
const members = new Map([[7, new Set([1, 3])]]);
const byArtist = (name: string): Pick => ({ kind: "artist", name });
const tag = (name: string): Pick => ({ kind: "tag", name });
const UNTAGGED: Pick = { kind: "untagged" };
const ON_DEVICE: Pick = { kind: "onDevice" };
/** The search the palette makes from these picks, in order. */
const picked = (...picks: Pick[]): SearchRules => picks.reduce(addPick, NO_SEARCH);
const ids = (ts: Track[]) => ts.map((t) => t.id);
const find = (search: SearchRules, text = "", onDevice: ReadonlySet<number> | null = null) =>
	ids(filterTracks(tracks, search, text, members, onDevice));

describe("filterTracks", () => {
	it("passes everything with no filters", () => {
		expect(find(NO_SEARCH)).toEqual([1, 2, 3, 4]);
	});

	it("matches typed text against title, artist and album", () => {
		expect(find(NO_SEARCH, "kiar")).toEqual([1]);
		expect(find(NO_SEARCH, "float")).toEqual([3, 4]);
	});

	it("treats picks of one kind as alternatives and kinds as restrictions", () => {
		expect(find(picked(byArtist("Bonobo"), byArtist("Floating Points")))).toEqual([1, 2, 3, 4]);
		expect(find(picked(byArtist("Bonobo"), tag("fav")))).toEqual([2]);
	});

	it.each<{ name: string; search: SearchRules; expected: number[] }>([
		{ name: "alone", search: picked(UNTAGGED), expected: [4] },
		{ name: "with a tag, needing both", search: picked(UNTAGGED, tag("chill")), expected: [] },
		{
			name: "with a tag, needing either",
			search: { ...picked(UNTAGGED, tag("chill")), match: "any" },
			expected: [1, 2, 4],
		},
		{ name: "narrowed by an artist", search: picked(UNTAGGED, byArtist("Bonobo")), expected: [] },
	])("finds songs without tags $name", ({ search, expected }) => {
		expect(find(search)).toEqual(expected);
	});

	it("filters by playlist membership and single songs", () => {
		expect(find(picked({ kind: "playlist", id: 7, name: "Fri" }))).toEqual([1, 3]);
		expect(find(picked({ kind: "song", id: 2, title: "Cirrus" }))).toEqual([2]);
		expect(find(picked({ kind: "playlist", id: 99, name: "?" }))).toEqual([]);
	});

	it("leaves out a row emptied of its entries", () => {
		expect(find({ match: "all", rows: [{ kind: "songs", songs: [] }] })).toEqual([1, 2, 3, 4]);
	});
});

describe("addPick", () => {
	it("adds a second tag to the first any-of tag row", () => {
		expect(picked(tag("chill"), tag("fav")).rows).toEqual([
			{ kind: "tags", match: "any", tags: ["chill", "fav"], tagOnly: [] },
		]);
	});

	it("starts a row of its own beside rows of another test", () => {
		const none: SearchRules = {
			match: "all",
			rows: [{ kind: "tags", match: "none", tags: ["fav"], tagOnly: [] }],
		};
		expect(addPick(none, tag("chill")).rows).toHaveLength(2);
	});

	it("gives the same search back for what it has already", () => {
		const s = picked(tag("chill"), UNTAGGED, ON_DEVICE, byArtist("Bonobo"));
		for (const p of [tag("CHILL"), UNTAGGED, ON_DEVICE, byArtist("bonobo")]) {
			expect(addPick(s, p)).toBe(s);
		}
	});
});

describe("storableRules", () => {
	it("is the rules while every row can go into a smart playlist", () => {
		expect(storableRules(picked(tag("chill"), UNTAGGED))?.rows).toHaveLength(2);
		expect(storableRules(picked(tag("chill"), { kind: "song", id: 1, title: "Kiara" }))).toBeNull();
		expect(storableRules(ON_DEVICE_SEARCH)).toBeNull();
	});
});

describe("suggest", () => {
	const playlists: Playlist[] = [
		{
			id: 7,
			name: "Friday",
			trackCount: 2,
			scope: "shared",
			hidden: false,
			held: false,
			kept: false,
			exportName: null,
		},
	];
	const tags: Tag[] = [
		{
			id: 1,
			name: "chill",
			trackCount: 2,
			scope: "shared",
			hidden: false,
			held: false,
			exportName: null,
			icon: null,
			oneOf: false,
		},
	];

	it("offers only playlists and tags before anything is typed", () => {
		expect(suggest("", tracks, playlists, tags, NO_SEARCH, null).map((g) => g.title)).toEqual([
			"Playlists",
			"Tags",
		]);
	});

	it("groups matches by kind and leaves out what the search has", () => {
		const groups = suggest("bon", tracks, playlists, tags, NO_SEARCH, null);
		expect(groups.map((g) => g.title)).toEqual(["Artists"]);
		expect(groups[0]?.items[0]?.hint).toBe("2 songs");
		expect(suggest("bon", tracks, playlists, tags, picked(byArtist("Bonobo")), null)).toEqual([]);
	});

	it.each(["", "no", "untag", "without"])("offers No tags first for %j", (query) => {
		const tagGroup = suggest(query, tracks, playlists, tags, NO_SEARCH, null).find(
			(g) => g.title === "Tags",
		);
		expect(tagGroup?.items[0]).toEqual({ pick: UNTAGGED, label: "No tags", hint: "1 song" });
	});

	it("leaves out No tags when every song has a tag or it is picked", () => {
		const tagged = tracks.filter((t) => t.tags.length > 0);
		const offered = (ts: Track[], search: SearchRules) =>
			suggest("", ts, playlists, tags, search, null)
				.flatMap((g) => g.items)
				.some((s) => s.pick.kind === "untagged");
		expect(offered(tagged, NO_SEARCH)).toBe(false);
		expect(offered(tracks, picked(UNTAGGED))).toBe(false);
	});

	it("finds songs by title", () => {
		const groups = suggest("birth", tracks, playlists, tags, NO_SEARCH, null);
		expect(groups[0]?.title).toBe("Songs");
		expect(groups[0]?.items[0]?.pick).toEqual({ kind: "song", id: 3, title: "Birth" });
	});
});

describe("typed text without its accents", () => {
	const accented = [
		track(1, "Mira Solène", "Glasshouse", []),
		track(2, "Nuit", "Après Minuit", []),
	];
	it.each([
		{ text: "solene", expected: [1] },
		{ text: "apres", expected: [2] },
		{ text: "Après", expected: [2] },
	])("finds $expected by $text", ({ text, expected }) => {
		expect(ids(filterTracks(accented, NO_SEARCH, text, new Map(), null))).toEqual(expected);
	});
});

describe("a tag row without its subtags", () => {
	const nested = [
		track(1, "A", "One", ["Genre/House"]),
		track(2, "B", "Two", ["Genre/House/Deep"]),
	];
	const house = (tagOnly: string[]): SearchRules => ({
		match: "all",
		rows: [{ kind: "tags", match: "any", tags: ["Genre/House"], tagOnly }],
	});
	it.each<{ name: string; search: SearchRules; expected: number[] }>([
		{ name: "with subtags by default", search: house([]), expected: [1, 2] },
		{ name: "the tag alone", search: house(["Genre/House"]), expected: [1] },
	])("$name", ({ search, expected }) => {
		expect(ids(filterTracks(nested, search, "", new Map(), null))).toEqual(expected);
	});
});

describe("On this device", () => {
	const here = new Set([2, 4]);
	const playlists: Playlist[] = [];
	const tags: Tag[] = [];
	const offered = (query: string, onDevice: ReadonlySet<number> | null, search = NO_SEARCH) =>
		suggest(query, tracks, playlists, tags, search, onDevice)
			.flatMap((g) => g.items)
			.find((s) => s.pick.kind === "onDevice");

	it.each(["", "on this", "download", "offline", "kept"])("is offered for %j", (query) => {
		expect(offered(query, here)).toEqual({
			pick: ON_DEVICE,
			label: "On this device",
			hint: "2 songs",
		});
	});

	it("is not offered for other words, outside a Remote Library, with none here or once picked", () => {
		expect(offered("bonobo", here)).toBeUndefined();
		expect(offered("offline", null)).toBeUndefined();
		expect(offered("offline", new Set())).toBeUndefined();
		expect(offered("", here, ON_DEVICE_SEARCH)).toBeUndefined();
	});

	it("finds the songs on this device, narrowed by other picks", () => {
		expect(find(ON_DEVICE_SEARCH, "", here)).toEqual([2, 4]);
		expect(find(picked(ON_DEVICE, tag("fav")), "", here)).toEqual([2]);
		expect(find(ON_DEVICE_SEARCH, "", null)).toEqual([]);
	});
});
