import { describe, expect, it } from "vitest";
import type { Playlist, Tag, Track } from "#/lib/api.ts";
import { filterTracks, type Pill, suggest, UNTAGGED_PILL } from "#/lib/search.ts";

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
		expect(ids(filterTracks(tracks, [], "", members))).toEqual([1, 2, 3, 4]);
	});

	it("matches typed text against title, artist and album", () => {
		expect(ids(filterTracks(tracks, [], "kiar", members))).toEqual([1]);
		expect(ids(filterTracks(tracks, [], "float", members))).toEqual([3, 4]);
	});

	it("treats pills of one kind as alternatives and kinds as restrictions", () => {
		expect(
			ids(filterTracks(tracks, [artistPill("Bonobo"), artistPill("Floating Points")], "", members)),
		).toEqual([1, 2, 3, 4]);
		expect(ids(filterTracks(tracks, [artistPill("Bonobo"), tagPill("fav")], "", members))).toEqual([
			2,
		]);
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
		expect(ids(filterTracks(tracks, pills, "", members))).toEqual(expected);
	});

	it("filters by playlist membership and single songs", () => {
		const pl: Pill = { kind: "playlist", label: "Fri", id: 7 };
		expect(ids(filterTracks(tracks, [pl], "", members))).toEqual([1, 3]);
		expect(
			ids(filterTracks(tracks, [{ kind: "song", label: "Cirrus", id: 2 }], "", members)),
		).toEqual([2]);
		expect(
			ids(filterTracks(tracks, [{ kind: "playlist", label: "?", id: 99 }], "", members)),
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
		expect(suggest("", tracks, playlists, tags, []).map((g) => g.title)).toEqual([
			"Playlists",
			"Tags",
		]);
	});

	it("groups matches by kind and leaves out picked pills", () => {
		const groups = suggest("bon", tracks, playlists, tags, []);
		expect(groups.map((g) => g.title)).toEqual(["Artists"]);
		expect(groups[0]?.items[0]?.hint).toBe("2 songs");
		expect(suggest("bon", tracks, playlists, tags, [artistPill("Bonobo")])).toEqual([]);
	});

	it.each(["", "no", "untag", "without"])("offers No tags first for %j", (query) => {
		const tagGroup = suggest(query, tracks, playlists, tags, []).find((g) => g.title === "Tags");
		expect(tagGroup?.items[0]).toEqual({ pill: UNTAGGED_PILL, hint: "1 song" });
	});

	it("leaves out No tags when every song has a tag or it is picked", () => {
		const tagged = tracks.filter((t) => t.tags.length > 0);
		const offered = (ts: Track[], picked: Pill[]) =>
			suggest("", ts, playlists, tags, picked)
				.flatMap((g) => g.items)
				.some((s) => s.pill.kind === "untagged");
		expect(offered(tagged, [])).toBe(false);
		expect(offered(tracks, [UNTAGGED_PILL])).toBe(false);
	});

	it("finds songs by title", () => {
		const groups = suggest("birth", tracks, playlists, tags, []);
		expect(groups[0]?.title).toBe("Songs");
		expect(groups[0]?.items[0]?.pill.id).toBe(3);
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
		expect(ids(filterTracks(nested, [pill], "", new Map()))).toEqual(expected);
	});
});
