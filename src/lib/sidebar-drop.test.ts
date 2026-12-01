import { describe, expect, it } from "vitest";
import type { Track } from "#/lib/api.ts";
import type { DropSide, DropVerdict } from "#/lib/drag-drop.ts";
import {
	type SongTarget,
	songDropVerdict,
	type TagMove,
	tagMoveFor,
	tagMoveVerdict,
	tagParentKey,
} from "#/lib/sidebar-drop.ts";

const song = (id: number, tags: string[] = []) => ({ id, tags }) as unknown as Track;

describe("songDropVerdict", () => {
	it.each<[string, readonly Track[], SongTarget, DropVerdict]>([
		[
			"one song onto a playlist",
			[song(1)],
			{ kind: "playlist", id: 7, name: "Warmup" },
			{ accepts: true, verb: "Add 1 song to “Warmup”" },
		],
		[
			"several songs onto a playlist",
			[song(1), song(2), song(3)],
			{ kind: "playlist", id: 7, name: "Warmup" },
			{ accepts: true, verb: "Add 3 songs to “Warmup”" },
		],
		[
			"a smart playlist takes none",
			[song(1)],
			{ kind: "smart", name: "Fresh" },
			{ accepts: false, reason: "Smart playlists fill themselves" },
		],
		[
			"a tag counts only the songs still without it",
			[song(1, ["Genre/House"]), song(2), song(3)],
			{ kind: "tag", name: "Genre/House" },
			{ accepts: true, verb: "Tag 2 songs “House”" },
		],
		[
			"a tag matches whatever its case",
			[song(1, ["genre/house"]), song(2)],
			{ kind: "tag", name: "Genre/House" },
			{ accepts: true, verb: "Tag 1 song “House”" },
		],
		[
			"a subtag does not count as the tag",
			[song(1, ["Genre/House/Deep"])],
			{ kind: "tag", name: "Genre/House" },
			{ accepts: true, verb: "Tag 1 song “House”" },
		],
		[
			"one song that has the tag",
			[song(1, ["House"])],
			{ kind: "tag", name: "House" },
			{ accepts: false, reason: "Already tagged “House”" },
		],
		[
			"songs that all have the tag",
			[song(1, ["House"]), song(2, ["House"])],
			{ kind: "tag", name: "House" },
			{ accepts: false, reason: "All already tagged “House”" },
		],
	])("%s", (_, tracks, target, verdict) => {
		expect(songDropVerdict(tracks, target)).toEqual(verdict);
	});
});

describe("tagMoveFor", () => {
	const taken = new Set(["genre/house", "mood/house"]);
	const exists = (name: string) => taken.has(name.toLowerCase());
	it.each<[string, string, string | null, DropSide, TagMove]>([
		["beside a sibling only reorders", "Genre/House", "Genre/Techno", "after", { kind: "reorder" }],
		["beside itself only reorders", "Genre/House", "Genre/House", "before", { kind: "reorder" }],
		[
			"into itself is refused",
			"Genre",
			"Genre",
			"into",
			{ kind: "refused", reason: "A tag can't go inside itself" },
		],
		[
			"beside its own subtag is refused",
			"Genre",
			"Genre/House",
			"after",
			{ kind: "refused", reason: "A tag can't go inside itself" },
		],
		[
			"into its own parent is refused",
			"Genre/House",
			"Genre",
			"into",
			{ kind: "refused", reason: "Already in “Genre”" },
		],
		[
			"onto the heading from the top is refused",
			"Genre",
			null,
			"into",
			{ kind: "refused", reason: "Already at the top" },
		],
		[
			"onto the heading moves it to the top",
			"Genre/Techno",
			null,
			"into",
			{ kind: "rename", to: "Techno", merges: false },
		],
		[
			"into another tag nests it there",
			"Techno",
			"Genre",
			"into",
			{ kind: "rename", to: "Genre/Techno", merges: false },
		],
		[
			"beside a tag under another parent moves it there",
			"Techno",
			"Genre/House",
			"before",
			{ kind: "rename", to: "Genre/Techno", merges: false },
		],
		[
			"beside a top-level tag moves it to the top",
			"Genre/Techno",
			"Mood",
			"after",
			{ kind: "rename", to: "Techno", merges: false },
		],
		[
			"onto a name that is taken merges",
			"Mood/House",
			"Genre",
			"into",
			{ kind: "rename", to: "Genre/House", merges: true },
		],
	])("%s", (_, moved, target, side, move) => {
		expect(tagMoveFor(moved, target, side, exists)).toEqual(move);
	});
});

describe("tagMoveVerdict", () => {
	it.each<[string, TagMove, string | null, DropSide, DropVerdict]>([
		[
			"a reorder",
			{ kind: "reorder" },
			"Genre/House",
			"after",
			{ accepts: true, verb: "Move here" },
		],
		[
			"a refusal",
			{ kind: "refused", reason: "Already at the top" },
			null,
			"into",
			{ accepts: false, reason: "Already at the top" },
		],
		[
			"into a tag",
			{ kind: "rename", to: "Genre/Techno", merges: false },
			"Genre",
			"into",
			{ accepts: true, verb: "Move into “Genre”" },
		],
		[
			"beside a tag, under its parent",
			{ kind: "rename", to: "Genre/Techno", merges: false },
			"Genre/House",
			"before",
			{ accepts: true, verb: "Move into “Genre”" },
		],
		[
			"to the top",
			{ kind: "rename", to: "Techno", merges: false },
			null,
			"into",
			{ accepts: true, verb: "Move to the top level" },
		],
		[
			"a merge",
			{ kind: "rename", to: "Genre/House", merges: true },
			"Genre",
			"into",
			{ accepts: true, verb: "Merge into “Genre/House”" },
		],
	])("%s", (_, move, target, side, verdict) => {
		expect(tagMoveVerdict(move, target, side)).toEqual(verdict);
	});
});

describe("tagParentKey", () => {
	it.each<[string, string]>([
		["House", ""],
		["Genre/House", "genre"],
		["Genre/House/Deep", "genre/house"],
	])("%s", (name, key) => {
		expect(tagParentKey(name)).toBe(key);
	});
});
