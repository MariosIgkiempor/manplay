import { describe, expect, it } from "vitest";
import type { Cue } from "#/lib/cues.ts";
import { tagValueChange } from "#/lib/tag-change.ts";
import {
	changesIn,
	cueParts,
	markedDifference,
	nameParts,
	playlistParts,
	tagParts,
} from "#/lib/value-change.ts";

describe("tagValueChange", () => {
	it.each([
		["title", "a", "a", null],
		["title", null, "  ", null],
		["title", " a ", "a", null],
		["title", null, "a", { type: "text", was: null, now: "a" }],
		["title", "a", "", { type: "text", was: "a", now: null }],
		["bpm", "124", "126", { type: "figure", was: "124", now: "126" }],
		["key", "Am", "Em", { type: "key", was: "Am", now: "Em" }],
		["key", "Am", "8A", { type: "figure", was: "Am", now: "8A" }],
		["artist", "A; B", "B", { type: "names", was: ["A", "B"], now: ["B"] }],
		["genre", null, "House", { type: "names", was: [], now: ["House"] }],
	])("reads %s from %j to %j", (field, from, to, change) => {
		expect(tagValueChange(field, from, to)).toEqual(change);
	});
});

describe("nameParts", () => {
	it.each([
		[
			"one for one",
			["House"],
			["Deep House"],
			[{ kind: "swapped", from: "House", to: "Deep House" }],
		],
		[
			"one for one beside a name that stays",
			["Dub", "House"],
			["Dub", "Techno"],
			[
				{ kind: "kept", value: "Dub" },
				{ kind: "swapped", from: "House", to: "Techno" },
			],
		],
		[
			"one more",
			["House"],
			["House", "Dub"],
			[
				{ kind: "kept", value: "House" },
				{ kind: "added", value: "Dub" },
			],
		],
		[
			"two for one",
			["Various"],
			["A", "B"],
			[
				{ kind: "added", value: "A" },
				{ kind: "added", value: "B" },
				{ kind: "removed", value: "Various" },
			],
		],
		["another order", ["A", "B"], ["B", "A"], [{ kind: "swapped", from: "A, B", to: "B, A" }]],
	])("reads %s", (_name, was, now, parts) => {
		expect(nameParts(was, now)).toEqual(parts);
	});
});

describe("tags and playlists", () => {
	it.each([
		["under the same tag", "Genre/House", "Genre/Techno", ["swapped"]],
		["under other tags", "Genre/House", "Energy/Peak", ["added", "removed"]],
		["at the top", "Vocal", "Peak", ["added", "removed"]],
		["deleted ones", null, "Genre/House", ["added", "removed"]],
	])("only swaps tags %s", (_name, was, now, kinds) => {
		expect(tagParts([was], [now]).map((part) => part.kind)).toEqual(kinds);
	});

	it("never swaps playlists", () => {
		expect(playlistParts(["Warmup"], ["Closing"]).map((part) => part.kind)).toEqual([
			"added",
			"removed",
		]);
	});
});

describe("markedDifference", () => {
	it.each([
		["short texts, whole", "House", "Deep House", null],
		[
			"long texts that share too little, whole",
			"Midnight Hours (Remix)",
			"An Entirely New Name Here",
			null,
		],
		[
			"a long text that mostly stayed",
			"Midnight Hours (Kaito Remix) (Original Mix)",
			"Midnight Hours (Kaito Remix)",
			{ before: "Midnight Hours (Kaito Remix)", removed: " (Original Mix)", added: "", after: "" },
		],
	])("reads %s", (_name, was, now, diff) => {
		expect(markedDifference(was, now)).toEqual(diff);
	});
});

describe("cueParts", () => {
	const cue = (over: Partial<Cue>): Cue => ({
		slot: null,
		start: 1,
		name: "",
		color: "",
		main: false,
		...over,
	});
	it.each<[string, Cue[], Cue[], string[]]>([
		["a pad moved", [cue({ slot: 1 })], [cue({ slot: 1, start: 2 })], ["changed"]],
		["a pad recoloured", [cue({ slot: 1 })], [cue({ slot: 1, color: "#fff" })], ["changed"]],
		["a pad as it was", [cue({ slot: 1 })], [cue({ slot: 1 })], []],
		["another pad", [cue({ slot: 1 })], [cue({ slot: 0 })], ["added", "removed"]],
		["the start cue moved", [cue({ main: true })], [cue({ main: true, start: 9 })], ["changed"]],
		["a memory cue at another time", [cue({})], [cue({ start: 9 })], ["removed", "added"]],
	])("reads %s", (_name, was, now, kinds) => {
		expect(cueParts(was, now).map((part) => part.kind)).toEqual(kinds);
	});
});

describe("changesIn a list of names", () => {
	it.each([
		["five added", [], ["a", "b", "c", "d", "e"], 5],
		["one in another's place", ["House"], ["Deep House"], 1],
		["another order", ["a", "b"], ["b", "a"], 1],
	])("counts %s", (_name, was, now, n) => {
		expect(changesIn({ type: "names", was, now })).toEqual([{ op: "change", n }]);
	});
});
