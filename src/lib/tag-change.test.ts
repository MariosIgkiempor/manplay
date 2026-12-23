import { describe, expect, it } from "vitest";
import type { FieldMerge, Resolution } from "#/lib/api.ts";
import type { Detail } from "#/lib/moments.ts";
import { mergeDetails, type TagValue, tagDetails, tagValueChange } from "#/lib/tag-change.ts";
import type { ValueChange } from "#/lib/value-change.ts";

describe("tagValueChange", () => {
	it.each<{
		name: string;
		field: string;
		from: TagValue;
		to: TagValue;
		expected: ValueChange | null;
	}>([
		{
			name: "an empty tag that gets a value had none",
			field: "comment",
			from: null,
			to: "House",
			expected: { type: "text", was: null, now: "House" },
		},
		{
			name: "blank text counts as empty",
			field: "comment",
			from: "  ",
			to: "House",
			expected: { type: "text", was: null, now: "House" },
		},
		{
			name: "a value cleared to blank is gone",
			field: "comment",
			from: "peak",
			to: "",
			expected: { type: "text", was: "peak", now: null },
		},
		{
			name: "a BPM is a figure",
			field: "bpm",
			from: "128",
			to: "127.5",
			expected: { type: "figure", was: "128", now: "127.5" },
		},
		{
			name: "a key is a key",
			field: "key",
			from: "8A",
			to: "9A",
			expected: { type: "key", was: "8A", now: "9A" },
		},
		{
			name: "one key spelled another way is told apart by its text",
			field: "key",
			from: "8A",
			to: "Am",
			expected: { type: "figure", was: "8A", now: "Am" },
		},
		{
			name: "a credit is a list of names",
			field: "artist",
			from: "A; B",
			to: "B; C",
			expected: { type: "names", was: ["A", "B"], now: ["B", "C"] },
		},
		{
			name: "a tag that is not a list is one value, separators and all",
			field: "title",
			from: "A; B",
			to: "A; C",
			expected: { type: "text", was: "A; B", now: "A; C" },
		},
		{ name: "the same value", field: "genre", from: "House", to: "House", expected: null },
		{ name: "empty to empty", field: "genre", from: null, to: "", expected: null },
	])("$name", ({ field, from, to, expected }) => {
		expect(tagValueChange(field, from, to)).toEqual(expected);
	});
});

const fieldsOf = (details: readonly Detail[]) =>
	details.map((detail) => (detail.kind === "value" ? detail.field : detail.kind));

describe("tagDetails", () => {
	it("skips tags that do not change and keeps the order", () => {
		const details = tagDetails([
			{ field: "bpm", from: "128", to: "127.5" },
			{ field: "key", from: "8A", to: "8A" },
			{ field: "genre", from: null, to: "Techno" },
		]);
		expect(fieldsOf(details)).toEqual(["BPM", "Genre"]);
	});
});

describe("mergeDetails", () => {
	const fields: FieldMerge[] = [
		{ field: "label", base: "Warp", mine: "Ninja Tune", theirs: "Warp", side: "mine" },
		{ field: "year", base: null, mine: null, theirs: "1999", side: "theirs" },
		{ field: "bpm", base: "120", mine: "121", theirs: "122", side: null },
	];
	it.each<{ name: string; choice: Resolution | undefined; expected: string[] }>([
		{
			name: "leaves out a field that waits for a choice",
			choice: undefined,
			expected: ["Label", "Year / date"],
		},
		{
			name: "shows what the merged file gets from the chosen side",
			choice: { fields: { bpm: "theirs" } },
			expected: ["Label", "Year / date", "BPM"],
		},
	])("$name", ({ choice, expected }) => {
		expect(fieldsOf(mergeDetails(fields, choice))).toEqual(expected);
	});

	it("measures from the value both sides last had", () => {
		expect(mergeDetails(fields, { fields: { bpm: "theirs" } }).at(-1)).toEqual({
			kind: "value",
			field: "BPM",
			change: { type: "figure", was: "120", now: "122" },
		});
	});
});
