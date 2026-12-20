import { describe, expect, it } from "vitest";
import type { Playlist, Tag, Track } from "#/lib/api.ts";
import { filterTracks, ON_DEVICE_PILL, type Pill, suggest, UNTAGGED_PILL } from "#/lib/search.ts";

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
const artistPill = (name: string): Pill => ({ kind: "artist", label: name, id: name });
const tagPill = (name: string): Pill => ({ kind: "tag", label: name, id: name });
const ids = (ts: Track[]) => ts.map((t) => t.id);

describe("filterTracks", () => {
	it("passes everything with no filters", () => {
		expect(ids(filterTracks(tracks, [], "", members, null))).toEqual([1, 2, 3, 4]);
	});

	it("matches typed text against title, artist and album", () => {
		expect(ids(filterTracks(tracks, [], "kiar", members, null))).toEqual([1]);
		expect(ids(filterTracks(tracks, [], "float", members, null))).toEqual([3, 4]);
	});

	it("treats pills of one kind as alternatives and kinds as restrictions", () => {
		expect(
			ids(
				filterTracks(
					tracks,
					[artistPill("Bonobo"), artistPill("Floating Points")],
					"",
					members,
					null,
				),
			),
		).toEqual([1, 2, 3, 4]);
		expect(
			ids(filterTracks(tracks, [artistPill("Bonobo"), tagPill("fav")], "", members, null)),
		).toEqual([2]);
	});

	it.each<{ name: string; pills: Pill[]; expected: number[] }>([
		{ name: "alone", pills: [UNTAGGED_PILL], expected: [4] },
		{
			name: "as an alternative to a tag",
			pills: [UNTAGGED_PILL, tagPill("chill")],
			expected: [1, 2, 4],
		},
		{ name: "narrowed by an artist", pills: [UNTAGGED_PILL, artistPill("Bonobo")], expected: [] },
	])("finds songs without tags $name", ({ pills, expected }) => {
		expect(ids(filterTracks(tracks, pills, "", members, null))).toEqual(expected);
	});

	it("filters by playlist membership and single songs", () => {
		const pl: Pill = { kind: "playlist", label: "Fri", id: 7 };
		expect(ids(filterTracks(tracks, [pl], "", members, null))).toEqual([1, 3]);
		expect(
			ids(filterTracks(tracks, [{ kind: "song", label: "Cirrus", id: 2 }], "", members, null)),
		).toEqual([2]);
		expect(
			ids(filterTracks(tracks, [{ kind: "playlist", label: "?", id: 99 }], "", members, null)),
		).toEqual([]);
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
		expect(suggest("", tracks, playlists, tags, [], null).map((g) => g.title)).toEqual([
			"Playlists",
			"Tags",
		]);
	});

	it("groups matches by kind and leaves out picked pills", () => {
		const groups = suggest("bon", tracks, playlists, tags, [], null);
		expect(groups.map((g) => g.title)).toEqual(["Artists"]);
		expect(groups[0]?.items[0]?.hint).toBe("2 songs");
		expect(suggest("bon", tracks, playlists, tags, [artistPill("Bonobo")], null)).toEqual([]);
	});

	it.each(["", "no", "untag", "without"])("offers No tags first for %j", (query) => {
		const tagGroup = suggest(query, tracks, playlists, tags, [], null).find(
			(g) => g.title === "Tags",
		);
		expect(tagGroup?.items[0]).toEqual({ pill: UNTAGGED_PILL, hint: "1 song" });
	});

	it("leaves out No tags when every song has a tag or it is picked", () => {
		const tagged = tracks.filter((t) => t.tags.length > 0);
		const offered = (ts: Track[], picked: Pill[]) =>
			suggest("", ts, playlists, tags, picked, null)
				.flatMap((g) => g.items)
				.some((s) => s.pill.kind === "untagged");
		expect(offered(tagged, [])).toBe(false);
		expect(offered(tracks, [UNTAGGED_PILL])).toBe(false);
	});

	it("finds songs by title", () => {
		const groups = suggest("birth", tracks, playlists, tags, [], null);
		expect(groups[0]?.title).toBe("Songs");
		expect(groups[0]?.items[0]?.pill.id).toBe(3);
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
		expect(ids(filterTracks(accented, [], text, new Map(), null))).toEqual(expected);
	});
});

describe("a tag pill without its subtags", () => {
	const nested = [
		track(1, "A", "One", ["Genre/House"]),
		track(2, "B", "Two", ["Genre/House/Deep"]),
	];
	it.each<{ name: string; pill: Pill; expected: number[] }>([
		{ name: "with subtags by default", pill: tagPill("Genre/House"), expected: [1, 2] },
		{
			name: "with subtags when asked",
			pill: { ...tagPill("Genre/House"), reach: "withSubtags" },
			expected: [1, 2],
		},
		{
			name: "the tag alone",
			pill: { ...tagPill("Genre/House"), reach: "tagOnly" },
			expected: [1],
		},
	])("$name", ({ pill, expected }) => {
		expect(ids(filterTracks(nested, [pill], "", new Map(), null))).toEqual(expected);
	});
});

describe("the On this device pill", () => {
	const here = new Set([2, 4]);
	const playlists: Playlist[] = [];
	const tags: Tag[] = [];
	const offered = (query: string, onDevice: ReadonlySet<number> | null, picked: Pill[] = []) =>
		suggest(query, tracks, playlists, tags, picked, onDevice)
			.flatMap((g) => g.items)
			.find((s) => s.pill.kind === "onDevice");

	it.each(["", "on this", "download", "offline", "kept"])("is offered for %j", (query) => {
		expect(offered(query, here)).toEqual({ pill: ON_DEVICE_PILL, hint: "2 songs" });
	});

	it("is not offered for other words, outside a Remote Library, with none here or once picked", () => {
		expect(offered("bonobo", here)).toBeUndefined();
		expect(offered("offline", null)).toBeUndefined();
		expect(offered("offline", new Set())).toBeUndefined();
		expect(offered("", here, [ON_DEVICE_PILL])).toBeUndefined();
	});

	it("finds the songs on this device, narrowed by other pills", () => {
		expect(ids(filterTracks(tracks, [ON_DEVICE_PILL], "", members, here))).toEqual([2, 4]);
		expect(ids(filterTracks(tracks, [ON_DEVICE_PILL, tagPill("fav")], "", members, here))).toEqual([
			2,
		]);
		expect(ids(filterTracks(tracks, [ON_DEVICE_PILL], "", members, null))).toEqual([]);
	});
});
