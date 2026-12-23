import { describe, expect, it } from "vitest";
import { occurrenceKeys } from "#/lib/occurrence-keys.ts";

describe("occurrenceKeys", () => {
	it.each([
		{ name: "songs listed once", ids: [7, 3], keys: ["7#0", "3#0"] },
		{ name: "a song listed twice", ids: [7, 3, 7], keys: ["7#0", "3#0", "7#1"] },
		{ name: "songs the library does not have", ids: [-1, -2], keys: ["-1#0", "-2#0"] },
		{ name: "nothing", ids: [], keys: [] },
	])("names $name", ({ ids, keys }) => {
		expect(occurrenceKeys(ids)).toEqual(keys);
	});

	it("keeps the other rows' keys as one in the middle goes", () => {
		expect(occurrenceKeys([1, 3, 4])).toEqual(
			occurrenceKeys([1, 2, 3, 4]).filter((key) => key !== "2#0"),
		);
	});
});
