import { describe, expect, it } from "vitest";
import {
	type GroupRows,
	groupRows,
	holdsOpenTag,
	onOpenTagPath,
	rowsShown,
	subtagRows,
} from "#/lib/sidebar-hold.ts";

describe("groupRows", () => {
	it.each<[string, boolean, boolean, GroupRows]>([
		["left open, page elsewhere", true, false, "all"],
		["left open, page inside", true, true, "all"],
		["folded, page elsewhere", false, false, "none"],
		["folded while its page is open", false, true, "openPageOnly"],
	])("%s", (_, leftOpen, holdsOpenPage, rows) => {
		expect(groupRows(leftOpen, holdsOpenPage)).toBe(rows);
	});
});

describe("rowsShown", () => {
	const items = ["Friday", "Peak Time", "Closing"];
	const isOpenPage = (name: string) => name === "Peak Time";
	it.each<[GroupRows, readonly string[]]>([
		["all", items],
		["openPageOnly", ["Peak Time"]],
		["none", []],
	])("%s", (rows, shown) => {
		expect(rowsShown(rows, items, isOpenPage)).toEqual(shown);
	});
});

describe("tags on the open tag's path", () => {
	it.each([
		["a subtag's page is open", "Genre", "Genre/House", true, true],
		["a deeper subtag's page is open", "Genre", "Genre/House/Deep", true, true],
		["case does not matter", "genre", "Genre/House", true, true],
		["the tag's own page is open", "Genre", "Genre", true, false],
		["a tag that only starts the same", "Genre", "Genres/House", false, false],
		["another tag's page is open", "Genre", "Energy/High", false, false],
		["no tag page is open", "Genre", null, false, false],
	])("%s", (_, node, openTag, onPath, holds) => {
		expect(onOpenTagPath(node, openTag)).toBe(onPath);
		expect(holdsOpenTag(node, openTag)).toBe(holds);
	});
});

describe("subtagRows", () => {
	it.each<[string, GroupRows, boolean, string | null, GroupRows]>([
		["an open tag outside a fold", "all", true, null, "all"],
		["a folded tag holding the open tag", "all", false, "Genre/House", "openPageOnly"],
		["a folded tag elsewhere", "all", false, "Energy", "none"],
		["inside a folded parent, on the path", "openPageOnly", true, "Genre/House", "openPageOnly"],
		["inside a folded parent, off the path", "openPageOnly", true, "Energy", "none"],
	])("%s", (_, parentRows, leftOpen, openTag, rows) => {
		expect(subtagRows(parentRows, "Genre", leftOpen, openTag)).toBe(rows);
	});
});
