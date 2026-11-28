import { describe, expect, it } from "vitest";
import { groupShown, holdsOpenTag } from "#/lib/sidebar-hold.ts";

describe("groupShown", () => {
	it.each([
		["left open, page elsewhere", true, false, true],
		["left open, page inside", true, true, true],
		["folded, page elsewhere", false, false, false],
		["folded while its page is open", false, true, true],
	])("%s", (_, leftOpen, holdsOpenPage, shown) => {
		expect(groupShown(leftOpen, holdsOpenPage)).toBe(shown);
	});
});

describe("holdsOpenTag", () => {
	it.each([
		["a subtag's page is open", "Genre", "Genre/House", true],
		["a deeper subtag's page is open", "Genre", "Genre/House/Deep", true],
		["case does not matter", "genre", "Genre/House", true],
		["the tag's own page is open", "Genre", "Genre", false],
		["a tag that only starts the same", "Genre", "Genres/House", false],
		["another tag's page is open", "Genre", "Energy/High", false],
		["no tag page is open", "Genre", null, false],
	])("%s", (_, node, openTag, holds) => {
		expect(holdsOpenTag(node, openTag)).toBe(holds);
	});
});
