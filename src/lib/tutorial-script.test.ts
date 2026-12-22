import { describe, expect, it } from "vitest";
import { yourTagId } from "#/lib/tutorial-script.ts";

describe("yourTagId", () => {
	it.each<[string, number[], number | null]>([
		["the tag made first, wherever it is listed", [3, 1, 2], 1],
		["none without tags", [], null],
	])("%s", (_, ids, expected) => {
		expect(yourTagId(ids.map((id) => ({ id })))).toBe(expected);
	});
});
